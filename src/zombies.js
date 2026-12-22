import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';

export async function createZombiesSystem(scene, RAPIER, physicsWorld) {
  const loader = new GLTFLoader();
  const texLoader = new THREE.TextureLoader();

  const base = import.meta.env.BASE_URL;
  const [walkerGltf, bruteGltf, walkGltf, runGltf, attackGltf, deathGltf, texA, texC] =
    await Promise.all([
      loader.loadAsync(`${base}models/player.glb`),
      loader.loadAsync(`${base}models/zombie-brute.glb`),
      loader.loadAsync(`${base}models/anim-walk.glb`),
      loader.loadAsync(`${base}models/anim-run.glb`),
      loader.loadAsync(`${base}models/anim-attack.glb`),
      loader.loadAsync(`${base}models/anim-death.glb`),
      texLoader.loadAsync(`${base}models/skin-zombie-a.png`),
      texLoader.loadAsync(`${base}models/skin-zombie-c.png`),
    ]);

  for (const t of [texA, texC]) {
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
  }

  const getClip = (gltf, preferred) =>
    gltf.animations.find((a) => a.name.toLowerCase() === preferred) ||
    gltf.animations[gltf.animations.length - 1];

  const clips = {
    walk: getClip(walkGltf, 'walk'),
    run: getClip(runGltf, 'run'),
    attack: getClip(attackGltf, 'attack'),
    death: getClip(deathGltf, 'death'),
  };

  // Bright green materials so zombies stand out clearly against the grass and house
  const walkerMat = new THREE.MeshLambertMaterial({
    map: texA,
    color: new THREE.Color(0x68ff52),
    emissive: new THREE.Color(0x0f3b0a),
  });
  const bruteMat = new THREE.MeshLambertMaterial({
    map: texC,
    color: new THREE.Color(0x4dff38),
    emissive: new THREE.Color(0x13420b),
  });

  const walkerTemplate = walkerGltf.scene;
  walkerTemplate.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
      c.material = walkerMat;
    }
  });

  const bruteTemplate = bruteGltf.scene;
  bruteTemplate.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
      c.material = bruteMat;
    }
  });

  // Burst pop particles when a zombie is zapped
  const popGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
  const popMat = new THREE.MeshBasicMaterial({ color: 0x7eff4d });
  const popParticles = [];

  function spawnPopBurst(pos) {
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(popGeo, popMat);
      m.position.set(pos.x, pos.y + 1.0, pos.z);
      const angle = (i / 8) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 2.5 + Math.random() * 2.5;
      scene.add(m);
      popParticles.push({
        mesh: m,
        vx: Math.cos(angle) * spd,
        vy: 2.5 + Math.random() * 3.0,
        vz: Math.sin(angle) * spd,
        life: 0.45,
      });
    }
  }

  const zombies = [];
  const colliderToZombie = new Map();
  const CAPSULE_HALF_H = 0.52;
  const CAPSULE_RADIUS = 0.28;
  const CENTER_OFFSET = CAPSULE_HALF_H + CAPSULE_RADIUS;
  const GRAVITY = 22.0;

  let wave = 1;
  let pendingToSpawn = 0;
  let spawnTimer = 0;
  let wavePauseTimer = 0;

  function pickNavigationTarget(zPos, pPos, nav) {
    const zInside = Math.abs(zPos.x) < 4.0 && Math.abs(zPos.z) < 4.0;
    const pInside = Math.abs(pPos.x) < 4.0 && Math.abs(pPos.z) < 4.0;
    const pUpstairs = pPos.y > 1.7;
    const zUpstairs = zPos.y > 1.7;

    // 1. If zombie is outside and player is inside (or upstairs), head to closest open house door
    if (!zInside && pInside) {
      const dFront = zPos.distanceToSquared(nav.frontDoorOut);
      const dSide = zPos.distanceToSquared(nav.sideDoorOut);
      const useFront = dFront < dSide;
      const outsidePt = useFront ? nav.frontDoorOut : nav.sideDoorOut;
      const insidePt = useFront ? nav.frontDoorIn : nav.sideDoorIn;
      return zPos.distanceTo(outsidePt) > 1.1 ? outsidePt : insidePt;
    }

    // 2. If zombie is downstairs and player is upstairs, route to Room 2 -> Stairs -> 2nd floor
    if (zInside && !zUpstairs && pUpstairs) {
      // If in Room 1 (West side), pass through interior doorway (x = 0, z = +3) first
      if (zPos.x < -0.1) {
        return zPos.distanceTo(nav.innerDoorWest) > 0.9 ? nav.innerDoorWest : nav.innerDoorEast;
      }
      // On East side, walk to stair bottom, then climb stairs to stairTop
      if (zPos.z > 2.2) return nav.stairBottom;
      return nav.stairTop;
    }

    // 3. If zombie is inside Room 1 and player is inside Room 2 (or vice versa) on ground floor
    if (zInside && !zUpstairs && pInside && !pUpstairs) {
      if (zPos.x < -0.1 && pPos.x > 0.1) {
        return zPos.distanceTo(nav.innerDoorWest) > 0.9 ? nav.innerDoorWest : nav.innerDoorEast;
      }
      if (zPos.x > 0.1 && pPos.x < -0.1) {
        return zPos.distanceTo(nav.innerDoorEast) > 0.9 ? nav.innerDoorEast : nav.innerDoorWest;
      }
    }

    // 4. If zombie is inside on ground floor while player ran outside, exit via nearest door
    if (zInside && !zUpstairs && !pInside) {
      if (zPos.x < 0) return nav.frontDoorOut;
      return nav.sideDoorOut;
    }

    return pPos;
  }

  function spawnZombie(spawnPoint, waveNum) {
    const isBrute = waveNum >= 2 && Math.random() < Math.min(0.4, 0.15 + waveNum * 0.05);
    const isRunner = !isBrute && waveNum >= 3 && Math.random() < 0.25;
    const template = isBrute ? bruteTemplate : walkerTemplate;

    // Clone skeleton cleanly with SkeletonUtils.clone
    const model = cloneSkeleton(template);
    const scale = isBrute ? 0.5 : 0.45;
    model.scale.setScalar(scale);

    const root = new THREE.Group();
    root.position.copy(spawnPoint);
    scene.add(root);
    root.add(model);

    const mixer = new THREE.AnimationMixer(model);
    const walkAction = mixer.clipAction(isRunner ? clips.run : clips.walk);
    const attackAction = mixer.clipAction(clips.attack);
    const deathAction = mixer.clipAction(clips.death);
    deathAction.setLoop(THREE.LoopOnce, 1);
    deathAction.clampWhenFinished = true;
    walkAction.play();

    const body = physicsWorld.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
        spawnPoint.x,
        spawnPoint.y + CENTER_OFFSET,
        spawnPoint.z
      )
    );
    const collider = physicsWorld.createCollider(
      RAPIER.ColliderDesc.capsule(CAPSULE_HALF_H, CAPSULE_RADIUS),
      body
    );

    const controller = physicsWorld.createCharacterController(0.02);
    controller.enableAutostep(0.45, 0.22, false);
    controller.enableSnapToGround(0.35);
    controller.setMaxSlopeClimbAngle((55 * Math.PI) / 180);
    controller.setSlideEnabled(true);

    const speed = isBrute
      ? 2.2 + Math.min(1.0, waveNum * 0.1)
      : isRunner
        ? 3.8 + Math.min(1.2, waveNum * 0.1)
        : 2.6 + Math.min(1.2, waveNum * 0.12);

    const zombie = {
      root,
      model,
      mixer,
      walkAction,
      attackAction,
      deathAction,
      activeAction: walkAction,
      body,
      collider,
      controller,
      position: spawnPoint.clone(),
      verticalVel: 0,
      speed,
      points: isBrute ? 20 : 10,
      hitRadius: isBrute ? 0.68 : 0.56,
      hitHeight: isBrute ? 1.95 : 1.75,
      dead: false,
      deathTimer: 0,
      attackCooldown: 0,
      strafeSign: Math.random() < 0.5 ? 1 : -1,
      stuckTimer: 0,
      unstickTimer: 0,
    };

    colliderToZombie.set(collider.handle, zombie);
    zombies.push(zombie);
  }

  function switchAnim(z, nextAction, duration = 0.15) {
    if (z.activeAction === nextAction) return;
    nextAction.reset().play();
    z.activeAction.crossFadeTo(nextAction, duration, false);
    z.activeAction = nextAction;
  }

  function removeZombie(z, index) {
    scene.remove(z.root);
    if (z.collider) {
      colliderToZombie.delete(z.collider.handle);
      physicsWorld.removeCollider(z.collider, false);
      z.collider = null;
    }
    if (z.body) {
      physicsWorld.removeRigidBody(z.body);
      z.body = null;
    }
    if (z.controller) {
      z.controller.free();
      z.controller = null;
    }
    zombies.splice(index, 1);
  }

  const raySphereTmp = new THREE.Vector3();
  const hitCenter = new THREE.Vector3();

  return {
    getWave() {
      return wave;
    },

    getActorPositions() {
      return zombies.filter((z) => !z.dead).map((z) => z.position);
    },

    isZombieCollider(col) {
      return col ? colliderToZombie.has(col.handle) : false;
    },

    startWave(waveNum) {
      wave = waveNum;
      pendingToSpawn = 4 + waveNum * 3;
      spawnTimer = 0.4;
      wavePauseTimer = 0;
    },

    reset() {
      for (let i = zombies.length - 1; i >= 0; i--) {
        removeZombie(zombies[i], i);
      }
      for (const p of popParticles) scene.remove(p.mesh);
      popParticles.length = 0;
      wave = 1;
      pendingToSpawn = 0;
      spawnTimer = 0;
      wavePauseTimer = 0;
    },

    killZombie(z) {
      if (!z || z.dead) return 0;
      z.dead = true;
      z.deathTimer = 1.15;
      switchAnim(z, z.deathAction, 0.08);
      spawnPopBurst(z.position);
      if (z.collider) {
        colliderToZombie.delete(z.collider.handle);
        physicsWorld.removeCollider(z.collider, false);
        z.collider = null;
      }
      return z.points;
    },

    // Ray-vs-capsule/cylindrical hitbox check for snappy, kid-friendly one-shot hits
    raycast(origin, dir, maxDist) {
      let best = null;
      let bestDist = maxDist;

      for (const z of zombies) {
        if (z.dead) continue;
        // Test lower torso and head/chest spheres along zombie's capsule for generous hit detection
        for (const hFrac of [0.35, 0.72]) {
          hitCenter.set(z.position.x, z.position.y + z.hitHeight * hFrac, z.position.z);
          raySphereTmp.subVectors(hitCenter, origin);
          const proj = raySphereTmp.dot(dir);
          if (proj < 0 || proj > bestDist) continue;
          const distSq = raySphereTmp.lengthSq() - proj * proj;
          const r = z.hitRadius;
          if (distSq <= r * r) {
            const hitDist = Math.max(0, proj - Math.sqrt(r * r - distSq));
            if (hitDist < bestDist) {
              bestDist = hitDist;
              best = {
                zombie: z,
                distance: hitDist,
                point: origin.clone().addScaledVector(dir, hitDist),
              };
            }
          }
        }
      }
      return best;
    },

    update(dt, playerPos, world, onPlayerHit, onNextWave) {
      // Update pop particles
      for (let i = popParticles.length - 1; i >= 0; i--) {
        const p = popParticles[i];
        p.life -= dt;
        p.vy -= 14 * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.mesh.scale.setScalar(Math.max(0.01, p.life * 2.2));
        if (p.life <= 0) {
          scene.remove(p.mesh);
          popParticles.splice(i, 1);
        }
      }

      // Wave spawning
      const maxActive = Math.min(18, 6 + wave * 2);
      const aliveCount = zombies.filter((z) => !z.dead).length;
      if (pendingToSpawn > 0 && aliveCount < maxActive) {
        spawnTimer -= dt;
        if (spawnTimer <= 0) {
          const sp = world.spawnPoints[Math.floor(Math.random() * world.spawnPoints.length)];
          const jitter = new THREE.Vector3(
            sp.x + (Math.random() - 0.5) * 1.4,
            sp.y,
            sp.z + (Math.random() - 0.5) * 1.4
          );
          spawnZombie(jitter, wave);
          pendingToSpawn -= 1;
          spawnTimer = Math.max(0.35, 1.0 - wave * 0.08);
        }
      } else if (pendingToSpawn === 0 && aliveCount === 0 && wavePauseTimer === 0) {
        wavePauseTimer = 1.6;
      }

      if (wavePauseTimer > 0) {
        wavePauseTimer -= dt;
        if (wavePauseTimer <= 0) {
          wavePauseTimer = 0;
          this.startWave(wave + 1);
          if (onNextWave) onNextWave(wave);
        }
      }

      // Update each zombie
      for (let i = zombies.length - 1; i >= 0; i--) {
        const z = zombies[i];
        z.mixer.update(dt);

        if (z.dead) {
          z.deathTimer -= dt;
          if (z.deathTimer < 0.3) {
            const s = Math.max(0.01, z.deathTimer / 0.3);
            z.root.scale.setScalar(s);
          }
          if (z.deathTimer <= 0) {
            removeZombie(z, i);
          }
          continue;
        }

        if (z.attackCooldown > 0) z.attackCooldown -= dt;

        const targetPt = pickNavigationTarget(z.position, playerPos, world.nav);
        let dx = targetPt.x - z.position.x;
        let dz = targetPt.z - z.position.z;
        const distToTarget = Math.hypot(dx, dz);

        const distToPlayer = Math.hypot(playerPos.x - z.position.x, playerPos.z - z.position.z);
        const dyPlayer = Math.abs(playerPos.y - z.position.y);

        if (distToPlayer < 1.35 && dyPlayer < 1.3) {
          // Melee touch attack
          switchAnim(z, z.attackAction, 0.12);
          const lookAngle = Math.atan2(playerPos.x - z.position.x, playerPos.z - z.position.z);
          z.root.rotation.y = lookAngle;
          if (z.attackCooldown <= 0) {
            z.attackCooldown = 0.95;
            if (onPlayerHit) onPlayerHit();
          }
          continue;
        }

        switchAnim(z, z.walkAction, 0.15);

        let dirX = distToTarget > 0.01 ? dx / distToTarget : 0;
        let dirZ = distToTarget > 0.01 ? dz / distToTarget : 0;

        // Soft separation from neighboring zombies so hordes spread out cleanly
        for (let j = 0; j < zombies.length; j++) {
          if (i === j || zombies[j].dead) continue;
          const other = zombies[j];
          const sx = z.position.x - other.position.x;
          const sz = z.position.z - other.position.z;
          const dSq = sx * sx + sz * sz;
          if (dSq > 0.0001 && dSq < 0.9) {
            const d = Math.sqrt(dSq);
            const push = (0.95 - d) * 1.4;
            dirX += (sx / d) * push;
            dirZ += (sz / d) * push;
          }
        }

        const dirLen = Math.hypot(dirX, dirZ) || 1;
        dirX /= dirLen;
        dirZ /= dirLen;

        // If blocked by a corner or obstacle, temporarily sidestep around it
        if (z.unstickTimer > 0) {
          z.unstickTimer -= dt;
          const tx = -dirZ * z.strafeSign;
          const tz = dirX * z.strafeSign;
          dirX = tx;
          dirZ = tz;
        }

        if (z.controller.computedGrounded()) {
          z.verticalVel = -0.5;
        } else {
          z.verticalVel = Math.max(-20, z.verticalVel - GRAVITY * dt);
        }

        z.controller.computeColliderMovement(
          z.collider,
          { x: dirX * z.speed * dt, y: z.verticalVel * dt, z: dirZ * z.speed * dt },
          undefined,
          undefined,
          (col) => !colliderToZombie.has(col.handle)
        );

        const actual = z.controller.computedMovement();
        const horizMoved = Math.hypot(actual.x, actual.z);
        if (horizMoved < z.speed * dt * 0.2) {
          z.stuckTimer += dt;
          if (z.stuckTimer > 0.55) {
            z.unstickTimer = 0.75;
            z.stuckTimer = 0;
            z.strafeSign *= -1;
          }
        } else {
          z.stuckTimer = 0;
        }
        const curT = z.body.translation();
        const nx = curT.x + actual.x;
        const ny = Math.max(CENTER_OFFSET - 0.1, curT.y + actual.y);
        const nz = curT.z + actual.z;
        z.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
        z.position.set(nx, ny - CENTER_OFFSET, nz);
        z.root.position.copy(z.position);

        // Smoothly face movement direction
        const moveMag = Math.hypot(actual.x, actual.z);
        if (moveMag > 0.001) {
          const targetRot = Math.atan2(actual.x, actual.z);
          let diff = targetRot - z.root.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          z.root.rotation.y += diff * Math.min(1, dt * 10);
        }
      }
    },
  };
}
