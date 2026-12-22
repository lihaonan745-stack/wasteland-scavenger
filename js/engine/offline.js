// 精准离线补产引擎：分段模拟营地生产 + 小队自动推图战利品 + 自动分解 + 收件箱电报
// simulateOffline(state, elapsedSec) 会直接把补产结果写入 state，并返回结构化「📡 离线战报」对象

import { ZONES } from '../config/zones.js';
import { getMods } from './economy.js';
import { itemName, QUALITIES } from '../config/gear.js';
import { tick } from './game.js';
import { ensureHp, stepCombat } from './combat.js';
import { withoutStageEvents } from './stage.js';
import { pushLog } from './state.js';

export function formatDuration(sec) {
  sec = Math.max(0, Math.floor(sec));
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60), s = sec % 60;
    return s > 0 ? `${m} 分 ${s} 秒` : `${m} 分钟`;
  }
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

function snapshot(state) {
  return {
    resources: { ...state.resources },
    survivors: state.survivors,
    zone: state.progress.zone,
    floor: state.progress.floor,
    zonesCleared: state.progress.zonesCleared,
    unlockedZones: state.progress.unlockedZones,
    techs: state.techs.length,
    kills: state.runStats.kills,
    bossKills: state.runStats.bossKills,
    wipes: state.runStats.wipes,
    itemsFound: state.runStats.itemsFound,
    itemsDismantled: state.runStats.itemsDismantled,
    eventsResolved: state.runStats.eventsResolved,
    inventoryCount: state.inventory.length,
  };
}

// v4.3 离线自动退层：在克隆状态上探测某层能否稳定推进（90s 内至少 1 胜且 0 团灭）
// 仅用于离线模拟内部决策，不触碰真实状态的进度/随机数/日志
function probeFloorStable(state, zoneIdx, floor) {
  let sim;
  try { sim = JSON.parse(JSON.stringify(state)); } catch (e) { return false; }
  delete sim._capture;
  delete sim._offlineEff;
  sim.log = [];
  sim.progress.zone = zoneIdx;
  sim.progress.floor = floor;
  sim.progress.blocked = null;
  sim.combat.mode = 'search';
  sim.combat.timer = 0;
  sim.combat.enemies = [];
  sim.combat.boss = false;
  sim.combat.round = 0;
  sim.combat.wipeStreak = 0;
  ensureHp(sim, true);
  const w0 = sim.runStats.wipes || 0;
  const k0 = sim.runStats.kills || 0;
  withoutStageEvents(() => {
    for (let i = 0; i < 90; i++) stepCombat(sim, 1);
  });
  return (sim.runStats.kills || 0) > k0 && (sim.runStats.wipes || 0) === w0;
}

// 从当前挂机位置逐层向下寻找能稳过的最高层（最低 T1-1）；不修改 maxFloorByZone / unlockedZones
function findOfflineSafeFloor(state) {
  const prog = state.progress;
  const curZone = Math.max(0, Math.min(ZONES.length - 1, Math.floor(Number(prog.zone) || 0)));
  const curFloor = Math.max(1, Math.min(10, Math.floor(Number(prog.floor) || 1)));
  for (let f = curFloor - 1; f >= 1; f--) {
    if (probeFloorStable(state, curZone, f)) return { zone: curZone, floor: f };
  }
  for (let z = curZone - 1; z >= 0; z--) {
    const top = Math.max(1, Math.min(10, Math.floor(Number(prog.maxFloorByZone[z]) || 1)));
    for (let f = top; f >= 1; f--) {
      if (probeFloorStable(state, z, f)) return { zone: z, floor: f };
    }
  }
  return { zone: 0, floor: 1 };
}

