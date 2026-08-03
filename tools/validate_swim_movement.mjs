import assert from "node:assert/strict";

import * as THREE from "../vendor/three.module.js";

import { GAME_CONFIG } from "../src/game/config.js";
import { GridNavMesh } from "../src/game/navmesh.js";

function makeNav({ exterior = true, floorAt = () => 0 } = {}) {
  const nav = new GridNavMesh(new THREE.Scene());
  nav.exterior = exterior;
  nav.cellSize = 1;
  nav.bounds.set(
    new THREE.Vector3(-25, -20, -25),
    new THREE.Vector3(25, 45, 25),
  );
  for (let iz = 0; iz < 50; iz += 1) {
    for (let ix = 0; ix < 50; ix += 1) {
      const x = -25 + ix + 0.5;
      const z = -25 + iz + 0.5;
      nav.cells.set(`${ix}:${iz}`, { ix, iz, x, y: floorAt(x, z), z, blocked: false });
    }
  }
  return nav;
}

function alignment(start, end, requested) {
  const actual = end.clone().sub(start);
  return actual.lengthSq() > 1e-8 ? actual.normalize().dot(requested) : 1;
}

function editableBox(nav, {
  name = "NAV_COLLIDER__TEST",
  position = [0, 1, 0],
  scale = [1, 3, 3],
  rotationY = 0,
} = {}) {
  const collider = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  collider.name = name;
  collider.position.fromArray(position);
  collider.scale.fromArray(scale);
  collider.rotation.y = rotationY;
  collider.userData = {
    navEditable: true,
    navRegionType: "collider",
    navCollisionShape: "box",
  };
  nav.debugRoot.add(collider);
  collider.updateMatrixWorld(true);
  nav.refreshEditableRegions();
  return collider;
}

assert.equal(GAME_CONFIG.movement.exteriorDistance, 32, "exterior allowance must be twice the previous 16 m distance");
assert.equal(GAME_CONFIG.movement.interiorDistance, 16, "interior allowance must remain 16 m");
assert.equal("distance" in GAME_CONFIG.movement, false, "the obsolete automatic-move distance must not remain");
assert.ok(GAME_CONFIG.movement.swimSpeed >= 11 && GAME_CONFIG.movement.swimSpeed <= 13, "manual swim speed must use the faster cruising range");

const openWater = makeNav();
const start = new THREE.Vector3(0.1, GAME_CONFIG.movement.floorClearance, 0.1);
const forward = new THREE.Vector3(0, 0, -1);
const forwardEnd = openWater.clampSwim(start, forward, GAME_CONFIG.movement.interiorDistance);
assert.ok(forwardEnd.z < start.z - 15.5, "forward must travel in the requested world direction");
assert.ok(alignment(start, forwardEnd, forward) > 0.999, "forward alignment must never become negative");

const blocked = makeNav();
blocked.obstacleBoxes.push({
  object: null,
  box: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 3, -0.2)),
});
const blockedStart = new THREE.Vector3(0, GAME_CONFIG.movement.floorClearance, 0.8);
const blockedEnd = blocked.clampSwim(blockedStart, forward, GAME_CONFIG.movement.interiorDistance);
assert.ok(blockedEnd.z <= blockedStart.z, "a blocked forward request must never move backwards");
assert.ok(alignment(blockedStart, blockedEnd, forward) >= 0, "blocked alignment must not be negative");

const up = new THREE.Vector3(0, 1, 0);
const upwardEnd = openWater.clampSwim(start, up, GAME_CONFIG.movement.interiorDistance);
assert.ok(upwardEnd.y > start.y + 15.5, "looking up must swim upward");

const trench = makeNav({ floorAt: (x) => (x < 0 ? 10 : 0) });
const trenchStart = new THREE.Vector3(-4, 12, 0);
const trenchEnd = trench.clampSwim(trenchStart, new THREE.Vector3(1, 0, 0), 12);
assert.ok(Math.abs(trenchEnd.y - trenchStart.y) < 1e-6, "crossing a trench must preserve depth without gravity");

const downwardEnd = openWater.clampSwim(
  new THREE.Vector3(0, 8, 0),
  new THREE.Vector3(0, -1, 0),
  GAME_CONFIG.movement.interiorDistance,
);

const sliding = makeNav();
sliding.obstacleBoxes.push({
  object: null,
  box: new THREE.Box3(new THREE.Vector3(-20, -1, -0.2), new THREE.Vector3(20, 3, 0.2)),
});
const slideStart = new THREE.Vector3(0, GAME_CONFIG.movement.floorClearance, 1.2);
const slideResult = sliding.moveWithSlide(slideStart, new THREE.Vector3(5, 0, -5));
assert.equal(slideResult.collided, true, "diagonal wall contact must be reported");
assert.ok(slideResult.position.x > 2, "collision must preserve tangent movement along the wall");
assert.ok(slideResult.position.z >= 0.9, "sliding must not penetrate the expanded collider");
assert.ok(slideResult.travelled > 2, "actual travelled distance must include the accepted slide");
assert.equal(
  downwardEnd.y,
  GAME_CONFIG.movement.floorClearance,
  "downward swimming must stop at floor clearance",
);

