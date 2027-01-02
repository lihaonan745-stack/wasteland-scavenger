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
  farmer: { node: [118, 156], carry: 'veg' },
  water: { node: [268, 156], carry: 'bucket' },
  scavenger: { node: [392, 156], carry: 'scrap' },
  technician: { node: [644, 156], carry: 'parts' },
  idle: { node: [528, 162], carry: null },
  logistics: { node: [946, 174], carry: 'crate' },
};

/* ───────── v5.6 营地小人：职业 / 状态 / 具象物资 语义（UI 名牌与 QA 共用单一来源） ───────── */
export const VILLAGER_ROLE_LABEL = { farmer: '农夫', water: '取水员', scavenger: '拾荒工', tech: '技术员', idle: '休整' };
export const VILLAGER_CARRY_LABEL = { veg: '蔬菜', bucket: '净水', scrap: '废料', parts: '零件', crate: '物资' };
export const VILLAGER_WORK_LABEL = { farmer: '照料温室', water: '深井打水', scavenger: '拆解废料', tech: '检修设备', idle: '闲逛' };
export const VILLAGER_WAVE_DURATION = 0.8;
export const VILLAGER_BUBBLE_LIFE = 1.5;
export const VILLAGER_BUBBLE_MAX = 2; // 同屏微图标气泡硬上限

// 集装箱营房前油桶营火（静态层绘制于 x=526..534, y=BUILDING_BASE_Y-8..+1），小人围站在其下方地面走廊。
// v5.6 三次返修：固定槽位制——火焰两侧各 2 个近槽（|x-530|=19，屏幕距离约 23px ≤24px），
// 槽位两两间距 21 世界像素（≈25.5 屏幕像素 ≥18px），并错开 y，保证前伸手臂与上半身不被任何前景小人遮挡。
export const CAMPFIRE_X = 530;
export const CAMPFIRE_SPOTS = [
  { x: 511, y: 157 },
  { x: 549, y: 157 },
  { x: 490, y: 163 },
  { x: 570, y: 163 },
  { x: 469, y: 166 },
  { x: 591, y: 166 },
  { x: 448, y: 160 },
  { x: 612, y: 160 },
];
const fireSpot = (i) => CAMPFIRE_SPOTS[i % CAMPFIRE_SPOTS.length];

// 分配一个尚未被占用的烤火槽位（含正在走向营火的小人），避免两人挤进同一个槽位
function claimFireSlot(sim, v, index) {
  const used = new Set();
  for (const o of sim.villagers) {
    if (o === v) continue;
    if (o.state === 'campfire' || o.dest === 'campfire') {
      if (Number.isInteger(o.fireSlot)) used.add(o.fireSlot);
    }
  }
  for (let k = 0; k < CAMPFIRE_SPOTS.length; k++) {
    const idx = (index + k) % CAMPFIRE_SPOTS.length;
    if (!used.has(idx)) return idx;
  }
  return index % CAMPFIRE_SPOTS.length;
}

export const normalizeRole = (role) => (role === 'technician' ? 'tech' : role === 'logistics' ? 'idle' : (role || 'idle'));

// 末世气质的稳定中文名池（同一人每次同名；真实小队成员名优先）
const FALLBACK_NAMES = ['灰隼', '铁钉', '老烟', '阿锈', '半夏', '枯井', '夜莺', '断弦', '麦芒', '石夯', '霜降', '火塘', '麻雀', '黑豆', '油壶', '陈默', '白露', '阿砾'];
function pickName(state, index) {
  const members = state?.squad?.members || [];
  const real = members[index]?.name;
  if (typeof real === 'string' && real.trim()) return real.trim();
  const taken = new Set(members.map(m => m?.name).filter(Boolean));
  let i = index;
  for (let k = 0; k < FALLBACK_NAMES.length; k++) {
    const cand = FALLBACK_NAMES[(i + k) % FALLBACK_NAMES.length];
    if (!taken.has(cand)) return cand;
  }
  return FALLBACK_NAMES[index % FALLBACK_NAMES.length];
}

export function describeVillager(v) {
  const role = normalizeRole(v.role);
  let action;
  if ((v.waveT || 0) > 0) action = '挥手回应';
  else if (v.state === 'carry') action = `搬运${VILLAGER_CARRY_LABEL[v.carry] || '物资'}中`;
  else if (v.state === 'work') action = VILLAGER_WORK_LABEL[role] || '干活中';
  else if (v.state === 'campfire') action = '营火取暖';
  else action = role === 'idle' ? '闲逛中' : '前往工位';
  return `${v.name || '幸存者'} · ${VILLAGER_ROLE_LABEL[role] || '幸存者'} · ${action}`;
}

// v5.6 返修：烤火时约 2/3 时间双手前伸取暖（提高「紧贴火焰伸手取暖」在任意时刻可见的概率）
export const isVillagerWarming = (v) => !!v && v.state === 'campfire' && Math.floor((v.animT || 0) * 0.7) % 3 !== 2;

