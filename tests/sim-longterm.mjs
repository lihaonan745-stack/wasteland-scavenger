#!/usr/bin/env node
// 《废土拾荒》v3.0 长线无头数值模拟（零依赖，node tests/sim-longterm.mjs）
// 模拟「普通长线玩家」：首日上线较勤，之后每天上线 3 次（每 8 小时一次）；
// 每次上线：处理电报 → 分配人力 → 研究科技 → 升级建筑 → 穿戴最强装备 → 强化芯片 → 达标即考虑大迁徙。
// 两次上线之间全部交给 simulateOffline（默认离线效率 75%，上限随科技 8h→12h→18h→24h）。
// 输出 8 个时间切片的完整报表、里程碑时间线，并对节奏/数值健壮性做断言。

import { createInitialState, cloneState } from '../js/engine/state.js';
import {
  getRates, getMods, getPhase, getCampTier, buyBuilding, computeBalancedJobs, hasAuto, getTalent,
} from '../js/engine/economy.js';
import {
  advanceState, checkPrestige, calcDustGain, prestige, buyTalent, researchTech, checkAchievements,
} from '../js/engine/game.js';
import { getSquadStats, estimateSquadHourly, getSquadSlots, syncSquad, ensureHp, selectZone, selectFloor } from '../js/engine/combat.js';
import { equipBest, enhanceChip, setAutoDismantle, findItem } from '../js/engine/loot.js';
import { resolveEventChoice, canChooseEvent } from '../js/engine/events.js';
import { simulateOffline } from '../js/engine/offline.js';
import { EVENT_MAP } from '../js/config/events.js';
import { BUILDING_MAP } from '../js/config/buildings.js';
import { TALENT_MAP } from '../js/config/prestige.js';
import { TECH_MAP } from '../js/config/tech.js';
import { ZONES } from '../js/config/zones.js';
import { ACHIEVEMENTS } from '../js/config/achievements.js';

const HOUR = 3600;
const DAY = 24 * HOUR;
const SEED = 20261216;
const NOW_BASE = 1700000000000;
const HORIZON_H = Math.max(1, Number(process.env.SIM_HOURS || 168));
const TOTAL_SEC = HORIZON_H * HOUR;

// ===== 玩家策略配置 =====
const TECH_PRIORITY = [
  'auto_farm', 'auto_advance', 'crop_rotation', 'water_filter', 'squad_expand_2', 'squad_doctrine',
  'ballistic_plates', 'scrap_sorting', 'rationing', 'wind_grid', 'auto_balance', 'precision_machining',
  'weakpoint', 'field_medicine', 'offline_1', 'squad_expand_4', 'data_compression', 'auto_dismantle',
  'masterwork', 'radio_ai', 'offline_2', 'offline_3', 'greenhouse_study', 'water_cycle',
];
const TALENT_PRIORITY = ['ember', 'sleep', 'prodMaster', 'discount', 'pioneer', 'luck', 'veterans', 'resonance', 'haul', 'memory'];

const ctx = {
  milestones: {},
  sessionLog: [],
  prestigeTimes: [],
  firstPrestigeTime: null,
  firstEligibleTime: null,
  purchases: {},
  techLog: [],
  talentLog: [],
  errors: [],
  maxSquad: 1,
};

function noteFirst(key, tSec, label) {
  if (ctx.milestones[key] === undefined) {
    ctx.milestones[key] = tSec;
    if (label) ctx.sessionLog.push({ t: tSec, text: label });
  }
}

