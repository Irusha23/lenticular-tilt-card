import { SnapDissolveRenderer } from "./snap-renderer.js";
import { HapticDetentEngine } from "./haptics.js";

const card = document.getElementById("card");
const webglCanvas = document.getElementById("webgl-canvas");
const particleCanvas = document.getElementById("particle-canvas");
const img1 = document.getElementById("img1");
const img2 = document.getElementById("img2");
const enableBtn = document.getElementById("enableBtn");
const fullscreenBtn = document.getElementById("fullscreenBtn");
const hintEl = document.getElementById("hint");
const studioDrawer = document.getElementById("studio-drawer");
const studioToggle = document.getElementById("studioToggle");
const studioBody = document.getElementById("studioBody");

const renderer = new SnapDissolveRenderer({
  cardEl: card,
  webglCanvas,
  particleCanvas,
  img1El: img1,
  img2El: img2,
});

const haptics = new HapticDetentEngine({ steps: 26, enabled: true });

// Ensure WebGL textures bind when initial images finish loading
renderer.setImages(img1, img2);

// --- Configuration & State ---
const config = {
  tiltRange: 20, // degrees for full 0 -> 1 transition
  smoothness: 0.65, // 0.2 (snappy) -> 1.0 (silky)
};

const state = {
  progress: 0,
  targetProgress: 0,
  progressVel: 0,
  tiltX: 0,
  targetTiltX: 0,
  tiltXVel: 0,
  tiltY: 0,
  targetTiltY: 0,
  tiltYVel: 0,

  gyroActive: false,
  gyroListening: false,
  needsCalibration: true,
  gamma0: 0,
  beta0: 42,
  lastRawGamma: 0,
  lastRawBeta: 42,

  manualDragging: false,
  manualOverrideUntil: 0,
  scrubberLocked: false,
  hasInteracted: false,
  hintTimer: null,
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Frame-rate-independent damped spring step
function stepSpring(value, velocity, target, stiffness, damping, dt) {
  const force = (target - value) * stiffness;
  const nextVel = (velocity + force * dt) * Math.exp(-damping * dt);
  const nextVal = value + nextVel * dt;
  return [nextVal, nextVel];
}

function markInteracted() {
  if (state.hasInteracted) return;
  state.hasInteracted = true;
  clearTimeout(state.hintTimer);
  state.hintTimer = setTimeout(() => {
    hintEl.classList.add("is-faded");
  }, 2400);
}

// --- 3D Card & Ambient Backdrop Loop ---
function isFullBleed() {
  return !(window.innerWidth >= 769 && window.innerWidth > window.innerHeight);
}

let lastTime = performance.now();
const startTime = lastTime;

function tick(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  const elapsed = (now - startTime) / 1000;

  // Map smoothness slider (0.2..1.0) to natural spring stiffness/damping
  const stiffness = 120 - config.smoothness * 65; // ~55..107
  const damping = 18 - config.smoothness * 5.5;   // ~12.5..16.9

  [state.progress, state.progressVel] = stepSpring(
    state.progress,
    state.progressVel,
    state.targetProgress,
    stiffness,
    damping,
    dt
  );
  state.progress = clamp(state.progress, 0, 1);

  [state.tiltX, state.tiltXVel] = stepSpring(
    state.tiltX,
    state.tiltXVel,
    state.targetTiltX,
    stiffness * 1.1,
    damping,
    dt
  );
  [state.tiltY, state.tiltYVel] = stepSpring(
    state.tiltY,
    state.tiltYVel,
    state.targetTiltY,
    stiffness * 1.1,
    damping,
    dt
  );

  // Subtle 3D tilt around center only on framed landscape desktop; full-bleed stays flush
  if (isFullBleed()) {
    card.style.transform = "none";
  } else {
    const rotY = state.tiltY * 11;
    const rotX = -state.tiltX * 8;
    card.style.transform = `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
  }

  // Update subtle ambient lighting CSS variables
  document.documentElement.style.setProperty("--progress", state.progress.toFixed(3));
  document.documentElement.style.setProperty(
    "--ember-glow",
    Math.sin(state.progress * Math.PI).toFixed(3)
  );
  document.documentElement.style.setProperty("--glow-x", `${50 + state.tiltY * 18}%`);
  document.documentElement.style.setProperty("--glow-y", `${24 + state.tiltX * 14}%`);

  renderer.render({
    progress: state.progress,
    velocity: state.progressVel,
    tiltX: state.tiltX,
    tiltY: state.tiltY,
    time: elapsed,
    dt,
  });

  if (!state.scrubberLocked) {
    haptics.update(state.progress, state.progressVel, { isUserGesture: false });
  }

  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);

// --- Calibrated 2-Axis Gyroscope ---
function getOrientedAxes(event) {
  const angle =
    (screen.orientation && typeof screen.orientation.angle === "number"
      ? screen.orientation.angle
      : typeof window.orientation === "number"
      ? window.orientation
      : 0) % 360;

  const g = event.gamma ?? 0;
  const b = event.beta ?? 42;

  if (angle === 90) return { roll: b, pitch: -g };
  if (angle === -90 || angle === 270) return { roll: -b, pitch: g };
  if (angle === 180) return { roll: -g, pitch: -b };
  return { roll: g, pitch: b };
}

function recenterGyro() {
  state.gamma0 = clamp(state.lastRawGamma, -25, 25);
  state.beta0 = clamp(state.lastRawBeta, 10, 75);
  state.needsCalibration = false;
  if (hintEl) {
    hintEl.textContent = "Recentered";
    hintEl.classList.remove("is-faded");
    clearTimeout(state.hintTimer);
    state.hintTimer = setTimeout(() => {
      hintEl.classList.add("is-faded");
    }, 1100);
  }
}

function handleOrientation(event) {
  if (event.gamma === null && event.beta === null) return;
  if (state.scrubberLocked) return;

  const { roll, pitch } = getOrientedAxes(event);
  state.lastRawGamma = roll;
  state.lastRawBeta = pitch;

  if (!state.gyroActive) {
    state.gyroActive = true;
    enableBtn.classList.add("is-hidden");
    hintEl.textContent = "Tilt phone left & right · Double-tap to recenter";
  }

  if (state.needsCalibration) {
    state.gamma0 = clamp(roll, -25, 25);
    state.beta0 = clamp(pitch, 10, 75);
    state.needsCalibration = false;
  }

  // Respect temporary touch-drag override until timeout expires
  const now = performance.now();
  if (state.manualDragging || now < state.manualOverrideUntil) {
    return;
  }

  const deltaRoll = roll - state.gamma0;
  const deltaPitch = pitch - state.beta0;

  // Map [-tiltRange, +tiltRange] through smooth S-curve so endpoints lock cleanly
  const rawNorm = (deltaRoll + config.tiltRange) / (2 * config.tiltRange);
  state.targetProgress = smoothstep(0.03, 0.97, clamp(rawNorm, 0, 1));

  state.targetTiltY = clamp(deltaRoll / config.tiltRange, -1, 1);
  state.targetTiltX = clamp(deltaPitch / 26, -1, 1);

  if (Math.abs(deltaRoll) > 4) {
    markInteracted();
  }
}

function attachGyroListener() {
  if (state.gyroListening) return;
  state.gyroListening = true;
  window.addEventListener("deviceorientation", handleOrientation, true);
}

async function requestGyroPermission() {
  if (typeof DeviceOrientationEvent === "undefined") {
    hintEl.textContent = "Drag across the card to reveal the transition";
    enableBtn.classList.add("is-hidden");
    return;
  }

  if (typeof DeviceOrientationEvent.requestPermission === "function") {
    try {
      const response = await DeviceOrientationEvent.requestPermission();
      if (response === "granted") {
        state.needsCalibration = true;
        attachGyroListener();
        enableBtn.classList.add("is-hidden");
        hintEl.textContent = "Tilt phone left & right · Double-tap to recenter";
      } else {
        hintEl.textContent = "Motion permission declined · Drag card to tilt";
        enableBtn.classList.add("is-hidden");
      }
    } catch {
      hintEl.textContent = "HTTPS required for tilt sensor · Drag card instead";
      enableBtn.classList.add("is-hidden");
    }
  } else {
    state.needsCalibration = true;
    attachGyroListener();
    enableBtn.classList.add("is-hidden");
  }
}

function setupGyroPrompt() {
  const isTouchDevice =
    navigator.maxTouchPoints > 0 || "ontouchstart" in window;
  const hasOrientation = typeof DeviceOrientationEvent !== "undefined";
  const needsExplicitPrompt =
    hasOrientation &&
    typeof DeviceOrientationEvent.requestPermission === "function";

  if (!hasOrientation || !isTouchDevice) {
    // Desktop: hide mobile permission pill, enable immediate pointer tilt
    enableBtn.classList.add("is-hidden");
    hintEl.textContent = "Move pointer or drag across the card";
    return;
  }

  if (needsExplicitPrompt) {
    // iOS 13+: requires user gesture to grant motion permission
    enableBtn.classList.remove("is-hidden");
    hintEl.textContent = "Tap Enable Tilt or drag card";
  } else {
    // Android / standard browsers: auto-bind immediately
    attachGyroListener();
    enableBtn.classList.add("is-hidden");
    hintEl.textContent = "Tilt phone left & right · Drag to preview";
  }
}

enableBtn.addEventListener("click", () => {
  haptics.tap();
  requestGyroPermission();
});
window.addEventListener("touchstart", () => haptics.unlock(), { once: true, passive: true });
setupGyroPrompt();

// Fullscreen toggle (Android Chrome & desktop browsers supporting Fullscreen API)
if (fullscreenBtn && document.fullscreenEnabled) {
  let fullscreenFadeTimer = null;
  const scheduleFullscreenFade = () => {
    clearTimeout(fullscreenFadeTimer);
    fullscreenBtn.classList.remove("is-faded");
    fullscreenFadeTimer = setTimeout(() => {
      fullscreenBtn.classList.add("is-faded");
    }, 3000);
  };

  fullscreenBtn.classList.remove("is-hidden");
  scheduleFullscreenFade();

  const syncFullscreenLabel = () => {
    fullscreenBtn.textContent = document.fullscreenElement ? "Exit" : "Fullscreen";
    scheduleFullscreenFade();
  };
  fullscreenBtn.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore user/browser gesture denials
    }
  });
  document.addEventListener("fullscreenchange", syncFullscreenLabel);
}

// --- Pointer & Touch Drag (Temporary Override on Gyro Phones) ---
function updateFromPointer(clientX, clientY, isTouchGesture = false) {
  if (state.scrubberLocked) return;
  const rect = card.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
  const ny = clamp((clientY - rect.top) / rect.height, 0, 1);

  state.targetProgress = smoothstep(0.05, 0.95, nx);
  state.targetTiltY = (nx - 0.5) * 2;
  state.targetTiltX = (ny - 0.5) * 2;
  markInteracted();

  if (isTouchGesture) {
    haptics.update(state.targetProgress, state.progressVel, { isUserGesture: true });
  }
}

let lastTapTime = 0;

card.addEventListener("pointerdown", (e) => {
  haptics.unlock();
  if (e.target === enableBtn) return;

  // Double-tap recenter when gyro is active
  const now = performance.now();
  if (now - lastTapTime < 300 && state.gyroActive) {
    haptics.tap();
    recenterGyro();
    lastTapTime = 0;
    return;
  }
  lastTapTime = now;

  if (e.pointerType === "touch") {
    state.manualDragging = true;
    state.manualOverrideUntil = now + 1200;
  }
  state.scrubberLocked = false;
  updateFromPointer(e.clientX, e.clientY, e.pointerType === "touch");
});

card.addEventListener("pointermove", (e) => {
  if (state.scrubberLocked) return;
  if (e.pointerType === "mouse") {
    if (!state.gyroActive) {
      updateFromPointer(e.clientX, e.clientY);
    }
  } else if (state.manualDragging) {
    state.manualOverrideUntil = performance.now() + 1200;
    updateFromPointer(e.clientX, e.clientY, true);
  }
});

function endPointerDrag(e) {
  if (e.pointerType === "touch") {
    state.manualDragging = false;
    state.manualOverrideUntil = performance.now() + 1200;
  }
}

card.addEventListener("pointerup", endPointerDrag);
card.addEventListener("pointercancel", endPointerDrag);

// Return card smoothly to rest on desktop mouseleave
card.addEventListener("pointerleave", (e) => {
  if (e.pointerType === "mouse" && !state.gyroActive && !state.scrubberLocked) {
    state.targetTiltX = 0;
    state.targetTiltY = 0;
  }
});

// --- Creator Studio Mode (?edit=1) ---
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get("edit") === "1" && studioDrawer) {
  studioDrawer.classList.remove("is-hidden");

  studioToggle?.addEventListener("click", () => {
    const collapsed = studioDrawer.classList.toggle("is-collapsed");
    studioToggle.setAttribute("aria-expanded", String(!collapsed));
  });

  const upload1 = document.getElementById("upload1");
  const upload2 = document.getElementById("upload2");
  const swapBtn = document.getElementById("swapBtn");
  const angleSlider = document.getElementById("angleSlider");
  const angleVal = document.getElementById("angleVal");
  const emberSlider = document.getElementById("emberSlider");
  const emberVal = document.getElementById("emberVal");
  const shardSlider = document.getElementById("shardSlider");
  const shardVal = document.getElementById("shardVal");
  const smoothSlider = document.getElementById("smoothSlider");
  const smoothVal = document.getElementById("smoothVal");
  const hapticStepsSlider = document.getElementById("hapticStepsSlider");
  const hapticStepsVal = document.getElementById("hapticStepsVal");
  const hapticToggle = document.getElementById("hapticToggle");
  const hapticToggleVal = document.getElementById("hapticToggleVal");
  const scrubSlider = document.getElementById("scrubSlider");
  const scrubVal = document.getElementById("scrubVal");
  const resumeLiveBtn = document.getElementById("resumeLiveBtn");

  let objUrl1 = null;
  let objUrl2 = null;

  upload1?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (objUrl1) URL.revokeObjectURL(objUrl1);
    objUrl1 = URL.createObjectURL(file);
    img1.src = objUrl1;
    renderer.setImages(img1, img2);
  });

  upload2?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (objUrl2) URL.revokeObjectURL(objUrl2);
    objUrl2 = URL.createObjectURL(file);
    img2.src = objUrl2;
    renderer.setImages(img1, img2);
  });

  swapBtn?.addEventListener("click", () => {
    const src1 = img1.src;
    img1.src = img2.src;
    img2.src = src1;
    renderer.setImages(img1, img2);
  });

  angleSlider?.addEventListener("input", (e) => {
    config.tiltRange = Number(e.target.value);
    if (angleVal) angleVal.textContent = `${config.tiltRange}°`;
  });

  emberSlider?.addEventListener("input", (e) => {
    const v = Number(e.target.value);
    renderer.setParams({ emberIntensity: v });
    if (emberVal) emberVal.textContent = v.toFixed(2);
  });

  shardSlider?.addEventListener("input", (e) => {
    const v = Number(e.target.value);
    renderer.setParams({ shardScale: v });
    if (shardVal) shardVal.textContent = v.toFixed(2);
  });

  smoothSlider?.addEventListener("input", (e) => {
    config.smoothness = Number(e.target.value);
    if (smoothVal) smoothVal.textContent = config.smoothness.toFixed(2);
  });

  hapticStepsSlider?.addEventListener("input", (e) => {
    const steps = Number(e.target.value);
    haptics.setSteps(steps);
    if (hapticStepsVal) hapticStepsVal.textContent = String(steps);
  });

  hapticToggle?.addEventListener("change", (e) => {
    haptics.unlock();
    haptics.setEnabled(e.target.checked);
    if (hapticToggleVal) hapticToggleVal.textContent = e.target.checked ? "On" : "Off";
  });

  scrubSlider?.addEventListener("input", (e) => {
    const pct = Number(e.target.value);
    state.scrubberLocked = true;
    state.targetProgress = pct / 100;
    state.targetTiltY = (state.targetProgress - 0.5) * 1.4;
    if (scrubVal) scrubVal.textContent = `${pct}%`;
    resumeLiveBtn?.classList.remove("is-hidden");
  });

  resumeLiveBtn?.addEventListener("click", () => {
    state.scrubberLocked = false;
    resumeLiveBtn.classList.add("is-hidden");
  });
}

// Expose deterministic inspection hook for testing & verification
window.__lenticular = {
  setProgress(p, instant = false) {
    const clamped = clamp(p, 0, 1);
    state.scrubberLocked = true;
    state.targetProgress = clamped;
    state.targetTiltY = (clamped - 0.5) * 1.2;
    if (instant) {
      state.progress = clamped;
      state.progressVel = 0;
      state.tiltY = state.targetTiltY;
      state.tiltYVel = 0;
    }
  },
  resumeLive() {
    state.scrubberLocked = false;
  },
  recenter: recenterGyro,
  getState() {
    return {
      mode: renderer.mode,
      progress: Number(state.progress.toFixed(4)),
      targetProgress: Number(state.targetProgress.toFixed(4)),
      gyroActive: state.gyroActive,
      tiltRange: config.tiltRange,
      hapticsEnabled: haptics.enabled,
      hapticSteps: haptics.steps,
    };
  },
};