export function triggerVillagerWave(sim, id, greet = '') {
  const v = (sim?.villagers || []).find(x => x.id === id);
  if (!v) return null;
  v.waveT = VILLAGER_WAVE_DURATION;
  v.greet = greet || v.greet || '';
  return v;
}

function pushBubble(sim, v, kind) {
  if (!sim.bubbles) sim.bubbles = [];
  if (sim.bubbles.length >= VILLAGER_BUBBLE_MAX) return;
  if (sim.bubbles.some(b => b.vid === v.id)) return;
  sim.bubbles.push({ vid: v.id, kind, life: VILLAGER_BUBBLE_LIFE, maxLife: VILLAGER_BUBBLE_LIFE });
}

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

// v5.4 丧尸分类型写实缓步速度（逻辑像素/秒）与视觉行军常量
export const ZOMBIE_SPAWN_MIN_OFFSET = 145; // 相对 BARRICADE_X 的默认入场左界（1287）
export const ZOMBIE_SPAWN_MAX_OFFSET = 198; // 相对 BARRICADE_X 的默认入场右界（1340，钳制在 ZOMBIE_MAX_X 内）
export const ZOMBIE_DYING_DURATION = 0.35;  // 阵亡倒地淡出时长（秒）

const ZOMBIE_SPEED_RANGE = {
  walker:  [11.2, 14.8], // 普通行尸：一瘸一拐明显蹒跚节奏
  fat:     [8.0,  10.8], // 胖尸/巨怪：沉重缓慢迈步
  runner:  [18.2, 21.8], // 疯咬/疾跑：比行尸快一档但清晰可见推进
  armored: [9.5,  12.4], // 重甲尸：稳重推进
  boss:    [7.2,   9.8], // 尸王/Boss：威压缓步稳步推进
};

const ZOMBIE_STOP_OFFSET = {
  walker:  14,
  runner:  14,
  armored: 16,
  fat:     18,
  boss:    22,
};

/* ───────── v6.0 防线军需箱：把「引擎已经真实发放的掉落」具象化成地面光柱箱 ─────────
   纯视觉仿真：spawnLootCrate / openLootCrate / tickLootCrates 一律不读写 state、不调用经济、
   不消耗 state.rngState（用独立 lootRng）。箱子只是「已经发生的掉落」的演出载体，
   开箱 / 自动扛回 / 静默合并回仓都不会发放任何物品或资源。 */
export const LOOT_CRATE_MAX = 6;          // 同屏地面军需箱硬上限
export const LOOT_X_MIN = 1168;           // 防线交火公路左界
export const LOOT_X_MAX = 1340;           // 防线交火公路右界
export const LOOT_AUTO_CARRY_DELAY = 11;  // 落地约 10–12 秒后自动指派搬运者
let lootAutoCarryDelay = LOOT_AUTO_CARRY_DELAY;
/** QA 确定性钩子：临时缩短 / 还原自动扛箱延迟（正常游玩恒为 11 秒，落在 10–12 秒区间内）。 */
export function setLootAutoCarryDelayForTest(sec) {
  lootAutoCarryDelay = (sec === null || sec === undefined) ? LOOT_AUTO_CARRY_DELAY : Math.max(0, Number(sec) || 0);
  return lootAutoCarryDelay;
}
export const getLootAutoCarryDelay = () => lootAutoCarryDelay;
export const LOOT_CARRIER_SPEED = 26;     // 搬运者步速（逻辑像素/秒）
export const LOOT_CARRIER_SPAWN_X = 1112; // 搬运者从沙袋掩体后方出发
export const WAREHOUSE_DROP_X = 518;      // 物资仓库门口
export const WAREHOUSE_DROP_Y = 156;

// 品质 → 光柱配色与高度（严格对应现有稀有度：普通 / 精良 / 稀有 / 史诗 / 传说）
export const LOOT_BEAMS = [
  { quality: 0, name: '普通', color: '#4ade80', height: 30, sparks: false },
  { quality: 1, name: '精良', color: '#38bdf8', height: 40, sparks: false },
  { quality: 2, name: '稀有', color: '#c084fc', height: 56, sparks: false },
  { quality: 3, name: '史诗', color: '#f59e0b', height: 78, sparks: true },
  { quality: 4, name: '传说', color: '#f59e0b', height: 92, sparks: true },
];
export const lootBeamOf = (q) => LOOT_BEAMS[Math.max(0, Math.min(LOOT_BEAMS.length - 1, Math.floor(Number(q) || 0)))];

function initLoot(sim) {
  sim.lootCrates = [];
  sim.lootCarriers = [];
  sim.lootEvents = [];
  sim.lootRng = rngOf(0x60c0de);
  sim.lootStats = { spawned: 0, opened: 0, autoCarried: 0, merged: 0, delivered: 0, doubleOpenBlocked: 0 };
}

