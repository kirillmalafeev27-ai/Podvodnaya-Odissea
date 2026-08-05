export const GAME_CONFIG = Object.freeze({
  oxygen: {
    max: 100,
    // Oxygen is life support, not only an answer currency. It drains throughout
    // active play away from the base, including while the player considers a quiz.
    // Expedition time now runs at the requested accelerated survival pace:
    // four times the former 0.06 O2/s drain. Every submitted answer has one
    // predictable price in every sector, including the main base.
    passiveDrainPerSecond: 0.24,
    answerCost: 2,
    // The 520 x 460 m world has long return routes. Forty-eight keeps the most
    // distant full expedition viable without removing the need to find cylinders.
    cylinderRestore: 48,
    baseRestorePerSecond: 34,
    lowThreshold: 24,
  },
  movement: {
    // A correct answer opens a distance budget. The player spends it manually
    // with WASD; stopping does not discard the unused part of the budget.
    interiorDistance: 16,
    exteriorDistance: 32,
    // Faster cruising keeps the answer distance unchanged, but spends it in
    // less real time. Acceleration rises with it so controls remain responsive.
    swimSpeed: 12,
    acceleration: 13,
    releaseDrag: 13,
    playerRadius: 0.72,
    bodyBottom: 0.6,
    bodyTop: 1.08,
    floorClearance: 0.68,
    // Blender exports the authored water surface at world Y = 42. Keeping a
    // fixed ceiling prevents hidden gravity when crossing from a hill into a
    // trench; the diver keeps depth until the player looks down.
    exteriorWorldCeiling: 40.8,
    interiorSwimHeight: 3.6,
    idleDriftPosition: 0.055,
    idleDriftRotation: 0.009,
  },
  navmesh: {
    exteriorCell: 3,
    interiorCell: 1.15,
    obstaclePadding: 0.74,
    debugLift: 0.07,
  },
  interaction: {
    itemRadius: 2.4,
    gasRadius: 2.1,
    baseRadius: 15,
    portalFallbackRadius: 3.2,
    portalPromptRadiusExterior: 5.4,
    portalPromptRadiusInterior: 4.8,
    portalAutoRadiusExterior: 1.15,
  },
  leviathan: {
    asset: "./levels/leviathan.glb",
    searchRadius: 50,
    minimumSearchSeconds: 20,
    randomSearchMinSeconds: 5,
    randomSearchMaxSeconds: 20,
    recallTimeMultiplier: 2,
    // Standing still is the only ambient trigger, and it is deterministic: the
    // diver gets two full minutes of grace, counted from the start of the dive
    // or from the last correct answer, before the creature turns towards them.
    idleGraceSeconds: 120,
    stationaryTolerance: 0.45,
    patrolSpeed: 5.4,
    searchSpeed: 9.2,
    // A hunt that ends without a kill sends the body back to the patrol anchor
    // it started from, briskly enough that the diver sees it leave the area.
    returnSpeed: 9.2,
    homeArrivalDistance: 12,
    // The hunt timer only decides when the creature commits to the lunge. The
    // kill itself needs a physical approach, so the search cruise is allowed to
    // accelerate up to this ceiling when the body still has ground to cover.
    approachSpeedLimit: 34,
    // Faster than the diver (movement.swimSpeed = 12), so a committed lunge
    // always closes instead of trailing the player forever.
    strikeSpeed: 26,
    // The stalking orbit is not allowed any closer than this. The last stretch
    // belongs to the lunge alone, so the diver sees the charge that kills them.
    standoffDistance: 26,
    // Half of displayLength is 19, so at 13 m from the root the head has already
    // swallowed the camera. Death may only be reported inside this distance.
    contactDistance: 13,
    // Safety valve: if the lunge somehow cannot land (teleport, blocked path),
    // the hunt is dropped instead of killing the player from a distance.
    strikeTimeoutSeconds: 14,
    displayLength: 38,
    nearDistance: 78,
    imminentDistance: 42,
    telemetryIntervalMs: 500,
    logicIntervalMs: 500,
    patrolRoute: [
      [-238, 13, -145],
      [-112, 19, -224],
      [54, 16, -202],
      [226, 18, -94],
      [238, 15, 118],
      [82, 22, 214],
      [-116, 18, 208],
      [-232, 15, 72],
    ],
  },
  storageKey: "podvodnaya-odissea-save-v2",
  editorStorageKey: "podvodnaya-odissea-mesh-edits-v1",
  navEditorStorageKey: "podvodnaya-odissea-nav-edits-v1",
});

