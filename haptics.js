/**
 * Feather-Light Detent Haptic Engine
 * Produces discrete picker-wheel ticks matched to tilt speed:
 * - Slow tilt: distinct, crisp micro-steps
 * - Fast tilt: faster cadence with rate-limiting so pulses stay sharp
 * - Android: subtle 3-6ms navigator.vibrate pulses (gyro + touch)
 * - iOS 17.4+: native Taptic Engine click via <input type="checkbox" switch> during touch drag
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class HapticDetentEngine {
  constructor({ steps = 26, enabled = true } = {}) {
    this.steps = clamp(Math.round(steps), 10, 48);
    this.enabled = Boolean(enabled);
    this.hasVibrate =
      typeof navigator !== "undefined" && typeof navigator.vibrate === "function";

    this.unlocked = false;
    this.lastNotch = null;
    this.lastTickTime = 0;

    this._switchInput = null;
    this._switchLabel = null;
  }

  /**
   * Unlocks Android vibration on first user gesture and prepares the iOS switch fallback.
   */
  unlock() {
    this.unlocked = true;
    if (!this.hasVibrate && !this._switchLabel && typeof document !== "undefined") {
      this._initIosSwitch();
    }
  }

  _initIosSwitch() {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("switch", "");
    input.id = "haptic-switch-proxy";
    input.tabIndex = -1;
    input.setAttribute("aria-hidden", "true");
    input.style.cssText =
      "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.001;clip-path:inset(50%);pointer-events:none;";

    const label = document.createElement("label");
    label.htmlFor = input.id;
    label.setAttribute("aria-hidden", "true");
    label.style.cssText = input.style.cssText;

    document.body.appendChild(input);
    document.body.appendChild(label);
    this._switchInput = input;
    this._switchLabel = label;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  setSteps(steps) {
    this.steps = clamp(Math.round(steps), 10, 48);
    this.lastNotch = null;
  }

  reset(progress = 0) {
    this.lastNotch = Math.round(clamp(progress, 0, 1) * this.steps);
  }

  /**
   * Evaluates current progress and velocity; triggers a light tick when crossing a detent notch.
   */
  update(progress, velocity = 0, { isUserGesture = false } = {}) {
    if (!this.enabled || Number.isNaN(progress)) return;

    // Android uses spring-driven ticks; iOS requires synchronous touch gesture ticks
    if (this.hasVibrate && isUserGesture) return;
    if (!this.hasVibrate && !isUserGesture) return;

    const pos = clamp(progress, 0, 1) * this.steps;
    if (this.lastNotch === null) {
      this.lastNotch = Math.round(pos);
      return;
    }

    // Hysteresis deadband prevents chatter from tiny hand tremors at a boundary
    if (Math.abs(pos - this.lastNotch) < 0.68) return;

    const now = performance.now();
    // Rate-limit to ~27 ticks/sec max so fast tilts stay crisp instead of buzzing
    if (now - this.lastTickTime < 36) return;

    const nextNotch = Math.round(pos);
    if (nextNotch === this.lastNotch) return;

    this.lastNotch = nextNotch;
    this.lastTickTime = now;

    const isEndpoint = nextNotch === 0 || nextNotch === this.steps;
    this._triggerPulse(velocity, isEndpoint);
  }

  /**
   * Fires a single crisp confirmation tap on discrete button/recenter taps.
   */
  tap() {
    if (!this.enabled) return;
    this.unlock();
    if (this.hasVibrate) {
      if (this.unlocked) navigator.vibrate(8);
      return;
    }
    if (this._switchLabel) {
      this._switchLabel.click();
    }
  }

  _triggerPulse(velocity, isEndpoint) {
    if (this.hasVibrate) {
      if (!this.unlocked) return;
      if (isEndpoint) {
        navigator.vibrate(12);
      } else {
        const speed = Math.min(Math.abs(velocity), 3.0);
        const ms = Math.round(6 + (speed / 3.0) * 4); // 6ms..10ms light crisp tap
        navigator.vibrate(ms);
      }
      return;
    }

    if (this._switchLabel) {
      this._switchLabel.click();
    }
  }
}