/**
 * 生成一个地面军需箱。同屏地面箱超过上限时，把最早的 1 个「静默合并回仓」
 * （纯视觉移除：引擎侧物品早已入包，合并前后总量恒定，不会复制也不会丢失）。
 */
export function spawnLootCrate(sim, info = {}) {
  if (!sim) return null;
  if (!sim.lootCrates) initLoot(sim);
  const ground = sim.lootCrates.filter(c => c.state === 'ground');
  while (ground.length >= LOOT_CRATE_MAX) {
    const oldest = ground.shift();
    const idx = sim.lootCrates.indexOf(oldest);
    if (idx >= 0) sim.lootCrates.splice(idx, 1);
    dropCarrierOf(sim, oldest.id);
    sim.lootStats.merged++;
  }
  const beam = lootBeamOf(info.quality);
  const r = sim.lootRng;
  const crate = {
    id: `lc${sim.nextId++}`,
    x: Math.round(LOOT_X_MIN + r() * (LOOT_X_MAX - LOOT_X_MIN)),
    footY: clampFootY(ROAD_LANE_TOP + r() * (ROAD_LANE_BOT - ROAD_LANE_TOP)),
    quality: beam.quality,
    beam,
    label: info.label || `${beam.name} · 军需箱已入库`,
    itemId: info.itemId || '',
    source: info.source || 'drop',
    bornAt: sim.time,
    state: 'ground',
    settled: false,
    carrierId: null,
  };
  sim.lootCrates.push(crate);
  sim.lootStats.spawned++;
  return crate;
}

function dropCarrierOf(sim, crateId) {
  if (!sim.lootCarriers) return;
  sim.lootCarriers = sim.lootCarriers.filter(k => k.crateId !== crateId);
}

/**
 * 主动点击开箱。同一箱子只可能结算一次：结算后立刻从地面列表移除，
 * 第二次点击（或与自动扛回同时触发）找不到该箱子，直接返回 null 并计入拦截计数。
 */
export function openLootCrate(sim, id) {
  if (!sim?.lootCrates) return null;
  const crate = sim.lootCrates.find(c => c.id === id);
  if (!crate || crate.settled) { sim.lootStats.doubleOpenBlocked++; return null; }
  if (crate.state !== 'ground' && crate.state !== 'carried') { sim.lootStats.doubleOpenBlocked++; return null; }
  crate.settled = true;
  crate.state = 'opened';
  sim.lootCrates.splice(sim.lootCrates.indexOf(crate), 1);
  dropCarrierOf(sim, crate.id);
  sim.lootStats.opened++;
  return crate;
}

function dispatchCarrier(sim, crate) {
  const carrier = {
    id: `lk${sim.nextId++}`,
    crateId: crate.id,
    x: LOOT_CARRIER_SPAWN_X,
    y: clampFootY(crate.footY),
    dir: 1,
    state: 'toCrate',
    phase: 0,
    animT: 0,
    moving: true,
    quality: crate.quality,
  };
  crate.carrierId = carrier.id;
  sim.lootCarriers.push(carrier);
  return carrier;
}

/** 推进军需箱与搬运者：超时自动指派 → 走到箱子 → 扛起 → 走回物资仓库放下（触发入库闪光事件）。 */
export function tickLootCrates(sim, dt) {
  if (!sim?.lootCrates) return sim;
  if (!sim.lootCarriers) sim.lootCarriers = [];
  const safeDt = Math.max(0, Math.min(0.2, dt || 0));

  for (const crate of sim.lootCrates) {
    if (crate.state !== 'ground' || crate.carrierId) continue;
    if (sim.time - crate.bornAt >= lootAutoCarryDelay) dispatchCarrier(sim, crate);
  }

  for (const k of sim.lootCarriers) {
    const crate = sim.lootCrates.find(c => c.id === k.crateId);
    if (!crate) continue;
    k.animT += safeDt * 7;
    const targetX = k.state === 'toCrate' ? crate.x : WAREHOUSE_DROP_X;
    const targetY = k.state === 'toCrate' ? crate.footY : WAREHOUSE_DROP_Y;
    const dx = targetX - k.x;
    const dy = targetY - k.y;
    const dist = Math.hypot(dx, dy);
    if (Math.abs(dx) > 0.2) k.dir = dx > 0 ? 1 : -1;
    const step = LOOT_CARRIER_SPEED * safeDt;
    if (dist <= step) {
      k.x = targetX;
      k.y = clampFootY(targetY);
      if (k.state === 'toCrate') {
        crate.state = 'carried';
        k.state = 'toWarehouse';
      } else {
        crate.settled = true;
        sim.lootCrates.splice(sim.lootCrates.indexOf(crate), 1);
        sim.lootStats.delivered++;
        sim.lootStats.autoCarried++;
        sim.lootEvents.push({ type: 'delivered', x: WAREHOUSE_DROP_X, y: WAREHOUSE_DROP_Y, quality: crate.quality });
      }
    } else {
      k.x += (dx / dist) * step;
      k.y = clampFootY(k.y + (dy / dist) * step);
      k.phase = ((k.phase || 0) + step * 0.3) % 4;
    }
    k.moving = true;
  }
  sim.lootCarriers = sim.lootCarriers.filter(k => sim.lootCrates.some(c => c.id === k.crateId));
  return sim;
}

