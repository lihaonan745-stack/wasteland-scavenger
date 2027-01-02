// 游戏状态：纯数据 + 初始化 + 规范化 + 可复现随机数（mulberry32）
// 本文件零 DOM 依赖，可直接在 Node.js 中导入

import { GOALS, advanceOldSaveGoals } from '../config/goals.js';
import { WONDER_IDS, WONDER_MAP, CAMP_MODE_IDS } from '../config/wonders.js';
import { computePhase } from '../config/buildings.js';
import { TECH_MAP } from '../config/tech.js';
import { createCompanionState } from '../config/companions.js';
import { createRareRosterState, RARE_SURVIVOR_IDS } from '../config/rare-survivors.js';
import { normalizeCompanions } from './companions.js';
import { normalizeRareRoster } from './rare-roster.js';

export const GAME_VERSION = 3;
export const ALL_TABS = ['camp', 'squad', 'gear', 'tech', 'prestige'];
export const SAVE_KEY = 'wasteland_scavenger_v3_idle';
export const LEGACY_KEYS = ['wasteland_scavenger_v3', 'wasteland_scavenger_v2'];
export const BASE_SURVIVORS = 4;
export const START_RESOURCES = { food: 60, water: 60, scrap: 45, power: 0, parts: 0, data: 0, chips: 0, dust: 0 };
export const MAX_SURVIVORS = 24;
export const BASE_MAX_SURVIVORS = 10;
export const POP_CAP_PHASE_STEP = 4;
// 动态人口上限：基础 10 + Phase2/3/4 各 +4 + 建成巨型净水循环塔 +1 + 建成聚变能源矩阵 +1（满编 24）
export function getMaxSurvivors(state) {
  const base = BASE_MAX_SURVIVORS;
  const phase = computePhase(state && state.buildings ? state.buildings : {});
  let max = base;
  if (phase >= 2) max += POP_CAP_PHASE_STEP;
  if (phase >= 3) max += POP_CAP_PHASE_STEP;
  if (phase >= 4) max += POP_CAP_PHASE_STEP;
  const w = (state && state.wonders) || {};
  if ((Number(w.water_tower) || 0) >= 1) max += 1;
  if ((Number(w.fusion_grid) || 0) >= 1) max += 1;
  return Math.min(MAX_SURVIVORS, max);
}
export const INVENTORY_CAP = 60;
export const LOG_MAX = 40;
export const JOBS = ['farmer', 'water', 'scavenger', 'technician'];
export const JOB_META = {
  farmer: { id: 'farmer', name: '农夫', icon: '🌾', desc: '在温室菜棚劳作。' },
  water: { id: 'water', name: '取水员', icon: '🪣', desc: '在深井水站打水。' },
  scavenger: { id: 'scavenger', name: '拾荒工', icon: '🧲', desc: '分拣废料，为营地提供废料。' },
  technician: { id: 'technician', name: '技术员', icon: '🔧', desc: 'Phase 2 起加工零件，Phase 3 起解析科研数据。' },
};
export const MEMBER_NAMES = ['林烬', '老K', '阿禾', '小满', '铁砧', '灰鸦'];

export const META_TALENT_IDS = ['ember', 'prodMaster', 'discount', 'sleep', 'luck', 'veterans', 'haul', 'pioneer', 'memory', 'resonance'];