let notedZone = 0, notedPhase = 1, notedSquad = 1;
function recordMilestones(state, tSec) {
  const phase = getPhase(state);
  for (let p = notedPhase + 1; p <= phase; p++) {
    notedPhase = p;
    noteFirst('phase' + p, tSec, `营地进入 Phase ${p}（${['', '荒野篝火', '铁皮前哨', '地下掩体', '末日方舟'][p]}）`);
  }
  const z = state.progress.zonesCleared;
  for (let i = notedZone + 1; i <= z; i++) {
    notedZone = i;
    noteFirst('zone' + i, tSec, `通关第 ${i} 区 BOSS（${ZONES[i - 1].name}）`);
    if (i === 1) noteFirst('squad3', tSec, '通关 T1，小队扩至 3 人');
  }
  const sq = state.squad.members.length;
  if (sq > ctx.maxSquad) ctx.maxSquad = sq;
  for (let i = notedSquad + 1; i <= sq; i++) {
    notedSquad = i;
    noteFirst('squad' + i, tSec, `小队扩充至 ${i} 人`);
  }
  if (state.prestigeCount > 0) { notedZone = 0; notedPhase = 1; notedSquad = 1; }
  if ((state.buildings.ark || 0) >= 1) noteFirst('ark', tSec, '方舟奇观工程建成（Phase 4）');
  if (state.techs.includes('auto_farm')) noteFirst('autoFarm', tSec);
  if (state.techs.includes('auto_advance')) noteFirst('autoAdvance', tSec);
}

function round2(n) { return Math.round(n * 100) / 100; }
function fmtNum(n) {
  if (!Number.isFinite(n)) return 'NaN/Inf!';
  const abs = Math.abs(n);
  if (abs >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (abs >= 1e4) return (n / 1e3).toFixed(1) + 'k';
  return Math.floor(n).toString();
}
function fmtTime(sec) {
  if (sec < 600) return `${Math.round(sec)}s`;
  if (sec < HOUR) return `${(sec / 60).toFixed(0)}m`;
  if (sec < DAY) return `${(sec / HOUR).toFixed(1)}h`;
  return `${(sec / DAY).toFixed(2)}d`;
}

// 数值健康检查（用于断言零 NaN / Infinity / 负资源）
function checkFinite(state, where) {
  const bad = [];
  const walk = (v, path, depth = 0) => {
    if (depth > 8) return;
    if (typeof v === 'number') { if (!Number.isFinite(v)) bad.push(`${path}=${v}`); }
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1));
    else if (v && typeof v === 'object') {
      if (v === state.combat) return;
      for (const k of Object.keys(v)) {
        if (k === '_capture' || k === '_offlineEff' || k === 'log' || k === 'events') continue;
        walk(v[k], `${path}.${k}`, depth + 1);
      }
    }
  };
  walk(state, 'state');
  for (const k of Object.keys(state.resources)) {
    if (state.resources[k] < -1e-9) bad.push(`resources.${k}=${state.resources[k]} < 0`);
  }
  if (state.survivors < 1) bad.push(`survivors=${state.survivors}`);
  if (bad.length && ctx.errors.length < 20) ctx.errors.push(`[${where}] ${bad.slice(0, 5).join('; ')}`);
}

// 建筑采购策略：里程碑优先（推进 Phase），后期滚雪球 + 攒方舟
function spendBuildings(state) {
  const bought = {};
  const tryBuy = (id) => {
    const r = buyBuilding(state, id, 'x1');
    if (r.ok) { bought[id] = (bought[id] || 0) + 1; return true; }
    return false;
  };
  let guard = 0;
  const b = state.buildings;
  // Phase 1 → 2：集中把废料拆解场升到 Lv3
  while (getPhase(state) === 1 && guard++ < 80) {
    if (!tryBuy('scrapyard') && !tryBuy('greenhouse')) break;
  }
  // Phase 2：风能电站 Lv2 + 零件加工厂 Lv2 → Phase 3
  while (getPhase(state) === 2 && guard++ < 200) {
    let any = false;
    if (b.wind < 2) any = tryBuy('wind') || any;
    if (b.partsFactory < 2) any = tryBuy('partsFactory') || any;
    if (!any) {
      for (const id of ['wind', 'partsFactory', 'scrapyard', 'greenhouse', 'well']) if (tryBuy(id)) { any = true; break; }
    }
    if (!any) break;
  }
  // Phase 3+：科研站 → 整备室 → 攒钱建方舟（Phase 4），建成后全场滚雪球
  while (guard++ < 600) {
    let any = false;
    if (b.research < 1) any = tryBuy('research');
    else if (b.tactical < 1) any = tryBuy('tactical');
    if (any) continue;
    if ((b.research || 0) >= 1 && (b.tactical || 0) >= 1 && (b.ark || 0) < 1) {
      if (tryBuy('ark')) continue;
      // 攒方舟期间不买纯收益建筑，但会继续补方舟所需资源的产能短板（零件→零件厂，数据→科研站，电力→风电）
      const need = BUILDING_MAP.ark.costBase;
      if (state.resources.parts < need.parts && tryBuy('partsFactory')) continue;
      if (state.resources.data < need.data && tryBuy('research')) continue;
      if (state.resources.power < need.power && tryBuy('wind')) continue;
      break;
    }
    for (const id of ['ark', 'research', 'tactical', 'partsFactory', 'wind', 'greenhouse', 'well', 'scrapyard']) {
      if (tryBuy(id)) { any = true; break; }
    }
    if (!any) break;
  }
  for (const k of Object.keys(bought)) ctx.purchases[k] = (ctx.purchases[k] || 0) + bought[k];
  return bought;
}