// F3 collider regressions: the authored terrain grid supplies floor height only;
// all runtime collision comes from the editable local-frame proxies.
const editable = makeNav();
const legacyBlockedCell = [...editable.cells.values()].find((cell) => Math.abs(cell.x) < 0.6 && Math.abs(cell.z - 0.5) < 0.1);
legacyBlockedCell.blocked = true;
editable.buildDebugGeometry();
const editableStart = new THREE.Vector3(-3.5, GAME_CONFIG.movement.floorClearance, 0.5);
const noProxyEnd = editable.clampSwim(editableStart, new THREE.Vector3(1, 0, 0), 7);
assert.ok(noProxyEnd.x > 3, "a stale blocked terrain cell must not create an invisible exterior wall");

const proxy = editableBox(editable, { position: [0, 1, 0.5], scale: [1, 3, 4] });
proxy.material.visible = false;
const proxyRaycaster = new THREE.Raycaster(
  new THREE.Vector3(0, 1, 8),
  new THREE.Vector3(0, 0, -1),
);
assert.ok(
  proxyRaycaster.intersectObject(proxy, false).length > 0,
  "an invisible-material F3 proxy must remain raycast-selectable",
);
assert.equal(editable.isBlockedAt(new THREE.Vector3(0, GAME_CONFIG.movement.floorClearance, 0.5)), true, "an active F3 proxy must collide");
proxy.position.x = 8;
proxy.updateMatrixWorld(true);
editable.refreshEditableRegions();
assert.equal(editable.isBlockedAt(new THREE.Vector3(0, GAME_CONFIG.movement.floorClearance, 0.5)), false, "moving an F3 proxy must free its old position");
assert.equal(editable.isBlockedAt(new THREE.Vector3(8, GAME_CONFIG.movement.floorClearance, 0.5)), true, "moving an F3 proxy must block its new position");

proxy.position.set(0, 1, 0.5);
proxy.scale.set(0.5, 3, 6);
proxy.rotation.y = Math.PI / 2;
proxy.updateMatrixWorld(true);
editable.refreshEditableRegions();
assert.equal(editable.isBlockedAt(new THREE.Vector3(2.2, GAME_CONFIG.movement.floorClearance, 0.5)), true, "rotation and scale must affect the exact OBB collider");
assert.equal(editable.isBlockedAt(new THREE.Vector3(0, GAME_CONFIG.movement.floorClearance, 2.7)), false, "a rotated OBB must not fall back to an oversized world AABB");

proxy.visible = false;
proxy.userData.runtimeDeleted = true;
editable.refreshEditableRegions();
assert.equal(editable.isBlockedAt(new THREE.Vector3(0, GAME_CONFIG.movement.floorClearance, 0.5)), false, "deleting an F3 proxy must disable collision");
proxy.visible = true;
proxy.userData.runtimeDeleted = false;
const duplicate = proxy.clone(false);
duplicate.geometry = proxy.geometry;
duplicate.material = proxy.material;
duplicate.name = "NAV_COLLIDER__TEST__COPY";
duplicate.position.set(-8, 1, 0.5);
duplicate.rotation.set(0, 0, 0);
duplicate.scale.set(1, 3, 4);
editable.debugRoot.add(duplicate);
editable.refreshEditableRegions();
assert.equal(editable.isBlockedAt(new THREE.Vector3(-8, GAME_CONFIG.movement.floorClearance, 0.5)), true, "a duplicated F3 proxy must collide at its copied position");

editable.editableRegions[0].visible = false;
editable.editableRegions[0].userData.runtimeDeleted = true;
assert.equal(editable.cellAt(editableStart), null, "deleting every editable walkable region must not restore the original terrain implicitly");

console.log(JSON.stringify({
  valid: true,
  exteriorDistance: GAME_CONFIG.movement.exteriorDistance,
  interiorDistance: GAME_CONFIG.movement.interiorDistance,
  swimSpeed: GAME_CONFIG.movement.swimSpeed,
  forwardAlignment: alignment(start, forwardEnd, forward),
  blockedDisplacement: blockedEnd.distanceTo(blockedStart),
  upwardGain: upwardEnd.y - start.y,
  trenchHeightDelta: trenchEnd.y - trenchStart.y,
  slideTravelled: slideResult.travelled,
  slideEnd: slideResult.position.toArray(),
}, null, 2));