function defaultState(now) {
  return {
    version: GAME_VERSION,
    createdAt: now,
    lastTick: now,
    savedAt: now,
    rngState: ((now >>> 0) ^ 0x9e3779b9) >>> 0,
    resources: { ...START_RESOURCES },
    survivors: BASE_SURVIVORS,
    jobs: { farmer: 2, water: 1, scavenger: 1, technician: 0 },
    buildings: { greenhouse: 0, well: 0, scrapyard: 0, wind: 0, partsFactory: 0, research: 0, tactical: 0, ark: 0 },
    // v3.3 大型奇观工程（本轮生效，迁徙重置）与营地运转策略
    wonders: { water_tower: 0, fusion_grid: 0, orbital_beacon: 0 },
    // v4.3：方舟核心强化（跨迁徙永久保留，无上限）与物资精炼转化开关（本轮，默认关闭）
    arkCore: { economy: 0, combat: 0 },
    converter: { autoScrap: false, autoChips: false },
    campMode: 'normal',
    techs: [],
    boostCd: { greenhouse: 0, well: 0 },
    buffs: [],
    // v6.1：伴侣 / 稀有图鉴 / 公路奇遇（旧档缺省自动补齐）
    companions: createCompanionState(),
    rareRoster: createRareRosterState(),
    encounter: { nextSpawnIn: 540, active: null, completedCount: 0, lastResult: null },
    events: { inbox: [], timer: 75, seq: 1, history: [] },
    settings: {
      sound: true,
      buyAmount: 'x1',
      autoDismantle: [true, true, false, false, false],
      radioProtocol: 'balanced',
      autoAdvance: true,
      autoBalance: true,
    },
    squad: {
      members: [
        { id: 'm1', name: MEMBER_NAMES[0], cls: 'ranger', gear: { weapon: null, armor: null, trinket: null, chip: null } },
      ],
      nextId: 2,
    },
    inventory: [],
    itemSeq: 1,
    combat: {
      mode: 'search', timer: 3, round: 0,
      enemies: [], boss: false, hp: {},
      wipeStreak: 0, lastLoot: null, killsThisSession: 0,
    },
    progress: { zone: 0, floor: 1, maxFloorByZone: [1, 0, 0, 0, 0, 0], unlockedZones: 1, bossCleared: [false, false, false, false, false, false], zonesCleared: 0, blocked: null },
    runStats: {
      scrapEarned: 0, foodEarned: 0, waterEarned: 0, powerEarned: 0, partsEarned: 0, dataEarned: 0, chipsEarned: 0,
      kills: 0, bossKills: 0, wipes: 0, itemsFound: 0, itemsDismantled: 0, techsResearched: 0,
      playSec: 0, startedAt: now, eventsResolved: 0, buildingsBought: 0,
    },
    stats: {
      lifetimeScrap: 0, lifetimeKills: 0, prestiges: 0, totalDismantled: 0, totalPlaySec: 0,
      buildingLevels: 0, maxPhase: 1, maxTechsInRun: 0, maxZoneThisRun: 0,
    },
    meta: {
      dustEarned: 0, talents: {}, achievements: {}, codex: { zones: {}, items: {}, bestQuality: 0 },
      veteranGift: false, legacyKeyFound: false,
      // v3.3：奇观历史最高阶里程碑与奇观子标签解锁标记（跨迁徙保留）
      wondersBest: { water_tower: 0, fusion_grid: 0, orbital_beacon: 0 },
      wondersUnlocked: false,
      // v4.3：首次突破 T4/T5/T6 的一次性辐尘奖励领取标记（跨迁徙永久）
      frontierBonus: { 4: false, 5: false, 6: false },
    },
    prestigeCount: 0,
    runStartedAt: now,
    log: [],
    // v3.1 渐进解锁页签与引导目标
    unlockedTabs: ['camp', 'squad'],
    goals: { current: 0, done: {} },
  };
}

// v3.1 页签渐进解锁条件：满足后永久解锁（老存档在 normalizeState 中自动补齐）
export function autoUnlockedTabs(state) {
  const tabs = ['camp', 'squad'];
  const hasGear = (state.inventory?.length || 0) > 0
    || (state.squad?.members || []).some(m => m.gear && ['weapon', 'armor', 'trinket', 'chip'].some(k => !!m.gear[k]))
    || (state.resources?.chips || 0) >= 10;
  if (hasGear) tabs.push('gear');
  const buildingLevels = Object.values(state.buildings || {}).reduce((a, b) => a + (b || 0), 0);
  const scrapEarned = state.runStats?.scrapEarned ?? state.stats?.lifetimeScrap ?? 0;
  if (scrapEarned >= 60 || buildingLevels >= 3 || (state.techs?.length || 0) >= 1 || (state.runStats?.techsResearched || 0) >= 1) tabs.push('tech');
  if (state.progress?.bossCleared?.[0] || (state.meta?.dustEarned || 0) > 0 || (state.prestigeCount || 0) >= 1) tabs.push('prestige');
  return tabs;
}

