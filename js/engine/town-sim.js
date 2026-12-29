// v5.1 纯视觉避难所仿真：独立 PRNG，不读写 state、不调用经济、不消耗 state.rngState。
// 坐标使用 56×11 网格的逻辑像素（24px/格），与 town-canvas 严格共享地面基准线与可行走走廊。
export const TOWN_COLS = 56;
export const TOWN_ROWS = 11;
export const TOWN_TILE = 24;
export const TOWN_WIDTH = TOWN_COLS * TOWN_TILE;
export const TOWN_HEIGHT = TOWN_ROWS * TOWN_TILE;

// 统一地面与行走平面常量（Single Source of Truth）
export const BUILDING_BASE_Y = 152;    // 所有建筑墙体底边基准线
export const WALKABLE_Y_MIN = 154;     // 建筑门前碎石小径上沿（严禁进入任何建筑/屋顶/水箱/围墙高度区间）
export const WALKABLE_Y_MAX = 194;     // 压实土路下沿（角色脚底 100% 钳位在 [WALKABLE_Y_MIN, WALKABLE_Y_MAX]）
export const ROAD_Y = 160;
export const ROAD_H = 38;
export const ROAD_LANE_TOP = 168;
export const ROAD_LANE_BOT = 186;

// v5.3 三段式防线坐标常量（左守 · 中交火 · 右涌入，严禁混站与穿墙）
export const DEFENSE_TOWER_X = 1054;   // 哨塔左沿
export const BARRICADE_X = 1142;       // 沙袋防爆墙硬边界中心线
export const WIRE_X = 1226;            // 中区杀伤带右沿（铁丝网拒马）
export const GUARD_MIN_X = 1094;       // 我方守卫阵地左沿
export const GUARD_MAX_X = BARRICADE_X - 10; // 我方守卫硬右界（严格 < BARRICADE_X）
export const ZOMBIE_MIN_X = BARRICADE_X + 16; // 丧尸硬左界（严格 > BARRICADE_X + 12，绝不穿墙）
export const ZOMBIE_MAX_X = TOWN_WIDTH - 10;

export const clampFootY = (y) => Math.max(WALKABLE_Y_MIN, Math.min(WALKABLE_Y_MAX, y));
export const clampGuardX = (x) => Math.max(GUARD_MIN_X, Math.min(GUARD_MAX_X, x));
export const clampZombieX = (x) => Math.max(ZOMBIE_MIN_X, Math.min(ZOMBIE_MAX_X, x));

// 建筑底部地面门洞锚点（所有 y 均在 WALKABLE_Y_MIN..WALKABLE_Y_MIN+4 内）
export const DOOR_ANCHORS = {
  greenhouse: { x: 168, y: 156 },
  well: { x: 268, y: 156 },
  scrapyard: { x: 392, y: 156 },
  barracks0: { x: 486, y: 156 },
  barracks1: { x: 528, y: 156 },
  barracks2: { x: 572, y: 156 },
  partsFactory: { x: 644, y: 156 },
  research: { x: 746, y: 156 },
  tactical: { x: 842, y: 156 },
  ark: { x: 946, y: 156 },
};

const BARRACKS_DOORS = [
  DOOR_ANCHORS.barracks0,
  DOOR_ANCHORS.barracks1,
  DOOR_ANCHORS.barracks2,
];

const JOBS = {
  farmer: { node: [118, 156], carry: 'wheat' },
  water: { node: [268, 156], carry: 'water' },
  scavenger: { node: [392, 156], carry: 'scrap' },
  technician: { node: [644, 156], carry: 'parts' },
  idle: { node: [528, 162], carry: null },
  logistics: { node: [946, 174], carry: 'crate' },
};

