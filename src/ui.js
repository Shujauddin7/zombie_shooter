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

  muteBtn.addEventListener('click', () => {
    muted = !muted;
    muteBtn.textContent = muted ? '🔇' : '🔊';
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