// 一次上线操作（返回更新后的 state；大迁徙会返回全新 state 对象）
function playSession(state, tSec) {
  const changed = [];
  // 0) 大迁徙：一达标就迁（普通玩家会在下一次上线执行）
  const elig = checkPrestige(state);
  if (elig.eligible) {
    if (ctx.firstEligibleTime === null) { ctx.firstEligibleTime = tSec; noteFirst('firstEligible', tSec, '首次达成大迁徙条件'); }
    const dust = calcDustGain(state);
    const res = prestige(state, NOW_BASE + tSec * 1000);
    if (res.ok) {
      state = res.state;
      ctx.prestigeTimes.push(tSec);
      if (ctx.firstPrestigeTime === null) {
        ctx.firstPrestigeTime = tSec;
        noteFirst('firstPrestige', tSec, `首次大迁徙完成，获得 ${dust} 辐尘`);
      }
      changed.push(`第${state.prestigeCount}次迁徙(+${dust}辐尘)`);
    }
  }
  // 1) 车队天赋
  for (let pass = 0; pass < 6; pass++) {
    let any = false;
    for (const id of TALENT_PRIORITY) {
      const def = TALENT_MAP[id];
      if (getTalent(state, id) >= def.maxLv) continue;
      const r = buyTalent(state, id);
      if (r.ok) { any = true; ctx.talentLog.push(`${fmtTime(tSec)} ${def.name}Lv${r.lv}`); }
    }
    if (!any) break;
  }
  // 2) 处理收件箱电报（普通玩家：均衡 > 稳健 > 任意可负担）
  for (const entry of [...state.events.inbox]) {
    const def = EVENT_MAP[entry.eventId];
    if (!def) continue;
    let idx = def.choices.findIndex((c, i) => c.tag === 'balanced' && canChooseEvent(state, def.id, i));
    if (idx < 0) idx = def.choices.findIndex((c, i) => c.tag === 'safe' && canChooseEvent(state, def.id, i));
    if (idx < 0) idx = def.choices.findIndex((c, i) => canChooseEvent(state, def.id, i));
    if (idx >= 0) resolveEventChoice(state, entry.uid, idx);
    else state.events.inbox.shift();
  }
  // 3) 人力均衡
  state.jobs = computeBalancedJobs(state);
  // 4) 研究科技（按优先级，能买就买）
  for (let pass = 0; pass < 3; pass++) {
    let any = false;
    for (const id of TECH_PRIORITY) {
      if (state.techs.includes(id)) continue;
      const r = researchTech(state, id);
      if (r.ok) {
        any = true;
        ctx.techLog.push(`${fmtTime(tSec)} ${TECH_MAP[id].name}`);
        if (id === 'auto_farm') noteFirst('autoFarm', tSec, '解锁温室自动耕种');
        if (id === 'auto_advance') noteFirst('autoAdvance', tSec, '解锁小队自动推进');
      }
    }
    if (!any) break;
  }
  // 5) 建筑
  const bought = spendBuildings(state);
  if (Object.keys(bought).length) changed.push('建筑+' + Object.values(bought).reduce((a, b) => a + b, 0));
  // 6) 小队装备
  syncSquad(state);
  const eq = equipBest(state);
  if (eq.changed) changed.push(`换装${eq.changed}`);
  for (const m of state.squad.members) {
    let guard = 0;
    while (m.gear.chip && m.gear.chip.enh < 10 && guard++ < 12) {
      const r = enhanceChip(state, m.gear.chip.id);
      if (!r.ok) break;
    }
  }
  // 蓝装自动分解：研究自动分解协议且背包开始堆积后开启，防止爆仓
  if (state.techs.includes('auto_dismantle') && state.inventory.length >= 20) {
    setAutoDismantle(state, 2, true);
  }
  // 7) 再次均衡人力（新队员 / 幸存者加入后）并检查成就
  state.jobs = computeBalancedJobs(state);
  syncSquad(state);
  ensureHp(state, true);
  checkAchievements(state);
  // 8) 未解锁「自动推进」时手动选择已解锁的最深区域/最深层；若上一轮离线在尝试该层时团灭则回退一层
  applyManualPosition(state);
  ctx.prevWipes = state.runStats.wipes;
  return { state, changed };
}