export function getLootDebug(sim) {
  const crates = sim?.lootCrates || [];
  return {
    ground: crates.filter(c => c.state === 'ground').length,
    carried: crates.filter(c => c.state === 'carried').length,
    carriers: (sim?.lootCarriers || []).length,
    autoCarryDelay: lootAutoCarryDelay,
    maxCrates: LOOT_CRATE_MAX,
    stats: { ...(sim?.lootStats || {}) },
    crates: crates.map(c => ({
      id: c.id, x: c.x, footY: c.footY, quality: c.quality, state: c.state,
      label: c.label, age: +(sim.time - c.bornAt).toFixed(2), carrierId: c.carrierId,
      beamColor: c.beam.color, beamHeight: c.beam.height, beamSparks: !!c.beam.sparks,
      qualityName: c.beam.name,
    })),
    carrierList: (sim?.lootCarriers || []).map(k => ({ id: k.id, x: +k.x.toFixed(1), y: +k.y.toFixed(1), state: k.state, crateId: k.crateId })),
  };
}

export function createTownSim(state) {
  const rng = rngOf(0x56f00d);
  const sim = {
    rng,
    time: 0,
    villagers: [],
    vehicles: [],
    crates: [],
    effects: [],
    bubbles: [],
    // v5.4 纯视觉丧尸行军状态机（与 combat.js / horde.js 完全解耦）
    zombieActors: [],
    zombieRng: rngOf(0x70515e),
    zombieSpawnCooldown: 0,
    nextId: 1,
    lastPopulation: -1,
    lastJobKey: '',
  };
  initLoot(sim);
  initCompanions(sim);
  syncPopulation(sim, state);
  return sim;
}

function pickZombieSpeed(sim, kind) {
  const [lo, hi] = ZOMBIE_SPEED_RANGE[kind] || ZOMBIE_SPEED_RANGE.walker;
  return +(lo + sim.zombieRng() * (hi - lo)).toFixed(2);
}

function computeZombieSpawnX(sim, visibleRightX, staggerIdx = 0) {
  const rightLimit = Number.isFinite(visibleRightX) && visibleRightX > BARRICADE_X + 40
    ? Math.min(ZOMBIE_MAX_X - 8, visibleRightX - 16)
    : Math.min(ZOMBIE_MAX_X - 8, BARRICADE_X + ZOMBIE_SPAWN_MAX_OFFSET);
  const defaultMin = BARRICADE_X + ZOMBIE_SPAWN_MIN_OFFSET;
  const defaultMax = Math.min(ZOMBIE_MAX_X - 8, BARRICADE_X + ZOMBIE_SPAWN_MAX_OFFSET);
  const r = sim.zombieRng();

  // 如果当前视口能容纳整段默认公路（如 1920 宽屏、1440 防线视角、390 手机防线视角）
  if (rightLimit >= defaultMin + 12) {
    const hi = Math.min(defaultMax, rightLimit);
    const lo = Math.min(defaultMin, hi - 10);
    const base = lo + r * Math.max(8, hi - lo);
    return clampZombieX(Math.min(rightLimit, base + Math.min(18, staggerIdx * 6)));
  }

  // 窄视口且尚未平移到最右端时，确保入场点仍在可见公路右端之内（绝不卡屏外被隔空点杀）
  const fallbackHi = Math.max(ZOMBIE_MIN_X + 28, rightLimit);
  const fallbackLo = Math.max(ZOMBIE_MIN_X + 12, fallbackHi - 34);
  return clampZombieX(fallbackLo + r * Math.max(6, fallbackHi - fallbackLo));
}

function getZombieStopX(kind, boss) {
  const off = boss ? ZOMBIE_STOP_OFFSET.boss : (ZOMBIE_STOP_OFFSET[kind] || 14);
  return Math.max(ZOMBIE_MIN_X, BARRICADE_X + off);
}

