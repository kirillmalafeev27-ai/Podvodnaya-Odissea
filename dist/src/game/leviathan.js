import * as THREE from "three";
import { GAME_CONFIG } from "./config.js";
import {
  hasLeviathanReachedHome,
  hasLeviathanReachedPlayer,
  isInsideLeviathanSearchZone,
  leviathanApproachSpeed,
  leviathanIdleProgress,
  leviathanSearchDelaySeconds,
  shouldLeviathanNoticeIdlePlayer,
} from "./leviathan-rules.js";

const TEMP_TARGET = new THREE.Vector3();
const TEMP_DIRECTION = new THREE.Vector3();

function setDataset(name, value) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset[name] = String(value);
}

export class LeviathanController {
  constructor({ scene, loader, onKill, onNotice, random = Math.random }) {
    this.scene = scene;
    this.loader = loader;
    this.onKill = onKill;
    this.onNotice = onNotice;
    this.random = random;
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
    this.search = null;
    this.strike = null;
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
    if (!enteringExterior) this.cancelSearch("level", false);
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

  notifyWrongAnswer(playerPosition, mode = "recognition", now = performance.now()) {
    if (!this.exterior || !playerPosition) return false;
    // A lunge is already committed: another mistake must not restart the timer
    // and rescue the diver from an attack that is physically under way.
    if (this.strike) return false;
    this.startSearch(playerPosition, mode, now, "wrong-answer");
    return true;
  }

  // A correct answer buys the diver a clean two minutes: the creature keeps its
  // route and only turns back if the diver goes quiet again or answers wrong.
  // During a hunt it buys something more important — the creature widens its
  // circle again instead of committing, so the 50 m zone can actually be swum
  // out of. Answering correctly is the only movement the diver has; a lunge
  // that lands anyway would punish exactly the behaviour the game asks for.
  notifyCorrectAnswer(playerPosition, mode = "recognition", now = performance.now()) {
    this.resetIdleTimer(playerPosition);
    if (this.search) {
      const reprieveMs = leviathanSearchDelaySeconds(mode, this.random()) * 1000;
      this.search.deadlineAt = Math.max(this.search.deadlineAt, now + reprieveMs);
      this.search.startedAt = now;
      this.search.durationMs = Math.max(1, this.search.deadlineAt - now);
      this.onNotice?.(
        "Ответ принят: левиафан снова отошёл на широкий круг. Уходите за 50 м от места ошибки.",
        "success",
        3600,
      );
    }
    this.syncTelemetry(now, true);
  }

  startSearch(playerPosition, mode, now, source) {
    const delaySeconds = leviathanSearchDelaySeconds(mode, this.random());
    this.search = {
      center: playerPosition.clone(),
      startedAt: now,
      deadlineAt: now + delaySeconds * 1000,
      durationMs: delaySeconds * 1000,
      mode,
      source,
    };
    this.state = "search";
    this.idleSeconds = 0;
    this.returning = false;
    this.onNotice?.(
      source === "wrong-answer"
        ? "Гидрофон: крупный хищник изменил курс. Покиньте район последней ошибки."
        : "Вы две минуты не двигались с места. Гидрофон фиксирует, что хищник свернул к вам.",
      "danger",
      5200,
    );
    this.syncTelemetry(now, true);
  }

  cancelSearch(reason = "escape", notify = true) {
    if (!this.search && !this.strike) return;
    this.search = null;
    this.strike = null;
    this.beginReturnHome();
    if (notify && reason === "escape") {
      this.onNotice?.("Сигнал хищника ослаб: вы покинули район поиска, он уходит на свой маршрут.", "success", 3200);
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

  beginStrike(now) {
    // The lunge inherits the hunt's 50 m zone: leaving it stays the escape rule
    // after the creature commits, not only before.
    this.strike = { startedAt: now, center: this.search?.center?.clone() ?? this.root.position.clone() };
    this.search = null;
    this.state = "strike";
    this.onNotice?.("Левиафан пошёл на таран. Он убьёт только когда дотянется — уходите с его линии.", "danger", 4600);
    this.syncTelemetry(now, true);
  }

  abortStrike(now, reason = "timeout") {
    if (!this.strike) return;
    this.strike = null;
    this.beginReturnHome();
    this.onNotice?.(
      reason === "escape"
        ? "Вы вышли из зоны поиска: левиафан прервал бросок и уходит на свой маршрут."
        : "Бросок сорвался: левиафан потерял вас и возвращается на свой маршрут.",
      "success",
      3600,
    );
    this.syncTelemetry(now, true);
  }

  update({ now, dt, playerPosition, thinking = false, questionMode = "recognition", paused = false }) {
    if (!this.exterior || !playerPosition) {
      this.root.visible = false;
      return;
    }
    this.root.visible = Boolean(this.model);
    this.mixer?.update(Math.min(dt, 0.05));
    this.updateRig(now);
    if (!paused) {
      this.updateBehavior(now, playerPosition, thinking, questionMode);
      this.updateVisual(now, dt, playerPosition);
      // Contact is resolved every frame, not on the 500 ms logic tick, so a fast
      // lunge cannot pass straight through the diver between two ticks.
      this.resolveContact(now, playerPosition);
    }
    this.updateThreat(playerPosition);
    this.syncTelemetry(now);
  }

  updateBehavior(now, playerPosition, thinking, questionMode) {
    if (now - this.lastLogicAt < this.config.logicIntervalMs) return;
    const elapsedSeconds = Number.isFinite(this.lastLogicAt)
      ? Math.min(2, Math.max(0, now - this.lastLogicAt) / 1000)
      : 0;
    this.lastLogicAt = now;

    if (this.strike) {
      if (now - this.strike.startedAt >= this.config.strikeTimeoutSeconds * 1000) this.abortStrike(now);
      return;
    }

    if (this.search) {
      if (!isInsideLeviathanSearchZone(playerPosition, this.search.center, this.config.searchRadius)) {
        this.cancelSearch("escape", true);
        return;
      }
      // The deadline no longer kills by itself: it only commits the creature to
      // a lunge that still has to physically reach the diver.
      if (now >= this.search.deadlineAt) this.beginStrike(now);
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
    const mode = thinking ? questionMode : "recognition";
    this.startSearch(playerPosition, mode, now, "idle-player");
  }

  updateVisual(now, dt, playerPosition) {
    if (!this.positionInitialized) this.initializePatrolPosition(playerPosition);
    let speed = this.config.patrolSpeed;
    if (this.strike) {
      TEMP_TARGET.copy(playerPosition);
      speed = this.config.strikeSpeed;
    } else if (this.search) {
      const progress = Math.min(1, Math.max(0, (now - this.search.startedAt) / this.search.durationMs));
      const angle = now * 0.00016;
      const orbitRadius = THREE.MathUtils.lerp(34, 11, progress);
      TEMP_TARGET.copy(this.search.center);
      TEMP_TARGET.x += Math.cos(angle) * orbitRadius;
      TEMP_TARGET.y += 6 + Math.sin(angle * 1.7) * 4;
      TEMP_TARGET.z += Math.sin(angle) * orbitRadius;
      if (progress > 0.72) TEMP_TARGET.lerp(playerPosition, (progress - 0.72) / 0.28);
      this.holdStandoff(TEMP_TARGET, playerPosition);
      // Patrol may start hundreds of metres away; without this the timer could
      // expire while the creature was still crossing the map.
      speed = leviathanApproachSpeed(
        this.root.position.distanceTo(TEMP_TARGET),
        (this.search.deadlineAt - now) / 1000,
        this.config,
      );
    } else if (this.returning) {
      // The retreat is a real swim back to the anchor, not a teleport, so the
      // diver can watch the threat leave before the route resumes.
      TEMP_TARGET.copy(this.homePosition);
      speed = this.config.returnSpeed;
      if (hasLeviathanReachedHome(this.root.position, this.homePosition, this.config.homeArrivalDistance)) {
        this.returning = false;
        this.patrolIndex = this.homeIndex;
        this.state = "patrol";
        speed = this.config.patrolSpeed;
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

  // Keeps a stalking target on the standoff ring around the diver so the timer
  // can never park the body on top of the camera before the lunge is committed.
  holdStandoff(target, playerPosition) {
    const standoff = this.config.standoffDistance;
    TEMP_DIRECTION.copy(target).sub(playerPosition);
    if (TEMP_DIRECTION.lengthSq() >= standoff * standoff) return;
    if (TEMP_DIRECTION.lengthSq() < 1e-6) TEMP_DIRECTION.set(0, 0.25, 1);
    target.copy(playerPosition).addScaledVector(TEMP_DIRECTION.normalize(), standoff);
  }

  resolveContact(now, playerPosition) {
    if (!this.strike) return;
    // The 50 m zone is the escape rule at every stage of the hunt, and it is
    // tested every frame — a diver who is already outside it may never be
    // caught by a lunge that was committed while they were still inside.
    if (!isInsideLeviathanSearchZone(playerPosition, this.strike.center, this.config.searchRadius)) {
      this.abortStrike(now, "escape");
      return;
    }
    if (!hasLeviathanReachedPlayer(this.root.position, playerPosition, this.config.contactDistance)) return;
    this.strike = null;
    this.state = "attack";
    this.syncTelemetry(now, true);
    this.onKill?.("leviathan");
  }

  updateRig(now) {
    if (!this.rig || this.mixer) return;
    const seconds = now * 0.001;
    const urgency = this.search || this.strike ? 1.65 : 1;
    const wave = seconds * 1.25 * urgency;
    if (this.rig.tail1) this.rig.tail1.rotation.y = Math.sin(wave) * 0.13;
    if (this.rig.tail2) this.rig.tail2.rotation.y = Math.sin(wave - 0.62) * 0.20;
    if (this.rig.tail3) this.rig.tail3.rotation.y = Math.sin(wave - 1.16) * 0.27;
    const finStroke = Math.sin(seconds * 0.72 * urgency) * 0.11;
    if (this.rig.finLeft) this.rig.finLeft.rotation.z = 0.08 + finStroke;
    if (this.rig.finRight) this.rig.finRight.rotation.z = -0.08 - finStroke;
    if (this.rig.jaw) {
      const searchOpen = this.strike ? 0.26 : this.search ? 0.12 : 0.035;
      this.rig.jaw.rotation.x = searchOpen + Math.max(0, Math.sin(seconds * 0.46)) * 0.055;
    }
  }

  updateThreat(playerPosition) {
    const distance = this.root.position.distanceTo(playerPosition);
    this.lastKnownDistance = distance;
    const hunting = Boolean(this.search || this.strike);
    const nextThreat = this.strike || (hunting && distance <= this.config.imminentDistance)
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
    const remainingMs = this.search ? Math.max(0, this.search.deadlineAt - now) : 0;
    setDataset("leviathanState", this.state);
    setDataset("leviathanSearchRadius", this.search ? this.config.searchRadius : 0);
    setDataset("leviathanSearchRemaining", (remainingMs / 1000).toFixed(1));
    setDataset("leviathanDistance", Number.isFinite(this.lastKnownDistance) ? this.lastKnownDistance.toFixed(1) : "");
    setDataset("leviathanContactDistance", this.config.contactDistance);
    setDataset("leviathanStrikeRemaining", this.strike
      ? Math.max(0, this.config.strikeTimeoutSeconds - (now - this.strike.startedAt) / 1000).toFixed(1)
      : "0.0");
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
