import * as THREE from "three";
import { GAME_CONFIG } from "./config.js";
import {
  hasLeviathanFoundPlayer,
  hasLeviathanReachedHome,
  hasLeviathanReachedPlayer,
  isInsideLeviathanSearchZone,
  leviathanIdleProgress,
  leviathanSpeed,
  shouldLeviathanNoticeIdlePlayer,
} from "./leviathan-rules.js";

const TEMP_TARGET = new THREE.Vector3();
const TEMP_DIRECTION = new THREE.Vector3();

function setDataset(name, value) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset[name] = String(value);
}

export class LeviathanController {
  // Nothing here is random: the encounter is decided by distances, the diver's
  // speed and the one thing they control — how long they stand still.
  constructor({ scene, loader, onKill, onNotice }) {
    this.scene = scene;
    this.loader = loader;
    this.onKill = onKill;
    this.onNotice = onNotice;
    this.config = GAME_CONFIG.leviathan;
    this.root = new THREE.Group();
    this.root.name = "LEVIATHAN__RUNTIME";
    this.root.userData.runtimeInternal = true;
    this.root.visible = false;
    this.scene.add(this.root);
    this.model = null;
    this.mixer = null;
    this.rig = null;
    this.loadPromise = null;
    this.levelId = null;
    this.exterior = false;
    this.state = "inactive";
    // One hunt object for the whole encounter: { center, startedAt, found }.
    // There is no separate lunge state, because there is no lunge.
    this.hunt = null;
    this.patrolIndex = 0;
    // The anchor the creature was spawned on. Every hunt that ends without a
    // kill leads back here, so the diver always knows where it went.
    this.homeIndex = 0;
    this.homePosition = new THREE.Vector3();
    this.returning = false;
    this.positionInitialized = false;
    this.idleSeconds = 0;
    this.lastActivitySample = new THREE.Vector3();
    this.lastLogicAt = -Infinity;
    this.lastTelemetryAt = -Infinity;
    this.threatLevel = "none";
    this.lastKnownDistance = Infinity;
    this.lastZoneDistance = Infinity;
    this.syncTelemetry(0, true);
  }

