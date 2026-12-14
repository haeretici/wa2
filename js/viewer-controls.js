// Shared camera controls for the Wild Arms 2 web viewers: Orbit/Pan modes,
// screen-space panning (Shift or Pan mode), WASD/QE fly-pan with Shift boost,
// Look Around pivot mode, T/F snaps, R reset, and the clickable orientation
// gizmo. Both map and models use this same control set.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const GIZMO_AXES = [
  { dir: new THREE.Vector3(1, 0, 0), color: "#ff4d67", label: "X" },
  { dir: new THREE.Vector3(0, 1, 0), color: "#7dff57", label: "Y" },
  { dir: new THREE.Vector3(0, 0, 1), color: "#4d94ff", label: "Z" },
];

const TEXT_INPUT_TYPES = new Set([
  "text", "search", "email", "url", "password", "number", "tel",
]);

// Checkboxes, ranges, and buttons keep focus after a click, so treating every
// INPUT as a text field would swallow WASD/QE until the canvas is clicked.
export function isTypingTarget(target) {
  if (!target) return false;
  if (target.isContentEditable || target.tagName === "TEXTAREA") return true;
  if (target.tagName === "SELECT") return true;
  return target.tagName === "INPUT" && TEXT_INPUT_TYPES.has(target.type);
}