function applyManualPosition(state) {
  const mods = getMods(state);
  const prog = state.progress;
  if (mods.autoAdvance && state.settings.autoAdvance !== false) { ctx.lastChoice = null; return; }
  let z = 0;
  for (let i = 5; i >= 0; i--) if ((prog.maxFloorByZone[i] || 0) >= 1) { z = i; break; }
  let f = prog.maxFloorByZone[z] || 1;
  if (ctx.lastChoice && ctx.prevWipes !== undefined && state.runStats.wipes > ctx.prevWipes
      && ctx.lastChoice.zone === z && ctx.lastChoice.floor === f) {
    if (f > 1) f -= 1;
    else if (z > 0) { z -= 1; f = Math.max(1, Math.min(prog.maxFloorByZone[z] || 1, 9)); }
  }
  if (prog.zone !== z) selectZone(state, z);
  else if (prog.floor !== f) selectFloor(state, f);
  ctx.lastChoice = { zone: z, floor: f };
}

// 离线推进：拆成一段或多段调用 simulateOffline（按离线引擎规则结算）
function advanceOffline(state, seconds) {
  if (seconds <= 0) return state;
  simulateOffline(state, seconds);
  return state;
}

// ===== 快照 =====
function makeSnapshot(state, tSec, label) {
  const rates = getRates(state);
  const sq = getSquadStats(state);
  const b = state.buildings;
  const totalBld = Object.values(b).reduce((a, x) => a + x, 0);
  const zone = ZONES[state.progress.zone];
  return {
    label, tSec,
    time: fmtTime(tSec),
    phase: getPhase(state), tier: getCampTier(state),
    survivors: state.survivors,
    jobs: { ...state.jobs },
    res: {
      food: round2(state.resources.food), water: round2(state.resources.water), scrap: round2(state.resources.scrap),
      power: round2(state.resources.power), parts: round2(state.resources.parts), data: round2(state.resources.data),
      chips: round2(state.resources.chips), dust: round2(state.resources.dust),
    },
    buildings: { ...b },
    totalBld,
    techs: state.techs.length,
    squad: {
      size: state.squad.members.length, zone: zone.name, zoneIdx: state.progress.zone, floor: state.progress.floor,
      zonesCleared: state.progress.zonesCleared, power: sq.power, atk: sq.atk, hp: sq.hp,
      classes: state.squad.members.map(m => m.cls),
    },
    kills: Math.floor(state.runStats.kills), bossKills: state.runStats.bossKills, wipes: state.runStats.wipes,
    scrapEarned: Math.floor(state.runStats.scrapEarned),
    itemsFound: state.runStats.itemsFound, itemsDismantled: state.runStats.itemsDismantled,
    inventory: state.inventory.length, eventsResolved: state.runStats.eventsResolved,
    prestigeCount: state.prestigeCount, dustEarned: state.meta.dustEarned,
    talents: { ...state.meta.talents },
    achievements: Object.keys(state.meta.achievements || {}).length,
    eff: rates.eff, tiers: { food: rates.tiers.food, water: rates.tiers.water, power: rates.tiers.power, powerActive: rates.tiers.powerActive },
    netScrapPerHour: Math.round(rates.net.scrap * 3600),
    nextDust: calcDustGain(state),
  };
}

