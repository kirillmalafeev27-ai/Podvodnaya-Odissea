import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import {
  GAME_CONFIG,
  GAS_SLOTS,
  LEVELS,
  PART_SLOTS,
  SHIP_PARTS,
  ZONE_LABELS,
  levelIdFromFile,
} from "./config.js";
import { GridNavMesh } from "./navmesh.js";
import { GameplayAssetLibrary } from "./gameplay-assets.js";
import { detectDeviceProfile, lowDeviceProfile } from "./device-profile.js";
import { MobileControls } from "./mobile-controls.js";
import { OceanEnvironment } from "./ocean-environment.js";
import { LeviathanController } from "./leviathan.js";
import { QuestionDeck } from "./questions.js";
import { getQuestionSettings } from "./question-engine.js";
import { RuntimeMeshEditor } from "./runtime-editor.js";
import { GameState } from "./state.js";

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);
const RIGHT = new THREE.Vector3(1, 0, 0);
const TEMP_A = new THREE.Vector3();
const TEMP_B = new THREE.Vector3();
const TEMP_C = new THREE.Vector3();
const TEMP_D = new THREE.Vector3();
const TEMP_EULER = new THREE.Euler(0, 0, 0, "YXZ");
const TEMP_QUATERNION = new THREE.Quaternion();
const FPS_EYE_HEIGHT = 0.95;
const FPS_LOOK_SENSITIVITY = 0.00215;
const FPS_MAX_PITCH = 1.35;
const POST_FX_MIN_TEXTURE_SIZE = 4096;
const POST_FX_SLOW_FRAME_LIMIT = 48;
const POST_FX_SLOW_FRAME_SECONDS = 1 / 28;
const UI_TICK_INTERVAL_MS = 100;
const MOVEMENT_UI_INTERVAL_MS = 80;

function normalizeRecallAnswer(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase("de-DE")
    .replace(/ä/gu, "ae")
    .replace(/ö/gu, "oe")
    .replace(/ü/gu, "ue")
    .replace(/[„“”"'`´.,!?;:()[\]{}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}
const RENDER_PROFILES = Object.freeze({
  exterior: Object.freeze({
    exposure: 1.08,
    environmentIntensity: 0.48,
    backgroundIntensity: 0.70,
    fogColor: 0x063c49,
    fogDensity: 0.0049,
    hemisphereSky: 0x83eff8,
    hemisphereGround: 0x021116,
    hemisphereIntensity: 0.62,
    keyColor: 0xc2fbff,
    keyIntensity: 2.15,
    keyOffset: [-46, 78, 32],
    fillColor: 0x397da1,
    fillIntensity: 0.45,
    fillOffset: [52, 20, -46],
    materialEnvironment: 0.74,
    emissiveFloor: 0.76,
    accentIntensity: 38,
    accentDistance: 28,
    bloomStrength: 0.085,
    bloomThreshold: 1.05,
    waterDistortion: 0.00072,
    surfaceGradient: 0.60,
    gradeTint: [0.97, 1.005, 1.025],
  }),
  interior: Object.freeze({
    exposure: 1.06,
    environmentIntensity: 0,
    backgroundIntensity: 1,
    fogColor: 0x071a20,
    fogDensity: 0.016,
    hemisphereSky: 0x83d7df,
    hemisphereGround: 0x05090c,
    hemisphereIntensity: 0.55,
    keyColor: 0xc4f4f4,
    keyIntensity: 1.35,
    keyOffset: [-18, 28, 13],
    fillColor: 0x426f8e,
    fillIntensity: 0.38,
    fillOffset: [20, 8, -18],
    materialEnvironment: 0.42,
    emissiveFloor: 0.88,
    accentIntensity: 42,
    accentDistance: 18,
    bloomStrength: 0.075,
    bloomThreshold: 1.12,
    waterDistortion: 0.00018,
    surfaceGradient: 0.08,
    gradeTint: [1.0, 1.012, 1.018],
  }),
});
const INTERIOR_RENDER_OVERRIDES = Object.freeze({
  main_base: Object.freeze({ accentColor: 0x65e8ff, fogDensity: 0.0145 }),
  research_outpost: Object.freeze({ accentColor: 0x63ffd0, fogDensity: 0.0155 }),
  service_depot: Object.freeze({ accentColor: 0xffa15f, fogDensity: 0.0165 }),
  derelict_station: Object.freeze({
    accentColor: 0xff7658,
    exposure: 0.98,
    fogDensity: 0.0205,
    hemisphereIntensity: 0.38,
    bloomStrength: 0.055,
  }),
  sonar_beacon: Object.freeze({
    accentColor: 0x8ee5ff,
    exposure: 1.10,
    bloomStrength: 0.095,
  }),
});
const TEXTURE_SLOTS = Object.freeze([
  "map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap",
  "alphaMap", "clearcoatMap", "clearcoatNormalMap", "clearcoatRoughnessMap",
]);
const DISTANCE_CULL_PATTERN = /^(?:CORAL|SEAGRASS|ROCK|OCEAN__BUBBLE|PROP__(?:coral|kelp|basalt|crystal))/iu;
const LEGACY_OCEAN_VFX_PATTERN = /^(?:CAUSTIC__PATCH|OCEAN__BUBBLE_TRAIL)/u;
const MOVEMENT_CODES = Object.freeze({
  KeyW: { forward: 1, right: 0, label: "вперёд" },
  ArrowUp: { forward: 1, right: 0, label: "вперёд" },
  KeyS: { forward: -1, right: 0, label: "назад" },
  ArrowDown: { forward: -1, right: 0, label: "назад" },
  KeyA: { forward: 0, right: -1, label: "влево" },
  ArrowLeft: { forward: 0, right: -1, label: "влево" },
  KeyD: { forward: 0, right: 1, label: "вправо" },
  ArrowRight: { forward: 0, right: 1, label: "вправо" },
});
const MOVEMENT_KEYS = new Set(Object.keys(MOVEMENT_CODES));

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function corpseCurrentPosition(anchor, phase, now, target = new THREE.Vector3()) {
  return target.set(
    anchor.x + Math.sin(now * 0.00023 + phase) * 0.7,
    anchor.y + Math.sin(now * 0.0007 + phase) * 0.24,
    anchor.z + Math.cos(now * 0.00019 + phase) * 0.55,
  );
}

function disposeTree(root, disposeTextures = false) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (Array.isArray(object.material)) object.material.forEach((material) => materials.add(material));
    else if (object.material) materials.add(object.material);
  });
  if (disposeTextures) {
    for (const material of materials) {
      for (const slot of TEXTURE_SLOTS) {
        if (material?.[slot]?.isTexture) textures.add(material[slot]);
      }
    }
  }
  geometries.forEach((geometry) => geometry.dispose?.());
  materials.forEach((material) => material.dispose?.());
  textures.forEach((texture) => texture.dispose?.());
  root.removeFromParent();
}

export class UnderwaterGame {
  constructor(canvas, { performanceProfile = detectDeviceProfile() } = {}) {
    this.canvas = canvas;
    this.performanceProfile = performanceProfile;
    this.performanceSlowFrames = 0;
    this.performanceDowngraded = false;
    document.documentElement.classList.toggle("reduced-effects", this.performanceProfile.tier === "low");
    this.state = new GameState();
    this.questions = new QuestionDeck();
    this.lastFrameAt = performance.now();
    this.keys = new Set();
    this.pendingMove = null;
    this.activeQuestion = null;
    this.activeQuestionMode = "recognition";
    this.questionRequestSequence = 0;
    this.remainingMoveDistance = 0;
    this.grantedMoveDistance = 0;
    this.moveSessionTravelled = 0;
    this.moveSessionStart = null;
    this.swimVelocity = new THREE.Vector3();
    this.movementRequiresRelease = false;
    this.wasManuallyMoving = false;
    this.lastPathDebugAt = 0;
    this.lastMoveDebug = null;
    this.loading = false;
    this.dead = false;
    this.quizLocked = false;
    this.portalTransitionPending = false;
    this.currentLevelId = null;
    this.levelContainer = null;
    this.gltfRoot = null;
    this.gameplayRoot = null;
    this.activeLevelEntry = null;
    this.levelCache = new Map();
    this.levelLoadPromises = new Map();
    this.lastPortalPreloadId = null;
    this.lastLevelPreloadCheckAt = -Infinity;
    this.player = new THREE.Object3D();
    this.player.name = "PLAYER__FPS_ORIGIN";
    this.player.userData.runtimeInternal = true;
    this.player.visible = false;
    this.yaw = THREE.MathUtils.degToRad(this.state.data.playerHeading || 0);
    this.pitch = 0;
    this.savedFpsView = null;
    this.portals = [];
    this.zones = [];
    this.worldParts = new Map();
    this.worldGas = new Map();
    this.worldCorpses = [];
    this.basePoint = new THREE.Vector3();
    this.sonarEffects = [];
    this.lastSonarAt = -Infinity;
    this.saveTimer = 0;
    this.navRebuildTimer = null;
    this.navBuilding = false;
    this.activeRenderProfile = RENDER_PROFILES.exterior;
    this.lightAnchors = [];
    this.lastLightingUpdateAt = -Infinity;
    this.distanceCullMeshes = [];
    this.lastDistanceCullAt = -Infinity;
    this.distanceCullCursor = 0;
    this.distanceCullingSuspended = false;
    this.lastUiTickAt = -Infinity;
    this.lastMovementUiAt = -Infinity;
    this.lastMovementUiActive = false;
    this.lastMovementUiGranted = -1;
    this.staticLevelObjects = [];
    this.postFx = null;
    this.postFxSlowFrames = 0;
    this.postFxPermanentlyDisabled = false;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.performanceProfile.antialias,
      alpha: false,
      stencil: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(this.preferredPixelRatio());
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = RENDER_PROFILES.exterior.exposure;
    this.renderer.shadowMap.enabled = this.performanceProfile.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.transmissionResolutionScale = this.performanceProfile.tier === "high" ? 0.65 : 0.42;

    this.scene = new THREE.Scene();
    this.scene.matrixAutoUpdate = false;
    this.scene.updateMatrix();
    this.scene.background = new THREE.Color(0x04171e);
    this.scene.fog = new THREE.FogExp2(0x061f28, 0.012);
    this.camera = new THREE.PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.05, 520);
    this.camera.position.set(0, FPS_EYE_HEIGHT, 0);
    this.scene.add(this.camera);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.enablePan = true;
    this.controls.minDistance = 0.5;
    this.controls.maxDistance = 80;
    this.controls.maxPolarAngle = Math.PI - 0.05;
    this.controls.minPolarAngle = 0.05;
    this.controls.target.set(0, 1.2, 0);
    this.controls.enabled = false;

    this.scene.add(this.player);
    this.setupLighting();
    this.setupParticles();
    this.setupPostProcessing();
    this.oceanEnvironment = new OceanEnvironment({
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      quality: this.performanceProfile.oceanQuality,
      anisotropyCap: this.performanceProfile.anisotropyCap,
    });

    this.nav = this.createNavMesh();
    this.editor = new RuntimeMeshEditor({
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      orbitControls: this.controls,
      onChanged: (event) => {
        if (!event?.silent) this.scheduleNavRebuild();
      },
      onToast: (message, tone) => this.toast(message, tone),
      onActiveChanged: (active) => this.setEditorCameraActive(active),
      onResetRequested: () => {
        if (this.activeLevelEntry) this.activeLevelEntry.stale = true;
        this.loadLevel(this.currentLevelId, null, this.player.position.clone());
      },
    });
    this.navEditor = new RuntimeMeshEditor({
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      orbitControls: this.controls,
      panelId: "nav-debug-panel",
      elementPrefix: "nav-editor",
      storageKey: GAME_CONFIG.navEditorStorageKey,
      kind: "navmesh",
      hotkeyLabel: "F3",
      selectable: (object) => object.isMesh && object.userData?.navEditable === true,
      pickPriority: (object) => object.userData?.navRegionType === "collider" ? 10 : 0,
      cloneObject: (source) => this.nav.cloneEditableRegion(source),
      duplicateOffset: new THREE.Vector3(6, 0, 6),
      getExportMetadata: () => ({
        navmesh: this.nav.audit(),
        objects: this.nav.exportEditableSnapshot(),
      }),
      onChanged: () => {
        this.nav.refreshEditableRegions();
        this.updateNavDebugPanel();
      },
      onToast: (message, tone) => this.toast(message, tone),
      onActiveChanged: (active) => this.setEditorCameraActive(active),
      onResetRequested: () => this.rebuildNav(),
    });

    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath("./levels/draco/");
    this.dracoLoader.setWorkerLimit(this.performanceProfile.tier === "low" ? 1 : 2);
    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
    this.gameplayAssets = new GameplayAssetLibrary(this.gltfLoader);