export function staggerZombie(sim, id, duration = 0.09, knockbackPx = 1.2) {
  if (!sim?.zombieActors) return;
  const actor = sim.zombieActors.find(z => z.id === id && z.state !== 'dying');
  if (!actor) return;
  // 节流保护：每只丧尸最多每 0.55s 触发一次明显后挫，防止被机炮高频打到原地罚站
  if ((actor.staggerCooldown || 0) > 0) return;
  actor.staggerCooldown = 0.55;
  actor.staggerTimer = Math.max(actor.staggerTimer || 0, Math.min(0.11, duration));
  const maxPush = Math.min(ZOMBIE_MAX_X - 6, Math.max(actor.stopX + 2, actor.x + Math.min(1.5, knockbackPx)));
  actor.x = clampZombieX(maxPush);
}

/**
 * 推进纯视觉丧尸行军状态机：
 * - 新丧尸从右侧公路起点（visibleRightX 内侧）缓缓步行入场
 * - 按类型速度向左平滑推进，带受击微顿与轻微击退
 * - 抵近沙袋后停步转为抓挠攻击，严格 >= ZOMBIE_MIN_X 零穿墙
 * - 阵亡后原地播放 0.35s 倒地淡出动画
 */
export function syncAndTickZombies(sim, dt, incoming, visibleRightX) {
  if (!sim) return [];
  const safeDt = Math.max(0, Math.min(0.15, dt || 0));
  if (sim.zombieSpawnCooldown > 0) sim.zombieSpawnCooldown = Math.max(0, sim.zombieSpawnCooldown - safeDt);

  const byId = new Map();
  for (const a of sim.zombieActors) byId.set(a.id, a);

  const activeIds = new Set();
  const isInitial = sim.zombieActors.length === 0;
  let newSpawnCount = 0;

  for (let i = 0; i < incoming.length; i++) {
    const src = incoming[i];
    activeIds.add(src.id);
    let actor = byId.get(src.id);
    if (!actor) {
      const kind = src.boss ? 'boss' : (src.kind || 'walker');
      const spawnX = computeZombieSpawnX(sim, visibleRightX, isInitial ? i : newSpawnCount);
      const stopX = getZombieStopX(kind, src.boss);
      const enterDelay = isInitial
        ? i * 0.18
        : (newSpawnCount === 0 ? 0 : Math.min(1.0, 0.4 + sim.zombieRng() * 0.55));
      actor = {
        id: src.id,
        kind,
        boss: !!src.boss,
        name: src.name || '',
        hp: src.hp,
        laneY: clampFootY(src.y),
        x: spawnX,
        spawnX,
        y: clampFootY(src.y),
        stopX,
        speed: pickZombieSpeed(sim, kind),
        state: 'marching',
        phase: sim.zombieRng() * 4,
        staggerTimer: 0,
        staggerCooldown: 0,
        dyingTimer: 0,
        enterDelay,
        source: src.source || 'combat',
      };
      sim.zombieActors.push(actor);
      byId.set(actor.id, actor);
      newSpawnCount++;
    } else {
      actor.kind = src.boss ? 'boss' : (src.kind || actor.kind);
      actor.boss = !!src.boss;
      actor.name = src.name || actor.name;
      actor.hp = src.hp;
      actor.stopX = getZombieStopX(actor.kind, actor.boss);
      if (actor.state === 'dying') {
        actor.state = actor.x <= actor.stopX + 2 ? 'attacking' : 'marching';
        actor.dyingTimer = 0;
      }
      // 略微平滑同步车道 Y，不突变跳跃
      actor.y += (clampFootY(src.y) - actor.y) * Math.min(1, safeDt * 4);
    }
  }

  // 不再活跃的丧尸切入 0.35s 倒地淡出状态
  for (const actor of sim.zombieActors) {
    if (!activeIds.has(actor.id) && actor.state !== 'dying') {
      actor.state = 'dying';
      actor.dyingTimer = ZOMBIE_DYING_DURATION;
    }
  }

  // 逐帧推进位置与步态相位
  for (const actor of sim.zombieActors) {
    if (actor.state === 'dying') {
      actor.dyingTimer -= safeDt;
      continue;
    }
    if (actor.enterDelay > 0) {
      actor.enterDelay = Math.max(0, actor.enterDelay - safeDt);
      continue;
    }
    if (actor.staggerTimer > 0) {
      actor.staggerTimer = Math.max(0, actor.staggerTimer - safeDt);
    }
    if (actor.staggerCooldown > 0) {
      actor.staggerCooldown = Math.max(0, actor.staggerCooldown - safeDt);
    }
    const moveFactor = actor.staggerTimer > 0 ? 0.35 : 1.0;
    if (actor.x > actor.stopX + 0.5) {
      actor.state = 'marching';
      const step = actor.speed * moveFactor * safeDt;
      actor.x = clampZombieX(Math.max(actor.stopX, actor.x - step));
      // 步态相位严格随移动速度推进，4 帧循环（runner 步频更快，fat/boss 更沉重）
      const strideRate = actor.kind === 'runner' ? 0.42 : actor.kind === 'fat' ? 0.26 : actor.kind === 'boss' ? 0.24 : 0.32;
      actor.phase = (actor.phase + step * strideRate) % 4;
      if (actor.x <= actor.stopX + 0.5) {
        actor.x = actor.stopX;
        actor.state = 'attacking';
      }
    } else {
      actor.x = actor.stopX;
      actor.state = 'attacking';
      actor.phase = (actor.phase + safeDt * 3.2) % 4;
    }
    actor.y = clampFootY(actor.y);
  }

  sim.zombieActors = sim.zombieActors.filter(a => a.state !== 'dying' || a.dyingTimer > 0);
  // 返回待渲染列表（跳过仍在等待错峰入场的丧尸）
  return sim.zombieActors.filter(a => a.enterDelay <= 0);
}

