// Player.js
// ---------
// Encapsulates player-related physics and state.
// Coordinates: x grows to the right, y grows downward (canvas default).
// The "ground" is represented by a y-coordinate (groundY).

export class Player {
  constructor({
    x = 100,
    y = 0,
    autoRunSpeed = 200, // horizontal run speed in px/s (independent from world scroll)
    physicsConfig = {},
  } = {}) {
    // Default tuned physics configuration. All units are in world pixels and seconds.
    const defaultConfig = {
      // These defaults are chosen to roughly match obstacle height / gap scale.
      jumpHeight: 150, // H: desired apex height above takeoff (px)
      timeToApex: 0.5, // T_up: time from jump start to apex (s)
      lowJumpMultiplier: 1.8, // extra gravity when jump is released early (short hops)
      fallMultiplier: 1.6, // extra gravity while falling (snappier but smoother falls)
      rotationAcceleration: 720, // deg/s^2 while holding jump in air
      maxAngularVelocity: 1080, // clamp spin speed (deg/s)
      // Landing tolerance (in degrees) for trick evaluation.
      perfectLandingAngle: 15,
      goodLandingAngle: 35,
    };

    this.config = { ...defaultConfig, ...physicsConfig };

    // Kinematic state
    this.position = { x, y };
    // velocity.x is horizontal run speed; velocity.y is vertical speed.
    this.velocity = { x: autoRunSpeed, y: 0 };

    // --- Vertical kinematics derived from (H, T_up) ---
    // gravity is positive (downward), vy is negative when going up.
    this.baseGravity =
      (2 * this.config.jumpHeight) / (this.config.timeToApex * this.config.timeToApex);
    this.initialJumpVelocity = this.baseGravity * this.config.timeToApex;

    // Rotation state (for tricks / landing evaluation)
    this.rotationAngle = 0; // degrees
    this.angularVelocity = 0; // deg/s
    this.maxAngularVelocity = this.config.maxAngularVelocity;

    // Contact / state flags
    this.isJumping = false;
    this.isGrounded = true;
    this.isFallen = false; // true after bad landing

    this._landingSuccess = false;

    // Visual size for simple rectangle rendering.
    this.width = 60;
    this.height = 40;

    // Previous position for collision "crossing" tests (landing/ceiling).
    this.prevPosition = { x, y };
  }

  /**
   * Core physics update.
   *
   * @param {number} dt - deltaTime in seconds.
   * @param {{ jumpHeld: boolean, jumpJustPressed: boolean }} input
   */
  update(dt, input) {
    if (this.isFallen) {
      // After a bad landing, we freeze motion to highlight the state.
      return;
    }

    // Cache the previous position before integrating this frame.
    this.prevPosition.x = this.position.x;
    this.prevPosition.y = this.position.y;

    // 1. Horizontal motion: simple auto-run.
    //    We treat forward speed as constant and independent from world scrolling.
    const autoRunSpeed = this.velocity.x;

    // 2. Jump initiation using kinematic initial velocity.
    if (input.jumpJustPressed && this.isGrounded) {
      this.isJumping = true;
      this.isGrounded = false;

      // Initial jump velocity is derived from (H, T_up).
      // vy is negative to move upward in our coordinate system.
      this.velocity.y = -this.initialJumpVelocity;
    }

    // Releasing the jump key stops additional upward acceleration.
    if (!input.jumpHeld) {
      this.isJumping = false;
    }

    // 3. Horizontal integration (separate from vertical).
    this.position.x += autoRunSpeed * dt;

    // 4. Gravity with variable jump height:
    //    We start from baseGravity (derived from jumpHeight & timeToApex),
    //    then scale it depending on whether we're rising/falling and
    //    whether the jump button is held.
    let gravity = this.baseGravity;
    const isRising = this.velocity.y < 0;
    const isFalling = this.velocity.y > 0;

    if (isRising) {
      // Early release: increase gravity so the player reaches a lower apex.
      if (!input.jumpHeld) {
        gravity *= this.config.lowJumpMultiplier;
      }
      // If the button is still held, we keep baseGravity and let the
      // jump reach its designed height.
    } else if (isFalling) {
      // Stronger gravity while falling makes the character feel more
      // responsive and "weighty" on the way down.
      gravity *= this.config.fallMultiplier;
    }

    // Apply vertical acceleration.
    this.velocity.y += gravity * dt;

    // 5. Vertical integration.
    this.position.y += this.velocity.y * dt;

    // 6. In-air rotation using angular kinematics:
    //    angularVelocity   += angularAcceleration * dt
    //    rotationAngle_deg += angularVelocity      * dt
    //
    //    We only accelerate while in the air and the jump button is held.
    let angularAcceleration = 0;
    if (!this.isGrounded && input.jumpHeld) {
      angularAcceleration = this.config.rotationAcceleration;
    }

    this.angularVelocity += angularAcceleration * dt;

    // Clamp angular velocity to keep spins visually readable and stable.
    const sign = Math.sign(this.angularVelocity) || 1;
    this.angularVelocity =
      Math.min(Math.abs(this.angularVelocity), this.maxAngularVelocity) * sign;

    // Integrate rotation after all positional changes.
    this.rotationAngle += this.angularVelocity * dt;

    // Keep angle in a [0, 360) range for easier landing checks.
    this.rotationAngle = this._normalizeAngle(this.rotationAngle);

    // Ground collision is handled by World via AABB resolution.
    // Player stays purely "dynamic": forces -> velocities -> positions.
  }