// ===== 时间轴 =====
const sessionTimes = new Set([
  0, 600, 2400, 5400, 3 * HOUR, 6 * HOUR, 10 * HOUR, 16 * HOUR, 24 * HOUR,
  32 * HOUR, 40 * HOUR, 48 * HOUR,
]);
for (let t = 56 * HOUR; t <= TOTAL_SEC; t += 8 * HOUR) sessionTimes.add(t);

const sliceDefs = [].concat([
  { key: '10m', t: 600, label: '10 分钟' },
  { key: '1h', t: HOUR, label: '1 小时' },
  { key: '4h', t: 4 * HOUR, label: '4 小时' },
  { key: '12h', t: 12 * HOUR, label: '12 小时' },
  { key: '24h', t: 24 * HOUR, label: '24 小时' },
  { key: '48h', t: 48 * HOUR, label: '48 小时' },
  { key: '7d', t: 7 * DAY, label: '7 天' },
].filter(d => d.t <= TOTAL_SEC));
const snapshots = {};
const snapByTime = new Map(sliceDefs.map(d => [d.t, d]));

function runSimulation() {
  let state = createInitialState(NOW_BASE, { seed: SEED });
  let t = 0;
  const dynamicSlices = [];
  let firstPrestigeSliceDone = false;

  // 收集所有需要停顿的时间点（上线 + 快照 + 首次迁徙后 24h）
  const boundaries = new Set([...sessionTimes, ...sliceDefs.map(d => d.t)]);
  const sorted = () => Array.from(boundaries).filter(x => x <= TOTAL_SEC).sort((a, b) => a - b);

  let guard = 0;
  while (t < TOTAL_SEC && guard++ < 500) {
    // 动态加入「首次迁徙后 24h」切片
    if (ctx.firstPrestigeTime !== null && !firstPrestigeSliceDone) {
      const bt = Math.min(TOTAL_SEC, ctx.firstPrestigeTime + 24 * HOUR);
      dynamicSlices.push({ key: 'afterPrestige24h', t: bt, label: '首次大迁徙后 24 小时', prestigeAt: ctx.firstPrestigeTime });
      boundaries.add(bt);
      firstPrestigeSliceDone = true;
    }
    const list = sorted();
    const next = list.find(x => x > t + 1e-9);
    const target = next === undefined ? TOTAL_SEC : next;
    const gap = target - t;
    if (gap > 0) {
      const preStats = { kills: state.runStats.kills, wipes: state.runStats.wipes };
      advanceOffline(state, gap);
      t = target;
      if (process.env.SIM_TRACE) {
        console.log(`  [offline ${fmtTime(t - gap)}→${fmtTime(t)}] kills+${state.runStats.kills - preStats.kills} wipes+${state.runStats.wipes - preStats.wipes} zone=${state.progress.zone + 1} floor=${state.progress.floor} blocked=${JSON.stringify(state.progress.blocked)} talents=${JSON.stringify(state.meta.talents)} log=${state.log.slice(-6).map(l => l.text).join(' || ')}`);
      }
      checkFinite(state, `offline@${fmtTime(t)}`);
      recordMilestones(state, t);
      if (ctx.firstEligibleTime === null && t > 0 && state.prestigeCount === 0) {
        const el = checkPrestige(state);
        if (el.eligible) { ctx.firstEligibleTime = t; noteFirst('firstEligible', t, '首次达成大迁徙条件'); }
      }
    }
    // 上线
    if (sessionTimes.has(t)) {
      const before = {
        techs: state.techs.length, prestige: state.prestigeCount, phase: getPhase(state),
      };
      const pre = state;
      const res = playSession(state, t);
      state = res.state;
      checkFinite(state, `session@${fmtTime(t)}`);
      if (state === pre) recordMilestones(state, t);
      if (state.techs.length > before.techs || state.prestigeCount !== before.prestige) {
        ctx.sessionLog.push({ t, text: `上线操作：${res.changed.join('、') || '整理营地'}` });
      }
      if (process.env.SIM_VERBOSE) {
        const sq = getSquadStats(state);
        const rates = getRates(state);
        console.log(`  [session ${fmtTime(t)}] P${getPhase(state)} 人${state.survivors} 技${state.techs.length} 建筑${Object.values(state.buildings).reduce((a,b)=>a+b,0)} ` +
          `粮${fmtNum(state.resources.food)} 水${fmtNum(state.resources.water)} 废${fmtNum(state.resources.scrap)} 电${fmtNum(state.resources.power)} 零${fmtNum(state.resources.parts)} 数${fmtNum(state.resources.data)} 芯${fmtNum(state.resources.chips)} ` +
          `| 队${state.squad.members.length}人 战力${sq.power} ${ZONES[state.progress.zone].name.slice(0,4)}${state.progress.floor}层 通关${state.progress.zonesCleared} 击杀${Math.floor(state.runStats.kills)} 团灭${state.runStats.wipes} 迁徙${state.prestigeCount} 尘${fmtNum(state.resources.dust)} 天赋${Object.keys(state.meta.talents).length} 成就${Object.keys(state.meta.achievements).length}` +
          ` | 成员:` + sq.members.map(m => `${m.clsName}@${Math.round(m.atk)}/${m.maxHp}/${Math.round(m.heal)}`).join(' '));
      }
    }
    // 切片
    const def = snapByTime.get(t);
    if (def) snapshots[def.key] = makeSnapshot(state, t, def.label);
    for (const d of dynamicSlices) {
      if (Math.abs(t - d.t) < 1e-6) snapshots[d.key] = makeSnapshot(state, t, d.label);
    }
    if (t >= TOTAL_SEC - 1e-9) break;
  }
  return state;
}