function makeVillager(sim, role, index, state) {
  const r = sim.rng;
  const d = JOBS[role] || JOBS.idle;
  const p = home(index);
  const startX = 96 + r() * 860;
  const lane = roadY(r);
  const v = {
    id: `v${sim.nextId++}`,
    slot: index,
    role,
    name: pickName(state, index),
    x: startX,
    y: lane,
    state: 'walk',
    carry: null,
    path: [{ x: startX, y: lane }],
    dir: r() > 0.5 ? 1 : -1,
    animT: r() * 6,
    phase: r() * 4,
    wait: r() * 2,
    shade: index % 5,
    tool: role,
    cart: role === 'scavenger' && index % 2 === 0,
    waveT: 0,
    greet: '',
    moving: false,
    bubbleCd: 1.5 + r() * 4,
    dest: 'work',
  };
  // 初始错峰：纯视觉演出，确保打开页面即有工作/搬运/烤火/走动的不同生态，且脚底 100% 落地
  if (role === 'idle') {
    v.fireSlot = claimFireSlot(sim, v, index);
    const f = CAMPFIRE_SPOTS[v.fireSlot];
    v.state = 'campfire';
    v.dest = 'campfire';
    v.x = f.x;
    v.y = clampFootY(f.y);
    v.path = [];
    v.dir = f.x < CAMPFIRE_X ? 1 : -1;
    v.wait = 1 + r() * 3;
  } else if (index % 4 === 0) {
    v.state = 'work';
    v.x = d.node[0] + (r() - 0.5) * 22;
    v.y = clampFootY(d.node[1] + (r() - 0.5) * 3);
    v.path = [];
    v.wait = 2 + r() * 3;
  } else if (index % 4 === 1) {
    v.state = 'carry';
    v.carry = d.carry || 'crate';
    v.dest = 'deliver';
    v.y = lane;
    v.path = [{ x: p.x, y: lane }, { x: p.x, y: p.y }];
  } else if (index % 4 === 2) {
    v.fireSlot = claimFireSlot(sim, v, index);
    const f = CAMPFIRE_SPOTS[v.fireSlot];
    v.state = 'campfire';
    v.dest = 'campfire';
    v.x = f.x;
    v.y = clampFootY(f.y);
    v.path = [];
    v.dir = f.x < CAMPFIRE_X ? 1 : -1;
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
    sim.villagers = Array.from({ length: n }, (_, i) => makeVillager(sim, roles[i], i, state));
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
    v.slot = i;
    if (!v.name) v.name = pickName(state, i);
    if (v.role !== roles[i]) {
      v.role = roles[i];
      v.carry = null;
      v.cart = v.role === 'scavenger' && i % 2 === 0;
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
  v.dest = 'work';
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
  v.dest = 'deliver';
  v.wait = 0;
}

// v5.6 休整：走到集装箱营房前油桶营火旁围站烤火（脚底严格钳位在地面走廊内）
function goCampfire(sim, v, i) {
  v.fireSlot = claimFireSlot(sim, v, i);
  const f = CAMPFIRE_SPOTS[v.fireSlot];
  const lane = roadY(sim.rng);
  v.path = [
    { x: v.x, y: lane },
    { x: f.x, y: lane },
    { x: f.x, y: clampFootY(f.y) },
  ];
  v.state = 'walk';
  v.dest = 'campfire';
  v.carry = null;
  v.wait = 0;
}

// 空闲幸存者：在营地中心一带闲逛几步后再回营火
function goWander(sim, v) {
  const lane = roadY(sim.rng);
  const tx = Math.max(470, Math.min(600, 470 + sim.rng() * 130));
  v.path = [
    { x: v.x, y: lane },
    { x: tx, y: lane },
  ];
  v.state = 'walk';
  v.dest = 'wander';
  v.wait = 0;
}

export function tickTownSim(sim, dt, state) {
  if (!sim || !(dt > 0)) return sim;
  dt = Math.min(dt, 2);
  sim.time += dt;
  syncPopulation(sim, state);
  if (!sim.bubbles) sim.bubbles = [];
  sim.villagers.forEach((v, i) => {
    v.slot = i;
    v.moving = false;
    // v5.6 点击挥手：约 0.8s 轻轻蹦跳 + 举手回应，期间原地不动
    if (v.waveT > 0) {
      v.waveT = Math.max(0, v.waveT - dt);
      v.animT += dt * 8;
      v.y = clampFootY(v.y);
      return;
    }
    v.animT += dt * (v.state === 'campfire' ? 2.4 : 7);
    if (v.state === 'work') {
      v.y = clampFootY(v.y);
      v.wait -= dt;
      v.bubbleCd -= dt;
      if (v.wait <= 0) {
        v.carry = JOBS[v.role]?.carry || null;
        pushBubble(sim, v, v.role === 'farmer' ? 'leaf' : v.role === 'water' ? 'drop' : 'gear');
        goHome(sim, v, i);
      }
      return;
    }
    if (v.state === 'campfire') {
      v.y = clampFootY(v.y);
      v.wait -= dt;
      v.bubbleCd -= dt;
      if (v.bubbleCd <= 0) {
        v.bubbleCd = 4 + sim.rng() * 5;
        pushBubble(sim, v, 'flame');
      }
      if (v.wait <= 0) {
        if (v.role === 'idle') goWander(sim, v);
        else goWork(sim, v);
      }
      return;
    }
    const to = v.path[0];
    if (!to) {
      arriveAt(sim, v, i);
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
    v.moving = true;
    // 4 帧摆臂迈步相位严格随位移推进（与丧尸行军同一套节奏）
    v.phase = ((v.phase || 0) + step * 0.3) % 4;
    // 绝对防漂浮钳位
    v.y = clampFootY(v.y);
    if (!v.path.length) arriveAt(sim, v, i);
  });
  for (const t of sim.vehicles) {
    t.x += dt * t.speed * t.dir;
    t.animT += dt * 8;
    t.y = clampFootY(t.y);
    if (t.x > 968) t.dir = -1;
    if (t.x < 74) t.dir = 1;
  }
  sim.effects = sim.effects.filter(e => (e.life -= dt) > 0);
  sim.bubbles = sim.bubbles.filter(b => (b.life -= dt) > 0);
  tickLootCrates(sim, dt);
  tickCompanionsSim(sim, dt);
  return sim;
}

function arriveAt(sim, v, i) {
  const dest = v.dest || 'work';
  if (dest === 'deliver') {
    // 物资送达仓库/营房门口 → 卸货后去营火旁休整
    v.carry = null;
    goCampfire(sim, v, i);
  } else if (dest === 'campfire') {
    v.state = 'campfire';
    v.wait = 2.5 + sim.rng() * 4;
    v.dir = v.x < CAMPFIRE_X ? 1 : -1;
  } else if (dest === 'wander') {
    goCampfire(sim, v, i);
  } else {
    v.state = 'work';
    v.wait = 2.5 + sim.rng() * 4;
  }
  v.y = clampFootY(v.y);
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
      name: v.name,
      role: normalizeRole(v.role),
      job: v.role,
      x: v.x,
      y: v.y,
      footY: v.y,
      state: (v.waveT || 0) > 0 ? 'wave' : v.state,
      carry: v.carry,
      cart: !!v.cart,
      dir: v.dir,
      text: describeVillager(v),
    })),
    vehicles: sim?.vehicles.map(v => ({ x: v.x, y: v.y, dir: v.dir })) || [],
    bubbles: (sim?.bubbles || []).length,
    loot: getLootDebug(sim),
    companions: getCompanionDebug(sim),
  };
}