  /**
   * Evaluate landing quality based on how close our rotation is to upright.
   *
   * We normalize the angle into [0, 360) because rotations are cyclic:
   *   0°, 360°, 720° ... all represent the same physical orientation.
   * By normalizing first and then measuring the smallest distance to 0°,
   * we avoid treating e.g. 359° as "far" when it's actually 1° from upright.
   *
   * Returns a small result object so the Game/UI can react (e.g. scoring):
   *   { result: 'perfect' | 'good' | 'fail', angleDifference: number }
   */
  evaluateLanding() {
    const angle = this._normalizeAngle(this.rotationAngle);
    // Distance to nearest upright orientation (0° or 360°).
    const angleDifference = Math.min(Math.abs(angle), Math.abs(360 - angle));

    const { perfectLandingAngle, goodLandingAngle } = this.config;

    // PERFECT: very close to upright.
    if (angleDifference < perfectLandingAngle) {
      this._landingSuccess = true;
      this.rotationAngle = 0;
      this.angularVelocity = 0;
      return { result: 'perfect', angleDifference };
    }

    // GOOD: within a forgiving window; we gradually blend back to upright.
    if (angleDifference < goodLandingAngle) {
      const t = angleDifference / goodLandingAngle; // 0..1
      // Simple linear interpolation back toward 0°. For a smoother feel
      // you could replace this with an easing curve later.
      this.rotationAngle = angle * (1 - (1 - t));
      this.angularVelocity = 0;
      return { result: 'good', angleDifference };
    }

    // FAIL: clearly not upright -> fall state.
    this.isFallen = true;
    this.angularVelocity = 0;
    return { result: 'fail', angleDifference };
  }

  _normalizeAngle(angleDeg) {
    let a = angleDeg % 360;
    if (a < 0) a += 360;
    return a;
  }

  /**
   * Axis-aligned bounding box in world space (CSS pixels).
   * Player position is the rectangle center.
   */
  getAabb() {
    const halfW = this.width / 2;
    const halfH = this.height / 2;
    return {
      left: this.position.x - halfW,
      right: this.position.x + halfW,
      top: this.position.y - halfH,
      bottom: this.position.y + halfH,
    };
  }

  getPrevAabb() {
    const halfW = this.width / 2;
    const halfH = this.height / 2;
    return {
      left: this.prevPosition.x - halfW,
      right: this.prevPosition.x + halfW,
      top: this.prevPosition.y - halfH,
      bottom: this.prevPosition.y + halfH,
    };
  }
}