  load(url = this.config.asset) {
    if (this.model) return Promise.resolve(this.model);
    if (this.loadPromise) return this.loadPromise;
    setDataset("leviathanLoaded", "loading");
    this.loadPromise = new Promise((resolve, reject) => {
      this.loader.load(url, resolve, undefined, reject);
    }).then((gltf) => {
      const model = gltf.scene;
      model.name ||= "LEVIATHAN__MODEL";
      model.traverse((object) => {
        if (!object.isMesh) return;
        object.frustumCulled = true;
        object.castShadow = false;
        object.receiveShadow = false;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (!material) continue;
          material.envMapIntensity = Math.max(0.8, material.envMapIntensity ?? 0);
        }
      });

      const bounds = new THREE.Box3().setFromObject(model);
      const size = bounds.getSize(new THREE.Vector3());
      const center = bounds.getCenter(new THREE.Vector3());
      const longestSide = Math.max(size.x, size.y, size.z, 0.001);
      const scale = this.config.displayLength / longestSide;
      model.scale.setScalar(scale);
      model.position.copy(center).multiplyScalar(-scale);
      this.root.add(model);
      this.model = model;
      this.rig = {
        jaw: model.getObjectByName("LEVIATHAN_JAW_JOINT"),
        finLeft: model.getObjectByName("LEVIATHAN_FIN_JOINT_LEFT"),
        finRight: model.getObjectByName("LEVIATHAN_FIN_JOINT_RIGHT"),
        tail1: model.getObjectByName("LEVIATHAN_TAIL_JOINT_01"),
        tail2: model.getObjectByName("LEVIATHAN_TAIL_JOINT_02"),
        tail3: model.getObjectByName("LEVIATHAN_TAIL_JOINT_03"),
      };
      if (gltf.animations?.length) {
        this.mixer = new THREE.AnimationMixer(model);
        this.mixer.clipAction(gltf.animations[0]).play();
      }
      this.root.visible = this.exterior;
      setDataset("leviathanLoaded", "1");
      return model;
    }).catch((error) => {
      setDataset("leviathanLoaded", "error");
      this.loadPromise = null;
      throw error;
    });
    return this.loadPromise;
  }

  setLevel(levelId, playerPosition) {
    if (levelId === this.levelId) return;
    this.levelId = levelId;
    const enteringExterior = levelId === "seafloor_world";
    if (!enteringExterior) this.cancelHunt("level", false);
    this.exterior = enteringExterior;
    this.root.visible = Boolean(this.model && enteringExterior);
    this.state = enteringExterior ? "patrol" : "inactive";
    this.resetIdleTimer(playerPosition);
    if (enteringExterior) {
      this.initializePatrolPosition(playerPosition);
      // Every dive starts with the creature on its own route. A hunt from the
      // previous dive — or from before a death — must not carry over.
      this.resetToHome();
    }
    this.syncTelemetry(performance.now(), true);
  }

  // Movement, a correct answer and a fresh dive all count as activity: the
  // two-minute countdown towards being noticed starts again from zero.
  resetIdleTimer(playerPosition) {
    this.idleSeconds = 0;
    if (playerPosition) this.lastActivitySample.copy(playerPosition);
  }

  resetToHome() {
    if (!this.positionInitialized) return;
    this.patrolIndex = this.homeIndex;
    this.root.position.copy(this.homePosition);
    this.returning = false;
  }

  initializePatrolPosition(playerPosition) {
    if (this.positionInitialized) return;
    const player = playerPosition ?? new THREE.Vector3();
    let selectedIndex = 0;
    let selectedDifference = Infinity;
    this.config.patrolRoute.forEach((point, index) => {
      const distance = TEMP_TARGET.fromArray(point).distanceTo(player);
      const difference = Math.abs(distance - 145);
      if (difference < selectedDifference) {
        selectedDifference = difference;
        selectedIndex = index;
      }
    });
    this.patrolIndex = selectedIndex;
    this.homeIndex = selectedIndex;
    this.homePosition.fromArray(this.config.patrolRoute[selectedIndex]);
    this.root.position.copy(this.homePosition);
    this.positionInitialized = true;
  }

  // Every mistake re-anchors the zone on the spot where it was made, so a diver
  // who keeps answering wrong keeps handing the creature a fresh fix on them.
  notifyWrongAnswer(playerPosition, now = performance.now()) {
    if (!this.exterior || !playerPosition) return false;
    this.startHunt(playerPosition, now, "wrong-answer");
    return true;
  }

  // A correct answer is worth the 32 m it grants, a clean two minutes of
  // standing-still grace — and, once the creature is inside the zone, a quarter
  // of its speed. It never calls the hunt off; the diver still has to swim out.
  notifyCorrectAnswer(playerPosition, now = performance.now()) {
    this.resetIdleTimer(playerPosition);
    if (this.hunt && !this.hunt.slowed) {
      this.hunt.slowed = true;
      if (this.isSlowedInZone()) {
        this.onNotice?.(
          "Верный ответ сбил хищника с темпа: он идёт вчетверо медленнее. Уходите за 50 м.",
          "success",
          3600,
        );
      }
    }
    this.syncTelemetry(now, true);
  }

  // The slowdown only bites while the body is actually in the zone. A creature
  // still crossing the map towards it keeps its normal cruise.
  isSlowedInZone() {
    return Boolean(this.hunt?.slowed)
      && isInsideLeviathanSearchZone(this.root.position, this.hunt.center, this.config.searchRadius);
  }

  startHunt(playerPosition, now, source) {
    const alreadyFound = Boolean(this.hunt?.found);
    this.hunt = {
      center: playerPosition.clone(),
      startedAt: now,
      // Crossing the map is the first half of the hunt: until the body is inside
      // the zone it is searching a place, not following a diver.
      found: alreadyFound,
      // A fresh mistake shakes off the slowdown a correct answer had bought.
      slowed: false,
      source,
    };
    this.state = alreadyFound ? "chase" : "search";
    this.idleSeconds = 0;
    this.returning = false;
    this.onNotice?.(
      source === "wrong-answer"
        ? "Гидрофон: ошибка выдала вас. Левиафан бросил патруль и идёт в район на 50 м вокруг вас."
        : "Вы две минуты не двигались с места. Левиафан бросил патруль и идёт к вам.",
      "danger",
      5200,
    );
    this.syncTelemetry(now, true);
  }

  // The zone is the whole contract: step outside it and the hunt is over, at any
  // stage, whether the creature is still crossing the map or already on you.
  cancelHunt(reason = "escape", notify = true) {
    if (!this.hunt) return;
    const wasFound = this.hunt.found;
    this.hunt = null;
    this.beginReturnHome();
    if (notify && reason === "escape") {
      this.onNotice?.(
        wasFound
          ? "Вы вышли из района поиска: левиафан отстал и возвращается на свой маршрут."
          : "Вы покинули район поиска: левиафан не нашёл вас и возвращается на свой маршрут.",
        "success",
        3600,
      );
    }
    this.syncTelemetry(performance.now(), true);
  }

  // Every hunt that ends without a kill hands the creature back to its patrol
  // anchor, and the diver back a full grace period. Only a wrong answer or two
  // fresh minutes of standing still may point it at the diver again.
  beginReturnHome() {
    this.idleSeconds = 0;
    this.returning = this.exterior && this.positionInitialized;
    this.state = this.exterior ? (this.returning ? "return" : "patrol") : "inactive";
  }

  markFound(now) {
    this.hunt.found = true;
    this.state = "chase";
    this.onNotice?.(
      "Левиафан нашёл вас и идёт следом. Он не быстрее водолаза — уходите за 50 м от места ошибки.",
      "danger",
      4600,
    );
    this.syncTelemetry(now, true);
  }

  update({ now, dt, playerPosition, paused = false }) {
    if (!this.exterior || !playerPosition) {
      this.root.visible = false;
      return;
    }
    this.root.visible = Boolean(this.model);
    this.mixer?.update(Math.min(dt, 0.05));
    this.updateRig(now);
    if (!paused) {
      this.updateBehavior(now, playerPosition);
      this.updateVisual(now, dt, playerPosition);
      // Contact is resolved every frame rather than on the 500 ms logic tick, so
      // the body cannot slip past the diver between two ticks.
      this.resolveContact(now, playerPosition);
    }
    this.updateThreat(playerPosition);
    this.syncTelemetry(now);
  }

  updateBehavior(now, playerPosition) {
    if (now - this.lastLogicAt < this.config.logicIntervalMs) return;
    const elapsedSeconds = Number.isFinite(this.lastLogicAt)
      ? Math.min(2, Math.max(0, now - this.lastLogicAt) / 1000)
      : 0;
    this.lastLogicAt = now;

    if (this.hunt) {
      // One escape rule, checked before anything else: the diver is out of the
      // zone, so the hunt is over — whether the creature had found them or not.
      if (!isInsideLeviathanSearchZone(playerPosition, this.hunt.center, this.config.searchRadius)) {
        this.cancelHunt("escape", true);
        return;
      }
      if (!this.hunt.found
        && hasLeviathanFoundPlayer(this.root.position, playerPosition, this.hunt.center, this.config.searchRadius)) {
        this.markFound(now);
      }
      return;
    }

    // Inaction is measured in the water, not in the quiz panel: reading a
    // question and simply standing on the seabed are the same thing to a hunter.
    const moved = this.lastActivitySample.distanceTo(playerPosition);
    this.lastActivitySample.copy(playerPosition);
    if (moved > this.config.stationaryTolerance) {
      this.idleSeconds = 0;
      return;
    }
    this.idleSeconds += elapsedSeconds;
    if (!shouldLeviathanNoticeIdlePlayer(this.idleSeconds, this.config.idleGraceSeconds)) return;
    this.startHunt(playerPosition, now, "idle-player");
  }

  updateVisual(now, dt, playerPosition) {
    if (!this.positionInitialized) this.initializePatrolPosition(playerPosition);
    if (this.hunt) {
      // Until the body is inside the zone it is swimming to a place, not after a
      // diver. Once it has found them it simply follows — at the same speed.
      TEMP_TARGET.copy(this.hunt.found ? playerPosition : this.hunt.center);
    } else if (this.returning) {
      // The retreat is a real swim back to the anchor, not a teleport, so the
      // diver can watch the threat leave before the route resumes.
      TEMP_TARGET.copy(this.homePosition);
      if (hasLeviathanReachedHome(this.root.position, this.homePosition, this.config.homeArrivalDistance)) {
        this.returning = false;
        this.patrolIndex = this.homeIndex;
        this.state = "patrol";
      }
    } else {
      TEMP_TARGET.fromArray(this.config.patrolRoute[this.patrolIndex]);
      if (this.root.position.distanceTo(TEMP_TARGET) < 10) {
        this.patrolIndex = (this.patrolIndex + 1) % this.config.patrolRoute.length;
        TEMP_TARGET.fromArray(this.config.patrolRoute[this.patrolIndex]);
      }
    }

    TEMP_DIRECTION.copy(TEMP_TARGET).sub(this.root.position);
    const distance = TEMP_DIRECTION.length();
    if (distance > 0.01) {
      TEMP_DIRECTION.multiplyScalar(1 / distance);
      // The single speed of the whole creature — patrol, hunt and retreat alike,
      // quartered while a correct answer has it off the scent. Nothing anywhere
      // makes it faster, which is what keeps a swimming diver uncatchable.
      const speed = leviathanSpeed(this.isSlowedInZone(), this.config);
      this.root.position.addScaledVector(TEMP_DIRECTION, Math.min(distance, speed * dt));
      const horizontal = Math.hypot(TEMP_DIRECTION.x, TEMP_DIRECTION.z);
      // The authored creature faces local -Z in Three.js.
      const targetYaw = Math.atan2(-TEMP_DIRECTION.x, -TEMP_DIRECTION.z);
      const targetPitch = Math.atan2(TEMP_DIRECTION.y, Math.max(0.001, horizontal));
      const turnBlend = 1 - Math.exp(-2.1 * dt);
      this.root.rotation.y = THREE.MathUtils.lerp(this.root.rotation.y, targetYaw, turnBlend);
      this.root.rotation.x = THREE.MathUtils.lerp(this.root.rotation.x, targetPitch, turnBlend);
    }
    this.root.rotation.z = Math.sin(now * 0.00072) * 0.045;
  }

  resolveContact(now, playerPosition) {
    if (!this.hunt) return;
    // The zone is the escape rule at every stage, and it is tested every frame:
    // a diver who is already outside it can never be caught, however close the
    // body happens to be at that instant.
    if (!isInsideLeviathanSearchZone(playerPosition, this.hunt.center, this.config.searchRadius)) {
      this.cancelHunt("escape", true);
      return;
    }
    if (!hasLeviathanReachedPlayer(this.root.position, playerPosition, this.config.contactDistance)) return;
    this.hunt = null;
    this.state = "attack";
    this.syncTelemetry(now, true);
    this.onKill?.("leviathan");
  }

  updateRig(now) {
    if (!this.rig || this.mixer) return;
    const seconds = now * 0.001;
    // The body works harder during a hunt, but it never covers more ground for
    // it: this is animation only, the swim speed above is a constant.
    const urgency = this.hunt ? 1.65 : 1;
    const wave = seconds * 1.25 * urgency;
    if (this.rig.tail1) this.rig.tail1.rotation.y = Math.sin(wave) * 0.13;
    if (this.rig.tail2) this.rig.tail2.rotation.y = Math.sin(wave - 0.62) * 0.20;
    if (this.rig.tail3) this.rig.tail3.rotation.y = Math.sin(wave - 1.16) * 0.27;
    const finStroke = Math.sin(seconds * 0.72 * urgency) * 0.11;
    if (this.rig.finLeft) this.rig.finLeft.rotation.z = 0.08 + finStroke;
    if (this.rig.finRight) this.rig.finRight.rotation.z = -0.08 - finStroke;
    if (this.rig.jaw) {
      const searchOpen = this.hunt?.found ? 0.26 : this.hunt ? 0.12 : 0.035;
      this.rig.jaw.rotation.x = searchOpen + Math.max(0, Math.sin(seconds * 0.46)) * 0.055;
    }
  }

  updateThreat(playerPosition) {
    const distance = this.root.position.distanceTo(playerPosition);
    this.lastKnownDistance = distance;
    this.lastZoneDistance = this.hunt ? playerPosition.distanceTo(this.hunt.center) : Infinity;
    const hunting = Boolean(this.hunt);
    const nextThreat = hunting && (this.hunt.found || distance <= this.config.imminentDistance)
      ? "imminent"
      : hunting || distance <= this.config.nearDistance ? "near" : "none";
    if (nextThreat === this.threatLevel) return;
    this.threatLevel = nextThreat;
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("leviathan-threat", nextThreat !== "none");
      document.documentElement.classList.toggle("leviathan-imminent", nextThreat === "imminent");
    }
    if (nextThreat === "imminent") {
      this.onNotice?.("Гидрофон перегружен: левиафан совсем близко.", "danger", 2800);
    }
  }

  syncTelemetry(now, force = false) {
    if (!force && now - this.lastTelemetryAt < this.config.telemetryIntervalMs) return;
    this.lastTelemetryAt = now;
    setDataset("leviathanState", this.state);
    setDataset("leviathanSearchRadius", this.hunt ? this.config.searchRadius : 0);
    setDataset("leviathanHuntPhase", this.hunt ? (this.hunt.found ? "chase" : "search") : "none");
    // How far the diver still is from the edge of the zone — the only number
    // that decides whether the hunt ends.
    setDataset("leviathanZoneDistance", Number.isFinite(this.lastZoneDistance) ? this.lastZoneDistance.toFixed(1) : "");
    setDataset("leviathanDistance", Number.isFinite(this.lastKnownDistance) ? this.lastKnownDistance.toFixed(1) : "");
    setDataset("leviathanContactDistance", this.config.contactDistance);
    setDataset("leviathanSlowed", this.isSlowedInZone() ? "1" : "0");
    setDataset("leviathanSpeed", leviathanSpeed(this.isSlowedInZone(), this.config).toFixed(2));
    setDataset("leviathanIdleSeconds", this.idleSeconds.toFixed(1));
    setDataset("leviathanIdleGraceSeconds", this.config.idleGraceSeconds);
    setDataset(
      "leviathanIdleProgress",
      leviathanIdleProgress(this.idleSeconds, this.config.idleGraceSeconds).toFixed(3),
    );
    setDataset("leviathanHomeDistance", this.root.position.distanceTo(this.homePosition).toFixed(1));
    setDataset("leviathanThreat", this.threatLevel);
  }
}