export const LEVELS = Object.freeze({
  seafloor_world: {
    id: "seafloor_world",
    file: "exterior_seafloor_all_locations.glb",
    title: "Морское дно · Центральный сектор",
    shortTitle: "Морское дно",
    exterior: true,
    description: "Открытый сектор между пятью герметичными объектами.",
  },
  main_base: {
    id: "main_base",
    file: "interior_main_base.glb",
    title: "Главная подводная база",
    shortTitle: "Главная база",
    exterior: false,
    description: "Командный центр, склад возвращённых модулей и ремонтная мастерская.",
  },
  research_outpost: {
    id: "research_outpost",
    file: "interior_research_outpost.glb",
    title: "Исследовательский пост",
    shortTitle: "Исследовательский пост",
    exterior: false,
    description: "Аналитическая лаборатория, биолаборатория и зона наблюдения.",
  },
  service_depot: {
    id: "service_depot",
    file: "interior_service_depot.glb",
    title: "Сервисно-заправочная станция",
    shortTitle: "Сервисный депо",
    exterior: false,
    description: "Ремонтный зал, хранилище кислорода и погрузочная зона.",
  },
  derelict_station: {
    id: "derelict_station",
    file: "interior_derelict_station.glb",
    title: "Заброшенная станция",
    shortTitle: "Заброшенная станция",
    exterior: false,
    description: "Повреждённый пульт управления, капсулы стазиса и неизвестный артефакт.",
  },
  sonar_beacon: {
    id: "sonar_beacon",
    file: "interior_sonar_beacon.glb",
    title: "Маяк-ретранслятор",
    shortTitle: "Сонарный маяк",
    exterior: false,
    description: "Круглая камера релейного ядра и техническая зона питания.",
  },
});

export const ZONE_LABELS = Object.freeze({
  ZONE__COMMAND_CENTER: "Командный центр",
  ZONE__STORAGE: "Склад возвращённых модулей",
  ZONE__WORKSHOP: "Мастерская корабля",
  ZONE__ANALYSIS_LAB: "Аналитическая лаборатория",
  ZONE__BIOLAB: "Биолаборатория",
  ZONE__OBSERVATION: "Зона наблюдения",
  ZONE__REPAIR_BAY: "Ремонтный зал",
  ZONE__OXYGEN_FUEL: "Хранилище кислорода и энергии",
  ZONE__LOADING: "Погрузочная зона",
  ZONE__DAMAGED_CONTROL: "Повреждённый командный отсек",
  ZONE__STASIS_CHAMBER: "Камера стазиса",
  ZONE__ARTIFACT_BAY: "Артефактный зал",
  ZONE__RELAY_CORE: "Релейное ядро",
  ZONE__MAINTENANCE: "Техническая зона",
});

export const SHIP_PARTS = Object.freeze([
  {
    id: "pressure_hull",
    title: "Сегмент прочного корпуса",
    short: "Корпус",
    color: 0xffa55f,
    description: "Герметичный сегмент центрального корпуса.",
  },
  {
    id: "propulsion_core",
    title: "Ядро маршевого двигателя",
    short: "Двигатель",
    color: 0x5be7ff,
    description: "Сверхпроводящий блок подводного двигателя.",
  },
  {
    id: "navigation_array",
    title: "Навигационная матрица",
    short: "Навигация",
    color: 0xb485ff,
    description: "Сонарная матрица дальнего следования.",
  },
  {
    id: "life_support",
    title: "Модуль жизнеобеспечения",
    short: "Жизнеобеспечение",
    color: 0x64f3a6,
    description: "Замкнутый контур регенерации воздуха.",
  },
  {
    id: "power_cell",
    title: "Энергетическая ячейка",
    short: "Энергия",
    color: 0xffdf63,
    description: "Основной источник энергии экспедиционного корабля.",
  },
]);

