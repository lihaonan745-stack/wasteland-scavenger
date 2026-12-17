// 精准离线补产引擎：分段模拟营地生产 + 小队自动推图战利品 + 自动分解 + 收件箱电报
// simulateOffline(state, elapsedSec) 会直接把补产结果写入 state，并返回结构化「📡 离线战报」对象

import { ZONES } from '../config/zones.js';
import { getMods } from './economy.js';
import { itemName, QUALITIES } from '../config/gear.js';
import { tick } from './game.js';
import { withoutStageEvents } from './stage.js';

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
      combatEnd: { zone: ZONES[state.progress.zone].name, floor: state.progress.floor, mode: state.combat.mode },
    };
  }

  const prevCapture = state._capture;
  const prevOfflineEff = state._offlineEff;
  state._capture = { itemsKept: [], dismantled: 0, chipsFromDismantle: 0, partsFromDismantle: 0, eventsResolved: 0 };
  state._offlineEff = efficiency;

  let remaining = simulated;
  let guard = 0;
  // 离线模拟属于纯数值结算：不向在线舞台事件队列推送任何事件（零伪特效、零额外开销）
  withoutStageEvents(() => {
    while (remaining > 1e-9 && guard++ < 2_000_000) {
      const d = Math.min(step, remaining);
      tick(state, d);
      remaining -= d;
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
    combatEnd: {
      zone: ZONES[state.progress.zone].name,
      zoneIndex: state.progress.zone,
      floor: state.progress.floor,
      mode: state.combat.mode,
    },
  };
}