/* ───────── v6.1 三阶废土伴侣：纯视觉仿真 ─────────
   与军需箱同一原则：一律不读写 state、不调用经济、不消耗 state.rngState（用独立 companionRng）。
   地面伴侣脚底 100% 钳位在 WALKABLE_Y_MIN..WALKABLE_Y_MAX；无人机在「建筑铭牌带之下、路面之上」
   巡航，其椭圆地面投影单独绘制在正下方路面。 */
export const COMPANION_VISUAL_IDS = ['rust_dog', 'scrap_crawler', 'patrol_drone'];
export const COMPANION_BODY = {
  rust_dog: { w: 22, h: 13 },
  scrap_crawler: { w: 26, h: 15 },
  patrol_drone: { w: 20, h: 7 },
};
// 铁锈看门犬：油桶营火两侧的路面。footY ≥ 180 时犬身顶端 ≥ 167 > 营火包围盒下沿 154，绝不压火堆中心像素。
export const DOG_WAYPOINTS = [{ x: 588, y: 182 }, { x: 472, y: 184 }, { x: 612, y: 186 }, { x: 440, y: 180 }];
// 履带拾荒机：拆解场门前 + 营地公路（x 区间与看门犬活动区不重叠）。
export const CRAWLER_WAYPOINTS = [{ x: 338, y: 182 }, { x: 414, y: 186 }, { x: 664, y: 184 }, { x: 788, y: 186 }];
export const DOG_SPEED = 17;
export const CRAWLER_SPEED = 11;
export const DRONE_SPEED = 26;
export const DRONE_X_MIN = 300;
export const DRONE_X_MAX = 900;
export const DRONE_SHADOW_Y = 178;
export const COMPANION_JOY_SECONDS = 0.9;

