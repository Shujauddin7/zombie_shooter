export function createUI({ onStart, onRestart, isTouch }) {
  const hud = document.getElementById('hud');
  const heartsEl = document.getElementById('hearts');
  const scoreEl = document.getElementById('score-value');
  const waveEl = document.getElementById('wave-value');
  const muteBtn = document.getElementById('mute-btn');
  const waveBanner = document.getElementById('wave-banner');
  const damageFlash = document.getElementById('damage-flash');
  const crosshair = document.getElementById('crosshair');
  const touchControls = document.getElementById('touch-controls');

  const startScreen = document.getElementById('start-screen');
  const gameoverScreen = document.getElementById('gameover-screen');
  const loadingScreen = document.getElementById('loading-screen');
  const loadingBar = document.getElementById('loading-bar');
  const controlsHint = document.getElementById('controls-hint');

  const finalScoreEl = document.getElementById('final-score');
  const finalWaveEl = document.getElementById('final-wave');
  const playBtn = document.getElementById('play-btn');
  const restartBtn = document.getElementById('restart-btn');

  if (isTouch) {
    controlsHint.innerHTML = `
      <span class="hint-chip">Stick Move</span>
      <span class="hint-chip">Drag Aim</span>
      <span class="hint-chip">FIRE Shoot</span>
    `;
  }

  // Lightweight procedural sound effects (no external audio assets required)
  let audioCtx = null;
  let muted = false;
  let bannerTimer = 0;
  let flashTimer = 0;

  function ensureAudio() {
    if (muted) return null;
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freqStart, freqEnd, duration, type = 'triangle', gainVal = 0.14) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  const SPEAKER_ON = `<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`;
  const SPEAKER_OFF = `<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>`;

  muteBtn.addEventListener('click', () => {
    muted = !muted;
    muteBtn.innerHTML = muted ? SPEAKER_OFF : SPEAKER_ON;
  });

  playBtn.addEventListener('click', () => {
    ensureAudio();
    onStart();
  });

  restartBtn.addEventListener('click', () => {
    ensureAudio();
    onRestart();
  });

  function renderHearts(hp, maxHp) {
    let html = '';
    for (let i = 0; i < maxHp; i++) {
      html += `<span class="heart${i < hp ? '' : ' empty'}">❤️</span>`;
    }
    heartsEl.innerHTML = html;
  }

  return {
    setLoadingProgress(ratio) {
      loadingBar.style.width = `${Math.round(Math.min(1, Math.max(0.08, ratio)) * 100)}%`;
    },

    hideLoading() {
      loadingScreen.classList.add('hidden');
    },

    showStart() {
      startScreen.classList.remove('hidden');
      gameoverScreen.classList.add('hidden');
      hud.classList.add('hidden');
      crosshair.classList.add('hidden');
      touchControls.classList.add('hidden');
    },

    showPlaying() {
      startScreen.classList.add('hidden');
      gameoverScreen.classList.add('hidden');
      hud.classList.remove('hidden');
      crosshair.classList.remove('hidden');
      if (isTouch) touchControls.classList.remove('hidden');
    },

    showGameOver(score, wave) {
      hud.classList.add('hidden');
      crosshair.classList.add('hidden');
      touchControls.classList.add('hidden');
      waveBanner.classList.add('hidden');
      finalScoreEl.textContent = String(score);
      finalWaveEl.textContent = String(wave);
      gameoverScreen.classList.remove('hidden');
      playTone(260, 90, 0.45, 'sawtooth', 0.16);
    },

    updateHUD(hp, maxHp, score, wave) {
      renderHearts(hp, maxHp);
      scoreEl.textContent = String(score);
      waveEl.textContent = String(wave);
    },

    showWaveBanner(wave) {
      waveBanner.textContent = `WAVE ${wave}!`;
      waveBanner.classList.remove('hidden');
      bannerTimer = 2.0;
      playTone(440, 880, 0.28, 'triangle', 0.15);
    },

    triggerDamageFlash() {
      damageFlash.classList.add('active');
      flashTimer = 0.22;
      playTone(180, 75, 0.2, 'sawtooth', 0.18);
    },

    playShootSound() {
      playTone(680, 220, 0.11, 'square', 0.09);
      crosshair.classList.add('pop');
      setTimeout(() => crosshair.classList.remove('pop'), 70);
    },

    playZombiePopSound() {
      playTone(320, 640, 0.14, 'triangle', 0.13);
    },

    update(dt) {
      if (bannerTimer > 0) {
        bannerTimer -= dt;
        if (bannerTimer <= 0) waveBanner.classList.add('hidden');
      }
      if (flashTimer > 0) {
        flashTimer -= dt;
        if (flashTimer <= 0) damageFlash.classList.remove('active');
      }
    },
  };
}

