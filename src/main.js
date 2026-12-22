import './style.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createControls } from './controls.js';
import { createUI } from './ui.js';
import { createWorld } from './world.js';
import { createPlayer } from './player.js';
import { createZombiesSystem } from './zombies.js';

async function init() {
  const container = document.getElementById('game-container');

  // Renderer: pixelRatio capped at 2 for crisp mobile performance
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87d4ff);
  scene.fog = new THREE.Fog(0x87d4ff, 26, 56);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 6, 16);

  // Lighting: strictly one HemisphereLight + one DirectionalLight
  const hemiLight = new THREE.HemisphereLight(0xdff4ff, 0x4d7c3f, 1.15);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xfff6dc, 1.45);
  dirLight.position.set(14, 24, 16);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(1024, 1024);
  dirLight.shadow.camera.near = 2;
  dirLight.shadow.camera.far = 65;
  const d = 22;
  dirLight.shadow.camera.left = -d;
  dirLight.shadow.camera.right = d;
  dirLight.shadow.camera.top = d;
  dirLight.shadow.camera.bottom = -d;
  dirLight.shadow.bias = -0.0003;
  dirLight.shadow.normalBias = 0.045;
  scene.add(dirLight);

  const controls = createControls(renderer.domElement);
  let gameState = 'loading'; // 'loading' | 'start' | 'playing' | 'gameover'
  let score = 0;

  let player = null;
  let zombies = null;
  let world = null;

  const ui = createUI({
    isTouch: controls.state.isTouch,
    onStart: startGame,
    onRestart: startGame,
  });

  function startGame() {
    if (!player || !zombies) return;
    score = 0;
    player.reset();
    zombies.reset();
    zombies.startWave(1);
    controls.resetView();
    controls.setEnabled(true);
    controls.lockPointer();
    ui.updateHUD(player.getHp(), player.MAX_HP, score, 1);
    ui.showPlaying();
    ui.showWaveBanner(1);
    gameState = 'playing';
  }

  function triggerGameOver() {
    gameState = 'gameover';
    controls.setEnabled(false);
    ui.showGameOver(score, zombies.getWave());
  }

  // Handle screen resizing & mobile orientation changes
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Boot Rapier + load all GLTF models
  await RAPIER.init();
  const physicsWorld = new RAPIER.World({ x: 0, y: -20, z: 0 });
  ui.setLoadingProgress(0.2);

  world = await createWorld(scene, RAPIER, physicsWorld, (p) => {
    ui.setLoadingProgress(0.2 + p * 0.45);
  });
  player = await createPlayer(scene, RAPIER, physicsWorld);
  ui.setLoadingProgress(0.82);
  zombies = await createZombiesSystem(scene, RAPIER, physicsWorld);
  ui.setLoadingProgress(1.0);

  player.reset();
  ui.hideLoading();
  ui.showStart();
  gameState = 'start';

  let lastTime = performance.now();
  let previewAngle = 0;

  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    ui.update(dt);

    if (gameState === 'playing') {
      controls.update(dt);
      physicsWorld.step();

      const actorPositions = [player.position, ...zombies.getActorPositions()];
      world.update(dt, actorPositions);

      player.update(
        dt,
        controls.state,
        camera,
        world,
        zombies,
        (points) => {
          score += points;
          ui.playZombiePopSound();
          ui.updateHUD(player.getHp(), player.MAX_HP, score, zombies.getWave());
        },
        () => ui.playShootSound()
      );

      zombies.update(
        dt,
        player.position,
        world,
        () => {
          if (player.takeDamage(1)) {
            ui.triggerDamageFlash();
            ui.updateHUD(player.getHp(), player.MAX_HP, score, zombies.getWave());
            if (player.getHp() <= 0) {
              triggerGameOver();
            }
          }
        },
        (nextWave) => {
          player.healOne();
          ui.updateHUD(player.getHp(), player.MAX_HP, score, nextWave);
          ui.showWaveBanner(nextWave);
        }
      );
    } else {
      // Gentle scenic camera orbit on Start / Game Over screen
      previewAngle += dt * 0.25;
      camera.position.set(Math.sin(previewAngle) * 15, 7.5, Math.cos(previewAngle) * 15);
      camera.lookAt(0, 1.5, 0);
    }

    renderer.render(scene, camera);
  }

  requestAnimationFrame(animate);
}

init().catch((err) => {
  console.error('Failed to start Zombie Hunt:', err);
  const title = document.querySelector('.loading-title');
  if (title) title.textContent = `Error: ${err?.message || err}`;
});
