import { GAME_CONFIG, PART_SLOTS, SHIP_PARTS } from "./config.js";

function seededShuffle(values, seed) {
  const result = [...values];
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function positionArray(position) {
  if (Array.isArray(position)) return position.slice(0, 3).map((value) => Number(value) || 0);
  if (typeof position?.toArray === "function") return position.toArray().slice(0, 3);
  return [Number(position?.x) || 0, Number(position?.y) || 0, Number(position?.z) || 0];
}

function makeCorpse(levelId, position, heading, droppedPartId = null) {
  return {
    id: `corpse-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    levelId,
    position: positionArray(position),
    heading: Number(heading) || 0,
    phase: Math.random() * Math.PI * 2,
    droppedPartId,
    createdAt: new Date().toISOString(),
  };
}

function deathDropOffset(corpse, deathIndex = 0) {
  const side = deathIndex % 2 === 0 ? 1 : -1;
  const angle = corpse.heading + side * (Math.PI * 0.52 + Math.sin(corpse.phase) * 0.16);
  const distance = 1.18 + (Math.cos(corpse.phase * 1.7) + 1) * 0.16;
  return [
    Math.sin(angle) * distance,
    0.12 + Math.sin(corpse.phase * 0.8) * 0.08,
    Math.cos(angle) * distance,
  ];
}

function makeNewState() {
  const seed = Math.floor(Math.random() * 0xffffffff);
  const shuffledParts = seededShuffle(SHIP_PARTS.map((part) => part.id), seed);
  const partLocations = {};
  PART_SLOTS.forEach((slot, index) => {
    partLocations[shuffledParts[index]] = {
      slotId: slot.id,
      levelId: slot.levelId,
      state: "world",
      position: null,
    };
  });

  return {
    version: 4,
    seed,
    oxygen: GAME_CONFIG.oxygen.max,
    levelId: "seafloor_world",
    playerPosition: null,
    playerHeading: 0,
    carriedPartId: null,
    deliveredPartIds: [],
    partLocations,
    consumedGasIds: [],
    corpses: [],
    deaths: 0,
    answers: { correct: 0, wrong: 0 },
    won: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function migrate(value) {
  if (!value || ![2, 3, 4].includes(value.version)) return makeNewState();
  const defaults = makeNewState();
  const legacyWorld = value.version === 2;
  const sourceLocations = value.partLocations ?? defaults.partLocations;
  const partLocations = Object.fromEntries(
    Object.entries(sourceLocations).map(([partId, location]) => [
      partId,
      {
        ...location,
        // v2 positions belonged to the former 220 x 190 map. Keep collected
        // progress, but let every remaining world part resolve its authored
        // slot again on the 520 x 460 terrain.
        position: legacyWorld && location?.state === "world" ? null : location?.position ?? null,
      },
    ]),
  );
  const corpses = legacyWorld
    ? []
    : (Array.isArray(value.corpses) ? value.corpses.map((corpse) => ({ ...corpse })) : []);

  // v3 stored a death-dropped part at exactly the player's death position.
  // On load the old renderer projected that position to the seafloor, which is
  // why a module dropped in mid-water appeared to vanish. Recover those saves
  // by detecting the coincident corpse and upgrading the pair to a linked v4
  // drift formation.
  if (value.version === 3) {
    for (const [partId, location] of Object.entries(partLocations)) {
      if (location?.state !== "world" || !Array.isArray(location.position)) continue;
      const corpseIndex = corpses.findIndex((corpse) => (
        !corpse.droppedPartId
        && corpse.levelId === location.levelId
        && Array.isArray(corpse.position)
        && Math.hypot(...corpse.position.map((coordinate, index) => coordinate - location.position[index])) <= 0.35
      ));
      if (corpseIndex < 0) continue;
      const corpse = corpses[corpseIndex];
      const offset = deathDropOffset(corpse, corpseIndex);
      corpse.droppedPartId = partId;
      location.position = corpse.position.map((coordinate, index) => coordinate + offset[index]);
      location.deathDrop = {
        corpseId: corpse.id,
        offset,
        phase: corpse.phase + Math.PI * 0.73,
      };
    }
  }
  return {
    ...defaults,
    ...value,
    version: 4,
    levelId: legacyWorld ? "seafloor_world" : value.levelId,
    playerPosition: legacyWorld ? null : value.playerPosition,
    playerHeading: legacyWorld ? 0 : value.playerHeading,
    answers: { ...defaults.answers, ...(value.answers ?? {}) },
    deliveredPartIds: Array.isArray(value.deliveredPartIds) ? value.deliveredPartIds : [],
    consumedGasIds: Array.isArray(value.consumedGasIds) ? value.consumedGasIds : [],
    corpses,
    partLocations,
  };
}

export class GameState {
  constructor() {
    this.pendingSaveHandle = null;
    this.pendingSaveKind = null;
    this.data = this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(GAME_CONFIG.storageKey);
      return raw ? migrate(JSON.parse(raw)) : makeNewState();
    } catch (error) {
      console.warn("Save data could not be loaded; starting a new expedition.", error);
      return makeNewState();
    }
  }

  save() {
    this.cancelScheduledSave();
    this.writeSave();
  }

  writeSave() {
    this.data.updatedAt = new Date().toISOString();
    localStorage.setItem(GAME_CONFIG.storageKey, JSON.stringify(this.data));
  }

  scheduleSave() {
    if (this.pendingSaveHandle !== null) return;
    const commit = () => {
      this.pendingSaveHandle = null;
      this.pendingSaveKind = null;
      this.writeSave();
    };
    if (typeof globalThis.requestIdleCallback === "function") {
      this.pendingSaveKind = "idle";
      this.pendingSaveHandle = globalThis.requestIdleCallback(commit, { timeout: 1200 });
    } else {
      this.pendingSaveKind = "timeout";
      this.pendingSaveHandle = globalThis.setTimeout(commit, 80);
    }
  }

  cancelScheduledSave() {
    if (this.pendingSaveHandle === null) return;
    if (this.pendingSaveKind === "idle" && typeof globalThis.cancelIdleCallback === "function") {
      globalThis.cancelIdleCallback(this.pendingSaveHandle);
    } else {
      globalThis.clearTimeout(this.pendingSaveHandle);
    }
    this.pendingSaveHandle = null;
    this.pendingSaveKind = null;
  }

  reset() {
    this.data = makeNewState();
    this.save();
    return this.data;
  }

  patch(values) {
    Object.assign(this.data, values);
    this.save();
  }

  useOxygen(amount) {
    this.data.oxygen = Math.max(0, this.data.oxygen - amount);
    this.save();
    return this.data.oxygen;
  }

  restoreOxygen(amount) {
    const before = this.data.oxygen;
    this.data.oxygen = Math.min(GAME_CONFIG.oxygen.max, before + amount);
    if (Math.abs(before - this.data.oxygen) > 0.01) this.save();
    return this.data.oxygen;
  }

  recordAnswer(correct) {
    this.data.answers[correct ? "correct" : "wrong"] += 1;
    this.save();
  }

  collectPart(partId) {
    const location = this.data.partLocations[partId];
    const corpseId = location?.deathDrop?.corpseId;
    if (corpseId) {
      const corpse = this.data.corpses.find((entry) => entry.id === corpseId);
      if (corpse?.droppedPartId === partId) corpse.droppedPartId = null;
    }
    this.data.carriedPartId = partId;
    this.data.partLocations[partId] = {
      ...location,
      state: "carried",
      position: null,
      deathDrop: null,
    };
    this.save();
  }

  dropCarriedPart(levelId, position) {
    const partId = this.data.carriedPartId;
    if (!partId) return null;
    this.data.partLocations[partId] = {
      ...this.data.partLocations[partId],
      levelId,
      state: "world",
      position: positionArray(position),
      deathDrop: null,
    };
    this.data.carriedPartId = null;
    this.save();
    return partId;
  }

  deliverCarriedPart() {
    const partId = this.data.carriedPartId;
    if (!partId) return null;
    if (!this.data.deliveredPartIds.includes(partId)) this.data.deliveredPartIds.push(partId);
    this.data.partLocations[partId] = {
      ...this.data.partLocations[partId],
      state: "delivered",
      position: null,
      deathDrop: null,
    };
    this.data.carriedPartId = null;
    this.data.won = this.data.deliveredPartIds.length >= SHIP_PARTS.length;
    this.save();
    return partId;
  }

  consumeGas(gasId) {
    if (!this.data.consumedGasIds.includes(gasId)) this.data.consumedGasIds.push(gasId);
    this.save();
  }

  addCorpse(levelId, position, heading) {
    const corpse = makeCorpse(levelId, position, heading);
    this.data.corpses.push(corpse);
    this.data.deaths += 1;
    this.save();
    return corpse;
  }

  registerDeath(levelId, position, heading) {
    const partId = this.data.carriedPartId;
    const droppedPartId = partId && this.data.partLocations[partId] ? partId : null;
    const corpse = makeCorpse(levelId, position, heading, droppedPartId);
    const origin = corpse.position;

    if (droppedPartId) {
      // Keep the recovered module visibly separated from the diver while both
      // share the same slow current. The side alternates across deaths and the
      // small phase variation prevents a repeated, artificial formation.
      const offset = deathDropOffset(corpse, this.data.deaths);
      this.data.partLocations[droppedPartId] = {
        ...this.data.partLocations[droppedPartId],
        levelId,
        state: "world",
        position: origin.map((value, index) => value + offset[index]),
        deathDrop: {
          corpseId: corpse.id,
          offset,
          phase: corpse.phase + Math.PI * 0.73,
        },
      };
      this.data.carriedPartId = null;
    }

    this.data.corpses.push(corpse);
    this.data.deaths += 1;
    this.save();
    return { corpse, droppedPartId };
  }
}
