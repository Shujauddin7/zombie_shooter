import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const TILE = 2;
const FLOOR_H = 0.1;
const WALL_H = 2.4;
const SECOND_FLOOR_Y = WALL_H + FLOOR_H; // 2.5m aligns with Kenney stairs-closed.glb height

function createGrassTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#53b848';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#49ab3f';
  ctx.fillRect(0, 0, size / 2, size / 2);
  ctx.fillRect(size / 2, size / 2, size / 2, size / 2);

  // Subtle brighter grass blades for playful cartoon texture
  ctx.fillStyle = '#62c956';
  for (let i = 0; i < 60; i++) {
    const x = ((i * 73) % (size - 8)) + 2;
    const y = ((i * 137) % (size - 8)) + 2;
    ctx.fillRect(x, y, 4, 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export async function createWorld(scene, RAPIER, physicsWorld, onProgress) {
  const loader = new GLTFLoader();
  const modelFiles = [
    'floor.glb',
    'wall.glb',
    'wall-doorway-square.glb',
    'wall-doorway-wide-square.glb',
    'door-rotate-square-a.glb',
    'wall-window-square.glb',
    'stairs-closed.glb',
    'roof-flat-corner.glb',
    'border.glb',
    'column.glb',
    'tree-oak.glb',
    'tree-pine.glb',
    'stone.glb',
    'fence.glb',
  ];

  const templates = {};
  let loaded = 0;
  const base = import.meta.env.BASE_URL;
  await Promise.all(
    modelFiles.map(async (name) => {
      const gltf = await loader.loadAsync(`${base}models/${name}`);
      gltf.scene.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      templates[name] = gltf.scene;
      loaded += 1;
      if (onProgress) onProgress(loaded / modelFiles.length);
    })
  );

  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  // Meshes included in shooting raycasts so walls/floors block bullets
  const shootBlockers = [];
  const doors = [];

  function addStaticBoxCollider(cx, cy, cz, hx, hy, hz, rotY = 0, rotX = 0) {
    const desc = RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz);
    if (rotY !== 0 || rotX !== 0) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, 0, 'YXZ'));
      desc.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
    const body = physicsWorld.createRigidBody(desc);
    const colDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz);
    physicsWorld.createCollider(colDesc, body);
    return body;
  }

  function placeMesh(name, x, y, z, rotY = 0, scale = 1, registerBlocker = true) {
    const obj = templates[name].clone();
    obj.position.set(x, y, z);
    obj.rotation.y = rotY;
    if (scale !== 1) obj.scale.setScalar(scale);
    worldGroup.add(obj);
    if (registerBlocker) {
      obj.traverse((c) => {
        if (c.isMesh) shootBlockers.push(c);
      });
    }
    return obj;
  }

  // 1. Sunny yard ground + garden path leading to the house front door
  const groundGeo = new THREE.PlaneGeometry(60, 60);
  const groundMat = new THREE.MeshLambertMaterial({ map: createGrassTexture() });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.y = -0.03;
  groundMesh.receiveShadow = true;
  worldGroup.add(groundMesh);
  shootBlockers.push(groundMesh);

  const pathMat = new THREE.MeshLambertMaterial({ color: 0xe2c785 });
  const pathMesh = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.02, 11.5), pathMat);
  pathMesh.position.set(-1, -0.015, 9.75);
  pathMesh.receiveShadow = true;
  worldGroup.add(pathMesh);

  // Ground physics slab (top surface at y = 0)
  addStaticBoxCollider(0, -0.5, 0, 32, 0.5, 32);

  // 2. House floor tiles (raised 3cm above yard grass to eliminate Z-fighting)
  const tileCoords = [-3, -1, 1, 3];
  for (const x of tileCoords) {
    for (const z of tileCoords) {
      placeMesh('floor.glb', x, -FLOOR_H + 0.03, z, 0, 1, true);
    }
  }

  // Helper to place a solid or windowed 2m wall segment + collider
  function placeWall(name, x, y, z, rotY) {
    placeMesh(name, x, y, z, rotY, 1, true);
    // In local space wall spans [-1, 1] along Z and [-0.1, 0.1] along X
    addStaticBoxCollider(x, y + WALL_H * 0.5, z, 0.12, WALL_H * 0.5, 1.0, rotY);
  }

  // Helper to place a doorway wall + side-pillar colliders + optional swinging door
  function placeDoorway(x, y, z, rotY, withDoor = true) {
    placeMesh('wall-doorway-square.glb', x, y, z, rotY, 1, true);

    // Side pillars leave a 0.96m-wide opening for smooth player & zombie passage
    const localOffsets = [-0.74, 0.74];
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    for (const lz of localOffsets) {
      const wx = x + lz * sin;
      const wz = z + lz * cos;
      addStaticBoxCollider(wx, y + WALL_H * 0.5, wz, 0.12, WALL_H * 0.5, 0.26, rotY);
    }
    // Header lintel above doorway opening (y = 2.1..2.4)
    addStaticBoxCollider(x, y + 2.25, z, 0.12, 0.15, 0.48, rotY);

    if (withDoor) {
      const hingeGroup = new THREE.Group();
      const hingeLz = -0.45;
      hingeGroup.position.set(x + hingeLz * sin, y, z + hingeLz * cos);
      hingeGroup.rotation.y = rotY;
      const doorObj = templates['door-rotate-square-a.glb'].clone();
      hingeGroup.add(doorObj);
      worldGroup.add(hingeGroup);

      doors.push({
        pivot: hingeGroup,
        baseRotY: rotY,
        openAngle: 0,
        worldPos: new THREE.Vector3(x, y + 1.0, z),
      });
    }
  }

  // 3. Ground Floor Exterior Walls (x = -4..4, z = -4..4)
  // South exterior (z = +4) - Front Door at x = -1
  placeWall('wall-window-square.glb', -3, 0, 4, Math.PI / 2);
  placeDoorway(-1, 0, 4, Math.PI / 2, true);
  placeWall('wall-window-square.glb', 1, 0, 4, Math.PI / 2);
  placeWall('wall.glb', 3, 0, 4, Math.PI / 2);

  // North exterior (z = -4)
  placeWall('wall-window-square.glb', -3, 0, -4, -Math.PI / 2);
  placeWall('wall.glb', -1, 0, -4, -Math.PI / 2);
  placeWall('wall-window-square.glb', 1, 0, -4, -Math.PI / 2);
  placeWall('wall.glb', 3, 0, -4, -Math.PI / 2);

  // West exterior (x = -4)
  placeWall('wall.glb', -4, 0, -3, 0);
  placeWall('wall-window-square.glb', -4, 0, -1, 0);
  placeWall('wall-window-square.glb', -4, 0, 1, 0);
  placeWall('wall.glb', -4, 0, 3, 0);

  // East exterior (x = +4) - Side Door at z = +3 (clear of staircase)
  placeWall('wall.glb', 4, 0, -3, Math.PI);
  placeWall('wall-window-square.glb', 4, 0, -1, Math.PI);
  placeWall('wall-window-square.glb', 4, 0, 1, Math.PI);
  placeDoorway(4, 0, 3, Math.PI, true);

  // Interior Partition Wall (x = 0) dividing Room 1 (West) and Room 2 (East)
  // Wide open archway spanning z = 0..4 (opening z in [0.55, 3.45]) for easy indoor movement
  placeWall('wall.glb', 0, 0, -3, 0);
  placeWall('wall-window-square.glb', 0, 0, -1, 0);
  placeMesh('wall-doorway-wide-square.glb', 0, 0, 2, 0, 1, true);
  addStaticBoxCollider(0, WALL_H * 0.5, 0.27, 0.12, WALL_H * 0.5, 0.27);
  addStaticBoxCollider(0, WALL_H * 0.5, 3.73, 0.12, WALL_H * 0.5, 0.27);
  addStaticBoxCollider(0, 2.25, 2.0, 0.12, 0.15, 1.46);

  // Corner decorative columns
  for (const [cx, cz] of [
    [-4, -4],
    [4, -4],
    [-4, 4],
    [4, 4],
  ]) {
    placeMesh('column.glb', cx, 0, cz, 0, 1, true);
  }

  // 4. Staircase in Room 2 (bottom at z = +2, y = 0; top at z = -2, y = 2.5)
  // Widened (scale.x = 1.48) so it spans x in [2.04, 3.96] flush with the 2m stairwell opening
  const stairX = 3.0;
  const stairsMesh = placeMesh('stairs-closed.glb', stairX, 0, 0, Math.PI, 1, true);
  stairsMesh.scale.x = 1.48;

  // Smooth ramp collider flush with the visual stairs for seamless walking up/down
  const rampLen = Math.hypot(4.0, SECOND_FLOOR_Y);
  const rampAngle = Math.atan2(SECOND_FLOOR_Y, 4.0);
  const rampThickness = 0.24;
  // Offset down along the ramp's surface normal so top plane runs from (0,+2) to (2.5,-2)
  const normalOffset = rampThickness * 0.5;
  addStaticBoxCollider(
    stairX,
    SECOND_FLOOR_Y * 0.5 - normalOffset * Math.cos(rampAngle),
    -normalOffset * Math.sin(rampAngle),
    0.96,
    normalOffset,
    rampLen * 0.5,
    0,
    rampAngle
  );
  // Stair inner stringer guard (starts past bottom steps so players step on smoothly from side)
  addStaticBoxCollider(2.02, 1.25, -0.5, 0.06, 1.25, 1.45);

  // 5. Second Floor Deck (y = 2.4..2.5) leaving stairwell opening at x = +3, z in [-2, +2]
  for (const x of tileCoords) {
    for (const z of tileCoords) {
      if (x === 3 && (z === -1 || z === 1)) continue;
      placeMesh('floor.glb', x, WALL_H, z, 0, 1, true);
      addStaticBoxCollider(x, WALL_H + FLOOR_H * 0.5, z, 1.0, FLOOR_H * 0.5, 1.0);
    }
  }

  // Second Floor Watchtower Room (West-North quadrant: x in [-4, 0], z in [-4, 0])
  placeWall('wall-window-square.glb', -4, SECOND_FLOOR_Y, -3, 0);
  placeWall('wall-window-square.glb', -4, SECOND_FLOOR_Y, -1, 0);
  placeWall('wall-window-square.glb', -3, SECOND_FLOOR_Y, -4, -Math.PI / 2);
  placeWall('wall-window-square.glb', -1, SECOND_FLOOR_Y, -4, -Math.PI / 2);
  placeWall('wall-window-square.glb', 0, SECOND_FLOOR_Y, -3, 0);
  placeWall('wall.glb', 0, SECOND_FLOOR_Y, -1, 0);
  placeWall('wall-window-square.glb', -3, SECOND_FLOOR_Y, 0, Math.PI / 2);
  placeDoorway(-1, SECOND_FLOOR_Y, 0, Math.PI / 2, false);

  // Watchtower Roof over x in [-4, 0], z in [-4, 0]
  const roofY = SECOND_FLOOR_Y + WALL_H;
  placeMesh('roof-flat-corner.glb', -3, roofY, -3, Math.PI, 1, true);
  placeMesh('roof-flat-corner.glb', -1, roofY, -3, Math.PI * 0.5, 1, true);
  placeMesh('roof-flat-corner.glb', -3, roofY, -1, -Math.PI * 0.5, 1, true);
  placeMesh('roof-flat-corner.glb', -1, roofY, -1, 0, 1, true);
  addStaticBoxCollider(-2, roofY + 0.15, -2, 2.1, 0.15, 2.1);

  // Second Floor Balcony & Stairwell Safety Railings (using border.glb)
  function addRail(x, y, z, rotY) {
    placeMesh('border.glb', x, y, z, rotY, 1, false);
    addStaticBoxCollider(x, y + 0.45, z, 0.12, 0.45, 1.0, rotY);
  }
  // Stairwell drop-off rails on 2nd floor
  addRail(2.0, SECOND_FLOOR_Y, -1, Math.PI);
  addRail(2.0, SECOND_FLOOR_Y, 1, Math.PI);
  addRail(3.0, SECOND_FLOOR_Y, 2.0, -Math.PI / 2);

  // Outer 2nd-floor balcony parapet rails (low enough to shoot over!)
  addRail(1.0, SECOND_FLOOR_Y, -4.0, -Math.PI / 2);
  addRail(3.0, SECOND_FLOOR_Y, -4.0, -Math.PI / 2);
  addRail(4.0, SECOND_FLOOR_Y, -3.0, 0);
  addRail(4.0, SECOND_FLOOR_Y, 3.0, 0);
  addRail(-4.0, SECOND_FLOOR_Y, 1.0, Math.PI);
  addRail(-4.0, SECOND_FLOOR_Y, 3.0, Math.PI);
  addRail(-3.0, SECOND_FLOOR_Y, 4.0, Math.PI / 2);
  addRail(-1.0, SECOND_FLOOR_Y, 4.0, Math.PI / 2);
  addRail(1.0, SECOND_FLOOR_Y, 4.0, Math.PI / 2);
  addRail(3.0, SECOND_FLOOR_Y, 4.0, Math.PI / 2);

  // 6. Yard Fences, Trees, Rocks & Playable Arena Boundary
  const ARENA = 17;
  // Fence segments with openings at cardinal centers (z=0 or x=0) so zombies enter cleanly
  for (let i = -16; i <= 16; i += 2) {
    if (Math.abs(i) <= 2) continue; // open zombie spawn gates
    // North & South fence (fence.glb is 1m wide at scale 1, positioned at z=-0.46)
    placeMesh('fence.glb', i, 0, -ARENA + 1.0, 0, 2.0, true);
    placeMesh('fence.glb', i, 0, ARENA + 1.0, 0, 2.0, true);
    // West & East fence
    placeMesh('fence.glb', -ARENA + 1.0, 0, i, Math.PI / 2, 2.0, true);
    placeMesh('fence.glb', ARENA + 1.0, 0, i, Math.PI / 2, 2.0, true);
  }
  // Invisible outer arena boundary walls keep player & zombies inside the yard
  addStaticBoxCollider(0, 2, -ARENA - 0.5, ARENA + 1, 2.5, 0.5);
  addStaticBoxCollider(0, 2, ARENA + 0.5, ARENA + 1, 2.5, 0.5);
  addStaticBoxCollider(-ARENA - 0.5, 2, 0, 0.5, 2.5, ARENA + 1);
  addStaticBoxCollider(ARENA + 0.5, 2, 0, 0.5, 2.5, ARENA + 1);

  // Trees & rocks around yard corners (provide color, scale, and cover)
  const props = [
    { name: 'tree-oak.glb', x: -12.5, z: -12.5, s: 3.1, r: 0.7 },
    { name: 'tree-pine.glb', x: 12.5, z: -12.5, s: 3.0, r: 0.6 },
    { name: 'tree-oak.glb', x: -13.0, z: 11.5, s: 3.0, r: 0.7 },
    { name: 'tree-pine.glb', x: 13.0, z: 12.0, s: 3.2, r: 0.6 },
    { name: 'tree-pine.glb', x: -10.5, z: 2.0, s: 2.6, r: 0.55 },
    { name: 'tree-oak.glb', x: 11.0, z: -3.5, s: 2.8, r: 0.65 },
    { name: 'stone.glb', x: -9.0, z: 8.5, s: 2.2, r: 0.85 },
    { name: 'stone.glb', x: 9.5, z: 8.5, s: 2.0, r: 0.8 },
    { name: 'stone.glb', x: 8.5, z: -9.5, s: 2.3, r: 0.9 },
  ];
  for (const p of props) {
    placeMesh(p.name, p.x, 0, p.z, (p.x + p.z) * 0.4, p.s, true);
    const body = physicsWorld.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(p.x, 1.0, p.z)
    );
    physicsWorld.createCollider(RAPIER.ColliderDesc.cylinder(1.0, p.r), body);
  }

  // Zombie spawn pads at the 4 yard edge gates + corners
  const spawnPoints = [
    new THREE.Vector3(0, 0.1, -15.6),
    new THREE.Vector3(0, 0.1, 15.6),
    new THREE.Vector3(-15.6, 0.1, 0),
    new THREE.Vector3(15.6, 0.1, 0),
    new THREE.Vector3(-14.5, 0.1, -14.5),
    new THREE.Vector3(14.5, 0.1, -14.5),
    new THREE.Vector3(-14.5, 0.1, 14.5),
    new THREE.Vector3(14.5, 0.1, 14.5),
  ];

  // Key navigation waypoints so zombies smoothly enter doors and climb stairs
  const nav = {
    frontDoorOut: new THREE.Vector3(-1, 0, 5.1),
    frontDoorIn: new THREE.Vector3(-1, 0, 2.2),
    sideDoorOut: new THREE.Vector3(5.1, 0, 3),
    sideDoorIn: new THREE.Vector3(3.0, 0, 2.2),
    innerDoorWest: new THREE.Vector3(-0.9, 0, 2.0),
    innerDoorEast: new THREE.Vector3(0.9, 0, 2.0),
    stairBottom: new THREE.Vector3(3.0, 0, 2.4),
    stairTop: new THREE.Vector3(3.0, SECOND_FLOOR_Y, -2.7),
  };

  return {
    shootBlockers,
    spawnPoints,
    nav,
    update(dt, actors) {
      // Smoothly swing doors open whenever player or any zombie is nearby
      for (const door of doors) {
        let someoneNear = false;
        for (const pos of actors) {
          const dx = pos.x - door.worldPos.x;
          const dz = pos.z - door.worldPos.z;
          if (dx * dx + dz * dz < 6.25 && Math.abs(pos.y - door.worldPos.y) < 2.2) {
            someoneNear = true;
            break;
          }
        }
        const target = someoneNear ? -Math.PI * 0.52 : 0;
        door.openAngle += (target - door.openAngle) * Math.min(1, dt * 8);
        door.pivot.rotation.y = door.baseRotY + door.openAngle;
      }
    },
  };
}

