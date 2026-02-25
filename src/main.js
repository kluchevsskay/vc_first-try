// main.js
// -------
// Entry point that wires together:
//  - DOM (canvas element)
//  - Game (loop + state)
//  - Renderer (drawing)
// It is also responsible for keeping the canvas full-screen & responsive.

import { Game } from './Game.js';
import { Renderer } from './Renderer.js';

/**
 * Resize the canvas to match the current viewport size in CSS pixels,
 * taking devicePixelRatio into account for crisp rendering.
 *
 * We keep window sizing logic outside of the Game/Renderer classes to
 * keep those classes focused on domain concerns only.
 *
 * @param {HTMLCanvasElement} canvas
 */
function resizeCanvasToFullscreen(canvas) {
  const pixelRatio = window.devicePixelRatio || 1;

  // "CSS pixels" (logical pixels) — what you think of as screen pixels in layout.
  const width = window.innerWidth;
  const height = window.innerHeight;

  // Backing store size (device pixels). This keeps rendering crisp on retina.
  canvas.width = Math.floor(width * pixelRatio);
  canvas.height = Math.floor(height * pixelRatio);

  // Layout size (CSS pixels).
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  return { width, height, pixelRatio };
}

function bootstrap() {
  const canvas = document.getElementById('game-canvas');
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('Expected #game-canvas to be a <canvas> element');
  }

  // Initial sizing to full-screen.
  const size = resizeCanvasToFullscreen(canvas);

  // Renderer owns only drawing-related concerns.
  const renderer = new Renderer(canvas);

  // Game owns loop + high-level state, and delegates drawing to Renderer.
  const game = new Game({ canvas, renderer });

  // Inform the engine about the initial size (in CSS pixels).
  game.onResize(size.width, size.height, size.pixelRatio);

  // Keep canvas and engine in sync with window resizes.
  window.addEventListener('resize', () => {
    const nextSize = resizeCanvasToFullscreen(canvas);
    game.onResize(nextSize.width, nextSize.height, nextSize.pixelRatio);
  });

  // Wire keyboard input into the Game.
  const keydownHandler = (event) => game.handleKeyDown(event);
  const keyupHandler = (event) => game.handleKeyUp(event);
  window.addEventListener('keydown', keydownHandler);
  window.addEventListener('keyup', keyupHandler);

  // Start the main loop.
  game.start();

  // Optionally expose for debugging from the browser console and
  // make it easier to tear down input listeners later if needed.
  window.__GAME__ = game;
  window.__GAME_INPUT_HANDLERS__ = { keydownHandler, keyupHandler };
}

// Wait until DOM is ready before querying elements.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}

