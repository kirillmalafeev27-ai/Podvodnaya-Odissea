const PROFILES = Object.freeze({
  low: Object.freeze({
    tier: "low",
    antialias: false,
    shadows: false,
    postFx: false,
    pixelRatioCap: 0.9,
    pixelBudget: 1_550_000,
    anisotropyCap: 2,
    cullDistanceScale: 0.58,
    cullIntervalMs: 620,
    oceanQuality: 0.45,
    ambientParticleScale: 0.42,
  }),
  balanced: Object.freeze({
    tier: "balanced",
    antialias: true,
    shadows: true,
    postFx: true,
    pixelRatioCap: 1.25,
    pixelBudget: 3_000_000,
    anisotropyCap: 4,
    cullDistanceScale: 0.78,
    cullIntervalMs: 500,
    oceanQuality: 0.72,
    ambientParticleScale: 0.7,
  }),
  high: Object.freeze({
    tier: "high",
    antialias: true,
    shadows: true,
    postFx: true,
    pixelRatioCap: 1.75,
    pixelBudget: 5_000_000,
    anisotropyCap: 8,
    cullDistanceScale: 1,
    cullIntervalMs: 420,
    oceanQuality: 1,
    ambientParticleScale: 1,
  }),
});

function finiteOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

export function classifyDeviceProfile({
  deviceMemory,
  hardwareConcurrency,
  saveData = false,
  effectiveType = "",
  touch = false,
  mobile = false,
  reducedMotion = false,
  pixelCount = 0,
} = {}) {
  const memory = finiteOr(deviceMemory, 8);
  const cores = finiteOr(hardwareConcurrency, 8);
  const network = String(effectiveType).toLowerCase();
  let pressure = 0;

  if (saveData) pressure += 5;
  if (/^(?:slow-2g|2g)$/u.test(network)) pressure += 4;
  else if (network === "3g") pressure += 2;

  if (memory <= 2) pressure += 4;
  else if (memory <= 4) pressure += 2;

  if (cores <= 2) pressure += 4;
  else if (cores <= 4) pressure += 2;

  if (mobile || touch) pressure += 2;
  if (reducedMotion) pressure += 1;
  if (finiteOr(pixelCount, 0) >= 5_000_000) pressure += 2;

  if (pressure >= 6) return PROFILES.low;
  if (pressure >= 2) return PROFILES.balanced;
  return PROFILES.high;
}

export function detectDeviceProfile({
  navigatorObject = globalThis.navigator,
  windowObject = globalThis.window,
} = {}) {
  const connection = navigatorObject?.connection
    ?? navigatorObject?.mozConnection
    ?? navigatorObject?.webkitConnection;
  const media = (query) => {
    try {
      return Boolean(windowObject?.matchMedia?.(query)?.matches);
    } catch {
      return false;
    }
  };
  const ratio = finiteOr(windowObject?.devicePixelRatio, 1);
  const width = finiteOr(windowObject?.innerWidth, 1280);
  const height = finiteOr(windowObject?.innerHeight, 720);
  const touch = finiteOr(navigatorObject?.maxTouchPoints, 0) > 0 || media("(pointer: coarse)");
  const mobile = /Android|iPhone|iPad|iPod|Mobile/iu.test(String(navigatorObject?.userAgent ?? ""))
    || (touch && Math.min(width, height) <= 1024);

  return classifyDeviceProfile({
    deviceMemory: navigatorObject?.deviceMemory,
    hardwareConcurrency: navigatorObject?.hardwareConcurrency,
    saveData: Boolean(connection?.saveData),
    effectiveType: connection?.effectiveType,
    touch,
    mobile,
    reducedMotion: media("(prefers-reduced-motion: reduce)"),
    pixelCount: width * height * ratio * ratio,
  });
}

export function lowDeviceProfile() {
  return PROFILES.low;
}