export function createInitialState(now = Date.now(), opts = {}) {
  const s = defaultState(now);
  if (opts.seed !== undefined) s.rngState = (opts.seed >>> 0) || 1;
  if (opts.applyStarter) applyStarterLoadout(s);
  return s;
}

// 创建「新的一轮」状态（大迁徙后重置，保留 meta 类数据）
export function createRunState(prev, now = Date.now()) {
  const fresh = defaultState(now);
  fresh.createdAt = prev.createdAt || now;
  fresh.rngState = ((prev.rngState || now) + 0x6D2B79F5) >>> 0;
  fresh.settings = JSON.parse(JSON.stringify(prev.settings || fresh.settings));
  fresh.meta = JSON.parse(JSON.stringify(prev.meta || fresh.meta));
  // 记录本轮奇观最高阶到图鉴里程碑；新的一轮奇观阶数重置为 0、策略回到标准
  if (!fresh.meta.wondersBest || typeof fresh.meta.wondersBest !== 'object') fresh.meta.wondersBest = {};
  for (const id of WONDER_IDS) {
    const prevBest = prev.meta?.wondersBest?.[id] || 0;
    const prevNow = prev.wonders?.[id] || 0;
    fresh.meta.wondersBest[id] = Math.max(fresh.meta.wondersBest[id] || 0, prevBest, prevNow);
  }
  if ((prev.meta?.wondersUnlocked) || WONDER_IDS.some(id => (fresh.meta.wondersBest[id] || 0) > 0)) fresh.meta.wondersUnlocked = true;
  fresh.wonders = { water_tower: 0, fusion_grid: 0, orbital_beacon: 0 };
  fresh.campMode = 'normal';
  fresh.stats = JSON.parse(JSON.stringify(prev.stats || fresh.stats));
  fresh.prestigeCount = (prev.prestigeCount || 0) + 1;
  fresh.resources.dust = prev.resources?.dust || 0;
  // v4.3：方舟核心强化跨迁徙永久保留；「跨轮永久」科技研究一次后带入新轮（不计入本轮 techsResearched）
  const prevCore = prev.arkCore && typeof prev.arkCore === 'object' ? prev.arkCore : {};
  fresh.arkCore = {
    economy: Math.max(0, Math.floor(Number(prevCore.economy) || 0)),
    combat: Math.max(0, Math.floor(Number(prevCore.combat) || 0)),
  };
  fresh.techs = [...new Set((prev.techs || []).filter(id => TECH_MAP[id] && TECH_MAP[id].permanentAcrossRuns))];
  if (!fresh.meta.frontierBonus || typeof fresh.meta.frontierBonus !== 'object') fresh.meta.frontierBonus = { 4: false, 5: false, 6: false };
  fresh.goals = JSON.parse(JSON.stringify(prev.goals || fresh.goals));
  // v6.1 跨迁徙：互动总次数、稀有发现与保底计数永久保留；临时状态全部重置。
  fresh.companions = createCompanionState();
  fresh.companions.totalPets = Math.floor(num(prev.companions?.totalPets, 0, 0, Number.MAX_SAFE_INTEGER));
  fresh.rareRoster = normalizeRareRoster(prev.rareRoster);
  fresh.encounter = { nextSpawnIn: 540, active: null, completedCount: 0, lastResult: null };
  fresh.unlockedTabs = ALL_TABS.filter(t => t === 'camp' || t === 'squad' || (prev.unlockedTabs || []).includes(t));
  fresh.runStartedAt = now;
  fresh.stats.maxTechsInRun = 0;
  fresh.stats.maxPhase = 1;
  fresh.stats.maxZoneThisRun = 0;
  fresh.stats.buildingLevels = 0;
  fresh.log = [];
  return fresh;
}

