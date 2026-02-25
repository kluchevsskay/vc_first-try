// Game.js
// ----------
// The Game class owns the game loop and high-level state.
// It does NOT know about concrete rendering details; it delegates
// all drawing to the Renderer, keeping update() and render() separate.

import { Player } from './Player.js';
import { World } from './World.js';

export class Game {
  /**
   * @param {Object} options
   * @param {HTMLCanvasElement} options.canvas - The canvas the game renders to.
   * @param {import('./Renderer.js').Renderer} options.renderer - Renderer instance.
   */
  constructor({ canvas, renderer }) {
    this.canvas = canvas;
    this.renderer = renderer;

    // Loop / timing state
    this._running = false;
    this._lastTime = 0;
    this._rafId = null;

    // High-level game flow.
    // gameOver is intentionally kept in Game (not Player/World) so that
    // UI screens and other systems have a single source of truth.
    this.gameOver = false;

    // Simple input snapshot for this frame.
    // main.js feeds keyboard events into this object.
    this.input = {
      jumpHeld: false,
      jumpJustPressed: false,
    };

    // World owns: scrolling, procedural terrain, collision queries.
    // Use a fresh random seed each run so the generated level layout changes
    // between page loads, while remaining deterministic *within* a single run.
    const worldSeed = Math.floor(Math.random() * 0x7fffffff);
    this.world = new World({
      seed: worldSeed,
    });

    // State object passed to renderer each frame.
    // Keep it as plain data (no DOM references).
    this.state = {
      cameraX: 0,
      world: null,
      player: null,
      gameOver: this.gameOver,
    };

    // Instantiate our Player entity.
    this.player = new Player({
      // Start somewhere near the left; actual numbers are in CSS pixels.
      x: 200,
      // Player position is treated as its center point.
      y: 200,
    });

    this.state.player = this.player;
  }

  /**
   * Public API to start the game loop.
   * This makes the engine reusable (e.g., restart after a pause).
   */
  start() {
    if (this._running) return;
    // If we ever want to restart after game over, we can reset state here.
    // For now, a fresh page load is the reset mechanism.
    this._running = true;
    this._lastTime = performance.now();
    this._rafId = requestAnimationFrame(this._loop);
  }

  /**
   * Public API to stop the game loop.
   * Useful for pausing, switching scenes, or cleaning up.
   */
  stop() {
    if (!this._running) return;
    this._running = false;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  /**
   * Arrow function ensures `this` stays bound when passed to rAF.
   * This is the central loop that:
   *  - computes deltaTime
   *  - updates game state
   *  - tells the renderer to draw
   */
  _loop = (timestamp) => {
    if (!this._running) return;

    const deltaMs = timestamp - this._lastTime;
    this._lastTime = timestamp;

    // Convert to seconds for physics-friendly units.
    const deltaTime = deltaMs / 1000;

    this.update(deltaTime);
    this.render();

    this._rafId = requestAnimationFrame(this._loop);
  };

  /**
   * Update game state.
   * This is intentionally decoupled from rendering so we can:
   *  - run logic without drawing (e.g., for server-side sim),
   *  - step the simulation at fixed time steps if needed later.
   */
  update(deltaTime) {
    if (this.gameOver) {
      // Simulation is frozen after game over.
      // We still clear transient input flags to avoid stale state
      // if/when the game is reset in the future.
      this.input.jumpJustPressed = false;
      return;
    }

    const wasGrounded = this.player.isGrounded;

    // Advance the player simulation.
    // All platformer-like physics lives inside Player.update.
    this.player.update(deltaTime, this.input);

    // Stream/generate world content based on player progress.
    this.world.update(this.player.position.x, {
      playerSpeed: this.player.velocity.x,
      timeToApex: this.player.config.timeToApex,
    });

    // Collide player against world terrain (AABB).
    const collision = this.world.resolvePlayerCollisions(this.player);

    // Landing check: we only evaluate on the air→ground transition.
    if (!wasGrounded && collision.grounded && collision.landedThisFrame) {
      this.player.evaluateLanding();
    }

    // Death boundary: if the player's bottom passes below the visible viewport,
    // we trigger a game over. We use world.view.height, which mirrors the
    // canvas height in CSS pixels.
    const playerBottom = this.player.position.y + this.player.height / 2;
    const deathY = this.world.view.height;
    if (playerBottom > deathY) {
      this._triggerGameOver();
    }

    // Update renderer-facing state.
    this.state.cameraX = this.world.cameraX;
    this.state.world = this.world.getRenderSnapshot();
    this.state.gameOver = this.gameOver;

    // Input flags that only make sense "per frame" are cleared here.
    this.input.jumpJustPressed = false;
  }

  /**
   * Delegate drawing to the Renderer.
   * The Game provides the minimal data the Renderer needs
   * (e.g., state snapshot, camera, etc.).
   */
  render() {
    this.renderer.render(this.state);
  }

  /**
   * Handle resize events from outside.
   * Game doesn't decide how big the canvas should be; instead an external
   * layout system (main.js) resizes and then notifies the engine.
   *
   * @param {number} width - New canvas width in pixels.
   * @param {number} height - New canvas height in pixels.
   */
  onResize(width, height, pixelRatio = 1) {
    // width/height are in CSS pixels.
    this.renderer.onResize(width, height, pixelRatio);
    this.world.onResize(width, height);

    // Ensure we generate at least initial terrain immediately.
    this.world.update(this.player.position.x, {
      playerSpeed: this.player.velocity.x,
      timeToApex: this.player.config.timeToApex,
    });
    this.state.cameraX = this.world.cameraX;
    this.state.world = this.world.getRenderSnapshot();

    // If the player spawns below the first terrain, nudge them upward.
    // (Spawn placement will be improved later; this is just safety.)
    this.player.position.y = Math.min(this.player.position.y, height * 0.5);
  }

  /**
   * Keyboard input hooks called from main.js.
   * Game translates raw events into a simple high-level input state
   * that can be consumed by Player/other entities.
   */
  handleKeyDown(event) {
    if (this.gameOver) {
      // Ignore input when game is over; a future UI layer will decide
      // how/when to allow restarting.
      return;
    }
    if (event.code === 'Space') {
      if (!this.input.jumpHeld) {
        // Rising edge: just pressed this frame.
        this.input.jumpJustPressed = true;
      }
      this.input.jumpHeld = true;

      // Prevent page scrolling on space.
      event.preventDefault();
    }
  }

  handleKeyUp(event) {
    if (this.gameOver) {
      return;
    }
    if (event.code === 'Space') {
      this.input.jumpHeld = false;

      // We do not need to preventDefault on keyup.
    }
  }

  /**
   * Centralized game-over trigger.
   * Responsible for freezing simulation and exposing a clean flag that
   * future UI / scene systems can observe.
   */
  _triggerGameOver() {
    if (this.gameOver) return;
    this.gameOver = true;
    this.state.gameOver = true;

    // Freeze player movement.
    this.player.velocity.x = 0;
    this.player.velocity.y = 0;
    this.player.angularVelocity = 0;

    // We do not stop the rAF loop so a future UI layer can animate overlays.
    // World.update() is skipped via the early return in update().

    // Placeholder side-effect; later this can be replaced
    // with proper scene/UI handling.
    // eslint-disable-next-line no-console
    console.log('GAME OVER');
  }
}
