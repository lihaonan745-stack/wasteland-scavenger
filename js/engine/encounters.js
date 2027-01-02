// v6.1 公路随机奇遇：流浪装甲商车 / 坠落侦察机残骸。
// 与主 RNG 隔离；在线 / 离线共享 tick，血月只暂停“刷新”，不打断已开始的奇遇。

import { getRates } from './economy.js';
import { getHordeView } from './horde.js';
import { generateItem, grantItem } from './loot.js';
import { pushLog } from './state.js';
import { CHIP_CONVERT_FOOD, CHIP_CONVERT_WATER, CHIP_CONVERT_YIELD, SCRAP_REFINE_COST, SCRAP_REFINE_YIELD } from './economy.js';

export const ENCOUNTER_FIRST_SPAWN = 540;
export const ENCOUNTER_SPAWN_MIN = 480;
export const ENCOUNTER_SPAWN_MAX = 720;
export const ENCOUNTER_DURATION = 60;
export const ENCOUNTER_CARAVAN_CHANCE = 0.60;
export const TIP_SECONDS_OF_SCRAP = 15;
export const TIP_SCRAP_MIN = 10;
export const TIP_SCRAP_MAX = 1000;
// 公平兑换锚点：口粮先按实时产能折算废料，再沿用现有 500 废料 → 20 零件比例；
// 芯片优惠为常规 2 → 3。所有报价均复用真实资源 / 装备体系。
export const CARAVAN_DATA_PER_WATER = 0.02;
export const CARAVAN_CHIP_YIELD = CHIP_CONVERT_YIELD + 1;

function n(v, fallback = 0, max = 1e300) {
  const x = Number(v);
  return Number.isFinite(x) ? Math.min(max, Math.max(0, x)) : fallback;
}
function int(v, fallback = 0) { return Math.floor(n(v, fallback)); }
function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function gameSeconds(state) { return n(state?.runStats?.playSec); }

export function createEncounterState() {
  return { nextSpawnIn: ENCOUNTER_FIRST_SPAWN, active: null, completedCount: 0, lastResult: null };
}

export function ensureEncounter(state) {
  if (!state.encounter || typeof state.encounter !== 'object') state.encounter = createEncounterState();
  const e = state.encounter;
  e.nextSpawnIn = n(e.nextSpawnIn, ENCOUNTER_FIRST_SPAWN, ENCOUNTER_SPAWN_MAX);
  e.completedCount = int(e.completedCount);
  if (e.active && (!['caravan', 'wreck'].includes(e.active.type) || !Number.isFinite(Number(e.active.remaining)))) e.active = null;
  if (e.active) {
    e.active.remaining = n(e.active.remaining, 0, ENCOUNTER_DURATION);
    e.active.duration = n(e.active.duration, ENCOUNTER_DURATION, ENCOUNTER_DURATION);
    e.active.used = !!e.active.used;
  }
  return e;
}

