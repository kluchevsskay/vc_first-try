// World.js
// --------
// Owns scrolling, procedural terrain generation, and collision queries.
//
// Key architecture decisions:
// - The player stays in world coordinates and moves forward (x increases).
// - The "scrolling world" is implemented as a camera transform during render:
//     screenX = worldX - cameraX
//   where cameraX follows the player so they appear centered.
// - Terrain generation is deterministic: each segment is generated from its
//   segment index and a seed, so the same distance always yields the same world.
// - To avoid memory leaks, obstacles behind the camera are culled using a
//   moving head index (array compaction happens occasionally).

import { Obstacle } from './Obstacle.js';

export class World {
  constructor({
    seed = 12345,
    segmentLength = 220,
    // Base ground height as a fraction of viewport height (CSS px).
    baseGroundRatio = 0.8,
    // How far ahead to generate (in viewport widths).
    generateAheadScreens = 2.5,
    // How far behind to keep obstacles (in viewport widths).
    keepBehindScreens = 1.5,
  } = {}) {
    this.seed = seed | 0;
    this.segmentLength = segmentLength;
    this.baseGroundRatio = baseGroundRatio;
    this.generateAheadScreens = generateAheadScreens;
    this.keepBehindScreens = keepBehindScreens;

    // Viewport size in CSS pixels. Updated on resize.
    this.view = {
      width: 800,
      height: 600,
    };

    // Camera (world → screen) offset in CSS pixels.
    this.cameraX = 0;

    // Procedural terrain storage.
    this._obstacles = [];
    this._head = 0; // active start index to avoid O(n) shifts
    this._lastGeneratedSegment = -1;

    // Terrain continuity (top Y of last non-gap segment).
    this._lastTerrainTopY = 0;
    this._previousSegmentHadGap = false;

    // Jump-safety tuning for procedural gaps.
    this.timeToApex = 0.5;
    this.playerSpeed = 200;
    this.airTime = 2 * this.timeToApex;
    this.maxJumpDistance = this.playerSpeed * this.airTime;
    this.safeGapDistance = this.maxJumpDistance * 0.75;

    // Reusable render snapshot (avoids per-frame allocations).
    this._snapshot = {
      cameraX: 0,
      obstacles: this._obstacles,
      startIndex: 0,
      viewWidth: this.view.width,
      viewHeight: this.view.height,
    };
  }

  onResize(width, height) {
    this.view.width = width;
    this.view.height = height;
  }

  /**
   * Advance world streaming based on the player's x-position.
   * @param {number} playerX - player's world x in CSS px
   */
  update(playerX, playerPhysics = {}) {
    this._syncJumpSafety(playerPhysics);

    // Camera follows player so they stay centered.
    this.cameraX = playerX - this.view.width / 2;
    if (this.cameraX < 0) this.cameraX = 0;

    this._generateTerrainAhead(playerX);
    this._cullBehindCamera();
  }

  /**
   * Get a stable object describing what the renderer needs.
   * (camera + obstacle list + active start index + viewport)
   */
  getRenderSnapshot() {
    this._snapshot.cameraX = this.cameraX;
    this._snapshot.startIndex = this._head;
    this._snapshot.viewWidth = this.view.width;
    this._snapshot.viewHeight = this.view.height;
    return this._snapshot;
  }