function rngOf(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const home = (i) => {
  const d = BARRACKS_DOORS[i % BARRACKS_DOORS.length];
  const jitterX = ((i % 5) - 2) * 8;
  return { x: d.x + jitterX, y: clampFootY(d.y + (i % 2) * 2) };
};

const roadY = (r) => clampFootY(ROAD_LANE_TOP + r() * (ROAD_LANE_BOT - ROAD_LANE_TOP));

export function createTownSim(state) {
  const rng = rngOf(0x56f00d);
  const sim = {
    rng,
    time: 0,
    villagers: [],
    vehicles: [],
    crates: [],
    effects: [],
    nextId: 1,
    lastPopulation: -1,
    lastJobKey: '',
  };
  syncPopulation(sim, state);
  return sim;
}

function makeVillager(sim, role, index) {
  const r = sim.rng;
  const d = JOBS[role] || JOBS.idle;
  const p = home(index);
  const startX = 96 + r() * 860;
  const lane = roadY(r);
  const v = {
    id: `v${sim.nextId++}`,
    role,
    x: startX,
    y: lane,
    state: 'walk',
    carry: null,
    path: [{ x: startX, y: lane }],
    dir: r() > 0.5 ? 1 : -1,
    animT: r() * 6,
    wait: r() * 2,
    shade: index % 5,
    tool: role,
  };
  // 初始错峰：纯视觉演出，确保打开页面即有工作/搬运/巡逻的不同生态，且脚底 100% 落地
  if (index % 4 === 0) {
    v.state = 'work';
    v.x = d.node[0] + (r() - 0.5) * 22;
    v.y = clampFootY(d.node[1] + (r() - 0.5) * 3);
    v.path = [];
    v.wait = 2 + r() * 3;
  } else if (index % 4 === 1) {
    v.state = 'carry';
    v.carry = d.carry || 'crate';
    v.y = lane;
    v.path = [{ x: p.x, y: lane }, { x: p.x, y: p.y }];
  } else if (index % 4 === 2) {
    v.state = 'rest';
    v.x = p.x;
    v.y = p.y;
    v.wait = 1 + r() * 2;
  }
  v.y = clampFootY(v.y);
  return v;
}

function syncPopulation(sim, state) {
  const n = Math.max(1, Math.min(24, state.survivors | 0));
  const jobKey = ['farmer', 'water', 'scavenger', 'technician'].map(j => state.jobs[j] || 0).join(':');
  const populationChanged = sim.lastPopulation !== n;
  if (!populationChanged && sim.lastJobKey === jobKey) return;
  sim.lastPopulation = n;
  sim.lastJobKey = jobKey;
  const roles = Array.from({ length: n }, (_, i) => {
    let role = 'idle', cursor = 0;
    for (const j of ['farmer', 'water', 'scavenger', 'technician']) {
      if (i < cursor + (state.jobs[j] || 0)) { role = j; break; }
      cursor += state.jobs[j] || 0;
    }
    return role;
  });
  if (populationChanged) {
    sim.villagers = Array.from({ length: n }, (_, i) => makeVillager(sim, roles[i], i));
  }
  while (sim.vehicles.length < 2) {
    sim.vehicles.push({
      id: `truck${sim.vehicles.length + 1}`,
      x: 120 + sim.rng() * 780,
      y: sim.vehicles.length ? ROAD_LANE_BOT : ROAD_LANE_TOP + 6,
      dir: sim.vehicles.length ? -1 : 1,
      speed: 14 + sim.rng() * 6,
      animT: sim.rng() * 5,
    });
  }
  while (sim.villagers.length > n) sim.villagers.pop();
  sim.villagers.forEach((v, i) => {
    if (v.role !== roles[i]) {
      v.role = roles[i];
      v.carry = null;
      goWork(sim, v);
    }
  });
}

function goWork(sim, v) {
  const d = JOBS[v.role] || JOBS.idle;
  const spread = v.role === 'idle' ? 42 : 18;
  const tx = Math.max(82, Math.min(972, d.node[0] + (sim.rng() - 0.5) * spread));
  const ty = clampFootY(d.node[1] + (sim.rng() - 0.5) * 4);
  const lane = roadY(sim.rng);
  // 严格先回到路面走廊再横向移动，最后垂直踏上目标建筑底部地面门洞
  v.path = [
    { x: v.x, y: lane },
    { x: tx, y: lane },
    { x: tx, y: ty },
  ];
  v.state = 'walk';
  v.wait = 0;
}

function goHome(sim, v, i) {
  const p = home(i);
  const lane = roadY(sim.rng);
  v.path = [
    { x: v.x, y: lane },
    { x: p.x, y: lane },
    { x: p.x, y: clampFootY(p.y) },
  ];
  v.state = v.carry ? 'carry' : 'walk';
  v.wait = 0;
}

export function tickTownSim(sim, dt, state) {
  if (!sim || !(dt > 0)) return sim;
  dt = Math.min(dt, 2);
  sim.time += dt;
  syncPopulation(sim, state);
  sim.villagers.forEach((v, i) => {
    v.animT += dt * (v.state === 'rest' ? 2 : 7);
    if (v.state === 'work') {
      v.y = clampFootY(v.y);
      v.wait -= dt;
      if (v.wait <= 0) {
        v.carry = JOBS[v.role]?.carry || null;
        goHome(sim, v, i);
      }
      return;
    }
    if (v.state === 'rest') {
      v.y = clampFootY(v.y);
      v.wait -= dt;
      if (v.wait <= 0) goWork(sim, v);
      return;
    }
    const to = v.path[0];
    if (!to) {
      v.carry = null;
      v.state = 'rest';
      v.wait = 1.5 + sim.rng() * 3;
      v.y = clampFootY(v.y);
      return;
    }
    const tx = to.x;
    const ty = clampFootY(to.y);
    const dx = tx - v.x;
    const dy = ty - v.y;
    const dist = Math.hypot(dx, dy);
    if (Math.abs(dx) > 0.2) v.dir = dx > 0 ? 1 : -1;
    const step = dt * (v.state === 'carry' ? 21 : 25);
    if (dist <= step) {
      v.x = tx;
      v.y = ty;
      v.path.shift();
    } else {
      v.x += (dx / dist) * step;
      v.y += (dy / dist) * step;
    }
    // 绝对防漂浮钳位
    v.y = clampFootY(v.y);
    if (!v.path.length) {
      if (v.state === 'carry') {
        v.carry = null;
        v.state = 'rest';
        v.wait = 0.8 + sim.rng() * 2;
      } else {
        v.state = 'work';
        v.wait = 2.5 + sim.rng() * 4;
      }
    }
  });
  for (const t of sim.vehicles) {
    t.x += dt * t.speed * t.dir;
    t.animT += dt * 8;
    t.y = clampFootY(t.y);
    if (t.x > 968) t.dir = -1;
    if (t.x < 74) t.dir = 1;
  }
  sim.effects = sim.effects.filter(e => (e.life -= dt) > 0);
  return sim;
}

export function getTownSimDebug(sim) {
  return {
    count: sim?.villagers.length || 0,
    time: sim?.time || 0,
    walkableBounds: {
      minY: WALKABLE_Y_MIN,
      maxY: WALKABLE_Y_MAX,
      buildingBaseY: BUILDING_BASE_Y,
    },
    villagers: (sim?.villagers || []).map(v => ({
      id: v.id,
      role: v.role,
      x: v.x,
      y: v.y,
      footY: v.y,
      state: v.state,
      carry: v.carry,
      dir: v.dir,
    })),
    vehicles: sim?.vehicles.map(v => ({ x: v.x, y: v.y, dir: v.dir })) || [],
  };
}