export function createViewerControls({
  camera,
  canvas,
  viewport,
  gizmoCanvas,
  orbitButton,
  panButton,
  topButton,
  frontButton,
  fitButton,
  onReset,
  onViewStart,
  minPolarAngle,
  maxPolarAngle,
  minDistance,
  maxDistance,
  zoomSpeed,
}) {
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.screenSpacePanning = true;
  controls.enablePan = true;
  if (zoomSpeed !== undefined) controls.zoomSpeed = zoomSpeed;
  if (minDistance !== undefined) controls.minDistance = minDistance;
  if (maxDistance !== undefined) controls.maxDistance = maxDistance;
  if (minPolarAngle !== undefined) controls.minPolarAngle = minPolarAngle;
  if (maxPolarAngle !== undefined) controls.maxPolarAngle = maxPolarAngle;
  // Left stays ROTATE. OrbitControls swaps the button when Shift, Ctrl, or
  // Meta is held, so assigning PAN while Shift is down orbits instead.
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.PAN,
    RIGHT: THREE.MOUSE.PAN,
  };

  const gizmo = {
    ctx: gizmoCanvas.getContext("2d"),
    css: 112,
    hits: [],
  };

  const state = {
    navMode: "orbit",
    snap: null,
    heldKeys: new Set(),
    look: false,
  };

  controls.addEventListener("start", () => {
    state.snap = null;
    if (onViewStart) onViewStart();
  });

  function setNavMode(mode) {
    state.navMode = mode;
    controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    if (orbitButton) orbitButton.classList.toggle("active", mode === "orbit");
    if (panButton) panButton.classList.toggle("active", mode === "pan");
    if (viewport) viewport.classList.toggle("mode-pan", mode === "pan");
  }
  setNavMode("orbit");

  const _lookForward = new THREE.Vector3();

  function cameraForward(out) {
    return out.set(0, 0, -1).applyQuaternion(camera.quaternion);
  }

  // OrbitControls always turns the camera to face controls.target, so pivot at
  // the camera means keeping the target on the current view axis: lookAt()
  // then reproduces the orientation the drag handler set, and wheel zoom still
  // has a point to dolly toward.
  function setLookMode(on) {
    if (state.look === on) return;
    state.look = on;
    controls.enableRotate = !on;
    state.snap = null;
    if (on) {
      const dist = Math.max(0.5, camera.position.distanceTo(controls.target));
      camera.updateMatrixWorld();
      controls.target
        .copy(camera.position)
        .addScaledVector(cameraForward(_lookForward), dist);
    }
  }

  const _panRight = new THREE.Vector3();
  const _panUp = new THREE.Vector3();
  const _panForward = new THREE.Vector3();
  const _panOffset = new THREE.Vector3();

  // dx is screen-right, dy is screen-up, dz is into the screen. The camera
  // basis columns are unit length, so a world unit means the same distance in
  // every direction. Moving both the camera and the target keeps the framing
  // angle and the orbit distance intact.
  function panCamera(dx, dy, dz = 0) {
    camera.updateMatrix();
    const te = camera.matrix.elements;
    _panRight.set(te[0], te[1], te[2]).multiplyScalar(dx);
    _panUp.set(te[4], te[5], te[6]).multiplyScalar(dy);
    // Column 3 is the camera's local +Z, which points out of the screen.
    _panForward.set(te[8], te[9], te[10]).multiplyScalar(-dz);
    _panOffset.copy(_panRight).add(_panUp).add(_panForward);
    camera.position.add(_panOffset);
    controls.target.add(_panOffset);
  }

  // deltaX / deltaY are pixels, right and down positive, matching OrbitControls.
  // panCamera's +x is screen-right, so a rightward drag passes a negative dx
  // and the model follows the cursor.
  function panByPixels(deltaX, deltaY) {
    const height = canvas.clientHeight || 1;
    const offset = Math.max(camera.position.distanceTo(controls.target), 0.5);
    const distance = offset * Math.tan((camera.fov * 0.5) * Math.PI / 180);
    const scale = (2 * distance / height) * controls.panSpeed;
    panCamera(-deltaX * scale, deltaY * scale);
  }

  const screenPan = {
    active: false,
    pointerId: -1,
    x: 0,
    y: 0,
  };

  function shiftHeld(e) {
    if (e.shiftKey) return true;
    if (typeof e.getModifierState === "function" &&
        e.getModifierState("Shift")) return true;
    return state.heldKeys.has("ShiftLeft") || state.heldKeys.has("ShiftRight");
  }

  function shouldScreenPan(e) {
    if (!controls.enablePan) return false;
    // Button 0 pans in Pan mode or with Shift. Buttons 1 and 2 already pan,
    // but Shift would make OrbitControls rotate them, so those drags are taken
    // over too while Shift is down.
    if (e.button === 0) return state.navMode === "pan" || shiftHeld(e);
    if (e.button === 1 || e.button === 2) return shiftHeld(e);
    return false;
  }

  function beginScreenPan(e) {
    screenPan.active = true;
    screenPan.pointerId = e.pointerId;
    screenPan.x = e.clientX;
    screenPan.y = e.clientY;
    state.snap = null;
    if (onViewStart) onViewStart();
    viewport.classList.add("dragging-pan");
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events have no pointer to capture. Window move/up still pans.
    }
  }

  function moveScreenPan(e) {
    if (!screenPan.active || e.pointerId !== screenPan.pointerId) return;
    const dx = e.clientX - screenPan.x;
    const dy = e.clientY - screenPan.y;
    screenPan.x = e.clientX;
    screenPan.y = e.clientY;
    if (dx || dy) panByPixels(dx, dy);
  }

  function endScreenPan(e) {
    if (!screenPan.active) return;
    if (e && e.pointerId !== screenPan.pointerId) return;
    screenPan.active = false;
    viewport.classList.remove("dragging-pan");
    if (e && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
  }

  const LOOK_MAX_PITCH = Math.PI / 2 - 0.02;
  const _lookEuler = new THREE.Euler(0, 0, 0, "YXZ");

  const lookDrag = {
    active: false,
    pointerId: -1,
    x: 0,
    y: 0,
  };

  function lookByPixels(dx, dy) {
    const height = canvas.clientHeight || 1;
    const turn = (Math.PI * 2) / height;
    _lookEuler.setFromQuaternion(camera.quaternion, "YXZ");
    _lookEuler.y -= dx * turn;
    _lookEuler.x = THREE.MathUtils.clamp(
      _lookEuler.x - dy * turn, -LOOK_MAX_PITCH, LOOK_MAX_PITCH);
    _lookEuler.z = 0;
    camera.quaternion.setFromEuler(_lookEuler);
    const dist = Math.max(0.5, camera.position.distanceTo(controls.target));
    camera.updateMatrixWorld();
    controls.target
      .copy(camera.position)
      .addScaledVector(cameraForward(_lookForward), dist);
    state.snap = null;
  }

  function shouldLook(e) {
    // Pan mode and Shift keep their screen-pan drag even while Look is on.
    return state.look && state.navMode === "orbit" &&
      e.button === 0 && !shiftHeld(e);
  }

  function beginLook(e) {
    lookDrag.active = true;
    lookDrag.pointerId = e.pointerId;
    lookDrag.x = e.clientX;
    lookDrag.y = e.clientY;
    state.snap = null;
    if (onViewStart) onViewStart();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events have no pointer to capture. Window move/up still look.
    }
  }

  function moveLook(e) {
    if (!lookDrag.active || e.pointerId !== lookDrag.pointerId) return;
    const dx = e.clientX - lookDrag.x;
    const dy = e.clientY - lookDrag.y;
    lookDrag.x = e.clientX;
    lookDrag.y = e.clientY;
    if (dx || dy) lookByPixels(dx, dy);
  }

  function endLook(e) {
    if (!lookDrag.active) return;
    if (e && e.pointerId !== lookDrag.pointerId) return;
    lookDrag.active = false;
    if (e && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
  }

  function beginSnap(dir) {
    const dist = Math.max(0.5, camera.position.distanceTo(controls.target));
    const d = dir.clone().normalize();
    // OrbitControls keeps camera.up as +Y, so a pure top or bottom view is
    // parallel to that axis and the orbit angle flips. A few degrees of +Z
    // keeps the snap looking straight down without that flip.
    if (Math.abs(d.y) > 0.98) {
      d.set(0, Math.sign(d.y) || 1, 0.045 * (d.y >= 0 ? 1 : -1)).normalize();
    }
    state.snap = null;
    if (onViewStart) onViewStart();
    state.snap = {
      from: camera.position.clone(),
      to: controls.target.clone().addScaledVector(d, dist),
      t: 0,
    };
  }

  function cancelSnap() {
    state.snap = null;
  }

  function applySnap(dt) {
    if (!state.snap) return;
    state.snap.t += dt / 0.42;
    const k = Math.min(1, state.snap.t);
    const s = k * k * (3 - 2 * k);
    camera.position.lerpVectors(state.snap.from, state.snap.to, s);
    if (k >= 1) state.snap = null;
  }

  function applyHeldPan(dt) {
    let x = 0;
    let y = 0;
    let z = 0;
    if (state.heldKeys.has("KeyA")) x -= 1;
    if (state.heldKeys.has("KeyD")) x += 1;
    if (state.heldKeys.has("KeyW")) y += 1;
    if (state.heldKeys.has("KeyS")) y -= 1;
    if (state.heldKeys.has("KeyE")) z += 1;
    if (state.heldKeys.has("KeyQ")) z -= 1;
    if (!x && !y && !z) return;
    state.snap = null;
    const boost =
      state.heldKeys.has("ShiftLeft") || state.heldKeys.has("ShiftRight")
        ? 2.6
        : 1;
    const dist = Math.max(0.5, camera.position.distanceTo(controls.target));
    const step = dist * dt * 0.85 * boost;
    panCamera(x * step, y * step, z * step);
  }

  function sizeGizmo() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    gizmoCanvas.width = Math.round(gizmo.css * dpr);
    gizmoCanvas.height = Math.round(gizmo.css * dpr);
    gizmo.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawOrientationGizmo() {
    const ctx = gizmo.ctx;
    const s = gizmo.css;
    const center = s / 2;
    const arm = s * 0.32;
    ctx.clearRect(0, 0, s, s);

    ctx.beginPath();
    ctx.arc(center, center, s * 0.46, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(15, 17, 23, 0.78)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.stroke();

    const inv = camera.quaternion.clone().invert();
    const viewDir = camera.position.clone().sub(controls.target);
    if (viewDir.lengthSq() < 1e-8) viewDir.set(0, 0, 1);
    viewDir.normalize();

    const ends = [];
    for (const axis of GIZMO_AXES) {
      for (const sign of [1, -1]) {
        const world = axis.dir.clone().multiplyScalar(sign);
        const camSpace = world.clone().applyQuaternion(inv);
        ends.push({
          sign,
          axis,
          world,
          x: center + camSpace.x * arm,
          y: center - camSpace.y * arm,
          z: camSpace.z,
          aligned: world.dot(viewDir),
        });
      }
    }
    // Camera looks down -Z, so a larger camera-space Z is closer to the viewer.
    ends.sort((a, b) => a.z - b.z);

    gizmo.hits = [];
    for (const end of ends) {
      const near = end.z > 0;
      if (end.sign > 0) {
        ctx.beginPath();
        ctx.moveTo(center, center);
        ctx.lineTo(end.x, end.y);
        ctx.strokeStyle = end.axis.color;
        ctx.globalAlpha = near ? 0.95 : 0.35;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const radius = end.sign > 0 ? (near ? 11 : 8) : (near ? 7 : 5);
      ctx.beginPath();
      ctx.arc(end.x, end.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = end.axis.color;
      ctx.globalAlpha = end.sign > 0 ? 1 : 0.38;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = end.aligned > 0.85 ? 2.5 : 1;
      ctx.strokeStyle = end.aligned > 0.92 ? "#ffffff" : "rgba(0,0,0,0.45)";
      ctx.stroke();
      if (end.sign > 0) {
        ctx.fillStyle = "#14200f";
        ctx.font = "bold 12px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(end.axis.label, end.x, end.y + 0.5);
      }
      gizmo.hits.push({
        x: end.x,
        y: end.y,
        r: radius + 4,
        dir: end.world,
      });
    }
  }

  window.addEventListener("keydown", (e) => {
    if (isTypingTarget(e.target)) return;
    if (
      e.code === "KeyW" || e.code === "KeyA" ||
      e.code === "KeyS" || e.code === "KeyD" ||
      e.code === "KeyQ" || e.code === "KeyE" ||
      e.code === "ShiftLeft" || e.code === "ShiftRight"
    ) {
      state.heldKeys.add(e.code);
      if (e.code.startsWith("Key")) e.preventDefault();
    }
    if (e.repeat) return;
    if (e.code === "KeyT") {
      beginSnap(new THREE.Vector3(0, 1, 0));
    } else if (e.code === "KeyF") {
      beginSnap(new THREE.Vector3(0, 0, 1));
    } else if (e.code === "KeyR") {
      cancelSnap();
      if (onReset) onReset();
    }
  });

  window.addEventListener("keyup", (e) => {
    state.heldKeys.delete(e.code);
  });
  window.addEventListener("blur", () => {
    state.heldKeys.clear();
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (shouldLook(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      beginLook(e);
      return;
    }
    if (!shouldScreenPan(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    beginScreenPan(e);
  }, true);
  window.addEventListener("pointermove", (e) => {
    moveScreenPan(e);
    moveLook(e);
  });
  window.addEventListener("pointerup", (e) => {
    endScreenPan(e);
    endLook(e);
  });
  window.addEventListener("pointercancel", (e) => {
    endScreenPan(e);
    endLook(e);
  });

  if (orbitButton) {
    orbitButton.addEventListener("click", () => setNavMode("orbit"));
  }
  if (panButton) {
    panButton.addEventListener("click", () => setNavMode("pan"));
  }
  if (topButton) {
    topButton.addEventListener("click", () =>
      beginSnap(new THREE.Vector3(0, 1, 0))
    );
  }
  if (frontButton) {
    frontButton.addEventListener("click", () =>
      beginSnap(new THREE.Vector3(0, 0, 1))
    );
  }
  if (fitButton) {
    fitButton.addEventListener("click", () => {
      cancelSnap();
      if (onReset) onReset();
    });
  }

  gizmoCanvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = gizmoCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best = null;
    let bestD = Infinity;
    for (const hit of gizmo.hits) {
      const d = Math.hypot(hit.x - x, hit.y - y);
      if (d <= hit.r && d < bestD) {
        best = hit;
        bestD = d;
      }
    }
    if (best) beginSnap(best.dir);
  });

  sizeGizmo();
  window.addEventListener("resize", sizeGizmo);

  function update(dt) {
    applyHeldPan(dt);
    applySnap(dt);
    controls.update();
    drawOrientationGizmo();
  }

  return {
    controls,
    update,
    setNavMode,
    setLookMode,
    beginSnap,
    cancelSnap,
    isLooking: () => state.look,
  };
}
