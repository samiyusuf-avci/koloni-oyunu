(function (global) {
  'use strict';

  const MC = (global.MarsColony = global.MarsColony || {});

  const FIXED_DT = 1 / 30;

  const WORLD = {
    WIDTH: 2400,
    HEIGHT: 1600,
    SOL_DURATION: 90,
    DAY_TEMP: -55,
    NIGHT_TEMP: -95,
    TARGET_DOME_TEMP: 20,
    FREEZE_TEMP: 0,
    MIN_DOME_DIST: 130,
    MAX_TUNNEL_LENGTH: 340,
    OPTIMAL_TUNNEL_LENGTH: 170,
    STORM_MIN_INTERVAL: 75,
    STORM_MAX_INTERVAL: 135,
    STORM_DURATION: 22,
  };

  /**
   * Streamlined 6-resource system:
   * - Colony Life: power, water, food
   * - Raw (Surface): ice -> water, rawMetal -> metal
   * - Build Material: metal
   */
  const RESOURCES = {
    power:    { id: 'power',    label: 'Enerji',    color: '#facc15' },
    water:    { id: 'water',    label: 'Su',        color: '#38bdf8' },
    food:     { id: 'food',     label: 'Gıda',      color: '#4ade80' },
    ice:      { id: 'ice',      label: 'Buz',       color: '#bae6fd' },
    rawMetal: { id: 'rawMetal', label: 'Ham Metal', color: '#d97706' },
    metal:    { id: 'metal',    label: 'Metal',     color: '#e2e8f0' },
  };

  /**
   * Streamlined Buildings with clear 1-line recipes
   */
  const BUILDINGS = {
    hub: {
      id: 'hub',
      name: 'Merkez Üs',
      short: 'Merkez',
      recipe: 'Koloni kontrol & veri merkezi',
      category: 'dome',
      radius: 48,
      accent: '#f8fafc',
      buildCost: { metal: 0 },
      basePowerUse: 1.5,
      heatNeed: 1.5,
      storage: { power: 100, water: 80, food: 80, ice: 80, rawMetal: 80, metal: 120 },
      minSpecialists: 1,
      maxSpecialists: 5,
      specialistRole: 'Kontrol',
      specialistDesc: 'Robot verimi 1x–5x (+1x / çalışan, en az 1)',
      // Emergency shuttle trickle so colony never soft-locks
      io: {
        in:  { power: 1.5, rawMetal: 0.2 },
        out: { water: 0.35, metal: 0.18 },
      },
    },
    power: {
      id: 'power',
      name: 'Enerji Kubbesi',
      short: 'Enerji',
      recipe: 'Batarya depolar & güç dağıtır',
      category: 'dome',
      radius: 38,
      accent: '#facc15',
      buildCost: { metal: 12 },
      basePowerUse: 0.4,
      heatNeed: 1.0,
      storage: { power: 280 },
      maxSpecialists: 2,
      specialistRole: 'Enerji',
      specialistDesc: 'Güç üretimi 2x / çalışan',
      io: {
        in:  {},
        out: { power: 3.0 },
      },
    },
    water: {
      id: 'water',
      name: 'Su Kubbesi',
      short: 'Su',
      recipe: 'Buz → Temiz Su & Basınç',
      category: 'dome',
      radius: 38,
      accent: '#38bdf8',
      buildCost: { metal: 14 },
      basePowerUse: 3.0,
      heatNeed: 1.4,
      storage: { water: 140 },
      maxSpecialists: 2,
      specialistRole: 'Arıtma',
      specialistDesc: 'Su üretimi 2x / çalışan',
      io: {
        in:  { power: 3.0, ice: 1.0 },
        out: { water: 1.6 },
      },
    },
    farm: {
      id: 'farm',
      name: 'Tarım Kubbesi',
      short: 'Tarım',
      recipe: 'Su → Gıda',
      category: 'dome',
      radius: 40,
      accent: '#4ade80',
      buildCost: { metal: 15 },
      basePowerUse: 2.8,
      heatNeed: 1.6,
      storage: { food: 120 },
      maxSpecialists: 2,
      specialistRole: 'Tarım',
      specialistDesc: 'Gıda üretimi 2x / çalışan',
      io: {
        in:  { power: 2.8, water: 0.7 },
        out: { food: 1.0 },
      },
    },
    fab: {
      id: 'fab',
      name: 'Metal İşleme',
      short: 'Metal',
      recipe: 'Ham Metal → Metal',
      category: 'dome',
      radius: 40,
      accent: '#fb923c',
      buildCost: { metal: 16 },
      basePowerUse: 3.8,
      heatNeed: 1.2,
      storage: { metal: 140, rawMetal: 100 },
      maxSpecialists: 2,
      specialistRole: 'Metalurji',
      specialistDesc: 'Metal üretimi 2x / çalışan',
      io: {
        in:  { power: 3.8, rawMetal: 1.0 },
        out: { metal: 0.75 },
      },
    },
    incubator: {
      id: 'incubator',
      name: 'Kuluçka Kubbesi',
      short: 'Kuluçka',
      recipe: 'Su + Gıda → Yeni Birey',
      category: 'dome',
      radius: 42,
      accent: '#c084fc',
      buildCost: { metal: 24 },
      basePowerUse: 4.5,
      heatNeed: 2.2,
      storage: { water: 40, food: 40 },
      maxSpecialists: 2,
      specialistRole: 'Biyoloji',
      specialistDesc: 'Yetiştirme hızı 2x / çalışan',
      incubationTime: 240, // 4 dakika (1 çalışanla 2 dk, 2 çalışanla 1 dk)
      io: {
        in:  { power: 4.5, water: 0.5, food: 0.35 },
        out: {},
      },
    },
    solar: {
      id: 'solar',
      name: 'Güneş Paneli',
      short: 'Güneş',
      recipe: 'Gündüz elektrik üretir',
      category: 'external',
      radius: 26,
      accent: '#fde047',
      buildCost: { metal: 6 },
      maxPowerOut: 9.5,
    },
    wind: {
      id: 'wind',
      name: 'Rüzgar Türbini',
      short: 'Türbin',
      recipe: 'Gece-gündüz sabit elektrik',
      category: 'external',
      radius: 24,
      accent: '#94a3b8',
      buildCost: { metal: 8 },
      basePowerOut: 3.6,
      stormPowerOut: 7.0,
    },
  };

  /**
   * Simple Colonist consumption (per person per second)
   */
  const COLONIST_RATES = {
    waterUse: 0.22,
    foodUse: 0.22,
  };

  const TUNNEL = {
    METAL_PER_100PX: 2.0,
    MIN_METAL: 2,
    BASE_POWER_LOSS: 0,
    LENGTH_EXPONENT: 1,
    HEAT_LOSS_FACTOR: 0,
  };

  const ROBOT_BASE = {
    speed: 68,
    cargoMax: 16,
    mineRate: 4.2,
    cleanRate: 48,
    repairRate: 30,
    buildCostStep: 20, // 2. robot: 20, 3. robot: 40, 4. robot: 60 ... 10. robot: 180 Metal
    maxRobots: 10,
    maxLevel: 10,
    upgradeBaseCost: 10, // Sv.1->2: 10, Sv.2->3: 20 ... Sv.9->10: 90 Metal
    upgradeCostStep: 10,
    cargoPerLevel: 4,
    speedPerLevel: 0.12,
    minePerLevel: 0.18,
  };

  const ROBOT_UPGRADES = {
    cargo: {
      id: 'cargo',
      name: 'Kargo Modülü',
      desc: 'Kapasite +6',
      baseCost: 10,
      maxLevel: 3,
    },
    speed: {
      id: 'speed',
      name: 'Tahrik Motoru',
      desc: 'Hız +%25',
      baseCost: 12,
      maxLevel: 3,
    },
    drill: {
      id: 'drill',
      name: 'Lazer Matkap',
      desc: 'Kazı +%35',
      baseCost: 12,
      maxLevel: 3,
    },
    shield: {
      id: 'shield',
      name: 'Fırtına Kalkanı',
      desc: 'Fırtınada tam hız',
      baseCost: 14,
      maxLevel: 1,
    },
  };

  const ROBOT_TASKS = {
    auto:     { id: 'auto',     label: 'Otomatik' },
    ice:      { id: 'ice',      label: 'Buz Topla' },
    rawMetal: { id: 'rawMetal', label: 'Ham Metal Topla' },
    maintain: { id: 'maintain', label: 'Temizlik / Onarım' },
  };

  const STAGES = [
    { id: 1, title: 'İlk Kurulum',     hint: 'Su ve Enerji kubbesi kur' },
    { id: 2, title: 'Üretim Zinciri',  hint: 'Tarım ve Metal İşleme kur' },
    { id: 3, title: 'Koloni Büyümesi', hint: 'Kuluçka Kubbesi kur' },
    { id: 4, title: 'Yeni Nesil',      hint: 'Yeni bireyler yetiştir' },
  ];

  MC.Config = {
    FIXED_DT,
    WORLD,
    RESOURCES,
    BUILDINGS,
    COLONIST_RATES,
    TUNNEL,
    ROBOT_BASE,
    ROBOT_UPGRADES,
    ROBOT_TASKS,
    STAGES,
  };
})(window);
