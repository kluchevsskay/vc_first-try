// Obstacle.js
// ----------
// A lightweight AABB obstacle used for terrain and collision.
//
// Design choice:
// - Keep this as a tiny data object (no canvas/context references).
// - World owns lifecycle (generation + culling) and collision queries.

export class Obstacle {
  /**
   * @param {Object} o
   * @param {number} o.x - Left in world space (CSS px)
   * @param {number} o.y - Top in world space (CSS px)
   * @param {number} o.width
   * @param {number} o.height
   * @param {string} [o.kind] - e.g. 'terrain'
   */
  constructor({ x, y, width, height, kind = 'terrain' }) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.kind = kind;
  }

  get left() {
    return this.x;
  }
  get right() {
    return this.x + this.width;
  }
  get top() {
    return this.y;
  }
  get bottom() {
    return this.y + this.height;
  }
}