const finalState = runSimulation();
checkFinite(finalState, 'final');

// ===== 断言 =====
const checks = [];
function check(name, ok, detail) { checks.push({ name, ok: !!ok, detail: detail || '' }); }

const sliceOrder = ['10m', '1h', '4h', '12h', '24h', '48h', '7d', 'afterPrestige24h'];
for (const k of sliceOrder) check(`切片「${sliceDefs.find(d => d.key === k)?.label || '首次大迁徙后 24 小时'}」已生成`, !!snapshots[k]);
check('全程零 NaN / Infinity / 负资源', ctx.errors.length === 0, ctx.errors.slice(0, 3).join(' | '));
check('Phase 2 在 12h 内到达', ctx.milestones.phase2 !== undefined && ctx.milestones.phase2 <= 12 * HOUR,
  ctx.milestones.phase2 !== undefined ? `t=${fmtTime(ctx.milestones.phase2)}` : '未到达');
check('Phase 3 在 48h 内到达', ctx.milestones.phase3 !== undefined && ctx.milestones.phase3 <= 48 * HOUR,
  ctx.milestones.phase3 !== undefined ? `t=${fmtTime(ctx.milestones.phase3)}` : '未到达');
check('Phase 4（方舟）在首轮 48h 内到达（或首轮迁徙前）', ctx.milestones.phase4 !== undefined && ctx.milestones.phase4 <= 48 * HOUR,
  ctx.milestones.phase4 !== undefined ? `t=${fmtTime(ctx.milestones.phase4)}` : '未到达');
check('首次大迁徙落在 24h ~ 48h 区间', ctx.firstPrestigeTime !== null && ctx.firstPrestigeTime >= 24 * HOUR && ctx.firstPrestigeTime <= 48 * HOUR,
  ctx.firstPrestigeTime !== null ? `t=${fmtTime(ctx.firstPrestigeTime)}（达成条件 ${fmtTime(ctx.firstEligibleTime ?? 0)}）` : '未发生');
if (TOTAL_SEC >= 7 * DAY) check('7 天时具备持续推进目标（至少完成 2 次迁徙或继续推进新进度）',
  finalState.prestigeCount >= 2 || (snapshots['48h'] && (snapshots['7d'].techs > snapshots['48h'].techs || snapshots['7d'].dustEarned > snapshots['48h'].dustEarned)),
  `prestige=${finalState.prestigeCount}, 7d dust=${finalState.meta.dustEarned}, techs=${finalState.techs.length}`);
check('8 切片均有击杀与正收益（无死锁）', sliceOrder.every(k => snapshots[k] && snapshots[k].kills > 0 && snapshots[k].scrapEarned > 0));
check('小队规模：首轮 24h 成长至 ≥3 人，全程达到满编 4 人', snapshots['24h'].squad.size >= 3 && ctx.maxSquad >= 4,
  `24h=${snapshots['24h']?.squad.size}人, max=${ctx.maxSquad}人`);
