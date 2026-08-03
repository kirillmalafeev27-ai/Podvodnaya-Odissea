function findRequired(root, name) {
  const object = root.getObjectByName(name);
  if (!object) throw new Error(`Gameplay asset node is missing: ${name}`);
  return object;
}

function prepareClone(object, runtimeName, extras = {}) {
  const clone = object.clone(true);
  clone.name = runtimeName;
  clone.visible = true;
  clone.userData = { ...clone.userData, ...extras };
  clone.traverse((node) => {
    node.visible = true;
    if (!node.isMesh) return;
    node.geometry = node.geometry.clone();
    node.material = Array.isArray(node.material)
      ? node.material.map((material) => material.clone())
      : node.material.clone();
    node.castShadow = false;
    node.receiveShadow = false;
    node.frustumCulled = true;
  });
  return clone;
}

export class GameplayAssetLibrary {
  constructor(gltfLoader) {
    this.gltfLoader = gltfLoader;
    this.root = null;
    this.loadPromise = null;
  }

  load(url = "./levels/gameplay_assets.glb", onProgress = null) {
    if (this.root) return Promise.resolve(this);
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = new Promise((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => {
          try {
            this.root = findRequired(gltf.scene, "GAMEPLAY_ASSETS_ROOT");
            this.validate();
            resolve(this);
          } catch (error) {
            this.root = null;
            reject(error);
          }
        },
        onProgress ?? undefined,
        reject,
      );
    });
    this.loadPromise.catch(() => {
      this.loadPromise = null;
    });
    return this.loadPromise;
  }

  validate() {
    for (const id of [
      "pressure_hull",
      "propulsion_core",
      "navigation_array",
      "life_support",
      "power_cell",
    ]) {
      findRequired(this.root, `ASSET__PART__${id}`);
    }
    findRequired(this.root, "ASSET__OXYGEN_CYLINDER");
    findRequired(this.root, "ASSET__CORPSE_DIVER");
    const ship = findRequired(this.root, "ASSET__SHIP");
    for (let stage = 1; stage <= 5; stage += 1) findRequired(ship, `SHIP_STAGE__${stage}`);
  }

  part(partId, { carried = false } = {}) {
    const clone = prepareClone(
      findRequired(this.root, `ASSET__PART__${partId}`),
      `PART__${partId}`,
      { partId },
    );
    if (carried) clone.scale.multiplyScalar(0.48);
    return clone;
  }

  oxygen(slotId) {
    return prepareClone(
      findRequired(this.root, "ASSET__OXYGEN_CYLINDER"),
      `GAS__${slotId}`,
      { gasId: slotId },
    );
  }

  corpse(corpseId) {
    return prepareClone(
      findRequired(this.root, "ASSET__CORPSE_DIVER"),
      `CORPSE__${corpseId}`,
      { corpseId },
    );
  }

  ship(deliveredPartIds) {
    const clone = prepareClone(
      findRequired(this.root, "ASSET__SHIP"),
      "SHIP__CONSTRUCTION",
      { deliveredPartIds: [...deliveredPartIds] },
    );
    const deliveredCount = deliveredPartIds.length;
    clone.traverse((node) => {
      const match = /^SHIP_STAGE__(\d+)$/.exec(node.name);
      if (match) node.visible = Number(match[1]) <= deliveredCount;
    });
    return clone;
  }
}
