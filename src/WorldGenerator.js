// WorldGenerator.js
// ------------------
// Responsible for *what* terrain to spawn (patterns, gaps, ramps) and
// *how hard* the level should be at a given distance.
//
// Design goals:
// - Deterministic per run (fixed seed) so the same seed → same level.
// - Random across runs (Game supplies a new seed each time).
// - Difficulty increases smoothly with distance:
//     difficulty = clamp(distance / difficultyRampDistance, 0, 1)
// - Never generate impossible jumps:
//     * maxJumpDistance is derived from Player jump physics
//       (playerSpeed, timeToApex).
//     * gapLength <= maxJumpDistance * 0.8
//     * vertical step height <= jumpHeight * 0.9
//
// World keeps ownership of obstacle storage; this generator only
// decides what to append for each segment.

import { Obstacle } from './Obstacle.js';

export class WorldGenerator {
  constructor({
    seed,
    segmentLength,
    baseGroundRatio,
    difficultyRampDistance = 4000, // distance at which difficulty reaches ~1
  }) {
    this.seed = seed | 0;
    this.segmentLength = segmentLength;
    this.baseGroundRatio = baseGroundRatio;
    this.difficultyRampDistance = difficultyRampDistance;

    // View-dependent values; set on resize.
    this.viewHeight = 600;
    this.baseGroundTopY = this.viewHeight * this.baseGroundRatio;

    // Player capability (set from Player physics).
    this.playerSpeed = 200;
    this.jumpHeight = 150;
    this.timeToApex = 0.5;

    // Derived safe bounds (filled in configurePlayer).
    this.airTime = 2 * this.timeToApex;
    this.maxJumpDistance = this.playerSpeed * this.airTime;
    this.safeMaxGap = this.maxJumpDistance * 0.8;
    this.maxStepUp = this.jumpHeight * 0.9;

    // Terrain continuity.
    this._lastTerrainTopY = this.baseGroundTopY;
    this._currentGapRun = 0; // how much continuous gap we've spawned (px)
  }

  /**
   * Update generator for a new viewport height.
   */
  onResize(viewHeight) {
    this.viewHeight = viewHeight;
    this.baseGroundTopY = this.viewHeight * this.baseGroundRatio;
    if (!Number.isFinite(this._lastTerrainTopY)) {
      this._lastTerrainTopY = this.baseGroundTopY;
    }
  }

  /**
   * Configure safe generation based on the player's actual physics.
   * This keeps level generation consistent with what the character can do.
   */
  configurePlayer(player) {
    this.playerSpeed = player.velocity.x;
    this.jumpHeight = player.config.jumpHeight;
    this.timeToApex = player.config.timeToApex;

    this.airTime = 2 * this.timeToApex;
    this.maxJumpDistance = this.playerSpeed * this.airTime;
    this.safeMaxGap = this.maxJumpDistance * 0.8;
    this.maxStepUp = this.jumpHeight * 0.9;
  }

  /**
   * Generate obstacles for a single segment.
   *
   * @param {number} segIndex
   * @param {number} distance - player distance (x) used for difficulty curve
   * @param {{width:number,height:number}} view
   * @param {Obstacle[]} obstacles - array to append new obstacles to
   */
  generateSegment(segIndex, distance, view, obstacles) {
    // Ensure view-related values are up to date.
    this.onResize(view.height);

    const x0 = segIndex * this.segmentLength;
    const x1 = x0 + this.segmentLength;

    // Difficulty is a smooth 0..1 ramp based on distance.
    const difficulty = this._difficultyAt(distance);

    // Choose a pattern family based on difficulty.
    // We keep the early game biased towards flat / easy patterns.
    const r = this._rand01(segIndex, 1);
    let tier = 'easy';
    if (difficulty > 0.66) tier = 'hard';
    else if (difficulty > 0.33) tier = 'medium';

    if (tier === 'easy') {
      this._generateEasySegment({ x0, x1, segIndex, difficulty, r, obstacles });
    } else if (tier === 'medium') {
      this._generateMediumSegment({ x0, x1, segIndex, difficulty, r, obstacles });
    } else {
      this._generateHardSegment({ x0, x1, segIndex, difficulty, r, obstacles });
    }
  }

  // -----------------------
  // Tiered patterns
  // -----------------------

  _generateEasySegment({ x0, x1, segIndex, obstacles }) {
    const segmentWidth = x1 - x0;

    // Small probability of a short gap; otherwise mostly flat ground.
    const gapChance = 0.1;
    const roll = this._rand01(segIndex, 10);

    if (roll < gapChance) {
      const maxGap = Math.min(this.safeMaxGap * 0.6, segmentWidth * 0.6);
      const minGap = 40;
      const gapWidth = this._remap01(this._rand01(segIndex, 11), minGap, maxGap);

      // Do not exceed safe continuous gap run.
      if (this._currentGapRun + gapWidth <= this.safeMaxGap) {
        // Place a platform starting after the gap, ending at x1.
        const platformX = x0 + gapWidth;
        this._pushFlatPlatform(platformX, x1, obstacles);
        this._currentGapRun += gapWidth;
        return;
      }
    }

    // Fallback: solid flat platform, reset gap run.
    this._currentGapRun = 0;
    this._pushFlatPlatform(x0, x1, obstacles);
  }