// 应用开局增益（余烬火种 / 先驱视野 / 文明残卷 等天赋）
export function applyStarterLoadout(state) {
  const t = state.meta?.talents || {};
  const ember = t.ember || 0;
  if (ember > 0) {
    state.buildings.greenhouse = Math.max(state.buildings.greenhouse, ember);
    state.buildings.well = Math.max(state.buildings.well, ember);
    state.buildings.scrapyard = Math.max(state.buildings.scrapyard, ember);
    state.resources.food += 120 * ember;
    state.resources.water += 100 * ember;
    state.resources.scrap += 60 * ember;
  }
  if (t.memory > 0 && Array.isArray(state.keptTechs) && state.keptTechs.length) {
    for (const id of state.keptTechs) if (!state.techs.includes(id)) state.techs.push(id);
  }
  state.stats.buildingLevels = Object.values(state.buildings).reduce((a, b) => a + (b || 0), 0);
}

export function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

export function pushLog(state, text, cls = '') {
  if (!state.log) state.log = [];
  state.log.push({ t: Math.floor(state.runStats?.playSec || 0), text, cls });
  if (state.log.length > LOG_MAX) state.log.splice(0, state.log.length - LOG_MAX);
}

// ===== 可复现随机数（mulberry32）=====
export function nextRandom(state) {
  let t = (state.rngState = ((state.rngState >>> 0) + 0x6D2B79F5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function randRange(state, min, max) {
  return min + (max - min) * nextRandom(state);
}

export function randInt(state, min, max) {
  return Math.floor(min + (max - min + 1) * nextRandom(state));
}

export function pickRandom(state, arr) {
  if (!arr || arr.length === 0) return undefined;
  return arr[Math.min(arr.length - 1, Math.floor(nextRandom(state) * arr.length))];
}

function num(v, fallback = 0, min = 0, max = Infinity) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function int(v, fallback = 0, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

// v6.1 事件载荷清洗：容错档中的 NaN / Infinity 不得进入奇遇视图。
function cleanEventData(v, depth = 0) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (depth > 5 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.slice(0, 20).map(x => cleanEventData(x, depth + 1));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanEventData(x, depth + 1)]));
}

// 规范化 / 迁移：补齐缺失字段、清理 NaN / Infinity / 负数，保证旧存档可读
export function normalizeState(raw, now = Date.now()) {
  const base = defaultState(now);
  if (!raw || typeof raw !== 'object') return base;
  const s = base;
  s.version = GAME_VERSION;
  s.createdAt = num(raw.createdAt, now, 0, now + 86400000 * 3650);
  s.lastTick = num(raw.lastTick, now, 0, now + 86400000 * 3650);
  s.savedAt = num(raw.savedAt, now, 0, now + 86400000 * 3650);
  s.rngState = (Number.isFinite(Number(raw.rngState)) ? (Number(raw.rngState) >>> 0) : base.rngState) || 1;

  const rr = raw.resources || {};
  for (const k of Object.keys(s.resources)) s.resources[k] = num(rr[k], base.resources[k], 0, 1e300);

  s.survivors = int(raw.survivors, BASE_SURVIVORS, 1, MAX_SURVIVORS);

  const rb = raw.buildings || {};
  for (const k of Object.keys(s.buildings)) s.buildings[k] = int(rb[k], 0, 0, 100000);

  // v3.3 老档缺少 wonders / campMode 时平滑补齐默认值（0 阶 / 标准）
  const rw = raw.wonders && typeof raw.wonders === 'object' ? raw.wonders : {};
  for (const id of WONDER_IDS) {
    const maxLv = WONDER_MAP[id]?.maxLv || 5;
    s.wonders[id] = int(rw[id], 0, 0, maxLv);
  }
  s.campMode = CAMP_MODE_IDS.includes(raw.campMode) ? raw.campMode : 'normal';

  // v4.3：按动态人口上限钳制（旧档正常 ≤10 人全部保留）
  const maxSurv = getMaxSurvivors(s);
  s.survivors = Math.max(1, Math.min(maxSurv, s.survivors));

  const rj = raw.jobs || {};
  let sum = 0;
  for (const j of JOBS) {
    s.jobs[j] = int(rj[j], 0, 0, s.survivors);
    sum += s.jobs[j];
  }
  // 若岗位总数超出人口，从技术员开始回收
  for (const j of ['technician', 'scavenger', 'water', 'farmer']) {
    while (sum > s.survivors && s.jobs[j] > 0) { s.jobs[j]--; sum--; }
  }
  // 全新存档（无任何岗位数据）时给默认分配
  if (raw.jobs === undefined) s.jobs = { farmer: 2, water: 1, scavenger: 1, technician: 0 };

  const techs = Array.isArray(raw.techs) ? raw.techs.filter(x => typeof x === 'string') : [];
  s.techs = [...new Set(techs)];

  const rc = raw.boostCd || {};
  for (const k of Object.keys(s.boostCd)) s.boostCd[k] = num(rc[k], 0, 0, 3600);

  s.buffs = Array.isArray(raw.buffs)
    ? raw.buffs.filter(b => b && typeof b.stat === 'string' && Number.isFinite(b.mult) && Number.isFinite(b.sec) && b.sec > 0)
      .slice(0, 20).map(b => ({ stat: b.stat, mult: num(b.mult, 1, 0, 100), sec: num(b.sec, 0, 0, 86400) }))
    : [];

  // v6.1 老档迁移：三类字段缺失时补完整默认，已有进度严格保留。
  s.companions = normalizeCompanions(raw.companions);
  s.rareRoster = normalizeRareRoster(raw.rareRoster);
  const re61 = raw.encounter && typeof raw.encounter === 'object' ? raw.encounter : {};
  s.encounter.nextSpawnIn = num(re61.nextSpawnIn, 540, 0, 720);
  s.encounter.completedCount = int(re61.completedCount, 0, 0, Number.MAX_SAFE_INTEGER);
  s.encounter.lastResult = re61.lastResult && typeof re61.lastResult === 'object' ? cleanEventData(re61.lastResult) : null;
  const ea = re61.active;
  if (ea && typeof ea === 'object' && ['caravan', 'wreck'].includes(ea.type) && Number.isFinite(Number(ea.remaining))) {
    const active = {
      id: typeof ea.id === 'string' ? ea.id.slice(0, 120) : 'enc_migrated',
      type: ea.type, remaining: num(ea.remaining, 0, 0, 60), duration: 60,
      used: !!ea.used, spawnedAt: num(ea.spawnedAt, 0, 0),
    };
    if (ea.type === 'caravan') {
      active.offers = Array.isArray(ea.offers) ? ea.offers.filter(o => o && typeof o.id === 'string').slice(0, 3).map(o => {
        const cost = {}, rewards = {};
        for (const [k, v] of Object.entries(o.cost || {})) if (k in s.resources && Number.isFinite(Number(v)) && Number(v) > 0) cost[k] = num(v, 0, 0, 1e12);
        for (const [k, v] of Object.entries(o.rewards || {})) {
          if (k === 'equipment' && v && typeof v === 'object') rewards[k] = { quality: int(v.quality, 2, 0, 4), tier: int(v.tier, 1, 1, 4) };
          else if (k in s.resources && Number.isFinite(Number(v)) && Number(v) >= 0) rewards[k] = num(v, 0, 0, 1e12);
        }
        return { id: o.id, title: String(o.title || '公路报价').slice(0, 80), desc: String(o.desc || '').slice(0, 160), cost, rewards, rewardKind: o.rewardKind === 'equipment' ? 'equipment' : 'resources' };
      }) : [];
    } else {
      const w = ea.wreckReward && typeof ea.wreckReward === 'object' ? ea.wreckReward : {};
      active.wreckReward = w.kind === 'equipment'
        ? { kind: 'equipment', quality: int(w.quality, 2, 0, 4), tier: int(w.tier, 1, 1, 4) }
        : { kind: 'resources', scrap: int(w.scrap, 10, 0, 1000), parts: int(w.parts, 1, 0, 250) };
    }
    s.encounter.active = active;
  }

  const re = raw.events || {};
  s.events.inbox = Array.isArray(re.inbox)
    ? re.inbox.filter(e => e && typeof e.eventId === 'string').slice(0, 5).map(e => ({ uid: int(e.uid, 1, 1), eventId: e.eventId, arrivedAt: num(e.arrivedAt, 0, 0) }))
    : [];
  s.events.timer = num(re.timer, 75, 0, 86400);
  s.events.seq = int(re.seq, 1, 1);
  s.events.history = Array.isArray(re.history) ? re.history.slice(-20) : [];

  const rs = raw.settings || {};
  s.settings.sound = rs.sound !== false;
  s.settings.buyAmount = ['x1', 'x10', 'max'].includes(rs.buyAmount) ? rs.buyAmount : 'x1';
  const ad = Array.isArray(rs.autoDismantle) && rs.autoDismantle.length === 5 ? rs.autoDismantle.map(Boolean) : base.settings.autoDismantle;
  ad[0] = true; ad[1] = true; // 白/绿默认且始终自动分解
  if (!s.techs.includes('auto_dismantle')) ad[2] = false;
  ad[3] = false; ad[4] = false; // 紫/金永远保留
  s.settings.autoDismantle = ad;
  s.settings.radioProtocol = ['safe', 'balanced', 'bold'].includes(rs.radioProtocol) ? rs.radioProtocol : 'balanced';
  s.settings.autoAdvance = rs.autoAdvance !== false;
  s.settings.autoBalance = rs.autoBalance !== false;

  const rsq = raw.squad && typeof raw.squad === 'object' ? raw.squad : {};
  const members = Array.isArray(rsq.members) ? rsq.members.filter(m => m && typeof m === 'object') : [];
  const validClasses = ['ranger', 'tank', 'scavenger', 'medic'];
  s.squad.members = members.slice(0, 4).map((m, i) => {
    const gear = m.gear && typeof m.gear === 'object' ? m.gear : {};
    const clean = { weapon: null, armor: null, trinket: null, chip: null };
    for (const k of Object.keys(clean)) clean[k] = sanitizeItem(gear[k]);
    return {
      id: typeof m.id === 'string' ? m.id : `m${i + 1}`,
      name: typeof m.name === 'string' ? m.name : MEMBER_NAMES[i % MEMBER_NAMES.length],
      cls: validClasses.includes(m.cls) ? m.cls : 'ranger',
      gear: clean,
    };
  });
  if (s.squad.members.length === 0) {
    s.squad.members = [{ id: 'm1', name: MEMBER_NAMES[0], cls: 'ranger', gear: { weapon: null, armor: null, trinket: null, chip: null } }];
  }
  s.squad.nextId = int(rsq.nextId, s.squad.members.length + 1, 1);

  s.inventory = Array.isArray(raw.inventory) ? raw.inventory.map(sanitizeItem).filter(Boolean).slice(0, INVENTORY_CAP) : [];
  s.itemSeq = int(raw.itemSeq, 1, 1);

  const rcb = raw.combat || {};
  s.combat = {
    mode: ['search', 'fight', 'rest'].includes(rcb.mode) ? rcb.mode : 'search',
    timer: num(rcb.timer, 3, 0, 3600),
    round: int(rcb.round, 0, 0),
    enemies: Array.isArray(rcb.enemies) ? rcb.enemies.filter(e => e && Number.isFinite(e.hp) && Number.isFinite(e.atk) && Number.isFinite(e.maxHp))
      .slice(0, 6).map(e => ({ name: String(e.name || '敌人'), icon: String(e.icon || '👾'), hp: num(e.hp, 0, 0), maxHp: num(e.maxHp, 1, 1), atk: num(e.atk, 0, 0), boss: !!e.boss })) : [],
    boss: !!rcb.boss,
    hp: rcb.hp && typeof rcb.hp === 'object' ? Object.fromEntries(Object.entries(rcb.hp).map(([k, v]) => [k, num(v, 0, 0, 1e12)])) : {},
    wipeStreak: int(rcb.wipeStreak, 0, 0, 99),
    lastLoot: rcb.lastLoot && typeof rcb.lastLoot === 'object' ? rcb.lastLoot : null,
    killsThisSession: int(rcb.killsThisSession, 0, 0),
  };

  const rp = raw.progress || {};
  s.progress.zone = int(rp.zone, 0, 0, 5);
  s.progress.floor = int(rp.floor, 1, 1, 10);
  const mf = Array.isArray(rp.maxFloorByZone) ? rp.maxFloorByZone : [];
  s.progress.maxFloorByZone = [0, 1, 2, 3, 4, 5].map(i => int(mf[i], i === 0 ? 1 : 0, 0, 10));
  s.progress.maxFloorByZone[0] = Math.max(1, s.progress.maxFloorByZone[0]);
  const bc = Array.isArray(rp.bossCleared) ? rp.bossCleared : [];
  s.progress.bossCleared = [0, 1, 2, 3, 4, 5].map(i => !!bc[i]);
  s.progress.zonesCleared = s.progress.bossCleared.filter(Boolean).length;
  // 保证区域解锁状态一致
  for (let z = 1; z < 6; z++) if (s.progress.bossCleared[z - 1]) s.progress.maxFloorByZone[z] = Math.max(1, s.progress.maxFloorByZone[z]);
  if (s.progress.maxFloorByZone[s.progress.zone] < 1) s.progress.zone = 0;
  s.progress.floor = Math.min(s.progress.floor, Math.max(1, s.progress.maxFloorByZone[s.progress.zone]));
  const rb2 = rp.blocked;
  s.progress.blocked = rb2 && typeof rb2 === 'object' && Number.isFinite(Number(rb2.zone)) && Number.isFinite(Number(rb2.floor)) && Number.isFinite(Number(rb2.power))
    ? { zone: int(rb2.zone, 0, 0, 5), floor: int(rb2.floor, 1, 1, 10), power: num(rb2.power, 0, 0, 1e12) }
    : null;
  let leadingCleared = 0;
  for (let z = 0; z < 6; z++) { if (s.progress.bossCleared[z]) leadingCleared++; else break; }
  s.progress.zonesCleared = leadingCleared;
  s.progress.unlockedZones = Math.min(6, leadingCleared + 1);

  const rsRun = raw.runStats || {};
  for (const k of Object.keys(s.runStats)) {
    if (k === 'startedAt') s.runStats[k] = num(rsRun[k], now, 0, now + 86400000 * 3650);
    else s.runStats[k] = num(rsRun[k], 0, 0, 1e300);
  }
  const rst = raw.stats || {};
  for (const k of Object.keys(s.stats)) {
    if (!(k in rst)) continue;
    if (k === 'maxPhase') s.stats[k] = int(rst[k], 1, 1, 4);
    else s.stats[k] = num(rst[k], s.stats[k], 0, 1e300);
  }
  const rm = raw.meta || {};
  s.meta.dustEarned = num(rm.dustEarned, 0, 0, 1e12);
  s.meta.talents = {};
  if (rm.talents && typeof rm.talents === 'object') {
    for (const id of META_TALENT_IDS) {
      const lv = int(rm.talents[id], 0, 0, 10);
      if (lv > 0) s.meta.talents[id] = lv;
    }
  }
  const ra = rm.achievements || {};
  s.meta.achievements = {};
  if (ra && typeof ra === 'object') for (const [k, v] of Object.entries(ra)) if (v) s.meta.achievements[k] = true;
  const rc2 = rm.codex || {};
  s.meta.codex = {
    zones: rc2.zones && typeof rc2.zones === 'object' ? { ...rc2.zones } : {},
    items: rc2.items && typeof rc2.items === 'object' ? { ...rc2.items } : {},
    bestQuality: int(rc2.bestQuality, 0, 0, 4),
  };
  s.meta.veteranGift = !!rm.veteranGift;
  s.meta.legacyKeyFound = !!rm.legacyKeyFound;
  s.meta.wondersBest = {};
  const rwb = rm.wondersBest && typeof rm.wondersBest === 'object' ? rm.wondersBest : {};
  for (const id of WONDER_IDS) s.meta.wondersBest[id] = int(rwb[id], 0, 0, WONDER_MAP[id]?.maxLv || 5);
  s.meta.wondersUnlocked = !!rm.wondersUnlocked;
  // v4.3：首次突破 T4/T5/T6 奖励领取标记（旧档缺省 false）
  const rfb = rm.frontierBonus && typeof rm.frontierBonus === 'object' ? rm.frontierBonus : {};
  s.meta.frontierBonus = { 4: !!rfb[4], 5: !!rfb[5], 6: !!rfb[6] };

  // v4.3：方舟核心强化与物资精炼转化（旧档补默认 0 / 关闭）
  const rcore = raw.arkCore && typeof raw.arkCore === 'object' ? raw.arkCore : {};
  s.arkCore = {
    economy: int(rcore.economy, 0, 0, 1e6),
    combat: int(rcore.combat, 0, 0, 1e6),
  };
  const rconv = raw.converter && typeof raw.converter === 'object' ? raw.converter : {};
  s.converter = {
    autoScrap: !!rconv.autoScrap,
    autoChips: !!rconv.autoChips,
  };

  s.prestigeCount = int(raw.prestigeCount, 0, 0, 1e6);
  s.runStartedAt = num(raw.runStartedAt, s.createdAt, 0, now + 86400000 * 3650);
  s.log = Array.isArray(raw.log) ? raw.log.filter(l => l && typeof l.text === 'string').slice(-LOG_MAX).map(l => ({ t: num(l.t, 0, 0), text: l.text.slice(0, 120), cls: typeof l.cls === 'string' ? l.cls : '' })) : [];
  if (Array.isArray(raw.keptTechs)) s.keptTechs = raw.keptTechs.filter(x => typeof x === 'string').slice(0, 3);

  // v3.1 渐进解锁页签：保留存档已解锁项，并按当前进度自动补齐（老存档兼容）
  const tabSet = new Set(['camp', 'squad']);
  if (Array.isArray(raw.unlockedTabs)) for (const t of raw.unlockedTabs) if (ALL_TABS.includes(t)) tabSet.add(t);
  for (const t of autoUnlockedTabs(s)) tabSet.add(t);
  s.unlockedTabs = ALL_TABS.filter(t => tabSet.has(t));

  // v3.1 引导目标：存档有则规范化；v3.0 老存档无 goals 字段则自动快进已完成历史目标
  const validGoalIds = new Set(GOALS.map(g => g.id));
  if (raw.goals && typeof raw.goals === 'object' && !Array.isArray(raw.goals)) {
    const current = int(raw.goals.current, 0, 0, GOALS.length);
    const done = {};
    if (raw.goals.done && typeof raw.goals.done === 'object') {
      for (const [k, v] of Object.entries(raw.goals.done)) if (v && validGoalIds.has(k)) done[k] = true;
    }
    s.goals = { current, done };
  } else {
    s.goals = advanceOldSaveGoals(s);
  }
  return s;
}

function sanitizeItem(it) {
  if (!it || typeof it !== 'object') return null;
  const slots = ['weapon', 'armor', 'trinket', 'chip'];
  if (!slots.includes(it.slot)) return null;
  const stats = {};
  const src = it.stats && typeof it.stats === 'object' ? it.stats : {};
  for (const k of ['atk', 'hp', 'crit', 'loot', 'campProd', 'offline', 'power']) stats[k] = num(src[k], 0, 0, 1e12);
  return {
    id: typeof it.id === 'string' ? it.id : 'it_x',
    slot: it.slot,
    quality: int(it.quality, 0, 0, 4),
    tier: int(it.tier, 1, 1, 6),
    enh: int(it.enh, 0, 0, 10),
    stats,
  };
}

// 旧世界先驱礼包（检测到旧版 wasteland_scavenger_v3 / v2 存档时发放一次）
export function grantVeteranGift(state) {
  if (state.meta.veteranGift) return false;
  state.meta.veteranGift = true;
  state.resources.food += 200;
  state.resources.water += 200;
  state.resources.scrap += 300;
  state.resources.chips += 20;
  state.resources.parts += 15;
  pushLog(state, '📻 检测到旧世界存档，发放「旧世界先驱礼包」：食物+200 净水+200 废料+300 芯片+20 零件+15', 'good');
  return true;
}