// 离线补产：返回战报（并原地更新 state）
export function simulateOffline(state, elapsedSec, opts = {}) {
  const mods = getMods(state);
  const capSec = opts.capSec !== undefined ? opts.capSec : mods.offlineCapHours * 3600;
  let requested = Number(elapsedSec);
  if (!Number.isFinite(requested) || requested < 0) requested = 0;
  const capped = requested > capSec + 1e-6;
  const simulated = Math.min(requested, capSec);
  const efficiency = opts.efficiency !== undefined ? opts.efficiency : mods.offlineEff;
  const step = Math.max(0.05, opts.step || 1);

  const before = snapshot(state);

  if (simulated <= 0) {
    return {
      requestedSec: requested, simulatedSec: 0, capped, capSec, efficiency, elapsedText: '0 秒',
      before, after: snapshot(state), delta: {},
      kills: 0, bossKills: 0, wipes: 0, itemsFound: 0, itemsDismantled: 0,
      itemsKept: [], dismantleYield: { chips: 0, parts: 0 },
      eventsResolved: 0, eventsPending: state.events.inbox.length, survivorsGained: 0,
      zonesUnlocked: [], zoneNamesUnlocked: [],
      retreatedTo: null,
      combatEnd: { zone: ZONES[state.progress.zone].name, floor: state.progress.floor, mode: state.combat.mode },
    };
  }

  const prevCapture = state._capture;
  const prevOfflineEff = state._offlineEff;
  state._capture = { itemsKept: [], dismantled: 0, chipsFromDismantle: 0, partsFromDismantle: 0, eventsResolved: 0 };
  state._offlineEff = efficiency;

  const startZone = state.progress.zone;
  const startFloor = state.progress.floor;
  let offWipeStreak = 0;
  let wipesSinceRetreat = 0;
  let lastWipes = state.runStats.wipes || 0;
  let lastKills = state.runStats.kills || 0;
  let retreatAttempts = 0;
  let retreatedTo = null;
  let remaining = simulated;
  let guard = 0;
  // 离线模拟属于纯数值结算：不向在线舞台事件队列推送任何事件（零伪特效、零额外开销）
  withoutStageEvents(() => {
    while (remaining > 1e-9 && guard++ < 2_000_000) {
      const d = Math.min(step, remaining);
      const progBefore = state.progress.zone * 100 + state.progress.floor;
      tick(state, d);
      remaining -= d;
      // v4.3 离线自动退层：连续团灭（2 次）或累计团灭（4 次）说明当前挂机层明显打不过，
      // 自动退守到能稳过的较低层继续挂机；只改本轮 zone/floor，不动 maxFloorByZone/unlockedZones
      const progAfter = state.progress.zone * 100 + state.progress.floor;
      const wipesNow = state.runStats.wipes || 0;
      const killsNow = state.runStats.kills || 0;
      if (progAfter !== progBefore) {
        // 游戏自身的自动推进回退/进阶已在本 tick 调整位置，不重复干预
        offWipeStreak = 0;
        wipesSinceRetreat = 0;
      } else {
        if (killsNow > lastKills) offWipeStreak = 0;
        const newWipes = wipesNow - lastWipes;
        if (newWipes > 0) {
          offWipeStreak += newWipes;
          wipesSinceRetreat += newWipes;
          if ((offWipeStreak >= 2 || wipesSinceRetreat >= 4) && retreatAttempts < 8) {
            const fromZone = state.progress.zone;
            const fromFloor = state.progress.floor;
            const safe = findOfflineSafeFloor(state);
            if (safe.zone !== fromZone || safe.floor !== fromFloor) {
              // 仅调整本轮挂机位置：保留 blocked 防再送、保留 maxFloorByZone/unlockedZones 与当前休整节奏
              state.progress.zone = safe.zone;
              state.progress.floor = safe.floor;
              retreatAttempts++;
              retreatedTo = {
                zone: safe.zone, zoneName: ZONES[safe.zone].name, floor: safe.floor, tier: safe.zone + 1,
                fromZone, fromFloor,
              };
              pushLog(state, `🧭 离线自动退守至 T${safe.zone + 1}-${safe.floor} 层（${ZONES[safe.zone].name}）：当前战力不足以稳定推进，醒来后可手动选择更高层`, 'warn');
            }
            offWipeStreak = 0;
            wipesSinceRetreat = 0;
          }
        }
      }
      lastWipes = wipesNow;
      lastKills = killsNow;
    }
  });

  const capture = state._capture;
  state._capture = prevCapture;
  if (prevOfflineEff === undefined) delete state._offlineEff;
  else state._offlineEff = prevOfflineEff;

  const after = snapshot(state);
  const delta = {};
  for (const k of Object.keys(after.resources)) {
    const d = after.resources[k] - before.resources[k];
    delta[k] = Math.abs(d) < 1e-9 ? 0 : +d.toFixed(2);
  }
  // 仅保留离线和结束时仍真实留在背包中的稀有装备（背包满时被替换淘汰的旧装不再列入战报）
  const invIds = new Set(state.inventory.map(it => it.id));
  const keptFinal = (capture.itemsKept || []).filter(it => invIds.has(it.id));
  const itemsKept = keptFinal.map(it => ({
    id: it.id, name: itemName(it), slot: it.slot, quality: it.quality, qualityName: QUALITIES[it.quality].name,
    tier: it.tier, enh: it.enh, stats: { ...it.stats }, color: QUALITIES[it.quality].color,
  }));
  const zoneNamesUnlocked = [];
  for (let z = before.unlockedZones; z < after.unlockedZones; z++) zoneNamesUnlocked.push(ZONES[z].name);
  // 兼容：即便 unlockedZones 未变，也检查本次新通关区域
  if (zoneNamesUnlocked.length === 0 && after.zonesCleared > before.zonesCleared) {
    for (let z = before.zonesCleared; z < after.zonesCleared; z++) zoneNamesUnlocked.push(ZONES[z].name + '（通关）');
  }

  return {
    requestedSec: requested,
    simulatedSec: simulated,
    capped,
    capSec,
    efficiency,
    elapsedText: formatDuration(simulated),
    before,
    after,
    delta,
    kills: after.kills - before.kills,
    bossKills: after.bossKills - before.bossKills,
    wipes: after.wipes - before.wipes,
    itemsFound: after.itemsFound - before.itemsFound,
    itemsDismantled: after.itemsDismantled - before.itemsDismantled,
    itemsKept,
    dismantleYield: {
      chips: capture.chipsFromDismantle || 0,
      parts: capture.partsFromDismantle || 0,
    },
    eventsResolved: Math.max(after.eventsResolved - before.eventsResolved, capture.eventsResolved || 0),
    eventsPending: state.events.inbox.length,
    survivorsGained: after.survivors - before.survivors,
    zonesUnlocked: zoneNamesUnlocked,
    zoneNamesUnlocked,
    retreatedTo: retreatedTo ? { ...retreatedTo, fromZone: startZone, fromFloor: startFloor, retreats: retreatAttempts } : null,
    combatEnd: {
      zone: ZONES[state.progress.zone].name,
      zoneIndex: state.progress.zone,
      floor: state.progress.floor,
      mode: state.combat.mode,
    },
  };
}