function initCompanions(sim) {
  sim.companions = {};
  sim.companionRng = rngOf(0x61c0de);
}

function createCompanionActor(sim, id) {
  const wps = id === 'rust_dog' ? DOG_WAYPOINTS : CRAWLER_WAYPOINTS;
  const idx = Math.floor(sim.companionRng() * wps.length) % wps.length;
  const start = wps[idx];
  const drone = id === 'patrol_drone';
  return {
    id,
    present: true,
    x: drone ? DRONE_X_MIN + sim.companionRng() * (DRONE_X_MAX - DRONE_X_MIN) : start.x,
    y: drone ? DRONE_SHADOW_Y : clampFootY(start.y),
    dir: sim.companionRng() > 0.5 ? 1 : -1,
    wp: idx,
    phase: 0,
    animT: sim.companionRng() * 4,
    restT: 0,
    moving: false,
    joyT: 0,
    altTop: 0, // 由渲染器按当前缩放写入：铭牌带下沿之上、路面之上
  };
}

/** 按引擎解锁视图同步伴侣显隐（只读视图，不改任何数值）。 */
export function syncCompanions(sim, view) {
  if (!sim) return sim;
  if (!sim.companions) initCompanions(sim);
  const wanted = new Set((view?.companions || []).map(c => c.id));
  for (const id of COMPANION_VISUAL_IDS) {
    let e = sim.companions[id];
    if (!wanted.has(id)) { if (e) e.present = false; continue; }
    if (!e) e = sim.companions[id] = createCompanionActor(sim, id);
    e.present = true;
  }
  return sim;
}

export function tickCompanionsSim(sim, dt) {
  if (!sim?.companions) return sim;
  const d = Math.max(0, Math.min(0.2, dt || 0));
  for (const id of COMPANION_VISUAL_IDS) {
    const e = sim.companions[id];
    if (!e || !e.present) continue;
    e.animT += d;
    if (e.joyT > 0) e.joyT = Math.max(0, e.joyT - d);
    if (id === 'patrol_drone') {
      e.x += e.dir * DRONE_SPEED * d;
      if (e.x > DRONE_X_MAX) { e.x = DRONE_X_MAX; e.dir = -1; }
      if (e.x < DRONE_X_MIN) { e.x = DRONE_X_MIN; e.dir = 1; }
      e.moving = true;
      continue;
    }
    const wps = id === 'rust_dog' ? DOG_WAYPOINTS : CRAWLER_WAYPOINTS;
    if (e.restT > 0) {
      e.restT -= d;
      e.moving = false;
      if (e.restT <= 0) e.wp = (e.wp + 1) % wps.length;
      continue;
    }
    const wp = wps[e.wp] || wps[0];
    const dx = wp.x - e.x;
    const dy = wp.y - e.y;
    const dist = Math.hypot(dx, dy);
    const step = (id === 'rust_dog' ? DOG_SPEED : CRAWLER_SPEED) * d;
    if (Math.abs(dx) > 0.2) e.dir = dx > 0 ? 1 : -1;
    if (dist <= step) {
      e.x = wp.x;
      e.y = clampFootY(wp.y);
      e.moving = false;
      e.restT = 2 + sim.companionRng() * 3;
    } else {
      e.x += (dx / dist) * step;
      e.y = clampFootY(e.y + (dy / dist) * step);
      e.moving = true;
      e.phase = ((e.phase || 0) + step * 0.35) % 4;
    }
  }
  return sim;
}

/** 点击互动成功后的摇尾巴 / 警示灯快闪微动画（脚底不离地，零浮空）。 */
export function triggerCompanionJoy(sim, id) {
  const e = sim?.companions?.[id];
  if (!e) return null;
  e.joyT = COMPANION_JOY_SECONDS;
  return e;
}

export function getCompanionDebug(sim) {
  return COMPANION_VISUAL_IDS
    .map(id => sim?.companions?.[id])
    .filter(e => e && e.present)
    .map(e => ({
      id: e.id,
      x: +e.x.toFixed(2),
      footY: +e.y.toFixed(1),
      altTop: +(+e.altTop || 0).toFixed(2),
      dir: e.dir,
      moving: !!e.moving,
      state: e.joyT > 0 ? 'joy' : (e.moving ? 'walk' : 'rest'),
      renderW: COMPANION_BODY[e.id].w,
      renderH: COMPANION_BODY[e.id].h,
    }));
}