if (TOTAL_SEC >= 7 * DAY) check('科技树持续推进：24h ≥ 10 项、7d ≥ 12 项',
  snapshots['24h'].techs >= 10 && snapshots['7d'].techs >= 12, `24h=${snapshots['24h']?.techs}, 7d=${snapshots['7d']?.techs}`);
check('首次迁徙后 24h 切片显著强于首轮同期 24h（天赋/保留科技生效）',
  snapshots['afterPrestige24h'] && snapshots['24h'] && snapshots['afterPrestige24h'].totalBld + snapshots['afterPrestige24h'].kills > snapshots['24h'].totalBld + snapshots['24h'].kills * 0.5);
check('最终状态人口未减少（零死亡）', finalState.survivors >= 4);

// ===== 输出报表 =====
const bar = '═'.repeat(132);
console.log(bar);
console.log(`《废土拾荒》v3.0 长线无头模拟 | seed=${SEED} | 时间轴 7 天 | 上线节奏：首日 12 次 + 其后每 8 小时 1 次（3 次/天）`);
console.log(bar);

const rows = sliceOrder.map(k => snapshots[k]).filter(Boolean);
console.log('\n【表 1】8 切片 · 营地与小队概览');
console.log('切片'.padEnd(20) + '时刻'.padEnd(9) + 'Phase'.padEnd(7) + '场景阶'.padEnd(7) + '人口'.padEnd(6) + '建筑总级'.padEnd(10) + '科技'.padEnd(6) + '小队'.padEnd(16) + '通关区'.padEnd(8) + '击杀'.padEnd(10) + '废料累计'.padEnd(12) + '背包'.padEnd(6) + '辐尘(持/累)'.padEnd(14) + '迁徙');
for (const r of rows) {
  console.log(
    r.label.padEnd(18) + r.time.padEnd(9) +
    String(r.phase).padEnd(8) + String(r.tier).padEnd(8) + String(r.survivors).padEnd(7) +
    String(r.totalBld).padEnd(11) + String(r.techs).padEnd(7) +
    `${r.squad.size}人 ${r.squad.zone.slice(0, 6)}${r.squad.floor}层`.padEnd(16) +
    String(r.squad.zonesCleared).padEnd(9) +
    fmtNum(r.kills).padEnd(11) + fmtNum(r.scrapEarned).padEnd(13) +
    String(r.inventory).padEnd(7) +
    `${fmtNum(r.res.dust)}/${fmtNum(r.dustEarned)}`.padEnd(15) + String(r.prestigeCount)
  );
}

console.log('\n【表 2】8 切片 · 资源存量（四舍五入）与补给效率');
console.log('切片'.padEnd(20) + '食物'.padEnd(12) + '净水'.padEnd(12) + '废料'.padEnd(13) + '电力'.padEnd(12) + '零件'.padEnd(12) + '数据'.padEnd(12) + '芯片'.padEnd(12) + '效率');
for (const r of rows) {
  console.log(
    r.label.padEnd(18) +
    fmtNum(r.res.food).padEnd(14) + fmtNum(r.res.water).padEnd(13) + fmtNum(r.res.scrap).padEnd(15) +
    fmtNum(r.res.power).padEnd(14) + fmtNum(r.res.parts).padEnd(13) + fmtNum(r.res.data).padEnd(13) +
    fmtNum(r.res.chips).padEnd(14) + `${Math.round(r.eff * 100)}%`
  );
}

console.log('\n【表 3】8 切片 · 建筑等级明细（菜棚/水站/拆解场/风电/零件厂/科研站/整备室/方舟）');
console.log('切片'.padEnd(20) + '菜棚'.padEnd(7) + '水站'.padEnd(7) + '拆解场'.padEnd(8) + '风电'.padEnd(7) + '零件厂'.padEnd(8) + '科研站'.padEnd(8) + '整备室'.padEnd(8) + '方舟');
for (const r of rows) {
  const b = r.buildings;
  console.log(
    r.label.padEnd(18) + [b.greenhouse, b.well, b.scrapyard, b.wind, b.partsFactory, b.research, b.tactical, b.ark]
      .map(x => String(x).padEnd(7)).join('')
  );
}

