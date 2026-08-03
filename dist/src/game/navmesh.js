// Use the checked-in Three build directly so the collision audit can execute
// in Node as well as through the browser import map.
import * as THREE from "../../vendor/three.module.js";
import { GAME_CONFIG } from "./config.js";

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

function inheritedUserData(object, key) {
  for (let node = object; node; node = node.parent) {
    const value = node.userData?.[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function ancestryNameMatches(object, expression) {
  for (let node = object; node; node = node.parent) {
    if (expression.test(node.name || "")) return true;
  }
  return false;
}

function isFloor(object) {
  const hint = String(inheritedUserData(object, "collision_hint") ?? "").toLowerCase();
  const semantic = String(inheritedUserData(object, "semantic") ?? "");
  return object.isMesh && (
    hint === "terrain"
    || hint === "floor"
    || semantic === "walkable_terrain"
    || semantic === "walkable_floor"
    || ancestryNameMatches(object, /^(TERRAIN__SEAFLOOR|FLOOR__MAIN|FLOOR__BEACON)/)
  );
}

function isEditorOrGameplayMesh(object) {
  if (object.userData?.runtimeInternal) return true;
  return /^(NAV_DEBUG|PLAYER|SONAR|PART__|GAS__|CORPSE__|SHIP__)/.test(object.name);
}

function shouldCollide(object, exterior) {
  if (!object.isMesh || isFloor(object) || isEditorOrGameplayMesh(object)) return false;
  const collisionHint = String(inheritedUserData(object, "collision_hint") ?? "").toLowerCase();
  if (["none", "foliage", "decoration"].includes(collisionHint)) return false;
  if (collisionHint === "ceiling" || ancestryNameMatches(object, /^CEILING__/)) return false;
  const semantic = String(inheritedUserData(object, "semantic") ?? "");
  if (exterior && ancestryNameMatches(object, /^PROP__coral_(garden|stone)/i)) return false;
  // Ring-shaped frames and signal housings have large empty centres. An AABB
  // would fill those openings with an invisible wall, so only the visible
  // sealed door itself remains solid.
  if ([
    "floor_marking",
    "emissive_light",
    "ceiling",
    "entry_frame",
    "door_frame",
    "structure_ring",
    "door_signal",
    "shell_signal",
  ].includes(semantic)) return false;
  if (collisionHint === "wall") return true;
  if (exterior) {
    return [
      "architecture",
      "modular_prop",
      "seafloor_rock",
      "sealed_exterior_door",
      "shelter_outcrop",
      "geology_landmark",
    ].includes(semantic) || ancestryNameMatches(object, /^(SHELL__|PROP__|ROCK__)/);
  }
  return [
    "architecture",
    "interior_wall",
    "wall_rib",
    "modular_prop",
    "furniture",
    "debris",
    "entry_frame",
    "sealed_interior_door",
    "mission_artifact",
    "research_sample",
    "relay_core",
    "relay_array",
    "relay_crystal",
  ].includes(semantic) || ancestryNameMatches(object, /^(WALL__|PARTITION__|PROP__|DOOR_)/);
}

function collisionShapeFor(object, exterior) {
  const hint = String(inheritedUserData(object, "collision_hint") ?? "").toLowerCase();
  const semantic = String(inheritedUserData(object, "semantic") ?? "");
  const roundedRock = exterior && (
    hint === "rock"
    || ["seafloor_rock", "shelter_outcrop", "geology_landmark"].includes(semantic)
  );
  const roundedShell = exterior
    && ["architecture", "exterior_shell"].includes(semantic)
    && ancestryNameMatches(object, /(DOME|CORE|POD|TANK|RESEARCH_MAIN|RESEARCH_BIO)/i);
  return {
    hint,
    semantic,
    shape: roundedRock || roundedShell ? "ellipsoid" : "box",
    colliderScale: roundedRock ? 0.86 : roundedShell ? 0.99 : 1,
  };
}

function collisionTransformFor(object, shape, colliderScale = 1) {
  object.geometry?.computeBoundingBox?.();
  const localBounds = object.geometry?.boundingBox?.clone();
  if (!localBounds || localBounds.isEmpty()) return null;
  const localCenter = localBounds.getCenter(new THREE.Vector3());
  const localSize = localBounds.getSize(new THREE.Vector3());
  if (Math.max(localSize.x, localSize.y, localSize.z) <= 0.03) return null;

  // Keep the collider in the authored mesh's local frame. Unlike a world AABB,
  // this stays tight around rotated doors, rocks and station modules.
  const matrix = object.matrixWorld.clone()
    .multiply(new THREE.Matrix4().makeTranslation(localCenter.x, localCenter.y, localCenter.z))
    .multiply(new THREE.Matrix4().makeScale(localSize.x, localSize.y, localSize.z));
  if (shape === "ellipsoid") {
    matrix.multiply(new THREE.Matrix4().makeScale(colliderScale, colliderScale, colliderScale));
  }
  return { matrix, localBounds };
}

function segmentIntersectsExpandedBox(start, end, expansion) {
  const delta = end.clone().sub(start);
  const minimum = new THREE.Vector3(-0.5 - expansion.x, -0.5 - expansion.y, -0.5 - expansion.z);
  const maximum = new THREE.Vector3(0.5 + expansion.x, 0.5 + expansion.y, 0.5 + expansion.z);
  let tMin = 0;
  let tMax = 1;
  for (const axis of ["x", "y", "z"]) {
    if (Math.abs(delta[axis]) < 1e-8) {
      if (start[axis] < minimum[axis] || start[axis] > maximum[axis]) return false;
      continue;
    }
    const inverse = 1 / delta[axis];
    let near = (minimum[axis] - start[axis]) * inverse;
    let far = (maximum[axis] - start[axis]) * inverse;
    if (near > far) [near, far] = [far, near];
    tMin = Math.max(tMin, near);
    tMax = Math.min(tMax, far);
    if (tMin > tMax) return false;
  }
  return true;
}

function segmentIntersectsExpandedEllipsoid(start, end, expansion) {
  const radii = new THREE.Vector3(
    0.5 + expansion.x,
    0.5 + expansion.y,
    0.5 + expansion.z,
  );
  const scaledStart = start.clone().divide(radii);
  const scaledDelta = end.clone().sub(start).divide(radii);
  const lengthSq = scaledDelta.lengthSq();
  const t = lengthSq > 1e-10
    ? THREE.MathUtils.clamp(-scaledStart.dot(scaledDelta) / lengthSq, 0, 1)
    : 0;
  return scaledStart.addScaledVector(scaledDelta, t).lengthSq() <= 1;
}

function cellKey(ix, iz) {
  return `${ix}:${iz}`;
}

function disposeObject(object) {
  object.traverse((node) => {
    node.geometry?.dispose?.();
    if (Array.isArray(node.material)) node.material.forEach((material) => material.dispose?.());
    else node.material?.dispose?.();
  });
  object.removeFromParent();
}

export class GridNavMesh {
  constructor(scene, onProgress = null) {
    this.scene = scene;
    this.onProgress = onProgress;
    this.levelId = null;
    this.exterior = false;
    this.cellSize = 1;
    this.bounds = new THREE.Box3();
    this.cells = new Map();
    this.obstacleBoxes = [];
    this.floorMeshes = [];
    this.editableRegions = [];
    this.editableColliders = [];
    this.colliderRecords = [];
    this.colliderVisualRoot = null;
    this.editableStateReady = false;
    this.debugVisible = false;
    this.debugRoot = new THREE.Group();
    this.debugRoot.name = "NAV_DEBUG__ROOT";
    this.debugRoot.userData.runtimeInternal = true;
    this.debugRoot.visible = false;
    this.scene.add(this.debugRoot);
    this.lastPath = null;
  }

  async rasterizeExteriorCells(width, depth) {
    const totalTriangles = this.floorMeshes.reduce((sum, floor) => {
      const index = floor.geometry.index;
      const position = floor.geometry.getAttribute("position");
      return sum + Math.floor((index?.count ?? position?.count ?? 0) / 3);
    }, 0);
    let processedTriangles = 0;
    const vertex = new THREE.Vector3();

    for (const floor of this.floorMeshes) {
      const geometry = floor.geometry;
      const position = geometry.getAttribute("position");
      if (!position) continue;
      const index = geometry.index;
      const world = new Float32Array(position.count * 3);
      for (let vertexIndex = 0; vertexIndex < position.count; vertexIndex += 1) {
        vertex.fromBufferAttribute(position, vertexIndex).applyMatrix4(floor.matrixWorld);
        world[vertexIndex * 3] = vertex.x;
        world[vertexIndex * 3 + 1] = vertex.y;
        world[vertexIndex * 3 + 2] = vertex.z;
      }

      const triangleCount = Math.floor((index?.count ?? position.count) / 3);
      for (let triangleIndex = 0; triangleIndex < triangleCount; triangleIndex += 1) {
        const ia = index ? index.getX(triangleIndex * 3) : triangleIndex * 3;
        const ib = index ? index.getX(triangleIndex * 3 + 1) : triangleIndex * 3 + 1;
        const ic = index ? index.getX(triangleIndex * 3 + 2) : triangleIndex * 3 + 2;
        const ax = world[ia * 3];
        const ay = world[ia * 3 + 1];
        const az = world[ia * 3 + 2];
        const bx = world[ib * 3];
        const by = world[ib * 3 + 1];
        const bz = world[ib * 3 + 2];
        const cx = world[ic * 3];
        const cy = world[ic * 3 + 1];
        const cz = world[ic * 3 + 2];
        const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(denominator) > 1e-9) {
          const minimumX = Math.min(ax, bx, cx);
          const maximumX = Math.max(ax, bx, cx);
          const minimumZ = Math.min(az, bz, cz);
          const maximumZ = Math.max(az, bz, cz);
          const minIx = Math.max(0, Math.ceil((minimumX - this.bounds.min.x) / this.cellSize - 0.5));
          const maxIx = Math.min(width - 1, Math.floor((maximumX - this.bounds.min.x) / this.cellSize - 0.5));
          const minIz = Math.max(0, Math.ceil((minimumZ - this.bounds.min.z) / this.cellSize - 0.5));
          const maxIz = Math.min(depth - 1, Math.floor((maximumZ - this.bounds.min.z) / this.cellSize - 0.5));

          for (let iz = minIz; iz <= maxIz; iz += 1) {
            const z = this.bounds.min.z + (iz + 0.5) * this.cellSize;
            for (let ix = minIx; ix <= maxIx; ix += 1) {
              const x = this.bounds.min.x + (ix + 0.5) * this.cellSize;
              const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denominator;
              const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denominator;
              const wc = 1 - wa - wb;
              if (wa < -1e-5 || wb < -1e-5 || wc < -1e-5) continue;
              const y = wa * ay + wb * by + wc * cy;
              const key = cellKey(ix, iz);
              const existing = this.cells.get(key);
              if (!existing || y > existing.y) {
                this.cells.set(key, { ix, iz, x, y, z, blocked: false });
              }
            }
          }
        }

        processedTriangles += 1;
        if (processedTriangles % 6000 === 0) {
          this.onProgress?.(
            processedTriangles / Math.max(1, totalTriangles),
            "Растеризация рельефа для 3D-плавания",
          );
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      }
    }
  }

  async build(levelRoot, levelId, exterior, carvePoints = []) {
    this.clear();
    this.levelId = levelId;
    this.exterior = exterior;
    this.cellSize = exterior
      ? GAME_CONFIG.navmesh.exteriorCell
      : GAME_CONFIG.navmesh.interiorCell;
    levelRoot.updateMatrixWorld(true);

    levelRoot.traverse((object) => {
      if (isFloor(object) && object.visible !== false) this.floorMeshes.push(object);
    });
    if (!this.floorMeshes.length) throw new Error(`No walkable floor found in ${levelId}`);

    this.bounds.makeEmpty();
    for (const floor of this.floorMeshes) this.bounds.union(new THREE.Box3().setFromObject(floor));

    const obstacleObjects = [];
    levelRoot.traverse((object) => {
      if (object.visible !== false && shouldCollide(object, exterior)) obstacleObjects.push(object);
    });
    this.obstacleBoxes = obstacleObjects
      .map((object) => {
        const classification = collisionShapeFor(object, exterior);
        return {
          object,
          box: new THREE.Box3().setFromObject(object),
          ...classification,
          transform: collisionTransformFor(
            object,
            classification.shape,
            classification.colliderScale,
          ),
        };
      })
      .filter((entry) => !entry.box.isEmpty() && entry.transform);

    const width = Math.ceil((this.bounds.max.x - this.bounds.min.x) / this.cellSize);
    const depth = Math.ceil((this.bounds.max.z - this.bounds.min.z) / this.cellSize);
    const total = width * depth;
    if (exterior) {
      await this.rasterizeExteriorCells(width, depth);
    } else {
      const raycaster = new THREE.Raycaster();
      raycaster.firstHitOnly = true;
      const originY = this.bounds.max.y + 35;
      let processed = 0;
      for (let iz = 0; iz < depth; iz += 1) {
        for (let ix = 0; ix < width; ix += 1) {
          const x = this.bounds.min.x + (ix + 0.5) * this.cellSize;
          const z = this.bounds.min.z + (iz + 0.5) * this.cellSize;
          raycaster.set(new THREE.Vector3(x, originY, z), DOWN);
          const hit = raycaster.intersectObjects(this.floorMeshes, false)[0];
          if (hit) {
            this.cells.set(cellKey(ix, iz), {
              ix,
              iz,
              x,
              y: hit.point.y,
              z,
              blocked: false,
            });
          }
          processed += 1;
        }
        if (iz % 5 === 0) {
          this.onProgress?.(processed / Math.max(1, total), "Расчёт навигационной поверхности");
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
      }
    }

    this.markObstacles();
    for (const point of carvePoints) this.carve(point, exterior ? 4.2 : 1.8);
    this.buildDebugGeometry();
    this.onProgress?.(1, "Навигационная поверхность готова");
    return this.audit();
  }

  markObstacles() {
    const padding = GAME_CONFIG.navmesh.obstaclePadding;
    for (const entry of this.obstacleBoxes) {
      const { box } = entry;
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const minIx = Math.floor((box.min.x - padding - this.bounds.min.x) / this.cellSize);
      const maxIx = Math.floor((box.max.x + padding - this.bounds.min.x) / this.cellSize);
      const minIz = Math.floor((box.min.z - padding - this.bounds.min.z) / this.cellSize);
      const maxIz = Math.floor((box.max.z + padding - this.bounds.min.z) / this.cellSize);
      for (let iz = minIz; iz <= maxIz; iz += 1) {
        for (let ix = minIx; ix <= maxIx; ix += 1) {
          const cell = this.cells.get(cellKey(ix, iz));
          if (!cell) continue;
          const verticallyRelevant = box.max.y > cell.y + 0.18 && box.min.y < cell.y + 2.4;
          if (!verticallyRelevant) continue;
          if (entry.shape === "ellipsoid") {
            const radiusX = Math.max(0.2, size.x * 0.41 + padding);
            const radiusZ = Math.max(0.2, size.z * 0.41 + padding);
            const dx = (cell.x - center.x) / radiusX;
            const dz = (cell.z - center.z) / radiusZ;
            if (dx * dx + dz * dz <= 1) cell.blocked = true;
          } else {
            cell.blocked = true;
          }
        }
      }
    }
  }

  carve(point, radius) {
    if (!point) return;
    const radiusSq = radius * radius;
    for (const cell of this.cells.values()) {
      const dx = cell.x - point.x;
      const dz = cell.z - point.z;
      if (dx * dx + dz * dz <= radiusSq) cell.blocked = false;
    }
  }

  indexFor(position) {
    return {
      ix: Math.floor((position.x - this.bounds.min.x) / this.cellSize),
      iz: Math.floor((position.z - this.bounds.min.z) / this.cellSize),
    };
  }

  cellAt(position) {
    const regions = this.activeEditableRegions();
    if (!regions.length) {
      if (this.editableStateReady) return null;
      const { ix, iz } = this.indexFor(position);
      const cell = this.cells.get(cellKey(ix, iz)) ?? null;
      return cell?.blocked ? null : cell;
    }

    let closest = null;
    let closestVerticalDistance = Infinity;
    for (const region of regions) {
      region.updateMatrixWorld(true);
      const local = position.clone().applyMatrix4(region.matrixWorld.clone().invert());
      const center = region.navSourceCenter;
      const bounds = region.navSourceBounds;
      const ix = Math.floor((local.x + center.x - bounds.min.x) / this.cellSize);
      const iz = Math.floor((local.z + center.z - bounds.min.z) / this.cellSize);
      const source = region.navSourceCellMap.get(cellKey(ix, iz));
      if (!source) continue;
      const surface = new THREE.Vector3(
        source.x - center.x,
        source.y - center.y,
        source.z - center.z,
      ).applyMatrix4(region.matrixWorld);
      const verticalDistance = Math.abs(position.y - surface.y);
      if (verticalDistance >= closestVerticalDistance) continue;
      closestVerticalDistance = verticalDistance;
      closest = {
        ...source,
        x: surface.x,
        y: surface.y,
        z: surface.z,
        blocked: false,
        regionId: region.userData.runtimeEditId ?? region.name,
      };
    }
    return closest;
  }

  nearestPoint(position, maxRings = 14) {
    const regions = this.activeEditableRegions();
    if (regions.length) {
      let best = null;
      let bestDistance = Infinity;
      for (const region of regions) {
        region.updateMatrixWorld(true);
        const center = region.navSourceCenter;
        const bounds = region.navSourceBounds;
        const local = position.clone().applyMatrix4(region.matrixWorld.clone().invert());
        const originIx = Math.floor((local.x + center.x - bounds.min.x) / this.cellSize);
        const originIz = Math.floor((local.z + center.z - bounds.min.z) / this.cellSize);
        for (let ring = 0; ring <= maxRings; ring += 1) {
          let foundInRing = false;
          for (let dz = -ring; dz <= ring; dz += 1) {
            for (let dx = -ring; dx <= ring; dx += 1) {
              if (ring > 0 && Math.abs(dx) !== ring && Math.abs(dz) !== ring) continue;
              const cell = region.navSourceCellMap.get(cellKey(originIx + dx, originIz + dz));
              if (!cell) continue;
              const candidate = new THREE.Vector3(
                cell.x - center.x,
                cell.y - center.y,
                cell.z - center.z,
              ).applyMatrix4(region.matrixWorld).addScaledVector(UP, GAME_CONFIG.movement.floorClearance);
              if (this.isBlockedAt(candidate)) continue;
              foundInRing = true;
              const distance = candidate.distanceToSquared(position);
              if (distance < bestDistance) {
                bestDistance = distance;
                best = candidate;
              }
            }
          }
          if (foundInRing) break;
        }
      }
      return best ?? position.clone();
    }

    const index = this.indexFor(position);
    let best = null;
    let bestDistance = Infinity;
    for (let ring = 0; ring <= maxRings; ring += 1) {
      for (let dz = -ring; dz <= ring; dz += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (ring > 0 && Math.abs(dx) !== ring && Math.abs(dz) !== ring) continue;
          const cell = this.cells.get(cellKey(index.ix + dx, index.iz + dz));
          if (!cell || cell.blocked) continue;
          const distance = (cell.x - position.x) ** 2 + (cell.z - position.z) ** 2;
          if (distance < bestDistance) {
            bestDistance = distance;
            best = cell;
          }
        }
      }
      if (best) break;
    }
    return best ? new THREE.Vector3(best.x, best.y + 0.68, best.z) : position.clone();
  }

  isBlockedAt(position) {
    if (this.editableStateReady) {
      const radius = GAME_CONFIG.movement.playerRadius;
      const bodyBottom = position.y - GAME_CONFIG.movement.bodyBottom;
      const bodyTop = position.y + GAME_CONFIG.movement.bodyTop;
      const lower = bodyBottom + radius;
      const upper = bodyTop - radius;
      const capsuleBottom = new THREE.Vector3(position.x, Math.min(lower, upper), position.z);
      const capsuleTop = new THREE.Vector3(position.x, Math.max(lower, upper), position.z);

      return this.colliderRecords.some((record) => {
        const { bounds, inverse, expansion, shape } = record;
        if (
          position.x < bounds.min.x - radius
          || position.x > bounds.max.x + radius
          || position.z < bounds.min.z - radius
          || position.z > bounds.max.z + radius
          || bodyTop < bounds.min.y
          || bodyBottom > bounds.max.y
        ) return false;
        const start = capsuleBottom.clone().applyMatrix4(inverse);
        const end = capsuleTop.clone().applyMatrix4(inverse);
        return shape === "ellipsoid"
          ? segmentIntersectsExpandedEllipsoid(start, end, expansion)
          : segmentIntersectsExpandedBox(start, end, expansion);
      });
    }

    const radius = GAME_CONFIG.movement.playerRadius;
    const bodyBottom = position.y - GAME_CONFIG.movement.bodyBottom;
    const bodyTop = position.y + GAME_CONFIG.movement.bodyTop;
    return this.obstacleBoxes.some(({ box }) => (
      position.x >= box.min.x - radius
      && position.x <= box.max.x + radius
      && position.z >= box.min.z - radius
      && position.z <= box.max.z + radius
      && bodyTop >= box.min.y
      && bodyBottom <= box.max.y
    ));
  }

  constrainedCandidate(position) {
    const candidate = position.clone();
    const floorCell = this.cellAt(candidate);
    if (!floorCell) return null;
    const minimumY = floorCell.y + GAME_CONFIG.movement.floorClearance;
    const maximumY = this.exterior
      ? GAME_CONFIG.movement.exteriorWorldCeiling
      : floorCell.y + GAME_CONFIG.movement.interiorSwimHeight;
    candidate.y = THREE.MathUtils.clamp(candidate.y, minimumY, maximumY);
    return this.isBlockedAt(candidate) ? null : candidate;
  }

  moveWithSlide(start, displacement) {
    const requested = displacement.clone();
    const requestedDistance = requested.length();
    if (requestedDistance <= 1e-7) {
      return { position: start.clone(), travelled: 0, collided: false };
    }

    const current = start.clone();
    let travelled = 0;
    let collided = false;
    const stepCount = Math.max(1, Math.ceil(requestedDistance / Math.min(0.28, this.cellSize * 0.2)));
    const step = requested.multiplyScalar(1 / stepCount);

    for (let index = 0; index < stepCount; index += 1) {
      const direct = this.constrainedCandidate(current.clone().add(step));
      if (direct) {
        travelled += current.distanceTo(direct);
        current.copy(direct);
        continue;
      }

      collided = true;
      // The collision representation is axis-aligned. Removing the component
      // aimed into one box face preserves the tangent component, producing a
      // stable slide along rocks, walls and station hulls instead of freezing.
      const slideVectors = [
        new THREE.Vector3(0, step.y, step.z),
        new THREE.Vector3(step.x, 0, step.z),
        new THREE.Vector3(step.x, step.y, 0),
        new THREE.Vector3(step.x, 0, 0),
        new THREE.Vector3(0, step.y, 0),
        new THREE.Vector3(0, 0, step.z),
      ].filter((vector) => vector.lengthSq() > 1e-10)
        .sort((a, b) => b.lengthSq() - a.lengthSq());

      let slid = null;
      for (const slide of slideVectors) {
        const candidate = this.constrainedCandidate(current.clone().add(slide));
        if (!candidate) continue;
        slid = candidate;
        break;
      }
      if (!slid) continue;
      travelled += current.distanceTo(slid);
      current.copy(slid);
    }

    return { position: current, travelled, collided };
  }

  clampSwim(start, direction, distance) {
    const swimDirection = direction.clone();
    if (swimDirection.lengthSq() < 0.0001 || distance <= 0) return start.clone();
    swimDirection.normalize();

    return this.moveWithSlide(start, swimDirection.multiplyScalar(distance)).position;
  }

  // Kept as a compatibility alias for editor integrations. Gameplay uses the
  // explicit 3D swimming method above.
  clampMove(start, direction, distance) {
    return this.clampSwim(start, direction, distance);
  }

  buildDebugGeometry() {
    while (this.debugRoot.children.length) disposeObject(this.debugRoot.children[0]);
    const positions = [];
    const half = this.cellSize * 0.48;
    const lift = GAME_CONFIG.navmesh.debugLift;
    let walkable = 0;
    const center = this.bounds.getCenter(new THREE.Vector3());
    const sourceCells = [];
    const sourceCellMap = new Map();
    for (const cell of this.cells.values()) {
      walkable += 1;
      sourceCells.push(cell);
      sourceCellMap.set(cellKey(cell.ix, cell.iz), cell);
      const x = cell.x - center.x;
      const y = cell.y + lift - center.y;
      const z = cell.z - center.z;
      positions.push(
        x - half, y, z - half,
        x + half, y, z - half,
        x + half, y, z + half,
        x - half, y, z - half,
        x + half, y, z + half,
        x - half, y, z + half,
      );
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color: 0x35ff89,
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
      }),
    );
    mesh.name = "NAV_DEBUG__WALKABLE";
    mesh.position.copy(center);
    mesh.renderOrder = 900;
    mesh.userData.runtimeInternal = false;
    mesh.userData.navEditable = true;
    mesh.userData.navRegionType = "walkable";
    mesh.navSourceCells = sourceCells;
    mesh.navSourceCellMap = sourceCellMap;
    mesh.navSourceCenter = center.clone();
    mesh.navSourceBounds = this.bounds.clone();
    this.debugRoot.add(mesh);
    this.editableRegions = [mesh];

    const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
    const ellipsoidGeometry = new THREE.SphereGeometry(0.5, 12, 8);
    // Physics/editor proxies stay as individual meshes for picking and
    // transforms, but their material is not rendered. A pair of InstancedMesh
    // layers below draws the same red shapes in two draw calls.
    const proxyMaterial = new THREE.MeshBasicMaterial({ visible: false });
    this.editableColliders = [];
    this.obstacleBoxes.forEach((entry, index) => {
      const collider = new THREE.Mesh(
        entry.shape === "ellipsoid" ? ellipsoidGeometry : boxGeometry,
        proxyMaterial,
      );
      const sourceName = entry.object.name || entry.semantic || "OBJECT";
      collider.name = `NAV_COLLIDER__${String(index + 1).padStart(4, "0")}__${sourceName}`;
      entry.transform.matrix.decompose(collider.position, collider.quaternion, collider.scale);
      collider.renderOrder = 901;
      collider.userData = {
        runtimeInternal: false,
        navEditable: true,
        navRegionType: "collider",
        navCollisionShape: entry.shape,
        navSourceName: sourceName,
        semantic: entry.semantic,
        collisionHint: entry.hint,
      };
      this.debugRoot.add(collider);
      this.editableColliders.push(collider);
    });
    this.editableStateReady = true;
    this.refreshColliderCache();
    this.refreshColliderVisuals();
    this.debugRoot.visible = this.debugVisible;
    this.walkableCount = walkable;
  }

  cloneEditableRegion(source) {
    const clone = new THREE.Mesh(source.geometry, source.material);
    clone.position.copy(source.position);
    clone.quaternion.copy(source.quaternion);
    clone.scale.copy(source.scale);
    clone.renderOrder = source.renderOrder;
    clone.userData = { ...source.userData, navEditable: true, runtimeInternal: false };
    if (source.userData?.navRegionType === "walkable") {
      clone.navSourceCells = source.navSourceCells;
      clone.navSourceCellMap = source.navSourceCellMap;
      clone.navSourceCenter = source.navSourceCenter.clone();
      clone.navSourceBounds = source.navSourceBounds.clone();
    }
    return clone;
  }

  refreshEditableRegions() {
    this.editableRegions = [];
    this.editableColliders = [];
    this.debugRoot.traverse((object) => {
      if (!object.isMesh || !object.userData?.navEditable) return;
      if (object.userData.navRegionType === "collider") this.editableColliders.push(object);
      else if (object.userData.navRegionType === "walkable") this.editableRegions.push(object);
    });
    this.refreshColliderCache();
    this.refreshColliderVisuals();
    return this.editableRegions;
  }

  activeEditableRegions() {
    return this.editableRegions.filter((region) => (
      region.visible !== false
      && !region.userData?.runtimeDeleted
      && region.navSourceCellMap instanceof Map
    ));
  }

  activeEditableColliders() {
    return this.editableColliders.filter((collider) => (
      collider.visible !== false
      && !collider.userData?.runtimeDeleted
      && collider.userData?.navRegionType === "collider"
    ));
  }

  refreshColliderCache() {
    const radius = GAME_CONFIG.movement.playerRadius;
    this.colliderRecords = this.activeEditableColliders().map((collider) => {
      collider.updateMatrixWorld(true);
      const inverse = collider.matrixWorld.clone().invert();
      const elements = inverse.elements;
      return {
        collider,
        bounds: new THREE.Box3().setFromObject(collider),
        inverse,
        expansion: new THREE.Vector3(
          radius * Math.hypot(elements[0], elements[4], elements[8]),
          radius * Math.hypot(elements[1], elements[5], elements[9]),
          radius * Math.hypot(elements[2], elements[6], elements[10]),
        ),
        shape: collider.userData?.navCollisionShape,
      };
    });
    return this.colliderRecords;
  }

  refreshColliderVisuals() {
    if (this.colliderVisualRoot) disposeObject(this.colliderVisualRoot);
    const root = new THREE.Group();
    root.name = "NAV_DEBUG__COLLIDER_VISUALS";
    root.userData.runtimeInternal = true;
    root.renderOrder = 901;

    const material = new THREE.MeshBasicMaterial({
      color: 0xff405b,
      wireframe: true,
      transparent: true,
      opacity: 0.68,
      depthTest: false,
      depthWrite: false,
    });
    const groups = [
      {
        name: "NAV_DEBUG__BOX_COLLIDERS",
        colliders: this.activeEditableColliders().filter((collider) => collider.userData?.navCollisionShape !== "ellipsoid"),
        geometry: new THREE.BoxGeometry(1, 1, 1),
      },
      {
        name: "NAV_DEBUG__ELLIPSOID_COLLIDERS",
        colliders: this.activeEditableColliders().filter((collider) => collider.userData?.navCollisionShape === "ellipsoid"),
        geometry: new THREE.SphereGeometry(0.5, 8, 6),
      },
    ];
    for (const group of groups) {
      if (!group.colliders.length) {
        group.geometry.dispose();
        continue;
      }
      const instances = new THREE.InstancedMesh(group.geometry, material, group.colliders.length);
      instances.name = group.name;
      instances.userData.runtimeInternal = true;
      instances.renderOrder = 901;
      group.colliders.forEach((collider, index) => {
        collider.updateMatrix();
        instances.setMatrixAt(index, collider.matrix);
      });
      instances.instanceMatrix.needsUpdate = true;
      root.add(instances);
    }
    this.debugRoot.add(root);
    this.colliderVisualRoot = root;
    return root;
  }

  exportEditableSnapshot() {
    return [...this.activeEditableRegions(), ...this.activeEditableColliders()].map((object) => {
      object.updateMatrixWorld(true);
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      object.matrixWorld.decompose(position, quaternion, scale);
      return {
        id: object.userData?.runtimeEditId ?? object.name,
        name: object.name,
        role: object.userData?.navRegionType,
        shape: object.userData?.navCollisionShape ?? null,
        source: object.userData?.navSourceName ?? null,
        position: position.toArray(),
        quaternion: quaternion.toArray(),
        scale: scale.toArray(),
      };
    });
  }

  showPath(start, end) {
    if (this.lastPath) disposeObject(this.lastPath);
    const points = [
      start.clone().addScaledVector(UP, 0.2),
      end.clone().addScaledVector(UP, 0.2),
    ];
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    this.lastPath = new THREE.Line(
      geometry,
      new THREE.LineBasicMaterial({ color: 0x48e9ff, depthTest: false, linewidth: 2 }),
    );
    this.lastPath.name = "NAV_DEBUG__LAST_MOVE";
    this.lastPath.userData.runtimeInternal = true;
    this.lastPath.renderOrder = 902;
    this.debugRoot.add(this.lastPath);
  }

  toggleDebug(force) {
    this.debugVisible = force ?? !this.debugVisible;
    this.debugRoot.visible = this.debugVisible;
    return this.debugVisible;
  }

  audit() {
    const activeRegionCells = this.activeEditableRegions()
      .reduce((sum, region) => sum + (region.navSourceCells?.length ?? 0), 0);
    return {
      levelId: this.levelId,
      cells: this.editableRegions.length
        ? activeRegionCells
        : (this.walkableCount ?? [...this.cells.values()].filter((cell) => !cell.blocked).length),
      blockedCells: [...this.cells.values()].filter((cell) => cell.blocked).length,
      obstacles: this.editableStateReady
        ? this.activeEditableColliders().length
        : this.obstacleBoxes.length,
      cellSize: this.cellSize,
      editableRegions: this.activeEditableRegions().length,
      bounds: {
        min: this.bounds.min.toArray(),
        max: this.bounds.max.toArray(),
      },
    };
  }

  clear() {
    this.cells.clear();
    this.obstacleBoxes = [];
    this.floorMeshes = [];
    this.editableRegions = [];
    this.editableColliders = [];
    this.colliderRecords = [];
    this.colliderVisualRoot = null;
    this.editableStateReady = false;
    while (this.debugRoot.children.length) disposeObject(this.debugRoot.children[0]);
    this.lastPath = null;
  }
}
