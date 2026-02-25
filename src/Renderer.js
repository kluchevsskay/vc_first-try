// Renderer.js
// ------------
// The Renderer is responsible ONLY for drawing.
// It receives a snapshot of game state from Game.render()
// and knows how to translate that into pixels on the canvas.

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = this.canvas.getContext('2d');

    if (!this.ctx) {
      throw new Error('2D rendering context not available');
    }

    // View information in CSS pixels.
    // We draw in CSS pixels and let the canvas backing store handle devicePixelRatio.
    this.view = {
      width: this.canvas.width,
      height: this.canvas.height,
      pixelRatio: 1,
    };
  }

  /**
   * Called whenever the canvas size changes.
   * We keep a local view cache so render() doesn’t have to query
   * DOM sizes every frame.
   */
  onResize(width, height, pixelRatio = 1) {
    this.view.width = width;
    this.view.height = height;
    this.view.pixelRatio = pixelRatio;

    // Important: whenever the canvas is resized, the 2D context state resets.
    // Setting a transform here ensures we can draw using CSS pixels.
    this.ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  /**
   * Render a frame using the provided game state.
   * This method should remain pure with respect to game logic: it only
   * reads state and draws; it never mutates gameplay state.
   *
   * @param {Object} gameState
   */
  render(gameState) {
    const { ctx } = this;

    // Clear the full canvas each frame (in CSS pixel coordinates).
    ctx.clearRect(0, 0, this.view.width, this.view.height);

    // Draw world layers in a predictable order:
    // 1) background
    // 2) terrain/obstacles
    // 3) entities (player, etc.)
    this._drawBackground();
    this._drawWorld(gameState.world);
    this._drawPlayer(gameState.player, gameState.cameraX ?? 0);

    // Optional overlay for debugging.
    this._drawDebugOverlay(gameState);
  }

  _drawBackground() {
    const { ctx } = this;
    ctx.save();
    const gradient = ctx.createLinearGradient(0, 0, 0, this.view.height);
    gradient.addColorStop(0, '#1f2937');
    gradient.addColorStop(1, '#020617');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, this.view.width, this.view.height);
    ctx.restore();
  }

  _drawWorld(worldSnapshot) {
    const { ctx } = this;
    if (!worldSnapshot) return;

    const { cameraX, obstacles, startIndex } = worldSnapshot;

    ctx.save();
    ctx.fillStyle = '#16a34a';

    // Draw only active obstacles; culling is done by World.
    for (let i = startIndex; i < obstacles.length; i++) {
      const o = obstacles[i];

      const screenX = o.x - cameraX;
      // Quick reject if off-screen; avoids drawing work.
      if (screenX + o.width < -50) continue;
      if (screenX > this.view.width + 50) break;

      ctx.fillRect(screenX, o.y, o.width, o.height);
    }

    ctx.restore();
  }

  _drawPlayer(player, cameraX) {
    if (!player) return;
    const { ctx } = this;

    ctx.save();

    // Translate to player center.
    ctx.translate(player.position.x - cameraX, player.position.y);

    // Canvas rotation uses radians; player exposes degrees.
    const radians = (player.rotationAngle * Math.PI) / 180;
    ctx.rotate(radians);

    // Simple rectangle as a stand-in for the character.
    ctx.fillStyle = player.isFallen ? '#ef4444' : '#3b82f6';
    ctx.fillRect(-player.width / 2, -player.height / 2, player.width, player.height);

    ctx.restore();
  }

  /**
   * Non-essential helper to visualize that things are wired correctly.
   * Keeps debug drawing separate from the core render() pipeline.
   */
  _drawDebugOverlay(gameState) {
    const { ctx } = this;

    ctx.save();

    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.fillRect(0, 0, this.view.width, this.view.height);

    ctx.fillStyle = '#ffffff';
    ctx.font = '16px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textBaseline = 'top';

    const lines = [
      'Minimal 2D Engine Skeleton',
      `Viewport: ${Math.round(this.view.width)} x ${Math.round(this.view.height)} (CSS px)`,
      `DPR: ${this.view.pixelRatio.toFixed(2)}`,
      `CameraX: ${(gameState.cameraX ?? 0).toFixed(1)}`,
      gameState.world
        ? `Obstacles: ${(gameState.world.obstacles.length - gameState.world.startIndex) | 0}`
        : 'World: none',
      gameState.player
        ? `Player y=${gameState.player.position.y.toFixed(
            1
          )}, angle=${gameState.player.rotationAngle.toFixed(1)}°`
        : 'Player: none',
    ];

    const padding = 12;
    const lineHeight = 20;

    lines.forEach((line, index) => {
      ctx.fillText(line, padding, padding + index * lineHeight);
    });

    ctx.restore();
  }
}