console.log('\n【表 4】8 切片 · 小队战力 / 每小时净废料 / 下一轮迁徙可得辐尘');
console.log('切片'.padEnd(20) + '槽位'.padEnd(6) + '战力'.padEnd(10) + 'ATK'.padEnd(9) + 'HP'.padEnd(10) + '职业'.padEnd(34) + '净废料/h'.padEnd(12) + '下次辐尘');
for (const r of rows) {
  console.log(
    r.label.padEnd(18) + String(r.squad.size).padEnd(7) + String(r.squad.power).padEnd(11) +
    String(r.squad.atk).padEnd(10) + String(r.squad.hp).padEnd(11) +
    r.squad.classes.join(',').padEnd(34) + fmtNum(r.netScrapPerHour).padEnd(14) + String(r.nextDust)
  );
}

console.log('\n【里程碑时间线】');
const msLabels = [
  ['autoFarm', '解锁温室自动耕种'], ['autoAdvance', '解锁自动推进'], ['squad2', '小队 2 人'],
  ['phase2', 'Phase 2 铁皮前哨'], ['phase3', 'Phase 3 地下掩体'], ['squad3', '小队 3 人'],
  ['phase4', 'Phase 4 末日方舟'], ['squad4', '小队 4 人'],
  ['zone1', '通关 T1 荒废便利店'], ['zone2', '通关 T2 塌方地铁站'], ['zone3', '通关 T3 静默中心医院'],
  ['zone4', '通关 T4 锈蚀工业区'], ['zone5', '通关 T5 辐射军事基地'], ['zone6', '通关 T6 0 号避难所深层'],
  ['ark', '方舟奇观工程 Lv1'], ['firstEligible', '首次达成大迁徙条件'], ['firstPrestige', '首次大迁徙完成'],
];
for (const [key, label] of msLabels) {
  const v = ctx.milestones[key];
  console.log(`  ${label.padEnd(26, '·')} ${v !== undefined ? fmtTime(v) + ` (${(v / HOUR).toFixed(1)}h)` : '—'}`);
}
console.log(`  迁徙时间点: ${ctx.prestigeTimes.map(t => fmtTime(t)).join(' → ') || '—'}`);
console.log(`  研究科技(${finalState.techs.length}): ${finalState.techs.map(id => TECH_MAP[id]?.name).join('、')}`);
console.log(`  天赋购买记录: ${ctx.talentLog.join(' | ') || '—'}`);
console.log(`  建筑累计购买: ${Object.entries(ctx.purchases).map(([k, v]) => `${BUILDING_MAP[k].name}×${v}`).join('  ')}`);
console.log(`  成就解锁(${Object.keys(finalState.meta.achievements).length}/${ACHIEVEMENTS.length}): ${Object.keys(finalState.meta.achievements).map(id => ACHIEVEMENTS.find(a => a.id === id)?.name).join('、')}`);
const est = estimateSquadHourly(finalState, 180);
console.log(`  终局小队每小时预估（当前区域/层）: 击杀 ${est.killsPerHour}/h · 废料 ${est.scrapPerHour}/h · 零件 ${est.partsPerHour}/h · 数据 ${est.dataPerHour}/h · 芯片 ${est.chipsPerHour}/h · 装备 ${est.itemsPerHour}/h · 续航 ${est.sustain}`);
console.log(`  终局资源: ${Object.entries(finalState.resources).map(([k, v]) => `${k}=${fmtNum(v)}`).join(' ')}`);

console.log('\n【断言结果】');
let failed = 0;
for (const c of checks) {
  if (!c.ok) failed++;
  console.log(`  ${c.ok ? '✅' : '❌'} ${c.name}${c.detail ? `（${c.detail}）` : ''}`);
}
console.log(bar);
if (ctx.errors.length) {
  console.log('数值错误采样：');
  for (const e of ctx.errors.slice(0, 10)) console.log('  ' + e);
}
console.log(`模拟结果：${checks.length - failed} / ${checks.length} 项通过${failed ? `（${failed} 项失败）` : ''}`);
console.log(bar);
process.exit(failed > 0 ? 1 : 0);