// 独立派生 RNG：只读取核心 rngState，不推进它；战报 / 旧测试的核心随机序列保持原样。
export function encounterRandom(state, purpose = 0) {
  const e = ensureEncounter(state);
  let t = ((Number(state.rngState) || 1) ^ Math.imul(e.completedCount + 1, 0x85ebca6b)
    ^ Math.imul(int(gameSeconds(state)) + 1, 0xc2b2ae35) ^ Math.imul(purpose + 1, 0x27d4eb2f)) >>> 0;
  t = (t + 0x6D2B79F5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function nextSpawnDelay(state) {
  return ENCOUNTER_SPAWN_MIN + Math.floor(encounterRandom(state, 91) * (ENCOUNTER_SPAWN_MAX - ENCOUNTER_SPAWN_MIN + 1));
}

function ratesOf(state) {
  const r = getRates(state);
  return {
    scrap: n(r.prod.scrap), food: n(r.prod.food), water: n(r.prod.water), data: n(r.prod.data),
  };
}

export function generateCaravanOffers(state) {
  const r = ratesOf(state);
  const phase = clamp(int(getRates(state).phase) || 1, 1, 4);
  const foodCost = Math.max(120, Math.ceil(r.food * 240));
  const waterCost = Math.max(180, Math.ceil(r.water * 300));
  const foodScrapEquivalent = foodCost * (r.scrap / Math.max(0.001, r.food));
  const foodReward = phase >= 2
    ? { parts: Math.max(1, Math.floor(foodScrapEquivalent * SCRAP_REFINE_YIELD / SCRAP_REFINE_COST)) }
    : {
      scrap: Math.max(60, Math.ceil(foodScrapEquivalent)),
      food: Math.ceil(foodCost * 0.10), water: Math.ceil(foodCost * 0.10),
    };
  const waterReward = phase >= 3
    ? { data: Math.max(1, Math.floor(waterCost * CARAVAN_DATA_PER_WATER)) }
    : { equipment: { quality: phase >= 2 ? 3 : 2, tier: Math.min(4, phase) } };
  const offers = [
    {
      id: 'caravan_food', title: phase >= 2 ? '口粮换零件' : '口粮换废料',
      desc: phase >= 2 ? '把富余口粮换成前哨急需的零件' : '废料换补给，附赠少量口粮与净水',
      cost: { food: foodCost }, rewards: foodReward, rewardKind: 'resources',
    },
    {
      id: 'caravan_water', title: phase >= 3 ? '净水换数据' : '净水换精良装备',
      desc: phase >= 3 ? '旧世净水工艺换回可解析的科研数据' : '密封装备箱，至少精良品质',
      cost: { water: waterCost }, rewards: waterReward, rewardKind: waterReward.equipment ? 'equipment' : 'resources',
    },
  ];
  if (phase >= 2) {
    offers.push({
      id: 'caravan_chips', title: '补给换芯片 · 限时特惠', desc: `常规 ${CHIP_CONVERT_YIELD} 枚，本趟 ${CARAVAN_CHIP_YIELD} 枚`,
      cost: { food: CHIP_CONVERT_FOOD, water: CHIP_CONVERT_WATER },
      rewards: { chips: CARAVAN_CHIP_YIELD }, rewardKind: 'resources',
    });
  }
  return offers;
}

function generateWreckReward(state) {
  const r = ratesOf(state);
  const roll = encounterRandom(state, 37);
  if (roll < 0.55) {
    return {
      kind: 'resources',
      scrap: clamp(Math.floor(r.scrap * TIP_SECONDS_OF_SCRAP), TIP_SCRAP_MIN, 1000),
      parts: clamp(Math.floor(r.scrap * 4), 1, 250),
    };
  }
  const phase = clamp(int(getRates(state).phase) || 1, 1, 4);
  return { kind: 'equipment', quality: roll < 0.78 ? 2 : 3, tier: Math.min(4, phase) };
}

export function spawnEncounter(state, forcedType = null) {
  const e = ensureEncounter(state);
  if (e.active) return { ok: false, reason: '已有奇遇停留中', active: e.active };
  const type = ['caravan', 'wreck'].includes(forcedType)
    ? forcedType : (encounterRandom(state, 17) < ENCOUNTER_CARAVAN_CHANCE ? 'caravan' : 'wreck');
  const active = {
    id: `enc_${int(gameSeconds(state))}_${e.completedCount + 1}`,
    type, remaining: ENCOUNTER_DURATION, duration: ENCOUNTER_DURATION,
    used: false, spawnedAt: gameSeconds(state),
  };
  if (type === 'caravan') active.offers = generateCaravanOffers(state);
  else active.wreckReward = generateWreckReward(state);
  e.active = active;
  return { ok: true, active };
}

export function spawnEncounterForTest(state, type) {
  if (!['caravan', 'wreck'].includes(type)) return { ok: false, reason: 'type 必须为 caravan 或 wreck' };
  return spawnEncounter(state, type);
}

function finishEncounter(state, active, lastResult) {
  const e = ensureEncounter(state);
  e.active = null;
  e.completedCount += 1;
  e.nextSpawnIn = nextSpawnDelay(state);
  e.lastResult = { ...lastResult, at: gameSeconds(state) };
  return e.lastResult;
}

export function buyCaravanOffer(state, offerId) {
  const e = ensureEncounter(state);
  const active = e.active;
  if (!active || active.type !== 'caravan') return { ok: false, reason: '当前没有流浪装甲商车' };
  if (active.used) return { ok: false, reason: '本趟交易已完成' };
  const offer = (active.offers || []).find(o => o.id === offerId);
  if (!offer) return { ok: false, reason: '无效报价' };
  for (const [key, cost] of Object.entries(offer.cost || {})) {
    if (!(cost > 0) || !Number.isFinite(cost)) return { ok: false, reason: 'Invalid offer cost' };
    if ((state.resources[key] || 0) + 1e-9 < cost) return { ok: false, reason: `${key} 不足` };
  }
  // 先锁单再发奖，任何异常都不会重复领取。
  active.used = true;
  for (const [key, cost] of Object.entries(offer.cost)) state.resources[key] = Math.max(0, state.resources[key] - cost);
  const rewards = {};
  for (const [key, amount] of Object.entries(offer.rewards || {})) {
    if (key === 'equipment' || !(amount > 0) || !Number.isFinite(amount)) continue;
    state.resources[key] += amount;
    const earned = `${key}Earned`;
    if (earned in state.runStats) state.runStats[earned] += amount;
    if (key === 'scrap') state.stats.lifetimeScrap += amount;
    rewards[key] = amount;
  }
  let item = null;
  if (offer.rewards?.equipment) {
    const spec = offer.rewards.equipment;
    item = generateItem(state, { quality: spec.quality, tier: spec.tier });
    const granted = grantItem(state, item);
    item = { ...item, kept: !!granted.kept, dismantled: !!granted.dismantled };
  }
  const result = finishEncounter(state, active, { kind: 'trade', offerId, title: offer.title, cost: { ...offer.cost }, rewards, item });
  pushLog(state, `🚚 公路商车交易：${offer.title}`, 'good');
  return { ok: true, offerId, cost: { ...offer.cost }, rewards, item, result };
}

export function salvageWreck(state) {
  const e = ensureEncounter(state);
  const active = e.active;
  if (!active || active.type !== 'wreck') return { ok: false, reason: '当前没有侦察机残骸' };
  if (active.used) return { ok: false, reason: '残骸已拆解' };
  active.used = true;
  const preview = active.wreckReward || { kind: 'resources', scrap: TIP_SCRAP_MIN, parts: 1 };
  const rewards = {};
  let item = null;
  if (preview.kind === 'equipment') {
    item = generateItem(state, { quality: preview.quality, tier: preview.tier });
    const granted = grantItem(state, item);
    item = { ...item, kept: !!granted.kept, dismantled: !!granted.dismantled };
  } else {
    for (const key of ['scrap', 'parts']) {
      const amount = clamp(int(preview[key]), 0, key === 'scrap' ? 1000 : 250);
      if (!amount) continue;
      state.resources[key] += amount;
      const earned = `${key}Earned`;
      if (earned in state.runStats) state.runStats[earned] += amount;
      if (key === 'scrap') state.stats.lifetimeScrap += amount;
      rewards[key] = amount;
    }
  }
  const result = finishEncounter(state, active, { kind: 'salvage', rewards, item });
  pushLog(state, '🛩️ 坠落侦察机残骸拆解完成', 'good');
  return { ok: true, rewards, item, result };
}

function expireEncounter(state, active) {
  const amount = clamp(Math.floor(ratesOf(state).scrap * TIP_SECONDS_OF_SCRAP), TIP_SCRAP_MIN, TIP_SCRAP_MAX);
  state.resources.scrap += amount;
  state.runStats.scrapEarned += amount;
  state.stats.lifetimeScrap += amount;
  active.used = true;
  return finishEncounter(state, active, { kind: 'tip', amount, text: `过路小费：废料 +${amount}` });
}

export function tickEncounters(state, dt) {
  if (!state || !(dt > 0) || !Number.isFinite(dt)) return null;
  const e = ensureEncounter(state);
  if (e.active) {
    e.active.remaining = Math.max(0, n(e.active.remaining) - dt);
    if (e.active.remaining <= 1e-9) return expireEncounter(state, e.active);
    return null;
  }
  // 血月期间冻结倒计时；已有奇遇则上面分支继续平稳结束。
  if (getHordeView(state)?.active) return null;
  e.nextSpawnIn = Math.max(0, n(e.nextSpawnIn) - dt);
  if (e.nextSpawnIn <= 1e-9) return spawnEncounter(state);
  return null;
}

export function getEncounterView(state) {
  const e = ensureEncounter(state);
  const active = e.active ? {
    ...e.active,
    offers: (e.active.offers || []).map(o => ({
      ...o, cost: { ...o.cost }, rewards: { ...o.rewards },
      affordable: Object.entries(o.cost || {}).every(([k, v]) => (state.resources[k] || 0) + 1e-9 >= v),
    })),
  } : null;
  return { ...e, active };
}

export function resetEncounterForRun(state) {
  state.encounter = createEncounterState();
  return state.encounter;
}