  /**
   * AABB collision check between a dynamic box and a static obstacle.
   */
  static aabbIntersects(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  /**
   * Resolve player collisions against terrain using a simple, performant rule-set.
   *
   * We prioritize "platformer-style" vertical resolution:
   * - If the player is falling and crosses an obstacle's top, snap onto it.
   * - If the player is rising and crosses an obstacle's bottom, stop upward motion.
   *
   * This avoids expensive full MTV resolution while still being stable for ground.
   */
  resolvePlayerCollisions(player) {
    const playerBox = player.getAabb();
    const prevBox = player.getPrevAabb();

    let grounded = false;
    let landedThisFrame = false;

    // Scan only obstacles that could overlap the player in X.
    // Obstacles are generated in increasing x order, so we can early-out.
    const queryLeft = playerBox.left - 50;
    const queryRight = playerBox.right + 50;

    for (let i = this._head; i < this._obstacles.length; i++) {
      const o = this._obstacles[i];
      if (o.right < queryLeft) continue;
      if (o.left > queryRight) break;

      // --- VERTICAL COLLISION RESOLUTION ---
      //
      // 1) We let Player integrate its motion fully for this frame:
      //      vy(t + dt) = vy(t) + a*dt
      //      y (t + dt) = y (t) + vy(t + dt)*dt
      //    so playerBox.bottom reflects the "post-physics" bottom.
      //
      // 2) To detect a landing, we test whether the bottom edge
      //    crossed the obstacle's top during this frame:
      //       prevBottom <= top && currBottom >= top  (while vy > 0)
      //
      // 3) Once we know a crossing occurred, we compute the exact
      //    penetration depth and subtract it from the player's y:
      //       penetration = currBottom - top
      //       y_corrected = y - penetration
      //
      //    This guarantees that, after resolution, the bottom lies
      //    exactly on top of the obstacle, with no "hovering" gap.
      const prevBottom = prevBox.bottom;
      const currBottom = playerBox.bottom;

      if (
        player.velocity.y > 0 && // moving down
        prevBottom <= o.top && // previously at or above the top
        currBottom >= o.top // now at or below (i.e., crossed through) the top
      ) {
        // Snap the player so their bottom sits exactly on the obstacle top.
        // Player.position.y is the center, so:
        //   bottom = centerY + height/2 = o.top
        //   => centerY = o.top - height/2
        const penetration = currBottom - o.top;
        player.position.y -= penetration;
        player.velocity.y = 0;
        grounded = true;
        landedThisFrame = true;

        // Update the current AABB to reflect the corrected position
        // so further obstacles in this loop see the resolved state.
        playerBox.top = player.position.y - player.height / 2;
        playerBox.bottom = player.position.y + player.height / 2;
        continue;
      }

      // Ceiling hits (optional but cheap):
      // If moving up and the top crossed an obstacle bottom, we stop upward motion.
      const prevTop = prevBox.top;
      const currTop = playerBox.top;
      if (
        player.velocity.y < 0 && // moving up
        prevTop >= o.bottom && // previously at or below the bottom
        currTop <= o.bottom // now at or above (crossed through) the bottom
      ) {
        player.position.y = o.bottom + player.height / 2;
        player.velocity.y = 0;
        playerBox.top = player.position.y - player.height / 2;
        playerBox.bottom = player.position.y + player.height / 2;
      }
    }

    player.isGrounded = grounded;
    return { grounded, landedThisFrame };
  }

  // -----------------------
  // Procedural generation
  // -----------------------

  _generateTerrainAhead(playerX) {
    const generateToX = playerX + this.view.width * this.generateAheadScreens;
    const targetSegment = Math.floor(generateToX / this.segmentLength);

    // Initialize continuity on first run.
    if (this._lastGeneratedSegment < 0) {
      const base = this._baseGroundTopY();
      this._lastTerrainTopY = base;
    }

    for (let seg = this._lastGeneratedSegment + 1; seg <= targetSegment; seg++) {
      this._generateSegment(seg);
      this._lastGeneratedSegment = seg;
    }
  }

  _generateSegment(segIndex) {
    const x0 = segIndex * this.segmentLength;
    const x1 = x0 + this.segmentLength;

    // Deterministic randomness per segment (no global RNG state).
    const gapRoll = this._rand01(segIndex, 11);
    const requestedGap = gapRoll < 0.14; // ~14% gaps

    // Prevent back-to-back generated gaps from visually merging into
    // a longer impossible gap.
    const canGenerateGap = !this._previousSegmentHadGap;
    const hasGap = requestedGap && canGenerateGap;

    // Compute next terrain top using a small deterministic variation.
    // We clamp to keep terrain within a playable vertical band.
    const base = this._baseGroundTopY();
    const variation = (this._rand01(segIndex, 22) - 0.5) * 120; // +/- 60 px
    const drift = (this._rand01(segIndex, 33) - 0.5) * 40; // small drift
    let nextTopY = base + variation + drift;

    const minTop = this.view.height * 0.45;
    const maxTop = this.view.height * 0.9;
    nextTopY = Math.max(minTop, Math.min(maxTop, nextTopY));

    // Decide whether to add a small ramp between last and next height.
    const rampRoll = this._rand01(segIndex, 44);
    const wantsRamp = rampRoll < 0.35;

    const dy = nextTopY - this._lastTerrainTopY;
    const isSmallStep = Math.abs(dy) <= 90;

    if (hasGap) {
      const minGap = 40;
      const maxGap = Math.max(minGap, Math.min(this.safeGapDistance, this.segmentLength * 0.85));
      const generatedGapLength = this._remap01(this._rand01(segIndex, 55), minGap, maxGap);
      const clampedGapLength = Math.min(generatedGapLength, this.safeGapDistance);

      // eslint-disable-next-line no-console
      console.debug(
        `[WorldGen] maxJumpDistance=${this.maxJumpDistance.toFixed(2)} generatedGapLength=${clampedGapLength.toFixed(2)}`,
      );

      const terrainStart = x0 + clampedGapLength;
      this._pushTerrain({ x: terrainStart, y: nextTopY, width: x1 - terrainStart });
      this._lastTerrainTopY = nextTopY;
      this._previousSegmentHadGap = true;
      return;
    }

    this._previousSegmentHadGap = false;

    if (wantsRamp && isSmallStep && Math.abs(dy) >= 10) {
      // Represent a ramp as a staircase of AABBs (fast + AABB-only).
      // This is a common trick when you want "slopes" but keep collision cheap.
      const steps = 5;
      const stepW = this.segmentLength / steps;
      for (let s = 0; s < steps; s++) {
        const t = (s + 1) / steps;
        const topY = this._lastTerrainTopY + dy * t;
        this._pushTerrain({
          x: x0 + s * stepW,
          y: topY,
          width: stepW + 1, // +1 to avoid tiny seams
        });
      }
    } else {
      // Flat (per-segment) platform.
      this._pushTerrain({ x: x0, y: nextTopY, width: x1 - x0 });
    }

    this._lastTerrainTopY = nextTopY;
  }

  _syncJumpSafety({ playerSpeed, timeToApex }) {
    if (Number.isFinite(playerSpeed) && playerSpeed > 0) {
      this.playerSpeed = playerSpeed;
    }
    if (Number.isFinite(timeToApex) && timeToApex > 0) {
      this.timeToApex = timeToApex;
    }

    this.airTime = 2 * this.timeToApex;
    this.maxJumpDistance = this.playerSpeed * this.airTime;
    this.safeGapDistance = this.maxJumpDistance * 0.75;
  }

  _pushTerrain({ x, y, width }) {
    // Terrain is a solid column from y to the bottom of the viewport.
    // That makes collision resolution simple: we only care about its top face.
    const height = this.view.height - y;
    if (height <= 0) return;
    this._obstacles.push(new Obstacle({ x, y, width, height, kind: 'terrain' }));
  }

  _cullBehindCamera() {
    const keepBehindX = this.cameraX - this.view.width * this.keepBehindScreens;
    const threshold = Math.max(0, keepBehindX);

    while (this._head < this._obstacles.length && this._obstacles[this._head].right < threshold) {
      this._head++;
    }

    // Occasionally compact the array to prevent it from growing forever.
    if (this._head > 512) {
      this._obstacles.splice(0, this._head);
      this._head = 0;
    }
  }

  _baseGroundTopY() {
    return this.view.height * this.baseGroundRatio;
  }

  /**
   * Fast deterministic "random" in [0,1) for a given segment + salt.
   * This ensures:
   * - same seed + same segment index → same output
   * - generation is independent of the order we call it
   */
  _rand01(segmentIndex, salt) {
    // 32-bit integer hash (mixing) -> normalize to [0, 1).
    let x = (segmentIndex | 0) + (salt | 0) * 374761393 + (this.seed | 0) * 668265263;
    x = (x ^ (x >>> 13)) | 0;
    x = Math.imul(x, 1274126177);
    x = (x ^ (x >>> 16)) >>> 0;
    return x / 4294967296;
  }

  _remap01(t, min, max) {
    return min + t * (max - min);
  }
}