// One hidden slot per remote area. Part identities are shuffled between these
// slots at the beginning of a new expedition, so a memorised route is not enough.
export const PART_SLOTS = Object.freeze([
  {
    id: "open_seafloor_cache",
    levelId: "seafloor_world",
    anchor: "PORTAL__research_outpost__TO_INTERIOR",
    offset: [17, 0, 11],
  },
  {
    id: "research_hidden_module",
    levelId: "research_outpost",
    anchor: "ZONE__ANALYSIS_LAB",
    offset: [4.4, 0, -2.8],
  },
  {
    id: "service_hidden_module",
    levelId: "service_depot",
    anchor: "ZONE__LOADING",
    offset: [-4.5, 0, 3.4],
  },
  {
    id: "derelict_hidden_module",
    levelId: "derelict_station",
    anchor: "ZONE__STASIS_CHAMBER",
    offset: [-3.5, 0, 3.1],
  },
  {
    id: "beacon_hidden_module",
    levelId: "sonar_beacon",
    anchor: "ZONE__MAINTENANCE",
    offset: [3.3, 0, -3.6],
  },
]);

export const GAS_SLOTS = Object.freeze([
  { id: "gas_ext_research", levelId: "seafloor_world", anchor: "PORTAL__research_outpost__TO_INTERIOR", offset: [8, 0, -6] },
  { id: "gas_ext_north", levelId: "seafloor_world", anchor: "PORTAL__service_depot__TO_INTERIOR", offset: [-18, 0, 8] },
  { id: "gas_ext_south", levelId: "seafloor_world", anchor: "PORTAL__derelict_station__TO_INTERIOR", offset: [14, 0, -12] },
  { id: "gas_ext_beacon", levelId: "seafloor_world", anchor: "PORTAL__sonar_beacon__TO_INTERIOR", offset: [-8, 0, 6] },
  { id: "gas_research", levelId: "research_outpost", anchor: "ZONE__BIOLAB", offset: [-4.2, 0, -2.5] },
  { id: "gas_service", levelId: "service_depot", anchor: "ZONE__OXYGEN_FUEL", offset: [-3.2, 0, -4.1] },
  { id: "gas_derelict", levelId: "derelict_station", anchor: "ZONE__DAMAGED_CONTROL", offset: [4.2, 0, -3.5] },
  { id: "gas_beacon", levelId: "sonar_beacon", anchor: "ZONE__RELAY_CORE", offset: [7.4, 0, 4.8] },
]);

export const INTERIOR_REQUIREMENTS = Object.freeze({
  main_base: {
    zones: ["ZONE__COMMAND_CENTER", "ZONE__STORAGE", "ZONE__WORKSHOP"],
    moduleKeys: ["holo_console", "tri_console", "storage_pod", "cargo_crate", "fusion_generator", "robot_arm"],
    portal: "PORTAL__main_base__TO_EXTERIOR",
    spawn: "SPAWN__main_base__ENTRY",
  },
  research_outpost: {
    zones: ["ZONE__ANALYSIS_LAB", "ZONE__BIOLAB", "ZONE__OBSERVATION"],
    moduleKeys: ["microscope", "research_bench", "growth_capsule", "cryo_cabinet", "stasis_pod"],
    portal: "PORTAL__research_outpost__TO_EXTERIOR",
    spawn: "SPAWN__research_outpost__ENTRY",
  },
  service_depot: {
    zones: ["ZONE__REPAIR_BAY", "ZONE__OXYGEN_FUEL", "ZONE__LOADING"],
    moduleKeys: ["tri_arm", "robot_arm", "service_car", "fusion_cylinder", "cargo_platform"],
    portal: "PORTAL__service_depot__TO_EXTERIOR",
    spawn: "SPAWN__service_depot__ENTRY",
  },
  derelict_station: {
    zones: ["ZONE__DAMAGED_CONTROL", "ZONE__STASIS_CHAMBER", "ZONE__ARTIFACT_BAY"],
    moduleKeys: ["cracked_console", "derelict_stasis", "cosmic_sphere", "cracked_platform"],
    portal: "PORTAL__derelict_station__TO_EXTERIOR",
    spawn: "SPAWN__derelict_station__ENTRY",
  },
  sonar_beacon: {
    zones: ["ZONE__RELAY_CORE", "ZONE__MAINTENANCE"],
    moduleKeys: ["teleport_platform", "fusion_generator", "aurora_drone", "server", "crystal_cluster_b"],
    portal: "PORTAL__sonar_beacon__TO_EXTERIOR",
    spawn: "SPAWN__sonar_beacon__ENTRY",
  },
});

export function levelIdFromFile(file) {
  return Object.values(LEVELS).find((entry) => entry.file === file)?.id ?? null;
}
