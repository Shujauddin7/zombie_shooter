export function createControls(canvas) {
  const isTouch =
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia('(pointer: coarse)').matches;

  if (isTouch) {
    document.body.classList.add('is-touch');
  }

  const state = {
    isTouch,
    moveX: 0,
    moveY: 0,
    yaw: 0,
    pitch: 0.28,
    firing: false,
    justFired: false,
    enabled: false,
    pointerLocked: false,
  };

  const keys = new Set();
  const PITCH_MIN = -0.25;
  const PITCH_MAX = 0.85;

  function clampPitch() {
    state.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, state.pitch));
  }

  // Keyboard movement + optional Q/E camera look fallback
  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'Space' && state.enabled) {
      if (!state.firing) state.justFired = true;
      state.firing = true;
    }
  });

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
    if (e.code === 'Space') {
      state.firing = false;
    }
  });

  window.addEventListener('blur', () => {
    keys.clear();
    state.firing = false;
  });

  // Desktop mouse aim (pointer lock + drag fallback) and click-to-shoot
  let mouseDragging = false;
  let lastMouseX = 0;
  let lastMouseY = 0;

  document.addEventListener('pointerlockchange', () => {
    state.pointerLocked = document.pointerLockElement === canvas;
  });

  canvas.addEventListener('mousedown', (e) => {
    if (!state.enabled || isTouch) return;
    if (e.button === 0) {
      state.justFired = true;
      state.firing = true;
      if (!state.pointerLocked && canvas.requestPointerLock) {
        try {
          const p = canvas.requestPointerLock();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          // Ignore pointer lock rejection in restricted contexts
        }
      }
    }
    mouseDragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  });

  window.addEventListener('mouseup', () => {
    state.firing = false;
    mouseDragging = false;
  });

  window.addEventListener('mousemove', (e) => {
    if (!state.enabled || isTouch) return;
    if (state.pointerLocked) {
      state.yaw -= e.movementX * 0.0026;
      state.pitch += e.movementY * 0.0022;
      clampPitch();
    } else if (mouseDragging) {
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      state.yaw -= dx * 0.005;
      state.pitch += dy * 0.004;
      clampPitch();
    }
  });

  // Mobile touch controls: virtual joystick + right look drag + big FIRE button
  const joyZone = document.getElementById('joystick-zone');
  const joyBase = document.getElementById('joystick-base');
  const joyKnob = document.getElementById('joystick-knob');
  const lookZone = document.getElementById('look-zone');
  const fireBtn = document.getElementById('fire-btn');

  let joyTouchId = null;
  let joyMoveX = 0;
  let joyMoveY = 0;
  const JOY_MAX_DIST = 44;

  function updateJoystick(touch) {
    const rect = joyBase.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = touch.clientX - cx;
    let dy = touch.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > JOY_MAX_DIST) {
      dx = (dx / dist) * JOY_MAX_DIST;
      dy = (dy / dist) * JOY_MAX_DIST;
    }
    joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    joyMoveX = dx / JOY_MAX_DIST;
    joyMoveY = dy / JOY_MAX_DIST;
  }

  function resetJoystick() {
    joyTouchId = null;
    joyMoveX = 0;
    joyMoveY = 0;
    joyKnob.style.transform = 'translate(0px, 0px)';
  }

  joyZone.addEventListener(
    'touchstart',
    (e) => {
      if (!state.enabled) return;
      e.preventDefault();
      if (joyTouchId === null && e.changedTouches.length > 0) {
        const t = e.changedTouches[0];
        joyTouchId = t.identifier;
        updateJoystick(t);
      }
    },
    { passive: false }
  );

  joyZone.addEventListener(
    'touchmove',
    (e) => {
      if (joyTouchId === null) return;
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier === joyTouchId) {
          updateJoystick(t);
          break;
        }
      }
    },
    { passive: false }
  );

  const endJoy = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyTouchId) {
        resetJoystick();
        break;
      }
    }
  };
  joyZone.addEventListener('touchend', endJoy);
  joyZone.addEventListener('touchcancel', endJoy);

  // Camera drag on right half
  let lookTouchId = null;
  let lookLastX = 0;
  let lookLastY = 0;

  lookZone.addEventListener(
    'touchstart',
    (e) => {
      if (!state.enabled) return;
      e.preventDefault();
      if (lookTouchId === null && e.changedTouches.length > 0) {
        const t = e.changedTouches[0];
        lookTouchId = t.identifier;
        lookLastX = t.clientX;
        lookLastY = t.clientY;
      }
    },
    { passive: false }
  );

  lookZone.addEventListener(
    'touchmove',
    (e) => {
      if (lookTouchId === null) return;
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier === lookTouchId) {
          const dx = t.clientX - lookLastX;
          const dy = t.clientY - lookLastY;
          lookLastX = t.clientX;
          lookLastY = t.clientY;
          state.yaw -= dx * 0.0065;
          state.pitch += dy * 0.005;
          clampPitch();
          break;
        }
      }
    },
    { passive: false }
  );

  const endLook = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === lookTouchId) {
        lookTouchId = null;
        break;
      }
    }
  };
  lookZone.addEventListener('touchend', endLook);
  lookZone.addEventListener('touchcancel', endLook);

  // Big FIRE button
  let fireTouchId = null;
  fireBtn.addEventListener(
    'touchstart',
    (e) => {
      if (!state.enabled) return;
      e.preventDefault();
      if (fireTouchId === null && e.changedTouches.length > 0) {
        fireTouchId = e.changedTouches[0].identifier;
        state.justFired = true;
        state.firing = true;
        fireBtn.classList.add('pressed');
      }
    },
    { passive: false }
  );

  const endFire = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === fireTouchId) {
        fireTouchId = null;
        state.firing = false;
        fireBtn.classList.remove('pressed');
        break;
      }
    }
  };
  fireBtn.addEventListener('touchend', endFire);
  fireBtn.addEventListener('touchcancel', endFire);

  return {
    state,

    setEnabled(enabled) {
      state.enabled = enabled;
      if (!enabled) {
        keys.clear();
        state.firing = false;
        state.justFired = false;
        resetJoystick();
        lookTouchId = null;
        fireTouchId = null;
        fireBtn.classList.remove('pressed');
        if (document.pointerLockElement === canvas && document.exitPointerLock) {
          document.exitPointerLock();
        }
      }
    },

    resetView() {
      state.yaw = 0;
      state.pitch = 0.28;
    },

    lockPointer() {
      if (!isTouch && canvas.requestPointerLock) {
        try {
          const p = canvas.requestPointerLock();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          // Ignore
        }
      }
    },

    update(dt) {
      if (!state.enabled) {
        state.moveX = 0;
        state.moveY = 0;
        return;
      }

      let kx = 0;
      let ky = 0;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) kx -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) kx += 1;
      if (keys.has('KeyW') || keys.has('ArrowUp')) ky -= 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) ky += 1;

      if (keys.has('KeyQ')) state.yaw += 2.0 * dt;
      if (keys.has('KeyE')) state.yaw -= 2.0 * dt;

      const mx = kx + joyMoveX;
      const my = ky + joyMoveY;
      const len = Math.hypot(mx, my);
      if (len > 1) {
        state.moveX = mx / len;
        state.moveY = my / len;
      } else {
        state.moveX = mx;
        state.moveY = my;
      }
    },

    consumeJustFired() {
      const val = state.justFired;
      state.justFired = false;
      return val;
    },
  };
}