  _generateMediumSegment({ x0, x1, segIndex, difficulty, obstacles }) {
    const segmentWidth = x1 - x0;

    const gapChance = 0.25;
    const roll = this._rand01(segIndex, 20);

    if (roll < gapChance) {
      const maxGap = Math.min(this.safeMaxGap * 0.8, segmentWidth * 0.9);
      const minGap = 60;
      const gapWidth = this._remap01(this._rand01(segIndex, 21), minGap, maxGap);

      if (this._currentGapRun + gapWidth <= this.safeMaxGap) {
        const platformX = x0 + gapWidth;
        // Slightly raise or lower the landing platform, clamped by maxStepUp.
        const delta = (this._rand01(segIndex, 22) - 0.5) * this.maxStepUp * 0.5;
        const targetTop = this._clampTopY(this._lastTerrainTopY + delta);
        this._pushPlatformWithTop(platformX, x1, targetTop, obstacles);
        this._lastTerrainTopY = targetTop;
        this._currentGapRun += gapWidth;
        return;
      }
    }

    // Small ramps / steps.
    this._currentGapRun = 0;
    const steps = 3;
    const stepW = segmentWidth / steps;
    const totalDelta = (this._rand01(segIndex, 23) - 0.5) * this.maxStepUp;
    const stepDelta = totalDelta / steps;
    let topY = this._lastTerrainTopY;

    for (let s = 0; s < steps; s++) {
      topY = this._clampTopY(topY + stepDelta);
      const sx0 = x0 + s * stepW;
      const sx1 = sx0 + stepW + 1;
      this._pushPlatformWithTop(sx0, sx1, topY, obstacles);
      this._lastTerrainTopY = topY;
    }
  }

  _generateHardSegment({ x0, x1, segIndex, difficulty, obstacles }) {
    const segmentWidth = x1 - x0;

    const gapChance = 0.4;
    const roll = this._rand01(segIndex, 30);

    if (roll < gapChance) {
      // Longer gaps, but always clamped by safeMaxGap.
      const maxGap = Math.min(this.safeMaxGap, segmentWidth * 1.1);
      const minGap = 80;
      const gapWidth = this._remap01(this._rand01(segIndex, 31), minGap, maxGap);

      if (this._currentGapRun + gapWidth <= this.safeMaxGap) {
        // Landing platform with a noticeable vertical offset, but safe.
        const heightScale = 0.5 + difficulty * 0.5; // 0.5..1.0 of maxStepUp
        const delta =
          (this._rand01(segIndex, 32) - 0.2) * this.maxStepUp * heightScale;
        const targetTop = this._clampTopY(this._lastTerrainTopY + delta);

        const platformX = x0 + gapWidth;
        this._pushPlatformWithTop(platformX, x1, targetTop, obstacles);
        this._lastTerrainTopY = targetTop;
        this._currentGapRun += gapWidth;
        return;
      }
    }

    // Combined pattern: small gap + mini ramp, higher frequency.
    this._currentGapRun = 0;
    const maxGap = Math.min(this.safeMaxGap * 0.6, segmentWidth * 0.5);
    const minGap = 60;
    const gapWidth = this._remap01(this._rand01(segIndex, 33), minGap, maxGap);

    const startX = x0 + gapWidth;
    const usableWidth = x1 - startX;
    const steps = 4;
    const stepW = usableWidth / steps;
    const totalDelta = (this._rand01(segIndex, 34) - 0.3) * this.maxStepUp;
    const stepDelta = totalDelta / steps;
    let topY = this._lastTerrainTopY;

    for (let s = 0; s < steps; s++) {
      topY = this._clampTopY(topY + stepDelta);
      const sx0 = startX + s * stepW;
      const sx1 = sx0 + stepW + 1;
      this._pushPlatformWithTop(sx0, sx1, topY, obstacles);
      this._lastTerrainTopY = topY;
    }
  }

  // -----------------------
  // Helpers
  // -----------------------

  _pushFlatPlatform(x0, x1, obstacles) {
    const topY = this._clampTopY(this.baseGroundTopY);
    this._pushPlatformWithTop(x0, x1, topY, obstacles);
    this._lastTerrainTopY = topY;
  }

  _pushPlatformWithTop(x0, x1, topY, obstacles) {
    const width = x1 - x0;
    if (width <= 0) return;
    const height = this.viewHeight - topY;
    if (height <= 0) return;
    obstacles.push(new Obstacle({ x: x0, y: topY, width, height, kind: 'terrain' }));
  }

  _clampTopY(y) {
    // Prevent platforms from being so high that they exceed jumpHeight.
    const minTop = this.baseGroundTopY - this.maxStepUp;
    const maxTop = this.viewHeight * 0.92;
    let clamped = Math.max(minTop, Math.min(maxTop, y));
    // Also keep platforms within the viewport.
    clamped = Math.max(0, Math.min(this.viewHeight - 40, clamped));
    return clamped;
  }

  _difficultyAt(distance) {
    const raw = distance / this.difficultyRampDistance;
    return Math.max(0, Math.min(1, raw));
  }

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

