import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const PLAYER_SCALE = 0.45;
const MAX_HP = 5;
const MOVE_SPEED = 6.2;
const GRAVITY = 22.0;

export async function createPlayer(scene, RAPIER, physicsWorld) {
  const loader = new GLTFLoader();
  const texLoader = new THREE.TextureLoader();

  const base = import.meta.env.BASE_URL;
  const [playerGltf, blasterGltf, idleGltf, runGltf, skinTex] = await Promise.all([
    loader.loadAsync(`${base}models/player.glb`),
    loader.loadAsync(`${base}models/blaster/blaster.glb`),
    loader.loadAsync(`${base}models/anim-idle.glb`),
    loader.loadAsync(`${base}models/anim-run.glb`),
    texLoader.loadAsync(`${base}models/skin-player.png`),
  ]);

  skinTex.flipY = false;
  skinTex.colorSpace = THREE.SRGBColorSpace;

  const model = playerGltf.scene;
  model.scale.setScalar(PLAYER_SCALE);

  const playerMaterials = [];
  model.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      child.material = new THREE.MeshLambertMaterial({ map: skinTex });
      playerMaterials.push(child.material);
    }
  });

  // Attach blaster directly to RightHand bone so it stays aimed forward
  const blaster = blasterGltf.scene;
  blaster.scale.setScalar(1.35);
  blaster.traverse((c) => {
    if (c.isMesh) {
      c.castShadow = true;
    }
  });
  blaster.quaternion.set(0.5, -0.5, 0.5, 0.5);
  blaster.position.set(0.05, 0.14, 0.0);

  const gunMuzzle = new THREE.Object3D();
  gunMuzzle.position.set(0, 0.05, -0.46);
  blaster.add(gunMuzzle);

  const rightArm = model.getObjectByName('RightArm');
  const rightForeArm = model.getObjectByName('RightForeArm');
  const rightHand = model.getObjectByName('RightHand');
  if (rightHand) {
    rightHand.add(blaster);
  } else {
    blaster.position.set(0.35, 1.05, 0.35);
    blaster.rotation.set(0, Math.PI, 0);
    model.add(blaster);
  }

  // Aim pose quaternions solved for RightArm/RightForeArm/RightHand to point blaster forward
  const aimArmQuat = new THREE.Quaternion(0.5551, 0.6524, 0.4285, -0.2874);
  const aimForeArmQuat = new THREE.Quaternion(-0.044, -0.0172, -0.4725, -0.8801);
  const aimHandQuat = new THREE.Quaternion(-0.0302, 0.0018, 0.0601, -0.9977);
  const recoilForeArmQuat = new THREE.Quaternion();
  const recoilEuler = new THREE.Euler();

  // Muzzle flash glowing sphere
  const flashMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffe066 })
  );
  flashMesh.visible = false;
  gunMuzzle.add(flashMesh);

  const root = new THREE.Group();
  root.add(model);
  scene.add(root);

  // Laser tracer beam from gun muzzle to hit point
  const tracerGeo = new THREE.CylinderGeometry(0.028, 0.028, 1, 6);
  tracerGeo.rotateX(Math.PI * 0.5);
  const tracerMat = new THREE.MeshBasicMaterial({
    color: 0xfff066,
    transparent: true,
    opacity: 0.92,
  });
  const tracerMesh = new THREE.Mesh(tracerGeo, tracerMat);
  tracerMesh.visible = false;
  scene.add(tracerMesh);

  // Animation setup (legs & torso animate while right arm holds aim pose)
  const mixer = new THREE.AnimationMixer(model);
  const getClip = (gltf, preferred) =>
    gltf.animations.find((a) => a.name.toLowerCase() === preferred) ||
    gltf.animations[gltf.animations.length - 1];

  const idleAction = mixer.clipAction(getClip(idleGltf, 'idle'));
  const runAction = mixer.clipAction(getClip(runGltf, 'run'));

  idleAction.play();
  let activeMoveAction = idleAction;
  let recoilKick = 0;

  // Rapier KinematicCharacterController for smooth wall sliding & stair climbing
  const CAPSULE_HALF_H = 0.52;
  const CAPSULE_RADIUS = 0.28;
  const CENTER_OFFSET = CAPSULE_HALF_H + CAPSULE_RADIUS; // 0.80m from feet to collider center

  const startPos = new THREE.Vector3(-1, 0, 10.5);
  const body = physicsWorld.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      startPos.x,
      startPos.y + CENTER_OFFSET,
      startPos.z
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
  controller.setMinSlopeSlideAngle((60 * Math.PI) / 180);
  controller.setSlideEnabled(true);

  const position = startPos.clone();
  let verticalVel = 0;
  let hp = MAX_HP;
  let invulnTimer = 0;
  let fireCooldown = 0;
  let flashTimer = 0;
  let tracerTimer = 0;

  const tmpVec = new THREE.Vector3();
  const armVec = new THREE.Vector3();
  const camTarget = new THREE.Vector3();
  const camDesired = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();
  const muzzleWorld = new THREE.Vector3();
  const aimPoint = new THREE.Vector3();
  const shootDir = new THREE.Vector3();

  function switchMoveAnim(nextAction) {
    if (activeMoveAction === nextAction) return;
    nextAction.reset().play();
    activeMoveAction.crossFadeTo(nextAction, 0.14, false);
    activeMoveAction = nextAction;
  }

  function showTracer(start, end) {
    const dist = start.distanceTo(end);
    tracerMesh.scale.set(1, 1, Math.max(0.1, dist));
    tracerMesh.position.lerpVectors(start, end, 0.5);
    tracerMesh.lookAt(end);
    tracerMesh.visible = true;
    tracerTimer = 0.075;
    flashMesh.visible = true;
    flashTimer = 0.06;
  }

  return {
    MAX_HP,
    position,
    collider,

    getHp() {
      return hp;
    },

    healOne() {
      if (hp < MAX_HP) {
        hp += 1;
        return true;
      }
      return false;
    },

    reset() {
      hp = MAX_HP;
      invulnTimer = 0;
      verticalVel = 0;
      fireCooldown = 0;
      position.copy(startPos);
      body.setNextKinematicTranslation({
        x: startPos.x,
        y: startPos.y + CENTER_OFFSET,
        z: startPos.z,
      });
      root.position.copy(startPos);
      root.rotation.y = Math.PI;
      for (const m of playerMaterials) {
        m.emissive.setHex(0x000000);
      }
      switchMoveAnim(idleAction);
    },

    takeDamage(amount = 1) {
      if (invulnTimer > 0 || hp <= 0) return false;
      hp = Math.max(0, hp - amount);
      invulnTimer = 0.85;
      return true;
    },

    update(dt, controlsState, camera, world, zombiesSystem, onHitZombie, onShoot) {
      mixer.update(dt);
      recoilKick = Math.max(0, recoilKick - dt * 6);
      if (rightArm && rightForeArm && rightHand) {
        rightArm.quaternion.copy(aimArmQuat);
        recoilEuler.set(0, 0, -recoilKick * 0.25);
        recoilForeArmQuat.setFromEuler(recoilEuler);
        rightForeArm.quaternion.copy(aimForeArmQuat).multiply(recoilForeArmQuat);
        rightHand.quaternion.copy(aimHandQuat);
      }

      if (invulnTimer > 0) {
        invulnTimer -= dt;
        const blink = Math.floor(invulnTimer * 18) % 2 === 0;
        for (const m of playerMaterials) {
          m.emissive.setHex(blink ? 0xaa1111 : 0x000000);
        }
        if (invulnTimer <= 0) {
          for (const m of playerMaterials) m.emissive.setHex(0x000000);
        }
      }

      if (flashTimer > 0) {
        flashTimer -= dt;
        if (flashTimer <= 0) flashMesh.visible = false;
      }
      if (tracerTimer > 0) {
        tracerTimer -= dt;
        if (tracerTimer <= 0) tracerMesh.visible = false;
      }

      // Compute camera-relative movement vector
      const yaw = controlsState.yaw;
      const forwardX = -Math.sin(yaw);
      const forwardZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);

      const inputForward = -controlsState.moveY;
      const inputRight = controlsState.moveX;
      const moveLen = Math.hypot(inputForward, inputRight);

      let wishX = forwardX * inputForward + rightX * inputRight;
      let wishZ = forwardZ * inputForward + rightZ * inputRight;
      if (moveLen > 1) {
        wishX /= moveLen;
        wishZ /= moveLen;
      }

      if (controller.computedGrounded()) {
        verticalVel = -0.5;
      } else {
        verticalVel = Math.max(-20, verticalVel - GRAVITY * dt);
      }

      const desiredMove = {
        x: wishX * MOVE_SPEED * dt,
        y: verticalVel * dt,
        z: wishZ * MOVE_SPEED * dt,
      };

      // Ignore zombie colliders during player movement so zombies don't trap the player on stairs
      controller.computeColliderMovement(collider, desiredMove, undefined, undefined, (col) => {
        return !zombiesSystem.isZombieCollider(col);
      });

      const actual = controller.computedMovement();
      const curT = body.translation();
      const nextX = curT.x + actual.x;
      const nextY = Math.max(CENTER_OFFSET - 0.1, curT.y + actual.y);
      const nextZ = curT.z + actual.z;
      body.setNextKinematicTranslation({ x: nextX, y: nextY, z: nextZ });

      position.set(nextX, nextY - CENTER_OFFSET, nextZ);
      root.position.copy(position);

      // Face camera aim direction smoothly so the gun points right toward the crosshair
      const targetYaw = yaw + Math.PI;
      let diff = targetYaw - root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      root.rotation.y += diff * Math.min(1, dt * 14);

      if (moveLen > 0.12) {
        switchMoveAnim(runAction);
      } else {
        switchMoveAnim(idleAction);
      }

      // Third-person over-the-shoulder follow camera with Rapier wall/roof spring-arm raycast
      const headPos = tmpVec.set(position.x, position.y + 1.45, position.z);
      camTarget.set(
        headPos.x + rightX * 0.35,
        headPos.y,
        headPos.z + rightZ * 0.35
      );
      // Prevent shoulder offset from poking inside a wall
      const shoulderDirX = camTarget.x - headPos.x;
      const shoulderDirZ = camTarget.z - headPos.z;
      const shoulderLen = Math.hypot(shoulderDirX, shoulderDirZ);
      if (shoulderLen > 0.01) {
        const sRay = new RAPIER.Ray(
          { x: headPos.x, y: headPos.y, z: headPos.z },
          { x: shoulderDirX / shoulderLen, y: 0, z: shoulderDirZ / shoulderLen }
        );
        const sHit = physicsWorld.castRay(
          sRay,
          shoulderLen + 0.15,
          true,
          undefined,
          undefined,
          collider,
          undefined,
          (col) => !zombiesSystem.isZombieCollider(col)
        );
        if (sHit) {
          const safeLen = Math.max(0, sHit.timeOfImpact - 0.15);
          camTarget.x = headPos.x + (shoulderDirX / shoulderLen) * safeLen;
          camTarget.z = headPos.z + (shoulderDirZ / shoulderLen) * safeLen;
        }
      }

      const camDist = 4.0;
      const horizDist = camDist * Math.cos(controlsState.pitch);
      const vertDist = camDist * Math.sin(controlsState.pitch);

      camDesired.set(
        camTarget.x - forwardX * horizDist,
        camTarget.y + vertDist,
        camTarget.z - forwardZ * horizDist
      );

      // Pull camera forward if any wall or ceiling blocks the line of sight
      armVec.subVectors(camDesired, camTarget);
      const fullDist = armVec.length();
      if (fullDist > 0.05) {
        armVec.divideScalar(fullDist);
        const camRay = new RAPIER.Ray(
          { x: camTarget.x, y: camTarget.y, z: camTarget.z },
          { x: armVec.x, y: armVec.y, z: armVec.z }
        );
        const hit = physicsWorld.castRay(
          camRay,
          fullDist,
          true,
          undefined,
          undefined,
          collider,
          undefined,
          (col) => !zombiesSystem.isZombieCollider(col)
        );
        if (hit) {
          const pulled = Math.max(0.45, hit.timeOfImpact - 0.25);
          camDesired.copy(camTarget).addScaledVector(armVec, pulled);
        }
      }
      camDesired.y = Math.max(0.45, camDesired.y);

      camera.position.lerp(camDesired, Math.min(1, dt * 20));
      camera.lookAt(camTarget);
      // Hide player mesh only if camera is squeezed right inside head against a corner
      model.visible = camera.position.distanceTo(headPos) > 0.65;

      // Shooting: raycast from camera crosshair to find aim point, then raycast from gun muzzle
      if (fireCooldown > 0) fireCooldown -= dt;

      if (controlsState.firing && fireCooldown <= 0) {
        fireCooldown = 0.22;
        recoilKick = 1.0;
        if (onShoot) onShoot();

        root.updateMatrixWorld(true);
        gunMuzzle.getWorldPosition(muzzleWorld);

        // Step 1: determine world aim target under crosshair
        raycaster.setFromCamera({ x: 0, y: 0 }, camera);
        const maxRange = 75;
        aimPoint.copy(raycaster.ray.origin).addScaledVector(raycaster.ray.direction, maxRange);

        const worldCenterHits = raycaster.intersectObjects(world.shootBlockers, false);
        let centerDist = maxRange;
        if (worldCenterHits.length > 0) {
          centerDist = worldCenterHits[0].distance;
          aimPoint.copy(worldCenterHits[0].point);
        }
        const zCenterHit = zombiesSystem.raycast(raycaster.ray.origin, raycaster.ray.direction, centerDist);
        if (zCenterHit) {
          aimPoint.copy(zCenterHit.point);
        }

        // Step 2: actual raycast from the gun muzzle toward the aim point
        shootDir.subVectors(aimPoint, muzzleWorld).normalize();
        raycaster.set(muzzleWorld, shootDir);
        let maxShotDist = muzzleWorld.distanceTo(aimPoint) + 0.5;

        const wallHit = raycaster.intersectObjects(world.shootBlockers, false);
        if (wallHit.length > 0 && wallHit[0].distance < maxShotDist) {
          maxShotDist = wallHit[0].distance;
        }

        const zombieHit = zombiesSystem.raycast(muzzleWorld, shootDir, maxShotDist);
        if (zombieHit) {
          showTracer(muzzleWorld, zombieHit.point);
          const points = zombiesSystem.killZombie(zombieHit.zombie);
          if (onHitZombie) onHitZombie(points);
        } else {
          const endPt =
            wallHit.length > 0
              ? wallHit[0].point
              : tmpVec.copy(muzzleWorld).addScaledVector(shootDir, Math.min(40, maxShotDist));
          showTracer(muzzleWorld, endPt);
        }
      }
    },
  };
}