    this.cacheUi();
    this.leviathan = new LeviathanController({
      scene: this.scene,
      loader: this.gltfLoader,
      onKill: (cause) => this.die(cause),
      onNotice: (message, tone, duration) => this.toast(message, tone, duration),
    });
    this.bindEvents();
    this.createPartDots();
  }

  cacheUi() {
    const ids = [
      "location-title", "zone-title", "oxygen-value", "oxygen-fill", "oxygen-status",
      "parts-count", "part-dots", "carried-part", "objective-title", "objective-text",
      "quiz-panel", "move-direction", "quiz-prompt", "quiz-context", "quiz-answers",
      "quiz-cost", "interaction-hint", "interaction-text", "nav-debug-panel", "nav-level",
      "nav-cells", "nav-obstacles", "nav-cell-size", "nav-move-distance", "nav-move-remaining", "nav-last-vector",
      "movement-budget-card", "movement-budget-value", "movement-budget-status", "movement-budget-fill",
      "loading-screen", "loading-title",
      "loading-text", "loading-fill", "loading-percent", "death-screen", "death-cause", "death-title", "death-copy", "victory-screen",
      "toast-stack",
    ];
    this.ui = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  }

  preferredPixelRatio() {
    const deviceRatio = Math.max(1, window.devicePixelRatio || 1);
    const cssPixels = Math.max(1, window.innerWidth * window.innerHeight);
    const pixelBudgetRatio = Math.sqrt(this.performanceProfile.pixelBudget / cssPixels);
    const minimum = this.performanceProfile.tier === "low" ? 0.72 : 0.9;
    return Math.min(deviceRatio, this.performanceProfile.pixelRatioCap, Math.max(minimum, pixelBudgetRatio));
  }

  setupPostProcessing() {
    const supported = (
      this.performanceProfile.postFx
      &&
      this.renderer.capabilities.maxTextureSize >= POST_FX_MIN_TEXTURE_SIZE
      && this.renderer.capabilities.isWebGL2 !== false
    );
    if (!supported) {
      document.documentElement.dataset.postFx = "fallback";
      return;
    }

    try {
      const target = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      });
      target.texture.name = "RENDER_PIPELINE__HDR_SCENE";
      target.texture.colorSpace = THREE.LinearSRGBColorSpace;
      target.texture.generateMipmaps = false;
      target.samples = Math.min(2, this.renderer.capabilities.maxSamples ?? 0);

      const uniforms = {
        uScene: { value: target.texture },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uExposure: { value: RENDER_PROFILES.exterior.exposure },
        uBloomStrength: { value: RENDER_PROFILES.exterior.bloomStrength },
        uBloomThreshold: { value: RENDER_PROFILES.exterior.bloomThreshold },
        uWaterDistortion: { value: RENDER_PROFILES.exterior.waterDistortion },
        uSurfaceGradient: { value: RENDER_PROFILES.exterior.surfaceGradient },
        uGradeTint: { value: new THREE.Vector3(...RENDER_PROFILES.exterior.gradeTint) },
      };
      const material = new THREE.ShaderMaterial({
        name: "RENDER_PIPELINE__UNDERWATER_GRADE",
        uniforms,
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }
        `,
        fragmentShader: `
          precision highp float;
          uniform sampler2D uScene;
          uniform vec2 uResolution;
          uniform float uTime;
          uniform float uExposure;
          uniform float uBloomStrength;
          uniform float uBloomThreshold;
          uniform float uWaterDistortion;
          uniform float uSurfaceGradient;
          uniform vec3 uGradeTint;
          varying vec2 vUv;

          vec3 sampleScene(vec2 uv) {
            return texture2D(uScene, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
          }

          vec3 brightPart(vec3 color) {
            float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
            float contribution = smoothstep(uBloomThreshold, uBloomThreshold + 0.72, luminance);
            return color * contribution;
          }

          vec3 acesFilm(vec3 color) {
            const float a = 2.51;
            const float b = 0.03;
            const float c = 2.43;
            const float d = 0.59;
            const float e = 0.14;
            return clamp((color * (a * color + b)) / (color * (c * color + d) + e), 0.0, 1.0);
          }

          vec3 linearToSrgb(vec3 color) {
            vec3 low = color * 12.92;
            vec3 high = 1.055 * pow(max(color, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
            return mix(low, high, step(vec3(0.0031308), color));
          }

          float screenNoise(vec2 uv) {
            return fract(sin(dot(uv + uTime * 0.0001, vec2(12.9898, 78.233))) * 43758.5453);
          }

          void main() {
            float waveX = sin(vUv.y * 57.0 + uTime * 0.23)
              + sin(vUv.y * 103.0 - uTime * 0.17) * 0.42;
            float waveY = sin(vUv.x * 71.0 - uTime * 0.19) * 0.34;
            vec2 uv = vUv + vec2(waveX, waveY) * uWaterDistortion;
            vec2 pixel = 1.0 / max(uResolution, vec2(1.0));
            vec3 color = sampleScene(uv);

            vec3 bloom = brightPart(color) * 0.18;
            bloom += brightPart(sampleScene(uv + vec2(2.0, 0.0) * pixel)) * 0.105;
            bloom += brightPart(sampleScene(uv - vec2(2.0, 0.0) * pixel)) * 0.105;
            bloom += brightPart(sampleScene(uv + vec2(0.0, 2.0) * pixel)) * 0.105;
            bloom += brightPart(sampleScene(uv - vec2(0.0, 2.0) * pixel)) * 0.105;
            bloom += brightPart(sampleScene(uv + vec2(3.5, 3.5) * pixel)) * 0.075;
            bloom += brightPart(sampleScene(uv + vec2(-3.5, 3.5) * pixel)) * 0.075;
            bloom += brightPart(sampleScene(uv + vec2(3.5, -3.5) * pixel)) * 0.075;
            bloom += brightPart(sampleScene(uv - vec2(3.5, 3.5) * pixel)) * 0.075;
            color += bloom * uBloomStrength;

            float surface = smoothstep(0.38, 1.0, vUv.y) * uSurfaceGradient;
            color *= mix(vec3(1.0), vec3(1.055, 1.13, 1.16), surface);
            float seabedSeparation = smoothstep(0.08, 0.72, vUv.y);
            color *= mix(vec3(0.70, 0.78, 0.82), vec3(1.0), seabedSeparation);
            color *= uGradeTint;
            float sceneLuminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
            float shadowLift = (1.0 - smoothstep(0.015, 0.16, sceneLuminance));
            color += vec3(0.0025, 0.007, 0.009) * shadowLift;

            color = acesFilm(color * uExposure);
            float vignette = 1.0 - dot(vUv - 0.5, vUv - 0.5) * 0.055;
            color *= clamp(vignette, 0.965, 1.0);
            color += (screenNoise(gl_FragCoord.xy) - 0.5) / 255.0;
            gl_FragColor = vec4(linearToSrgb(clamp(color, 0.0, 1.0)), 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      });
      const postScene = new THREE.Scene();
      const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
      quad.name = "RENDER_PIPELINE__FULLSCREEN_QUAD";
      quad.frustumCulled = false;
      quad.userData.runtimeInternal = true;
      postScene.add(quad);
      this.postFx = { target, uniforms, material, postScene, postCamera, quad };
      this.resizePostProcessing();
      document.documentElement.dataset.postFx = "enabled";
    } catch (error) {
      console.warn("Underwater post-processing is unavailable; using direct ACES output.", error);
      this.postFx = null;
      document.documentElement.dataset.postFx = "fallback";
    }
  }

  resizePostProcessing() {
    if (!this.postFx) return;
    const drawingSize = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.postFx.target.setSize(Math.max(1, drawingSize.x), Math.max(1, drawingSize.y));
    this.postFx.uniforms.uResolution.value.copy(drawingSize);
  }

  disposePostProcessing() {
    if (!this.postFx) return;
    this.postFx.target.dispose();
    this.postFx.quad.geometry.dispose();
    this.postFx.material.dispose();
    this.postFx = null;
  }

  setupLighting() {
    const profile = RENDER_PROFILES.exterior;
    const hemisphere = new THREE.HemisphereLight(
      profile.hemisphereSky,
      profile.hemisphereGround,
      profile.hemisphereIntensity,
    );
    hemisphere.name = "LIGHTING__HEMISPHERE";
    hemisphere.userData.runtimeInternal = true;
    this.scene.add(hemisphere);
    const key = new THREE.DirectionalLight(profile.keyColor, profile.keyIntensity);
    key.name = "LIGHTING__SURFACE_KEY";
    key.userData.runtimeInternal = true;
    key.position.fromArray(profile.keyOffset);
    key.castShadow = false;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 110;
    key.shadow.camera.left = -42;
    key.shadow.camera.right = 42;
    key.shadow.camera.top = 42;
    key.shadow.camera.bottom = -42;
    key.shadow.bias = -0.00035;
    key.shadow.normalBias = 0.035;
    key.target.name = "LIGHTING__SURFACE_KEY_TARGET";
    key.target.userData.runtimeInternal = true;
    this.scene.add(key);
    this.scene.add(key.target);
    const fill = new THREE.DirectionalLight(profile.fillColor, profile.fillIntensity);
    fill.name = "LIGHTING__VOLUME_FILL";
    fill.userData.runtimeInternal = true;
    fill.position.fromArray(profile.fillOffset);
    fill.target.name = "LIGHTING__VOLUME_FILL_TARGET";
    fill.target.userData.runtimeInternal = true;
    this.scene.add(fill);
    this.scene.add(fill.target);

    const accents = [];
    const accentCount = this.performanceProfile.tier === "low" ? 1 : 3;
    for (let index = 0; index < accentCount; index += 1) {
      const accent = new THREE.PointLight(0x69e9ff, 0, profile.accentDistance, 2);
      accent.name = `LIGHTING__LOCAL_ACCENT_${index + 1}`;
      accent.userData.runtimeInternal = true;
      accent.castShadow = false;
      this.scene.add(accent);
      accents.push(accent);
    }
    this.lighting = { hemisphere, key, fill, accents };
  }

  renderProfileForCurrentLevel() {
    if (LEVELS[this.currentLevelId]?.exterior) return RENDER_PROFILES.exterior;
    return {
      ...RENDER_PROFILES.interior,
      ...(INTERIOR_RENDER_OVERRIDES[this.currentLevelId] ?? {}),
    };
  }

  configureRenderPipeline() {
    const exterior = Boolean(LEVELS[this.currentLevelId]?.exterior);
    const profile = this.renderProfileForCurrentLevel();
    this.activeRenderProfile = profile;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = profile.exposure;
    this.scene.environmentIntensity = profile.environmentIntensity;
    if (this.scene.background?.isTexture) this.scene.backgroundIntensity = profile.backgroundIntensity;
    if (this.scene.fog?.isFogExp2) {
      this.scene.fog.color.setHex(profile.fogColor);
      this.scene.fog.density = profile.fogDensity;
    }

    const center = this.gltfRoot
      ? new THREE.Box3().setFromObject(this.gltfRoot).getCenter(new THREE.Vector3())
      : new THREE.Vector3();
    const { hemisphere, key, fill } = this.lighting;
    hemisphere.color.setHex(profile.hemisphereSky);
    hemisphere.groundColor.setHex(profile.hemisphereGround);
    hemisphere.intensity = profile.hemisphereIntensity;
    key.color.setHex(profile.keyColor);
    key.intensity = profile.keyIntensity;
    key.position.copy(center).add(new THREE.Vector3().fromArray(profile.keyOffset));
    key.target.position.copy(center);
    key.castShadow = !exterior;
    fill.color.setHex(profile.fillColor);
    fill.intensity = profile.fillIntensity;
    fill.position.copy(center).add(new THREE.Vector3().fromArray(profile.fillOffset));
    fill.target.position.copy(center);
    key.updateMatrixWorld(true);
    key.target.updateMatrixWorld(true);
    fill.updateMatrixWorld(true);
    fill.target.updateMatrixWorld(true);
    this.renderer.shadowMap.needsUpdate = !exterior;

    if (this.postFx) {
      const { uniforms } = this.postFx;
      uniforms.uExposure.value = profile.exposure;
      uniforms.uBloomStrength.value = profile.bloomStrength;
      uniforms.uBloomThreshold.value = profile.bloomThreshold;
      uniforms.uWaterDistortion.value = profile.waterDistortion;
      uniforms.uSurfaceGradient.value = profile.surfaceGradient;
      uniforms.uGradeTint.value.fromArray(profile.gradeTint);
    }
    this.collectLightAnchors();
    this.updateLocalLighting(performance.now(), true);
    document.documentElement.dataset.renderProfile = exterior ? "exterior" : `interior:${this.currentLevelId}`;
  }

  collectLightAnchors() {
    const exterior = Boolean(LEVELS[this.currentLevelId]?.exterior);
    if (exterior) {
      this.lightAnchors = this.portals.map((object) => ({ object, priority: 0 }));
      return;
    }
    const anchors = [];
    this.gltfRoot?.traverse((object) => {
      if (/^LIGHT_STRIP__CEILING/iu.test(object.name)) anchors.push({ object, priority: 0 });
      else if (/^LIGHT_STRIP__WALL/iu.test(object.name)) anchors.push({ object, priority: 1 });
      else if (/^DETAIL__LIGHT_BOX/iu.test(object.name)) anchors.push({ object, priority: 2 });
      else if (/DOOR_SIGNAL/iu.test(object.name)) anchors.push({ object, priority: 3 });
    });
    this.lightAnchors = anchors.sort((a, b) => a.priority - b.priority || a.object.name.localeCompare(b.object.name));
  }

  exteriorAccentColor(name) {
    if (/research/iu.test(name)) return 0x5dffd0;
    if (/service/iu.test(name)) return 0xffa15f;
    if (/derelict/iu.test(name)) return 0xff7658;
    if (/sonar|beacon/iu.test(name)) return 0x8bdcff;
    return 0x61e9ff;
  }

  updateLocalLighting(now, force = false) {
    if (!force && now - this.lastLightingUpdateAt < 280) return;
    this.lastLightingUpdateAt = now;
    const exterior = Boolean(LEVELS[this.currentLevelId]?.exterior);
    const profile = this.activeRenderProfile;
    const candidates = this.lightAnchors.map((entry) => {
      const position = entry.object.getWorldPosition(new THREE.Vector3());
      return { ...entry, position, distance: position.distanceToSquared(this.camera.position) };
    });
    if (exterior) candidates.sort((a, b) => a.distance - b.distance);

    const accentBudget = this.performanceProfile.tier === "low" ? 1 : this.lighting.accents.length;
    for (let index = 0; index < this.lighting.accents.length; index += 1) {
      const light = this.lighting.accents[index];
      if (index >= accentBudget) {
        light.intensity = 0;
        continue;
      }
      const candidate = candidates[index];
      if (!candidate) {
        light.intensity = 0;
        continue;
      }
      light.position.copy(candidate.position);
      light.position.y += exterior ? 2.8 : -0.7;
      light.color.setHex(exterior
        ? this.exteriorAccentColor(candidate.object.name)
        : (profile.accentColor ?? 0x65e8ff));
      light.intensity = profile.accentIntensity;
      light.distance = profile.accentDistance;
      light.decay = 2;
      light.updateMatrixWorld(true);
    }
  }

  configureMaterial(material, profile, textures) {
    if (!material) return;
    material.envMapIntensity = profile.materialEnvironment;
    material.dithering = true;
    if (material.emissive?.getHex?.() && material.emissive.getHex() !== 0) {
      material.emissiveIntensity = Math.max(material.emissiveIntensity ?? 1, profile.emissiveFloor);
    }
    for (const slot of TEXTURE_SLOTS) {
      const texture = material[slot];
      if (texture?.isTexture) textures.add(texture);
    }
    material.needsUpdate = true;
  }

  configureTextureQuality(textures) {
    const anisotropy = Math.min(
      this.performanceProfile.anisotropyCap,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    for (const texture of textures) {
      texture.anisotropy = anisotropy;
      if (texture.magFilter !== THREE.NearestFilter) texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
    }
  }

  setStaticLevelOptimization(enabled) {
    if (!this.gltfRoot) return;
    if (!enabled) {
      for (const object of this.staticLevelObjects) object.matrixAutoUpdate = true;
      return;
    }
    this.gltfRoot.updateMatrixWorld(true);
    this.staticLevelObjects = [];
    this.gltfRoot.traverse((object) => {
      if (object.isSkinnedMesh || object.morphTargetInfluences || object.userData?.runtimeDynamic) return;
      object.updateMatrix();
      object.matrixAutoUpdate = false;
      this.staticLevelObjects.push(object);
    });
    this.gltfRoot.updateMatrixWorld(true);
  }

  prepareDistanceCulling() {
    this.distanceCullMeshes = [];
    this.distanceCullCursor = 0;
    this.distanceCullingSuspended = false;
    if (!LEVELS[this.currentLevelId]?.exterior || !this.gltfRoot) return;
    this.gltfRoot.updateMatrixWorld(true);
    this.gltfRoot.traverse((object) => {
      if (!object.isMesh || !DISTANCE_CULL_PATTERN.test(object.name)) return;
      object.geometry.computeBoundingSphere();
      const worldScale = object.getWorldScale(new THREE.Vector3());
      const radius = (object.geometry.boundingSphere?.radius ?? 1)
        * Math.max(worldScale.x, worldScale.y, worldScale.z);
      const baseMaxDistance = radius < 1.4 ? 150 : radius < 4.0 ? 235 : 360;
      const maxDistance = baseMaxDistance * this.performanceProfile.cullDistanceScale;
      this.distanceCullMeshes.push({
        object,
        position: object.getWorldPosition(new THREE.Vector3()),
        maxDistanceSq: maxDistance * maxDistance,
        layerMask: object.layers.mask,
        culled: false,
      });
    });
    this.updateDistanceCulling(performance.now(), true);
  }

  restoreDistanceCulling() {
    for (const entry of this.distanceCullMeshes) {
      if (!entry.culled) continue;
      entry.object.layers.mask = entry.layerMask;
      entry.culled = false;
    }
  }

  updateDistanceCulling(now, force = false) {
    if (!this.distanceCullMeshes.length) return;
    if (this.isEditorActive() || !LEVELS[this.currentLevelId]?.exterior) {
      if (!this.distanceCullingSuspended) this.restoreDistanceCulling();
      this.distanceCullingSuspended = true;
      return;
    }
    this.distanceCullingSuspended = false;
    const count = this.distanceCullMeshes.length;
    const targetFrames = Math.max(1, Math.round(this.performanceProfile.cullIntervalMs / (1000 / 60)));
    const batchSize = force ? count : Math.max(24, Math.ceil(count / targetFrames));
    for (let offset = 0; offset < batchSize; offset += 1) {
      const index = (this.distanceCullCursor + offset) % count;
      const entry = this.distanceCullMeshes[index];
      const shouldCull = entry.position.distanceToSquared(this.camera.position) > entry.maxDistanceSq;
      if (shouldCull === entry.culled) continue;
      if (shouldCull) entry.object.layers.set(2);
      else entry.object.layers.mask = entry.layerMask;
      entry.culled = shouldCull;
    }
    this.distanceCullCursor = (this.distanceCullCursor + batchSize) % count;
    this.lastDistanceCullAt = now;
  }

  updatePostFxPerformance(dt) {
    if (!this.postFx || this.postFxPermanentlyDisabled || this.loading || document.hidden) return;
    if (dt > POST_FX_SLOW_FRAME_SECONDS) this.postFxSlowFrames += 1;
    else this.postFxSlowFrames = Math.max(0, this.postFxSlowFrames - 2);
    if (this.postFxSlowFrames < POST_FX_SLOW_FRAME_LIMIT) return;
    this.postFxPermanentlyDisabled = true;
    document.documentElement.dataset.postFx = "adaptive-fallback";
  }

  updateDevicePerformance(dt) {
    if (
      this.performanceProfile.tier === "low"
      || this.performanceDowngraded
      || this.loading
      || this.isEditorActive()
      || document.hidden
    ) return;
    if (dt > 1 / 24) this.performanceSlowFrames += 1;
    else this.performanceSlowFrames = Math.max(0, this.performanceSlowFrames - 2);
    if (this.performanceSlowFrames < 150) return;

    this.performanceProfile = lowDeviceProfile();
    this.performanceDowngraded = true;
    this.dracoLoader.setWorkerLimit(1);
    this.postFxPermanentlyDisabled = true;
    this.renderer.shadowMap.enabled = false;
    this.renderer.transmissionResolutionScale = 0.42;
    document.documentElement.classList.add("reduced-effects");
    const particleCount = this.particles?.geometry?.getAttribute?.("position")?.count ?? 0;
    if (particleCount) {
      this.particles.geometry.setDrawRange(
        0,
        Math.max(1, Math.floor(particleCount * this.performanceProfile.ambientParticleScale)),
      );
    }
    this.oceanEnvironment.setQuality(this.performanceProfile.oceanQuality);
    this.trimLevelCache();
    this.prepareDistanceCulling();
    this.resize();
  }

  renderFrame(now) {
    const usePostFx = Boolean(
      this.postFx
      && !this.postFxPermanentlyDisabled
      && !this.loading
      && !this.isEditorActive()
    );
    if (!usePostFx) {
      this.renderer.setRenderTarget(null);
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = this.activeRenderProfile.exposure;
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const previousToneMapping = this.renderer.toneMapping;
    const previousExposure = this.renderer.toneMappingExposure;
    try {
      this.postFx.uniforms.uTime.value = now * 0.001;
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.renderer.setRenderTarget(this.postFx.target);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.postFx.postScene, this.postFx.postCamera);
    } catch (error) {
      console.warn("Underwater post-processing failed; switching to direct ACES output.", error);
      this.postFxPermanentlyDisabled = true;
      document.documentElement.dataset.postFx = "error-fallback";
      this.renderer.setRenderTarget(null);
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = this.activeRenderProfile.exposure;
      this.renderer.render(this.scene, this.camera);
    } finally {
      this.renderer.setRenderTarget(null);
      this.renderer.toneMapping = previousToneMapping;
      this.renderer.toneMappingExposure = previousExposure;
    }
  }

  async warmRenderPipeline() {
    if (typeof this.renderer.compileAsync !== "function") return;
    const previousTarget = this.renderer.getRenderTarget();
    const previousToneMapping = this.renderer.toneMapping;
    try {
      if (this.postFx && !this.postFxPermanentlyDisabled) {
        this.renderer.toneMapping = THREE.NoToneMapping;
        this.renderer.setRenderTarget(this.postFx.target);
      }
      await this.renderer.compileAsync(this.scene, this.camera);
      if (this.postFx && !this.postFxPermanentlyDisabled) {
        this.renderer.setRenderTarget(null);
        await this.renderer.compileAsync(this.postFx.postScene, this.postFx.postCamera);
      }
    } catch (error) {
      console.warn("Render pipeline warm-up was skipped.", error);
    } finally {
      this.renderer.setRenderTarget(previousTarget);
      this.renderer.toneMapping = previousToneMapping;
    }
  }

  setupParticles() {
    const count = Math.max(240, Math.round(720 * this.performanceProfile.ambientParticleScale));
    const positions = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      positions[index * 3] = (Math.random() - 0.5) * 180;
      positions[index * 3 + 1] = Math.random() * 38 - 6;
      positions[index * 3 + 2] = (Math.random() - 0.5) * 180;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: 0xb6eef0,
      size: 0.055,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.particles = new THREE.Points(geometry, material);
    this.particles.name = "AMBIENT__PARTICULATE";
    this.particles.userData.runtimeInternal = true;
    this.scene.add(this.particles);
  }

  bindEvents() {
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("keydown", (event) => this.onKeyDown(event));
    window.addEventListener("keyup", (event) => this.onKeyUp(event));
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.movementRequiresRelease = false;
      this.mobileControls?.releaseAll();
    });
    window.addEventListener("beforeunload", () => {
      this.persistPlayer();
      this.oceanEnvironment.dispose();
      this.disposePostProcessing();
    });
    document.addEventListener("mousemove", (event) => this.onMouseLook(event));
    document.addEventListener("pointerlockchange", () => {
      document.documentElement.dataset.pointerLock = document.pointerLockElement === this.canvas ? "1" : "0";
    });
    this.canvas.addEventListener("click", () => {
      if (this.currentInteractionContext?.type === "portal") this.interact();
      else this.requestGameplayPointerLock();
    });
    document.getElementById("interaction-hint")?.addEventListener("click", (event) => {
      event.stopPropagation();
      this.interact();
    });
    document.getElementById("respawn-button")?.addEventListener("click", () => this.respawn());
    document.getElementById("continue-button")?.addEventListener("click", () => {
      this.ui["victory-screen"].classList.add("hidden");
    });
    document.getElementById("new-game-button")?.addEventListener("click", () => this.newGame());
    this.mobileControls = new MobileControls({
      root: document.getElementById("mobile-controls"),
      onMoveStart: (code) => this.onVirtualMoveStart(code),
      onMoveEnd: (code) => this.onVirtualMoveEnd(code),
      onLook: (dx, dy) => this.onTouchLook(dx, dy),
      onInteract: () => this.interact(),
      onSonar: () => this.sonarPulse(),
    });
  }

  requestGameplayPointerLock({ allowQuiz = false } = {}) {
    if (
      document.pointerLockElement === this.canvas
      || this.isEditorActive()
      || this.loading
      || this.dead
      || (!allowQuiz && this.activeQuestion)
    ) return;
    try {
      const request = this.canvas.requestPointerLock?.();
      request?.catch?.(() => {});
    } catch {
      // Pointer lock can be rejected in embedded browsers. A later canvas
      // click remains a valid retry and gameplay still accepts keyboard input.
    }
  }

  onMouseLook(event) {
    // Reacquiring pointer lock from an answer click can emit a short burst of
    // mouse deltas. Ignore it until the quiz has actually closed so the camera
    // cannot turn around while the already-authorised course stays unchanged.
    if (
      document.pointerLockElement !== this.canvas
      || this.isEditorActive()
      || this.activeQuestion
      || this.quizLocked
    ) return;
    this.yaw -= event.movementX * FPS_LOOK_SENSITIVITY;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch - event.movementY * FPS_LOOK_SENSITIVITY,
      -FPS_MAX_PITCH,
      FPS_MAX_PITCH,
    );
    this.player.rotation.y = this.yaw;
    this.applyFpsView();
  }

  onTouchLook(dx, dy) {
    if (this.isEditorActive() || this.loading || this.dead || this.activeQuestion || this.quizLocked) return;
    const sensitivity = 0.0052;
    this.yaw -= dx * sensitivity;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch - dy * sensitivity,
      -FPS_MAX_PITCH,
      FPS_MAX_PITCH,
    );
    this.player.rotation.y = this.yaw;
    this.applyFpsView();
  }

  applyFpsView() {
    this.camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    this.camera.updateMatrixWorld();
  }

  isEditorActive() {
    return Boolean(this.editor?.active || this.navEditor?.active);
  }

  setEditorCameraActive(active) {
    if (active) {
      this.setStaticLevelOptimization(false);
      this.restoreDistanceCulling();
      this.renderer.shadowMap.autoUpdate = true;
      this.savedFpsView = {
        position: this.camera.position.clone(),
        yaw: this.yaw,
        pitch: this.pitch,
      };
      this.closeQuiz();
      document.exitPointerLock?.();
      this.camera.getWorldDirection(TEMP_A);
      this.controls.target.copy(this.camera.position).addScaledVector(TEMP_A, 5);
      this.controls.enabled = true;
      this.controls.update();
      return;
    }

    this.controls.enabled = false;
    this.renderer.shadowMap.autoUpdate = false;
    if (this.savedFpsView) {
      this.yaw = this.savedFpsView.yaw;
      this.pitch = this.savedFpsView.pitch;
      this.savedFpsView = null;
    }
    this.player.rotation.y = this.yaw;
    this.updateCamera();
    this.setStaticLevelOptimization(true);
    this.prepareDistanceCulling();
    this.renderer.shadowMap.needsUpdate = !LEVELS[this.currentLevelId]?.exterior;
    this.requestGameplayPointerLock();
  }

  createNavMesh() {
    return new GridNavMesh(this.scene, (progress, text) => {
      if (this.loading) this.setLoadingProgress(0.68 + progress * 0.27, text);
    });
  }

  retainedLevelLimit() {
    if (this.performanceProfile.tier === "low") return 3;
    if (this.performanceProfile.tier === "balanced") return 5;
    return Object.keys(LEVELS).length;
  }

  loadGltf(url, onProgress = null) {
    return new Promise((resolve, reject) => {
      this.gltfLoader.load(url, resolve, onProgress ?? undefined, reject);
    });
  }

  loadLevelResource(levelId, onProgress = null) {
    const cached = this.levelCache.get(levelId);
    if (cached && !cached.stale) {
      cached.lastUsedAt = performance.now();
      return Promise.resolve(cached);
    }
    const pending = this.levelLoadPromises.get(levelId);
    if (pending) return pending;

    const level = LEVELS[levelId];
    const promise = this.loadGltf(`./levels/${level.file}`, onProgress)
      .then((gltf) => {
        const container = new THREE.Group();
        container.name = `CACHED_LEVEL__${levelId}`;
        const entry = {
          levelId,
          container,
          gltfRoot: gltf.scene,
          nav: null,
          configured: false,
          pipelineWarmed: false,
          stale: false,
          lastUsedAt: performance.now(),
        };
        entry.gltfRoot.name ||= `GLTF__${levelId}`;
        container.add(entry.gltfRoot);
        this.levelCache.set(levelId, entry);
        this.trimLevelCache();
        return entry;
      })
      .finally(() => this.levelLoadPromises.delete(levelId));
    this.levelLoadPromises.set(levelId, promise);
    return promise;
  }

  preloadLevel(levelId) {
    if (!LEVELS[levelId] || levelId === this.currentLevelId || document.hidden) return;
    if (this.levelCache.get(levelId) && !this.levelCache.get(levelId).stale) return;
    if (this.levelLoadPromises.has(levelId)) return;
    void this.loadLevelResource(levelId).catch((error) => {
      console.warn(`Background preload skipped for ${levelId}.`, error);
    });
  }

  destroyLevelEntry(entry) {
    if (!entry || entry === this.activeLevelEntry) return false;
    entry.nav?.toggleDebug(false);
    entry.nav?.clear();
    entry.nav?.debugRoot?.removeFromParent();
    disposeTree(entry.container, true);
    if (this.levelCache.get(entry.levelId) === entry) this.levelCache.delete(entry.levelId);
    return true;
  }

  trimLevelCache() {
    const limit = this.retainedLevelLimit();
    if (this.levelCache.size <= limit) return;
    const candidates = [...this.levelCache.values()]
      .filter((entry) => entry !== this.activeLevelEntry && entry.levelId !== "seafloor_world")
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
    while (this.levelCache.size > limit && candidates.length) {
      this.destroyLevelEntry(candidates.shift());
    }
  }

  deactivateCurrentLevel() {
    if (!this.levelContainer) return;
    this.editor.attachLevel(new THREE.Group(), "__none__");
    this.navEditor.attachLevel(new THREE.Group(), "__none__");
    this.nav.toggleDebug(false);
    this.restoreDistanceCulling();
    if (this.gameplayRoot) disposeTree(this.gameplayRoot);
    this.levelContainer.removeFromParent();

    const previousEntry = this.activeLevelEntry;
    this.activeLevelEntry = null;
    if (previousEntry?.stale) this.destroyLevelEntry(previousEntry);
    this.levelContainer = null;
    this.gltfRoot = null;
    this.gameplayRoot = null;
    this.staticLevelObjects = [];
    this.distanceCullMeshes = [];
    this.lightAnchors = [];
  }

  collectLevelContexts() {
    this.portals = [];
    this.zones = [];
    this.gltfRoot?.traverse((object) => {
      if (object.userData?.kind === "level_portal") this.portals.push(object);
      if (object.userData?.kind === "interior_zone" || object.name.startsWith("ZONE__")) this.zones.push(object);
    });
  }

  activateCachedVisuals(entry) {
    this.levelContainer = entry.container;
    this.gltfRoot = entry.gltfRoot;
    this.scene.add(entry.container);
    if (!entry.configured) {
      this.configureLoadedScene();
      entry.configured = true;
    } else {
      this.collectLevelContexts();
      this.oceanEnvironment.switchLevel({
        exterior: LEVELS[this.currentLevelId].exterior,
        root: this.gltfRoot,
      });
      this.configureRenderPipeline();
    }
  }

  prefetchNearbyPortalLevel(now = performance.now()) {
    if (this.loading || !this.portals.length) return;
    if (now - this.lastLevelPreloadCheckAt < 700) return;
    this.lastLevelPreloadCheckAt = now;
    if (!LEVELS[this.currentLevelId]?.exterior) {
      this.preloadLevel("seafloor_world");
      return;
    }
    const threshold = this.performanceProfile.tier === "low"
      ? 70
      : this.performanceProfile.tier === "balanced" ? 115 : 150;
    let nearest = null;
    for (const portal of this.portals) {
      const targetLevelId = levelIdFromFile(portal.userData?.target_level);
      if (!targetLevelId) continue;
      const distance = portal.getWorldPosition(TEMP_A).distanceTo(this.player.position);
      if (distance <= threshold && (!nearest || distance < nearest.distance)) {
        nearest = { levelId: targetLevelId, distance };
      }
    }
    if (!nearest) return;
    const alreadyAvailable = Boolean(
      (this.levelCache.get(nearest.levelId) && !this.levelCache.get(nearest.levelId).stale)
      || this.levelLoadPromises.has(nearest.levelId)
    );
    if (nearest.levelId === this.lastPortalPreloadId && alreadyAvailable) return;
    this.lastPortalPreloadId = nearest.levelId;
    this.preloadLevel(nearest.levelId);
  }

  async start() {
    try {
      this.setLoadingProgress(0.03, "Проверка манифеста экспедиции");
      const response = await fetch("./levels/level_manifest.json");
      if (!response.ok) throw new Error(`Manifest HTTP ${response.status}`);
      this.manifest = await response.json();
      this.animate();
      this.setLoadingProgress(0.05, "Загрузка панорамы и подводной атмосферы");
      await this.oceanEnvironment.load();
      this.setLoadingProgress(0.08, "Загрузка детализированных игровых мешей");
      await this.gameplayAssets.load("./levels/gameplay_assets.glb", (event) => {
        const ratio = event.total ? event.loaded / event.total : Math.min(0.95, event.loaded / 4_000_000);
        this.setLoadingProgress(0.08 + ratio * 0.45, "Загрузка деталей, баллонов и корабля");
      });
      const initialLevelId = LEVELS[this.state.data.levelId] ? this.state.data.levelId : "seafloor_world";
      const savedPosition = Array.isArray(this.state.data.playerPosition)
        ? new THREE.Vector3().fromArray(this.state.data.playerPosition)
        : null;
      await this.loadLevel(initialLevelId, null, savedPosition);
      void this.leviathan.load().catch((error) => {
        console.warn("Leviathan visual could not be loaded; encounter rules remain active.", error);
      });
      if (this.state.data.won) this.toast("Корабль уже собран. Можно продолжать исследование.", "success");
      this.toast("Правильный ответ открывает запас пути. Затем плывите сами клавишами WASD — остаток дистанции сохраняется, пока вы стоите.", "success", 7000);
    } catch (error) {
      console.error(error);
      this.ui["loading-title"].textContent = "Не удалось запустить экспедицию";
      this.ui["loading-text"].textContent = `${error.message}. Запускайте проект через npm start, не открывайте index.html напрямую.`;
      this.ui["loading-percent"].textContent = "ОШИБКА";
    }
  }

  async loadLevel(levelId, spawnName = null, requestedPosition = null) {
    if (this.loading || !LEVELS[levelId]) return;
    this.loading = true;
    // A transition discards any remaining movement budget from the old scene.
    this.resetMovementAllowance();
    this.closeQuiz();
    this.editor.setActive(false);
    this.navEditor.setActive(false);
    this.showLoading(LEVELS[levelId].title, "Подготовка герметичного перехода");
    this.setLoadingProgress(0.04, "Освобождение предыдущего сектора");
    this.deactivateCurrentLevel();
    this.worldParts.clear();
    this.worldGas.clear();
    this.worldCorpses = [];
    this.portals = [];
    this.zones = [];

    const level = LEVELS[levelId];
    const hadReadyResource = Boolean(this.levelCache.get(levelId) && !this.levelCache.get(levelId).stale);
    const entry = await this.loadLevelResource(levelId, (event) => {
      const ratio = event.total ? event.loaded / event.total : Math.min(0.95, event.loaded / 8_000_000);
      this.setLoadingProgress(0.08 + ratio * 0.55, "Загрузка геометрии и структурных текстур");
    });
    this.activeLevelEntry = entry;
    entry.lastUsedAt = performance.now();
    this.currentLevelId = levelId;
    this.activateCachedVisuals(entry);
    void this.questions.prefetch(levelId, this.questionRequestContext());
    this.editor.attachLevel(this.levelContainer, levelId);

    const spawnNode = this.findSpawn(spawnName);
    const intendedPosition = requestedPosition
      ?? spawnNode?.getWorldPosition(new THREE.Vector3())
      ?? this.defaultSpawnPosition();
    const navAnchors = [];
    if (entry.nav) {
      this.nav = entry.nav;
      this.setLoadingProgress(0.94, "Навигация сектора восстановлена из памяти");
    } else {
      this.nav = this.nav.levelId === null ? this.nav : this.createNavMesh();
      this.setLoadingProgress(0.67, "Извлечение walkable-поверхностей и препятствий");
      try {
        await this.nav.build(this.levelContainer, levelId, level.exterior, navAnchors);
        entry.nav = this.nav;
      } catch (error) {
        console.error("Navmesh build failed", error);
        this.toast(`Navmesh не построен: ${error.message}. Сбросьте правки F3/F4 для восстановления уровня.`, "danger", 7000);
      }
    }
    this.navEditor.attachLevel(this.nav.debugRoot, `nav:${levelId}`);
    this.nav.refreshEditableRegions();
    const safePosition = this.nav.cells.size
      ? this.nav.nearestPoint(intendedPosition, 35)
      : intendedPosition;
    this.player.position.copy(safePosition);
    this.player.visible = false;
    this.leviathan.setLevel(levelId, this.player.position);
    this.yaw = THREE.MathUtils.degToRad(this.state.data.playerHeading || 0);
    this.pitch = 0;
    this.player.rotation.y = this.yaw;

    this.gameplayRoot = new THREE.Group();
    this.gameplayRoot.name = `GAMEPLAY__${levelId}`;
    this.levelContainer.add(this.gameplayRoot);
    this.spawnGameplayEntities();
    this.editor.attachLevel(this.levelContainer, levelId);
    this.createBasePoint();
    this.resetCamera();
    this.setStaticLevelOptimization(true);
    this.prepareDistanceCulling();
    if (!entry.pipelineWarmed) {
      await this.warmRenderPipeline();
      entry.pipelineWarmed = true;
    }
    this.updateNavDebugPanel();
    this.updateLocationUi();
    this.updateHud();
    this.state.patch({
      levelId,
      playerPosition: this.player.position.toArray(),
    });
    this.setLoadingProgress(1, "Сектор готов");
    this.hideLoading();
    this.loading = false;
    document.documentElement.dataset.gameReady = "1";
    document.documentElement.dataset.levelCache = hadReadyResource ? "hit" : "miss";
    this.checkContext();
    this.prefetchNearbyPortalLevel();
    this.trimLevelCache();
  }

  configureLoadedScene() {
    const exterior = LEVELS[this.currentLevelId].exterior;
    const profile = this.renderProfileForCurrentLevel();
    const materials = new Set();
    const textures = new Set();
    this.gltfRoot.traverse((object) => {
      if (object.isMesh) {
        if (exterior && LEGACY_OCEAN_VFX_PATTERN.test(object.name)) {
          object.visible = false;
          object.userData.runtimeInternal = true;
        }
        object.frustumCulled = true;
        const candidates = Array.isArray(object.material) ? object.material : [object.material];
        object.castShadow = !exterior && !candidates.some((material) => material?.transparent);
        object.receiveShadow = !exterior;
        object.geometry?.computeBoundingSphere?.();
        for (const material of candidates) {
          if (!material || materials.has(material)) continue;
          materials.add(material);
          this.configureMaterial(material, profile, textures);
        }
      }
      if (object.userData?.kind === "level_portal") this.portals.push(object);
      if (object.userData?.kind === "interior_zone" || object.name.startsWith("ZONE__")) this.zones.push(object);
    });

    this.configureTextureQuality(textures);
    this.oceanEnvironment.switchLevel({ exterior, root: this.gltfRoot });
    this.configureRenderPipeline();
  }

  findSpawn(name) {
    if (name) {
      const exact = this.gltfRoot.getObjectByName(name);
      if (exact) return exact;
    }
    if (this.currentLevelId === "seafloor_world") {
      return this.gltfRoot.getObjectByName("SPAWN__PLAYER_START")
        ?? this.gltfRoot.getObjectByName("SPAWN__EXTERIOR_RETURN__main_base")
        ?? this.gltfRoot.getObjectByName("PORTAL__main_base__TO_INTERIOR");
    }
    return this.gltfRoot.getObjectByName(`SPAWN__${this.currentLevelId}__ENTRY`);
  }

  defaultSpawnPosition() {
    const box = new THREE.Box3().setFromObject(this.gltfRoot);
    return box.getCenter(new THREE.Vector3());
  }

  spawnGameplayEntities() {
    this.spawnParts();
    this.spawnGas();
    this.spawnCorpses();
    if (this.currentLevelId === "seafloor_world" || this.currentLevelId === "main_base") {
      this.spawnShipAssembly();
    }
  }

  anchorPosition(name, offset = [0, 0, 0]) {
    const anchor = this.gltfRoot.getObjectByName(name);
    const position = anchor
      ? anchor.getWorldPosition(new THREE.Vector3())
      : new THREE.Box3().setFromObject(this.gltfRoot).getCenter(new THREE.Vector3());
    position.x += offset[0] ?? 0;
    position.y += offset[1] ?? 0;
    position.z += offset[2] ?? 0;
    return this.nav.cells.size ? this.nav.nearestPoint(position, 18) : position;
  }

  spawnParts() {
    for (const part of SHIP_PARTS) {
      const location = this.state.data.partLocations[part.id];
      if (!location || location.state !== "world" || location.levelId !== this.currentLevelId) continue;
      const slot = PART_SLOTS.find((entry) => entry.id === location.slotId);
      const deathDrop = location.deathDrop;
      const corpseData = deathDrop
        ? this.state.data.corpses.find((entry) => entry.id === deathDrop.corpseId)
        : null;
      let position;
      if (corpseData && Array.isArray(deathDrop.offset)) {
        position = new THREE.Vector3().fromArray(corpseData.position)
          .add(new THREE.Vector3(0, 0.3, 0))
          .add(new THREE.Vector3().fromArray(deathDrop.offset));
      } else if (Array.isArray(location.position)) {
        position = new THREE.Vector3().fromArray(location.position);
        if (this.nav.cells.size) position = this.nav.nearestPoint(position, 8);
      } else {
        position = this.anchorPosition(slot?.anchor ?? "", slot?.offset ?? [0, 0, 0]);
        location.position = position.toArray();
        this.state.save();
      }
      const visual = this.gameplayAssets.part(part.id);
      visual.position.copy(position);
      if (corpseData && Array.isArray(deathDrop.offset)) {
        visual.userData.deathDrop = true;
        visual.userData.corpseAnchor = new THREE.Vector3().fromArray(corpseData.position).add(new THREE.Vector3(0, 0.3, 0));
        visual.userData.corpsePhase = corpseData.phase ?? 0;
        visual.userData.deathOffset = new THREE.Vector3().fromArray(deathDrop.offset);
        visual.userData.phase = deathDrop.phase ?? corpseData.phase ?? 0;
      } else {
        visual.position.y -= 0.56;
        visual.userData.anchorY = visual.position.y;
        visual.userData.phase = Math.random() * Math.PI * 2;
      }
      this.gameplayRoot.add(visual);
      this.worldParts.set(part.id, visual);
    }
  }

  spawnGas() {
    for (const slot of GAS_SLOTS) {
      if (slot.levelId !== this.currentLevelId || this.state.data.consumedGasIds.includes(slot.id)) continue;
      const visual = this.gameplayAssets.oxygen(slot.id);
      visual.position.copy(this.anchorPosition(slot.anchor, slot.offset));
      visual.position.y -= 0.62;
      visual.userData.anchorY = visual.position.y;
      visual.userData.phase = Math.random() * Math.PI * 2;
      this.gameplayRoot.add(visual);
      this.worldGas.set(slot.id, visual);
    }
  }

  spawnCorpses() {
    for (const corpseData of this.state.data.corpses) {
      if (corpseData.levelId !== this.currentLevelId) continue;
      const corpse = this.gameplayAssets.corpse(corpseData.id);
      corpse.position.fromArray(corpseData.position);
      corpse.position.y += 0.3;
      corpse.rotation.y = corpseData.heading;
      corpse.userData.corpseId = corpseData.id;
      corpse.userData.anchor = corpse.position.clone();
      corpse.userData.phase = corpseData.phase ?? 0;
      this.gameplayRoot.add(corpse);
      this.worldCorpses.push(corpse);
    }
  }

  spawnShipAssembly() {
    const ship = this.gameplayAssets.ship(this.state.data.deliveredPartIds);
    if (this.currentLevelId === "seafloor_world") {
      const anchor = this.gltfRoot.getObjectByName("SPAWN__EXTERIOR_RETURN__main_base")
        ?? this.gltfRoot.getObjectByName("PORTAL__main_base__TO_INTERIOR");
      const base = anchor?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3();
      const position = this.nav.cells.size
        ? this.nav.nearestPoint(base.clone().add(new THREE.Vector3(12, 0, 2)), 12)
        : base;
      ship.position.copy(position);
      ship.position.y -= 0.6;
      ship.rotation.y = -0.45;
    } else {
      const workshop = this.gltfRoot.getObjectByName("ZONE__WORKSHOP");
      ship.position.copy(workshop?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3(12, 0, -7));
      ship.scale.setScalar(0.72);
      ship.rotation.y = Math.PI * 0.5;
    }
    this.gameplayRoot.add(ship);
  }

  createBasePoint() {
    if (this.currentLevelId === "main_base") {
      this.basePoint.copy(this.player.position);
      return;
    }
    if (this.currentLevelId === "seafloor_world") {
      const node = this.gltfRoot.getObjectByName("SPAWN__EXTERIOR_RETURN__main_base")
        ?? this.gltfRoot.getObjectByName("PORTAL__main_base__TO_INTERIOR");
      this.basePoint.copy(node?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3());
      if (this.nav.cells.size) this.basePoint.copy(this.nav.nearestPoint(this.basePoint, 20));
    }
  }

  resetCamera() {
    this.controls.enabled = false;
    this.camera.position.copy(this.player.position);
    this.camera.position.y += FPS_EYE_HEIGHT;
    this.player.rotation.y = this.yaw;
    this.applyFpsView();
  }

  onKeyDown(event) {
    if (event.repeat) return;
    if (event.code === "F3") {
      event.preventDefault();
      const opening = !this.navEditor.active;
      if (opening) this.editor.setActive(false);
      this.nav.toggleDebug(opening);
      this.navEditor.setActive(opening);
      document.documentElement.dataset.navDebug = opening ? "1" : "0";
      if (opening) {
        this.updateNavDebugPanel();
        console.info("[Подводная Одиссея F3 audit]", this.nav.audit());
        this.toast("F3: navmesh можно двигать, вращать, масштабировать, копировать, удалять и экспортировать в JSON.", "success", 4200);
      }
      return;
    }
    if (event.code === "F4") {
      event.preventDefault();
      const opening = !this.editor.active;
      if (opening) {
        this.navEditor.setActive(false);
        this.nav.toggleDebug(false);
        document.documentElement.dataset.navDebug = "0";
      }
      this.editor.setActive(opening);
      return;
    }
    const typingTarget = event.target instanceof HTMLElement
      && event.target.matches("input, textarea, select, [contenteditable='true']");
    if (typingTarget) return;
    if (this.isEditorActive() || this.loading || this.dead) return;

    if (["Digit1", "Digit2", "Digit3", "Digit4", "Numpad1", "Numpad2", "Numpad3", "Numpad4"].includes(event.code)) {
      const index = Number(event.code.at(-1)) - 1;
      if (this.activeQuestion && this.activeQuestionMode === "recognition") this.answerQuestion(index);
      return;
    }
    if (event.code === "KeyE") {
      this.interact();
      return;
    }
    if (event.code === "KeyQ") {
      this.sonarPulse();
      return;
    }
    const move = MOVEMENT_CODES[event.code];
    if (move) {
      event.preventDefault();
      this.keys.add(event.code);
      if (this.remainingMoveDistance <= 0.001 && !this.movementRequiresRelease) this.requestMove(move);
    }
  }

  onKeyUp(event) {
    this.keys.delete(event.code);
    if (MOVEMENT_KEYS.has(event.code) && !this.hasMovementInput()) {
      this.movementRequiresRelease = false;
    }
  }

  onVirtualMoveStart(code) {
    if (this.isEditorActive() || this.loading || this.dead || this.activeQuestion || this.quizLocked) return;
    const move = MOVEMENT_CODES[code];
    if (!move) return;
    this.keys.add(code);
    if (this.remainingMoveDistance <= 0.001 && !this.movementRequiresRelease) this.requestMove(move);
  }

  onVirtualMoveEnd(code) {
    this.keys.delete(code);
    if (MOVEMENT_KEYS.has(code) && !this.hasMovementInput()) this.movementRequiresRelease = false;
  }

  hasMovementInput() {
    return [...MOVEMENT_KEYS].some((code) => this.keys.has(code));
  }

  movementAllowance() {
    return LEVELS[this.currentLevelId]?.exterior
      ? GAME_CONFIG.movement.exteriorDistance
      : GAME_CONFIG.movement.interiorDistance;
  }

  requestMove(move) {
    if (this.activeQuestion || this.quizLocked || this.loading || this.remainingMoveDistance > 0.001) return;
    this.pendingMove = { label: move.label };
    void this.openQuiz();
  }

  questionRequestContext() {
    // Learning content is deliberately independent from the current scene.
    // The level id is used only as a local reserve lookup hint and is never
    // included in generation prompts.
    return { levelId: this.currentLevelId };
  }

  async openQuiz() {
    if (this.activeQuestion || this.quizLocked || this.loading || this.dead) return;
    document.exitPointerLock?.();
    const requestSequence = ++this.questionRequestSequence;
    const requestedLevel = this.currentLevelId;
    const requestedSettings = getQuestionSettings();
    this.quizLocked = true;
    this.ui["move-direction"].textContent = `Разрешение движения: ${this.movementAllowance()} м · направление выбираете после ответа`;
    const cost = this.answerCost();
    this.ui["quiz-cost"].textContent = cost ? `−${cost} O₂` : "БЕЗ РАСХОДА НА БАЗЕ";
    this.ui["quiz-answers"].replaceChildren();
    this.ui["quiz-prompt"].textContent = "Подготовка задания…";
    this.ui["quiz-context"].textContent = `${requestedSettings.level} · ${requestedSettings.lexicalTopic} · ${requestedSettings.grammarTopic}`;
    this.ui["quiz-panel"].classList.remove("hidden");
    document.documentElement.dataset.quizOpen = "1";
    this.updateMovementDataAttributes(false);

    let question;
    try {
      question = await this.questions.next(requestedLevel, this.questionRequestContext());
    } catch {
      if (requestSequence === this.questionRequestSequence) {
        this.closeQuiz();
        this.toast("Задание пока недоступно. Попробуйте ещё раз.", "danger", 2400);
      }
      return;
    }
    if (
      requestSequence !== this.questionRequestSequence
      || requestedLevel !== this.currentLevelId
      || this.loading
      || this.dead
    ) {
      if (requestSequence === this.questionRequestSequence) this.closeQuiz();
      return;
    }

    this.activeQuestion = question;
    this.activeQuestionMode = requestedSettings.mode === "recall" ? "recall" : "recognition";
    this.quizLocked = false;
    this.ui["quiz-prompt"].textContent = question.prompt;
    const questionDisplay = document.createElement("p");
    questionDisplay.className = "quiz-question-display";
    questionDisplay.textContent = question.context;
    const questionMaterial = [questionDisplay];
    if (question.translation) {
      const translation = document.createElement("p");
      translation.className = "quiz-question-translation";
      translation.textContent = `Русский перевод: ${question.translation}`;
      questionMaterial.push(translation);
    }
    this.ui["quiz-context"].replaceChildren(...questionMaterial);
    if (this.activeQuestionMode === "recall") {
      this.renderRecallAnswerForm();
      this.updateMovementDataAttributes(false);
      return;
    }
    this.activeQuestion.answers.forEach((answer, index) => {
      const button = document.createElement("button");
      button.className = "quiz-answer";
      const key = document.createElement("span");
      key.textContent = String(index + 1);
      const label = document.createElement("span");
      label.textContent = answer;
      button.append(key, label);
      button.addEventListener("click", () => this.answerQuestion(index));
      this.ui["quiz-answers"].append(button);
    });
    this.updateMovementDataAttributes(false);
  }

  renderRecallAnswerForm() {
    const form = document.createElement("form");
    form.className = "quiz-recall-form";
    const label = document.createElement("label");
    label.className = "quiz-recall-label";
    label.htmlFor = "quiz-recall-answer";
    label.textContent = "Введите ответ по-немецки · ä/ö/ü можно писать как ae/oe/ue";
    const input = document.createElement("input");
    input.id = "quiz-recall-answer";
    input.className = "quiz-recall-input";
    input.type = "text";
    input.name = "answer";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 600;
    input.required = true;
    input.placeholder = "Ваш ответ по-немецки";
    const button = document.createElement("button");
    button.className = "quiz-recall-button";
    button.type = "submit";
    button.textContent = "Проверить";
    const status = document.createElement("p");
    status.className = "quiz-recall-status";
    status.textContent = "Напишите ответ самостоятельно — вариантов ответа нет.";
    const explanation = document.createElement("p");
    explanation.className = "quiz-recall-explanation";
    form.append(label, input, button, status, explanation);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.submitRecallAnswer(input.value, { form, input, button, status, explanation });
    });
    this.ui["quiz-answers"].append(form);
    queueMicrotask(() => input.focus({ preventScroll: true }));
  }

  async submitRecallAnswer(rawAnswer, controls) {
    const userAnswer = String(rawAnswer ?? "").trim();
    if (!userAnswer || !this.activeQuestion || this.quizLocked) return;
    const question = this.activeQuestion;
    const requestSequence = this.questionRequestSequence;
    const expectedAnswer = question.answers[question.correct];
    const settings = getQuestionSettings();
    this.requestGameplayPointerLock({ allowQuiz: true });
    this.quizLocked = true;
    controls.input.disabled = true;
    controls.button.disabled = true;
    controls.status.className = "quiz-recall-status";
    controls.status.textContent = "Проверяем ответ…";
    controls.explanation.textContent = "";

    let result;
    try {
      const response = await fetch("/api/check-recall-answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: question.prompt,
          context: question.context,
          translation: question.translation,
          expectedAnswer,
          userAnswer,
          level: settings.level,
          lexicalTopic: settings.lexicalTopic,
          grammarTopic: settings.grammarTopic,
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      result = await response.json();
      if (typeof result?.correct !== "boolean") throw new Error("Invalid evaluation response");
    } catch {
      const correct = normalizeRecallAnswer(userAnswer) === normalizeRecallAnswer(expectedAnswer);
      result = {
        correct,
        correctAnswer: expectedAnswer,
        explanation: correct
          ? "Ответ совпадает с эталоном."
          : "Не удалось подтвердить другую формулировку. Сверьтесь с эталонным ответом.",
      };
    }

    if (
      requestSequence !== this.questionRequestSequence
      || this.activeQuestion !== question
      || this.dead
    ) return;

    const correct = Boolean(result.correct);
    const exhausted = this.commitQuestionResult(correct, question);
    controls.form.dataset.state = correct ? "correct" : "wrong";
    controls.status.className = `quiz-recall-status ${correct ? "correct" : "wrong"}`;
    controls.status.textContent = correct ? "Верно." : "Ответ неверен.";
    if (correct) {
      this.toast("Richtig — ответ принят.", "success", 2200);
      setTimeout(() => {
        if (this.activeQuestion !== question) return;
        this.closeQuiz();
        if (exhausted) this.die();
        else this.grantMovement(this.movementAllowance());
      }, 520);
      return;
    }

    const correctAnswer = String(result.correctAnswer || expectedAnswer);
    controls.explanation.textContent = `${result.explanation || "Проверьте немецкую форму."} Правильно: ${correctAnswer}`;
    controls.button.disabled = false;
    controls.button.type = "button";
    controls.button.textContent = "Понятно";
    controls.button.addEventListener("click", () => {
      this.requestGameplayPointerLock({ allowQuiz: true });
      this.closeQuiz();
      if (exhausted) this.die();
    }, { once: true });
    this.toast("Неверно. Правильный ответ показан в задании.", "danger", 2600);
  }

  answerCost() {
    return GAME_CONFIG.oxygen.answerCost;
  }

  answerQuestion(index) {
    if (!this.activeQuestion || this.quizLocked || this.activeQuestionMode !== "recognition") return;
    // This runs directly inside the answer button/number-key gesture, which
    // is the browser-approved moment to reacquire pointer lock.
    this.requestGameplayPointerLock({ allowQuiz: true });
    this.quizLocked = true;
    const correct = index === this.activeQuestion.correct;
    const buttons = [...this.ui["quiz-answers"].querySelectorAll(".quiz-answer")];
    buttons.forEach((button, answerIndex) => {
      button.disabled = true;
      if (answerIndex === this.activeQuestion.correct) button.classList.add("correct");
      if (answerIndex === index && !correct) button.classList.add("wrong");
    });
    const exhausted = this.commitQuestionResult(correct, this.activeQuestion);

    if (correct) {
      const allowance = this.movementAllowance();
      this.toast(`Richtig — доступно ${allowance} м ручного движения. Отпустите и снова нажмите WASD.`, "success", 3200);
      setTimeout(() => {
        this.closeQuiz();
        if (exhausted) this.die();
        else this.grantMovement(allowance);
      }, 260);
    } else {
      this.toast(`Неверно: ${this.activeQuestion.answers[this.activeQuestion.correct]}. Вы остались на месте.`, "danger", 2600);
      setTimeout(() => {
        this.closeQuiz();
        if (exhausted) this.die();
      }, 850);
    }
  }

  commitQuestionResult(correct, question = this.activeQuestion) {
    const cost = this.answerCost();
    if (cost) this.state.useOxygen(cost);
    this.state.recordAnswer(correct);
    if (correct) {
      this.questions.accept?.(question);
      // A correct answer restarts the two minutes of grace the diver has before
      // standing still starts attracting the leviathan, and holds off a hunt
      // that is already running so the granted metres can be used to escape.
      this.leviathan.notifyCorrectAnswer(this.player.position, this.activeQuestionMode, performance.now());
    } else {
      this.questions.release?.(question);
      this.leviathan.notifyWrongAnswer(this.player.position, this.activeQuestionMode, performance.now());
    }
    this.updateHud();
    return this.state.data.oxygen <= 0;
  }

  closeQuiz() {
    this.questionRequestSequence += 1;
    this.ui?.["quiz-panel"]?.classList.add("hidden");
    if (this.ui?.["quiz-answers"]) this.ui["quiz-answers"].replaceChildren();
    this.activeQuestion = null;
    this.activeQuestionMode = "recognition";
    this.pendingMove = null;
    this.quizLocked = false;
    document.documentElement.dataset.quizOpen = "0";
    this.updateMovementDataAttributes(false);
  }

  grantMovement(distance = this.movementAllowance()) {
    this.remainingMoveDistance = Math.max(0, distance);
    this.grantedMoveDistance = this.remainingMoveDistance;
    this.moveSessionTravelled = 0;
    this.moveSessionStart = this.player.position.clone();
    this.swimVelocity.set(0, 0, 0);
    // The key that opened the question may still be held. Requiring one release
    // prevents the answer button from unexpectedly launching the diver.
    this.movementRequiresRelease = this.hasMovementInput();
    this.updateMovementDataAttributes(false);
    this.updateNavDebugPanel();
    return this.remainingMoveDistance;
  }

  resetMovementAllowance() {
    this.remainingMoveDistance = 0;
    this.grantedMoveDistance = 0;
    this.moveSessionTravelled = 0;
    this.moveSessionStart = null;
    this.swimVelocity.set(0, 0, 0);
    this.movementRequiresRelease = false;
    this.wasManuallyMoving = false;
    this.keys.clear();
    this.updateMovementDataAttributes(false);
  }

  movementInputDirection() {
    let forwardAmount = 0;
    let rightAmount = 0;
    for (const code of this.keys) {
      const input = MOVEMENT_CODES[code];
      if (!input) continue;
      forwardAmount += input.forward;
      rightAmount += input.right;
    }
    if (Math.abs(forwardAmount) + Math.abs(rightAmount) < 0.001) return null;

    // Direction is sampled continuously from the current FPS view. Looking up
    // or down therefore changes depth, while A/D remain camera-relative strafing.
    TEMP_EULER.set(this.pitch, this.yaw, 0, "YXZ");
    TEMP_QUATERNION.setFromEuler(TEMP_EULER);
    const cameraForward = TEMP_A.copy(FORWARD).applyQuaternion(TEMP_QUATERNION).normalize();
    const cameraRight = TEMP_B.copy(RIGHT).applyQuaternion(TEMP_QUATERNION).normalize();
    return new THREE.Vector3()
      .addScaledVector(cameraForward, forwardAmount)
      .addScaledVector(cameraRight, rightAmount)
      .normalize();
  }

  updateMovementDataAttributes(active) {
    const now = performance.now();
    const grantedChanged = this.lastMovementUiGranted !== this.grantedMoveDistance;
    const activeChanged = this.lastMovementUiActive !== active;
    const completed = this.remainingMoveDistance <= 0.001;
    if (!activeChanged && !grantedChanged && completed) return;
    if (
      !activeChanged
      && !grantedChanged
      && !completed
      && now - this.lastMovementUiAt < MOVEMENT_UI_INTERVAL_MS
    ) return;
    this.lastMovementUiAt = now;
    this.lastMovementUiActive = active;
    this.lastMovementUiGranted = this.grantedMoveDistance;
    const root = document.documentElement;
    root.dataset.moveRemaining = this.remainingMoveDistance.toFixed(3);
    root.dataset.moveGranted = this.grantedMoveDistance.toFixed(3);
    root.dataset.moveActive = active ? "1" : "0";
    root.dataset.moveRequiresRelease = this.movementRequiresRelease ? "1" : "0";
    const maximum = Math.max(0, this.grantedMoveDistance || this.movementAllowance());
    const ratio = this.grantedMoveDistance > 0
      ? clamp(this.remainingMoveDistance / this.grantedMoveDistance, 0, 1)
      : 0;
    if (this.ui?.["movement-budget-value"]) {
      const remaining = this.remainingMoveDistance.toFixed(1).replace(".", ",");
      const total = maximum.toFixed(0);
      this.ui["movement-budget-value"].textContent = `${remaining} из ${total} м`;
      this.ui["movement-budget-fill"].style.width = `${ratio * 100}%`;
      this.ui["movement-budget-card"].classList.toggle("available", this.remainingMoveDistance > 0.001);
      this.ui["movement-budget-status"].textContent = "Нажмите W, A, S или D, чтобы двигаться. Доступная дистанция ограничена.";
    }
  }

  updateMovement(now, dt) {
    const unavailable = this.loading
      || this.dead
      || this.isEditorActive()
      || this.activeQuestion
      || this.quizLocked
      || this.movementRequiresRelease
      || this.remainingMoveDistance <= 0.001
      || !this.nav.cells.size;
    if (unavailable) {
      this.swimVelocity.set(0, 0, 0);
      this.updateMovementDataAttributes(false);
      return;
    }

    const inputDirection = this.movementInputDirection();
    const response = inputDirection
      ? GAME_CONFIG.movement.acceleration
      : GAME_CONFIG.movement.releaseDrag;
    const blend = 1 - Math.exp(-response * dt);
    const targetVelocity = inputDirection
      ? TEMP_C.copy(inputDirection).multiplyScalar(GAME_CONFIG.movement.swimSpeed)
      : TEMP_C.set(0, 0, 0);
    this.swimVelocity.lerp(targetVelocity, blend);
    if (!inputDirection && this.swimVelocity.lengthSq() < 0.0025) this.swimVelocity.set(0, 0, 0);

    let requestedDistance = this.swimVelocity.length() * dt;
    if (requestedDistance <= 1e-6) {
      if (this.wasManuallyMoving) {
        this.wasManuallyMoving = false;
        this.persistPlayer();
      }
      this.updateMovementDataAttributes(false);
      return;
    }

    requestedDistance = Math.min(requestedDistance, this.remainingMoveDistance);
    const requestedDirection = this.swimVelocity.clone().normalize();
    const displacement = requestedDirection.clone().multiplyScalar(requestedDistance);
    const previousPosition = this.player.position.clone();
    const result = this.nav.moveWithSlide(previousPosition, displacement);
    const actualVector = result.position.clone().sub(previousPosition);
    const achieved = Math.min(this.remainingMoveDistance, result.travelled);
    this.player.position.copy(result.position);
    this.remainingMoveDistance = Math.max(0, this.remainingMoveDistance - achieved);
    this.moveSessionTravelled += achieved;
    this.wasManuallyMoving = achieved > 0.0001;

    if (result.collided) {
      if (actualVector.lengthSq() > 1e-8) {
        const slideDirection = actualVector.normalize();
        this.swimVelocity.projectOnVector(slideDirection).multiplyScalar(0.9);
      } else {
        this.swimVelocity.multiplyScalar(0.18);
      }
    }

    const alignment = actualVector.lengthSq() > 1e-8
      ? actualVector.normalize().dot(requestedDirection)
      : 1;
    this.lastMoveDebug = {
      requested: requestedDirection.clone(),
      start: this.moveSessionStart?.clone() ?? previousPosition,
      end: this.player.position.clone(),
      achieved: this.moveSessionTravelled,
      alignment,
      remaining: this.remainingMoveDistance,
      collided: result.collided,
    };
    document.documentElement.dataset.requestedMove = requestedDirection.toArray().map((value) => value.toFixed(3)).join(",");
    document.documentElement.dataset.lastMoveVector = requestedDirection.toArray().map((value) => value.toFixed(3)).join(",");
    document.documentElement.dataset.lastMoveAchieved = this.moveSessionTravelled.toFixed(3);
    document.documentElement.dataset.lastMoveAlignment = alignment.toFixed(4);
    document.documentElement.dataset.moveCollided = result.collided ? "1" : "0";
    this.updateMovementDataAttributes(achieved > 0.0001);

    if (now - this.lastPathDebugAt > 120 || this.remainingMoveDistance <= 0.001) {
      this.nav.showPath(this.lastMoveDebug.start, this.player.position);
      this.lastPathDebugAt = now;
      this.updateNavDebugPanel();
    }
    if (this.checkExteriorAutoPortal(previousPosition)) return;

    if (this.remainingMoveDistance <= 0.001) {
      this.remainingMoveDistance = 0;
      this.swimVelocity.set(0, 0, 0);
      this.movementRequiresRelease = this.hasMovementInput();
      this.persistPlayer();
      this.toast("Разрешённая дистанция закончилась. Отпустите WASD и запросите следующий манёвр.", "amber", 2600);
      this.updateMovementDataAttributes(false);
    }
  }

  checkExteriorAutoPortal(previousPosition = null) {
    if (
      this.loading
      || this.portalTransitionPending
      || this.dead
      || this.isEditorActive()
      || !LEVELS[this.currentLevelId]?.exterior
    ) return false;

    const start = previousPosition ?? this.player.position;
    const end = this.player.position;
    const segment = TEMP_B.copy(end).sub(start);
    const segmentLengthSq = segment.lengthSq();
    let contact = null;

    for (const portal of this.portals) {
      const point = portal.getWorldPosition(TEMP_A);
      // The wider trigger is reserved for the visible E/click prompt. Automatic
      // loading happens only when the diver actually touches the hatch.
      const radius = GAME_CONFIG.interaction.portalAutoRadiusExterior;
      let distance = point.distanceTo(end);
      if (segmentLengthSq > 1e-8) {
        const t = clamp(TEMP_C.copy(point).sub(start).dot(segment) / segmentLengthSq, 0, 1);
        const sweptPoint = TEMP_D.copy(segment).multiplyScalar(t).add(start);
        distance = Math.min(distance, point.distanceTo(sweptPoint));
      }
      if (distance <= radius && (!contact || distance < contact.distance)) {
        contact = { portal, distance };
      }
    }

    if (!contact) return false;
    this.resetMovementAllowance();
    this.ui["interaction-hint"].classList.add("hidden");
    this.mobileControls?.setInteraction({ available: false });
    document.documentElement.dataset.autoPortal = contact.portal.name;
    void this.usePortal(contact.portal);
    return true;
  }

  portalInteractionRadius(portal) {
    const authored = Number(portal?.userData?.interaction_radius)
      || GAME_CONFIG.interaction.portalFallbackRadius;
    const minimum = LEVELS[this.currentLevelId]?.exterior
      ? GAME_CONFIG.interaction.portalPromptRadiusExterior
      : GAME_CONFIG.interaction.portalPromptRadiusInterior;
    return Math.max(authored, minimum);
  }

  interactionRadius(context) {
    return {
      part: GAME_CONFIG.interaction.itemRadius,
      gas: GAME_CONFIG.interaction.gasRadius,
      portal: this.portalInteractionRadius(context?.object),
      deliver: GAME_CONFIG.interaction.baseRadius,
    }[context?.type] ?? 0;
  }

  nearbyContext() {
    const candidates = [];
    for (const [partId, object] of this.worldParts) {
      candidates.push({ type: "part", id: partId, object, distance: object.position.distanceTo(this.player.position) });
    }
    for (const [gasId, object] of this.worldGas) {
      candidates.push({ type: "gas", id: gasId, object, distance: object.position.distanceTo(this.player.position) });
    }
    for (const portal of this.portals) {
      const point = portal.getWorldPosition(new THREE.Vector3());
      candidates.push({ type: "portal", object: portal, point, distance: point.distanceTo(this.player.position) });
    }
    if (this.state.data.carriedPartId && this.isAtBase()) {
      candidates.push({ type: "deliver", distance: 0 });
    }
    const priority = { deliver: 0, portal: 1, part: 2, gas: 3 };
    return candidates
      .filter((context) => context.distance <= this.interactionRadius(context))
      .sort((a, b) => (
        (priority[a.type] ?? 9) - (priority[b.type] ?? 9)
        || a.distance - b.distance
      ))[0] ?? null;
  }

  checkContext() {
    const hint = this.ui["interaction-hint"];
    if (this.loading || this.dead || this.isEditorActive() || this.activeQuestion || this.quizLocked) {
      this.currentInteractionContext = null;
      hint.classList.add("hidden");
      hint.classList.remove("action-ready");
      this.mobileControls?.setInteraction({ available: false });
      return;
    }
    const context = this.nearbyContext();
    this.currentInteractionContext = context;
    if (!context) {
      hint.classList.add("hidden");
      hint.classList.remove("action-ready");
      this.mobileControls?.setInteraction({ available: false });
      document.documentElement.dataset.interactionType = "";
      return;
    }
    const targetLevelId = context.type === "portal"
      ? levelIdFromFile(context.object?.userData?.target_level)
      : null;
    const targetTitle = LEVELS[targetLevelId]?.shortTitle ?? "объект";
    const text = {
      part: this.state.data.carriedPartId ? "Грузовой захват занят" : "Поднять запчасть",
      gas: "Подключить аварийный баллон",
      portal: LEVELS[this.currentLevelId]?.exterior
        ? `Войти внутрь: ${targetTitle}`
        : "Выйти на морское дно",
      deliver: "Передать запчасть в сборочный док",
    }[context.type];
    this.ui["interaction-text"].textContent = text;
    hint.setAttribute("aria-label", `E или клик: ${text}`);
    hint.classList.add("action-ready");
    this.mobileControls?.setInteraction({ available: true, label: text });
    document.documentElement.dataset.interactionType = context.type;
    hint.classList.remove("hidden");
  }

  interact() {
    if (this.loading || this.dead || this.isEditorActive()) return;
    const context = this.nearbyContext();
    if (!context) return;
    if (context.distance > this.interactionRadius(context)) return;
    if (context.type === "part") {
      this.collectPart(context.id);
    } else if (context.type === "gas") {
      this.collectGas(context.id);
    } else if (context.type === "portal") {
      void this.usePortal(context.object);
    } else if (context.type === "deliver" && this.isAtBase()) {
      this.deliverPart();
    }
  }

  collectPart(partId) {
    if (this.state.data.carriedPartId) {
      this.toast("Манипулятор уже держит одну запчасть. Сначала верните её на базу.", "amber");
      return;
    }
    const part = SHIP_PARTS.find((entry) => entry.id === partId);
    const object = this.worldParts.get(partId);
    if (!part || !object) return;
    this.state.collectPart(partId);
    object.removeFromParent();
    this.worldParts.delete(partId);
    this.attachCarriedVisual(part);
    this.toast(`Найдена деталь: ${part.title}. Теперь нужно вернуться на базу.`, "success", 4500);
    this.updateHud();
    this.checkContext();
  }

  attachCarriedVisual(part) {
    this.carriedVisual?.removeFromParent();
    if (!part) {
      this.carriedVisual = null;
      return;
    }
    this.carriedVisual = this.gameplayAssets.part(part.id, { carried: true });
    this.carriedVisual.name = "PLAYER__CARRIED_PART";
    this.carriedVisual.userData.runtimeInternal = true;
    this.carriedVisual.position.set(0.62, -0.48, -1.18);
    this.carriedVisual.rotation.set(0.12, -0.28, 0.22);
    this.camera.add(this.carriedVisual);
  }

  collectGas(gasId) {
    const object = this.worldGas.get(gasId);
    if (!object) return;
    this.state.consumeGas(gasId);
    const before = this.state.data.oxygen;
    this.state.restoreOxygen(GAME_CONFIG.oxygen.cylinderRestore);
    object.removeFromParent();
    this.worldGas.delete(gasId);
    const restored = Math.round(this.state.data.oxygen - before);
    this.toast(`Аварийный баллон подключён: +${restored} O₂.`, "success");
    this.updateHud();
    this.checkContext();
  }

  deliverPart() {
    const partId = this.state.deliverCarriedPart();
    if (!partId) return;
    const part = SHIP_PARTS.find((entry) => entry.id === partId);
    this.attachCarriedVisual(null);
    this.toast(`${part.title} установлен в корабль.`, "success", 4000);
    this.refreshShipAssembly();
    this.updateHud();
    if (this.state.data.won) {
      setTimeout(() => {
        document.exitPointerLock?.();
        this.ui["victory-screen"].classList.remove("hidden");
      }, 650);
    }
  }

  refreshShipAssembly() {
    const old = this.gameplayRoot?.getObjectByName("SHIP__CONSTRUCTION");
    if (old) disposeTree(old);
    if (this.currentLevelId === "seafloor_world" || this.currentLevelId === "main_base") {
      this.spawnShipAssembly();
    }
  }

  async usePortal(portal) {
    if (this.loading || this.portalTransitionPending) return;
    const targetFile = portal.userData?.target_level;
    const targetLevelId = levelIdFromFile(targetFile);
    const targetSpawn = portal.userData?.target_spawn;
    if (!targetLevelId) {
      this.toast(`Для перехода не найден уровень: ${targetFile}`, "danger");
      return;
    }
    this.portalTransitionPending = true;
    this.resetMovementAllowance();
    this.persistPlayer();
    try {
      await this.loadLevel(targetLevelId, targetSpawn, null);
    } finally {
      this.portalTransitionPending = false;
    }
  }

  isAtBase() {
    if (this.currentLevelId === "main_base") return true;
    return this.currentLevelId === "seafloor_world"
      && this.player.position.distanceTo(this.basePoint) <= GAME_CONFIG.interaction.baseRadius;
  }

  sonarPulse() {
    const now = performance.now();
    if (now - this.lastSonarAt < 2800) {
      this.toast("Сонар перезаряжается.", "amber", 1200);
      return;
    }
    this.lastSonarAt = now;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.96, 1.02, 64),
      new THREE.MeshBasicMaterial({
        color: 0x55f0f3,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.name = "SONAR__PULSE";
    ring.userData.runtimeInternal = true;
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(this.player.position);
    ring.position.y -= 0.42;
    this.scene.add(ring);
    this.sonarEffects.push({ ring, startedAt: now, duration: 1500 });

    const signals = [
      ...[...this.worldParts.values()].map((object) => ({ type: "запчасть", object })),
      ...[...this.worldGas.values()].map((object) => ({ type: "баллон", object })),
      ...this.worldCorpses.map((object) => ({ type: "тело водолаза", object })),
    ].map((entry) => ({ ...entry, distance: entry.object.position.distanceTo(this.player.position) }))
      .filter((entry) => entry.distance <= 42)
      .sort((a, b) => a.distance - b.distance);
    if (signals[0]) {
      this.toast(`Сонар: ${signals[0].type}, примерно ${Math.round(signals[0].distance)} м.`, "success");
      signals.forEach((entry) => {
        entry.object.userData.sonarUntil = now + 1900;
        entry.object.scale.multiplyScalar(1.12);
      });
    } else {
      this.toast("Сонар: в радиусе 42 м технологических сигналов нет.", "amber");
    }
  }

  die(cause = "oxygen") {
    if (this.dead || this.loading) return;
    this.dead = true;
    this.resetMovementAllowance();
    this.closeQuiz();
    document.exitPointerLock?.();
    const position = this.player.position.clone();
    const { droppedPartId } = this.state.registerDeath(this.currentLevelId, position, this.player.rotation.y);
    if (droppedPartId) this.attachCarriedVisual(null);
    this.player.visible = false;
    document.documentElement.dataset.deathCause = cause;
    if (cause === "leviathan") {
      this.ui["death-cause"].textContent = "КОНТАКТ С ЛЕВИАФАНОМ";
      this.ui["death-title"].textContent = "Хищник настиг водолаза";
      this.ui["death-copy"].textContent = "Тело продолжит дрейфовать на месте гибели. Переносимая запчасть осталась рядом и не пропадёт.";
    } else {
      this.ui["death-cause"].textContent = "КИСЛОРОД ИСЧЕРПАН";
      this.ui["death-title"].textContent = "Связь с водолазом потеряна";
      this.ui["death-copy"].textContent = "Тело продолжит дрейфовать на месте гибели. Переносимая запчасть осталась рядом и не пропадёт.";
    }
    this.ui["death-screen"].classList.remove("hidden");
    const deathMessage = cause === "leviathan"
      ? "Левиафан настиг вас. Спасательный маяк зафиксировал место гибели."
      : (droppedPartId ? "Запчасть дрейфует рядом с телом и останется там после перезагрузки." : "Тело осталось дрейфовать в этом секторе.");
    this.toast(deathMessage, "danger", 5000);
    this.updateHud();
  }

  async respawn() {
    this.ui["death-screen"].classList.add("hidden");
    this.state.patch({
      oxygen: GAME_CONFIG.oxygen.max,
      levelId: "main_base",
      playerPosition: null,
    });
    this.dead = false;
    await this.loadLevel("main_base", "SPAWN__main_base__ENTRY", null);
    this.toast("Спасательный дрон доставил вас на базу. Кислород восстановлен.", "success", 4600);
  }

  async newGame() {
    this.ui["victory-screen"].classList.add("hidden");
    this.state.reset();
    this.attachCarriedVisual(null);
    await this.loadLevel("main_base", "SPAWN__main_base__ENTRY", null);
    this.toast("Новая экспедиция началась. Расположение пяти деталей изменено.", "success", 4500);
  }

  scheduleNavRebuild() {
    clearTimeout(this.navRebuildTimer);
    this.navRebuildTimer = setTimeout(() => this.rebuildNav(), 180);
  }

  async rebuildNav() {
    if (this.navBuilding || !this.levelContainer) return;
    this.navBuilding = true;
    const debugVisible = this.nav.debugVisible || this.navEditor.active;
    try {
      this.navEditor.select(null);
      await this.nav.build(
        this.levelContainer,
        this.currentLevelId,
        LEVELS[this.currentLevelId].exterior,
        [],
      );
      this.navEditor.attachLevel(this.nav.debugRoot, `nav:${this.currentLevelId}`);
      this.nav.refreshEditableRegions();
      this.nav.toggleDebug(debugVisible);
      this.player.position.copy(this.nav.nearestPoint(this.player.position, 24));
      this.updateNavDebugPanel();
      this.toast("Navmesh и препятствия перестроены после правки меша.", "success", 1800);
    } catch (error) {
      console.error(error);
      this.toast(`Navmesh не перестроен: ${error.message}`, "danger", 4200);
    } finally {
      this.navBuilding = false;
    }
  }

  persistPlayer() {
    if (!this.currentLevelId || this.dead) return;
    this.state.patch({
      levelId: this.currentLevelId,
      playerPosition: this.player.position.toArray(),
      playerHeading: THREE.MathUtils.radToDeg(this.yaw),
    });
  }

  updateOxygen(dt) {
    if (this.loading || this.dead || this.isEditorActive()) return;
    const before = this.state.data.oxygen;
    const atBase = this.isAtBase();
    if (!atBase && before <= 0) {
      this.die();
      return;
    }
    this.state.data.oxygen = atBase
      ? Math.min(GAME_CONFIG.oxygen.max, before + GAME_CONFIG.oxygen.baseRestorePerSecond * dt)
      : Math.max(0, before - GAME_CONFIG.oxygen.passiveDrainPerSecond * dt);
    if (Math.abs(before - this.state.data.oxygen) < 1e-8) return;
    this.saveTimer += dt;
    if (
      this.saveTimer >= 0.6
      || this.state.data.oxygen <= 0
      || this.state.data.oxygen >= GAME_CONFIG.oxygen.max
    ) {
      this.state.scheduleSave();
      this.saveTimer = 0;
    }
    if (!atBase && before > 0 && this.state.data.oxygen <= 0) this.die();
  }

  updateFloatingResource(object, now, dt) {
    const phase = object.userData.phase ?? 0;
    if (object.userData.deathDrop && object.userData.corpseAnchor && object.userData.deathOffset) {
      const body = corpseCurrentPosition(
        object.userData.corpseAnchor,
        object.userData.corpsePhase ?? 0,
        now,
        TEMP_A,
      );
      const offset = object.userData.deathOffset;
      const swing = Math.sin(now * 0.00018 + phase) * 0.15;
      const cosine = Math.cos(swing);
      const sine = Math.sin(swing);
      const offsetX = offset.x * cosine - offset.z * sine;
      const offsetZ = offset.x * sine + offset.z * cosine;
      object.position.set(
        body.x + offsetX + Math.sin(now * 0.00041 + phase) * 0.1,
        body.y + offset.y + Math.sin(now * 0.00063 + phase) * 0.13,
        body.z + offsetZ + Math.cos(now * 0.00037 + phase) * 0.1,
      );
      object.rotation.x = Math.sin(now * 0.00031 + phase) * 0.12;
      object.rotation.z = Math.cos(now * 0.00027 + phase) * 0.16;
    } else {
      object.position.y = (object.userData.anchorY ?? object.position.y) + Math.sin(now * 0.0017 + phase) * 0.16;
    }
    object.rotation.y += dt * 0.35;
    if (object.userData.sonarUntil && now > object.userData.sonarUntil) {
      object.scale.divideScalar(1.12);
      object.userData.sonarUntil = 0;
    }
  }

  updateWorldAnimation(now, dt) {
    for (const object of this.worldParts.values()) this.updateFloatingResource(object, now, dt);
    for (const object of this.worldGas.values()) this.updateFloatingResource(object, now, dt);
    for (const corpse of this.worldCorpses) {
      const phase = corpse.userData.phase ?? 0;
      const anchor = corpse.userData.anchor;
      corpseCurrentPosition(anchor, phase, now, corpse.position);
      corpse.rotation.z = 0.14 + Math.sin(now * 0.00045 + phase) * 0.08;
    }
    for (let index = this.sonarEffects.length - 1; index >= 0; index -= 1) {
      const effect = this.sonarEffects[index];
      const progress = (now - effect.startedAt) / effect.duration;
      if (progress >= 1) {
        disposeTree(effect.ring);
        this.sonarEffects.splice(index, 1);
      } else {
        const scale = 1 + progress * 42;
        effect.ring.scale.setScalar(scale);
        effect.ring.material.opacity = (1 - progress) * 0.72;
      }
    }
    this.particles.position.x = this.camera.position.x;
    this.particles.position.z = this.camera.position.z;
    this.particles.rotation.y += dt * 0.002;
  }

  updateLeviathan(now, dt) {
    this.leviathan.update({
      now,
      dt,
      playerPosition: this.player.position,
      thinking: Boolean(this.activeQuestion || this.quizLocked),
      questionMode: this.activeQuestionMode,
      paused: this.loading || this.dead || this.isEditorActive(),
    });
  }

  updateCamera(now = performance.now()) {
    if (this.isEditorActive()) {
      this.controls.update();
      return;
    }
    const seconds = now * 0.001;
    const intensity = this.swimVelocity.lengthSq() > 0.04 ? 0.42 : 1;
    const rotationAmount = GAME_CONFIG.movement.idleDriftRotation * intensity;
    const positionAmount = GAME_CONFIG.movement.idleDriftPosition * intensity;
    const driftPitch = Math.sin(seconds * 0.57 + 0.8) * rotationAmount * 0.72;
    const driftYaw = Math.sin(seconds * 0.39 + 2.1) * rotationAmount * 0.58;
    const driftRoll = Math.sin(seconds * 0.46 + 4.4) * rotationAmount;

    this.camera.position.copy(this.player.position);
    this.camera.position.y += FPS_EYE_HEIGHT;
    this.camera.rotation.set(
      this.pitch + driftPitch,
      this.yaw + driftYaw,
      driftRoll,
      "YXZ",
    );
    this.camera.updateMatrixWorld();
    TEMP_A.copy(RIGHT).applyQuaternion(this.camera.quaternion);
    TEMP_B.copy(Y_AXIS).applyQuaternion(this.camera.quaternion);
    this.camera.position.addScaledVector(TEMP_A, Math.sin(seconds * 0.63) * positionAmount);
    this.camera.position.addScaledVector(TEMP_B, Math.sin(seconds * 0.81 + 1.7) * positionAmount * 0.72);
  }

  updateLocationUi() {
    const level = LEVELS[this.currentLevelId];
    this.ui["location-title"].textContent = level.title;
    this.ui["zone-title"].textContent = level.description;
    document.documentElement.dataset.levelId = this.currentLevelId;
  }

  updateZoneUi() {
    if (!this.zones.length) return;
    let nearest = null;
    let distance = Infinity;
    for (const zone of this.zones) {
      const point = zone.getWorldPosition(TEMP_A);
      const nextDistance = point.distanceTo(this.player.position);
      if (nextDistance < distance) {
        distance = nextDistance;
        nearest = zone;
      }
    }
    this.ui["zone-title"].textContent = distance < 13
      ? (ZONE_LABELS[nearest.name] ?? nearest.userData?.purpose ?? LEVELS[this.currentLevelId].description)
      : LEVELS[this.currentLevelId].description;
  }

  updateHud() {
    const oxygen = clamp(this.state.data.oxygen, 0, GAME_CONFIG.oxygen.max);
    this.ui["oxygen-value"].textContent = `${oxygen.toFixed(1).replace(".", ",")}%`;
    this.ui["oxygen-fill"].style.width = `${oxygen}%`;
    const atBase = this.isAtBase();
    this.ui["oxygen-status"].textContent = atBase
      ? (oxygen < GAME_CONFIG.oxygen.max ? "База пополняет кислород…" : "Запас полностью восстановлен")
      : oxygen <= GAME_CONFIG.oxygen.lowThreshold
        ? "Sauerstoff kritisch · возвращайтесь"
        : `Автономный расход −${GAME_CONFIG.oxygen.passiveDrainPerSecond.toFixed(2).replace(".", ",")} O₂/с · ответ −${GAME_CONFIG.oxygen.answerCost} O₂`;
    document.documentElement.classList.toggle("low-oxygen", oxygen <= GAME_CONFIG.oxygen.lowThreshold && !atBase);
    document.documentElement.dataset.oxygen = oxygen.toFixed(2);

    const delivered = this.state.data.deliveredPartIds.length;
    this.ui["parts-count"].textContent = `${delivered} / ${SHIP_PARTS.length}`;
    [...this.ui["part-dots"].children].forEach((dot, index) => dot.classList.toggle("done", index < delivered));
    const carried = SHIP_PARTS.find((part) => part.id === this.state.data.carriedPartId);
    this.ui["carried-part"].textContent = carried
      ? `Несёте: ${carried.short}`
      : "Грузовой захват свободен";
    this.ui["objective-title"].textContent = carried
      ? "Вернуть деталь на базу"
      : delivered >= SHIP_PARTS.length
        ? "Корабль собран"
        : `Найти оставшиеся модули · ${SHIP_PARTS.length - delivered}`;
    this.ui["objective-text"].textContent = carried
      ? "Запчасть потеряется только из захвата при гибели и останется рядом с телом."
      : delivered >= SHIP_PARTS.length
        ? "Экспедиционный корабль готов. Исследование можно продолжить."
        : "Координаты неизвестны. Сонар Q обнаруживает технологические сигналы только поблизости.";
    document.documentElement.dataset.partsDelivered = String(delivered);
    document.documentElement.dataset.carriedPart = this.state.data.carriedPartId ?? "";
  }

  createPartDots() {
    this.ui["part-dots"].replaceChildren();
    for (let index = 0; index < SHIP_PARTS.length; index += 1) {
      this.ui["part-dots"].append(document.createElement("i"));
    }
  }

  updateNavDebugPanel() {
    const audit = this.nav.audit();
    this.ui["nav-level"].textContent = LEVELS[audit.levelId]?.shortTitle ?? audit.levelId ?? "—";
    this.ui["nav-cells"].textContent = String(audit.cells ?? 0);
    this.ui["nav-obstacles"].textContent = String(audit.obstacles ?? 0);
    this.ui["nav-cell-size"].textContent = `${audit.cellSize ?? "—"} м`;
    if (this.ui["nav-move-distance"]) {
      this.ui["nav-move-distance"].textContent = `${GAME_CONFIG.movement.exteriorDistance} м снаружи · ${GAME_CONFIG.movement.interiorDistance} м внутри`;
    }
    if (this.ui["nav-move-remaining"]) {
      const maximum = this.grantedMoveDistance || this.movementAllowance();
      this.ui["nav-move-remaining"].textContent = `${this.remainingMoveDistance.toFixed(1).replace(".", ",")} / ${maximum} м`;
    }
    if (this.ui["nav-last-vector"]) {
      const vector = this.lastMoveDebug?.requested;
      this.ui["nav-last-vector"].textContent = vector
        ? `${vector.x.toFixed(2)}, ${vector.y.toFixed(2)}, ${vector.z.toFixed(2)} · ${this.lastMoveDebug.achieved.toFixed(1)} м · dot ${this.lastMoveDebug.alignment.toFixed(2)}`
        : "—";
    }
    document.documentElement.dataset.navCells = String(audit.cells ?? 0);
    document.documentElement.dataset.navObstacles = String(audit.obstacles ?? 0);
  }

  setLoadingProgress(value, text) {
    const percent = Math.round(clamp(value, 0, 1) * 100);
    this.ui?.["loading-fill"] && (this.ui["loading-fill"].style.width = `${percent}%`);
    this.ui?.["loading-percent"] && (this.ui["loading-percent"].textContent = `${percent}%`);
    if (text && this.ui?.["loading-text"]) this.ui["loading-text"].textContent = text;
  }

  showLoading(title, text) {
    this.ui["loading-screen"].classList.remove("ready");
    this.ui["loading-title"].textContent = title;
    this.ui["loading-text"].textContent = text;
    this.setLoadingProgress(0, text);
    document.documentElement.dataset.gameReady = "0";
  }

  hideLoading() {
    this.ui["loading-screen"].classList.add("ready");
  }

  toast(message, tone = "normal", duration = 3200) {
    const element = document.createElement("div");
    element.className = `toast ${tone}`;
    element.textContent = message;
    this.ui["toast-stack"].append(element);
    setTimeout(() => {
      element.style.opacity = "0";
      element.style.transform = "translateY(-5px)";
      setTimeout(() => element.remove(), 220);
    }, duration);
  }

  resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.preferredPixelRatio());
    this.renderer.setSize(width, height);
    this.resizePostProcessing();
  }

  animate = (now = performance.now()) => {
    requestAnimationFrame(this.animate);
    const dt = Math.min(Math.max(0, (now - this.lastFrameAt) / 1000), 0.05);
    this.lastFrameAt = now;
    this.updateMovement(now, dt);
    this.updateOxygen(dt);
    this.updateWorldAnimation(now, dt);
    this.updateLeviathan(now, dt);
    this.updateCamera(now);
    this.oceanEnvironment.update(now * 0.001, dt, this.camera.position);
    this.updateLocalLighting(now);
    this.updateDistanceCulling(now);
    this.updatePostFxPerformance(dt);
    this.updateDevicePerformance(dt);
    this.editor.update();
    this.navEditor.update();
    if (!this.loading) {
      this.checkExteriorAutoPortal();
      this.prefetchNearbyPortalLevel(now);
      if (now - this.lastUiTickAt >= UI_TICK_INTERVAL_MS) {
        this.lastUiTickAt = now;
        this.updateZoneUi();
        this.updateHud();
        this.checkContext();
        document.documentElement.dataset.playerX = this.player.position.x.toFixed(3);
        document.documentElement.dataset.playerY = this.player.position.y.toFixed(3);
        document.documentElement.dataset.playerZ = this.player.position.z.toFixed(3);
      }
    }
    this.renderFrame(now);
  };
}
