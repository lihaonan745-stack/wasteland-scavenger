// 装备掉落、自动分解、一键穿戴最强、芯片强化
// 纯逻辑零 DOM；随机数全部来自 state.rngState，保证离线模拟可复现

import {
  QUALITIES, SLOTS, SLOT_META, CLASSES, ENHANCE_MAX,
  luckShift, getItemStats, itemScore, chipEnhanceCost, dismantleYield, itemName,
} from '../config/gear.js';
import { ZONES } from '../config/zones.js';
import { nextRandom, pushLog, INVENTORY_CAP, cloneState } from './state.js';
import { getMods, addResource } from './economy.js';

const r3 = (v) => Math.round(v * 1000) / 1000;

export function weightedPick(state, weights) {
  let total = 0;
  for (const w of weights) total += Math.max(0, w);
  if (total <= 0) return 0;
  let roll = nextRandom(state) * total;
  for (let i = 0; i < weights.length; i++) {
    roll -= Math.max(0, weights[i]);
    if (roll < 0) return i;
  }
  return weights.length - 1;
}

// 生成一件装备（默认按当前区域品质权重）
export function generateItem(state, opts = {}) {
  const mods = opts.mods || getMods(state);
  const tier = Math.min(6, Math.max(1, opts.tier || (state.progress.zone + 1)));
  const slot = opts.slot || SLOTS[Math.min(SLOTS.length - 1, Math.floor(nextRandom(state) * SLOTS.length))];
  let quality = opts.quality;
  if (quality === undefined) {
    const zone = ZONES[tier - 1];
    const weights = luckShift(zone.qualityWeights, mods.lootLuck + (opts.luckBonus || 0));
    if (opts.boss) {
      weights[2] *= 1.3; weights[3] *= 1.8; weights[4] *= 2.0;
    }
    quality = weightedPick(state, weights);
  }
  quality = Math.max(0, Math.min(4, Math.floor(quality)));

  const tierFactor = 1 + 0.45 * (tier - 1);
  const scale = tierFactor * QUALITIES[quality].mult;
  const rv = () => 0.85 + nextRandom(state) * 0.3;
  const stats = { atk: 0, hp: 0, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 };

  if (slot === 'weapon') {
    stats.atk = Math.round(4.5 * scale * rv());
    if (quality >= 1) stats.crit = r3(0.01 * scale * rv());
  } else if (slot === 'armor') {
    stats.hp = Math.round(20 * scale * rv());
  } else if (slot === 'trinket') {
    stats.crit = r3(0.014 * scale * rv());
    stats.loot = r3(0.03 * scale * rv());
  } else if (slot === 'chip') {
    stats.atk = Math.round(1.6 * scale * rv());
    stats.hp = Math.round(6.5 * scale * rv());
    stats.campProd = r3((0.03 + 0.02 * quality) * rv());
    if (quality >= 1) {
      if (nextRandom(state) < 0.5) stats.offline = r3((0.008 + 0.008 * quality) * rv());
      else stats.power = r3((0.02 + 0.015 * quality) * rv());
    }
  }

  // 非芯片装备的概率性「反哺营地」词条
  if (slot !== 'chip') {
    const chance = [0.2, 0.35, 0.55, 0.75, 0.9][quality];
    if (nextRandom(state) < chance) {
      const roll = nextRandom(state);
      if (roll < 0.45) stats.campProd = r3((0.02 + 0.015 * quality) * rv());
      else if (roll < 0.75) stats.offline = r3((0.008 + 0.007 * quality) * rv());
      else stats.power = r3((0.015 + 0.012 * quality) * rv());
    }
  }

  return {
    id: `it_${state.itemSeq++}`,
    slot, quality, tier, enh: 0, stats,
  };
}

function capture(state) {
  return state._capture || null;
}

// 直接分解（不经过背包）
export function dismantleToResources(state, item, mods = getMods(state)) {
  const y = dismantleYield(item, mods.dismantleYieldMult);
  if (y.chips > 0) addResource(state, 'chips', y.chips);
  if (y.parts > 0) addResource(state, 'parts', y.parts);
  state.runStats.itemsDismantled += 1;
  state.stats.totalDismantled += 1;
  const cap = capture(state);
  if (cap) {
    cap.dismantled = (cap.dismantled || 0) + 1;
    cap.chipsFromDismantle = (cap.chipsFromDismantle || 0) + y.chips;
    cap.partsFromDismantle = (cap.partsFromDismantle || 0) + y.parts;
  }
  return y;
}

// 发放一件装备：按设置自动分解（白/绿默认，蓝需科技）或放入背包；紫/金永远保留
export function grantItem(state, item, opts = {}) {
  const mods = opts.mods || getMods(state);
  const q = item.quality;

  // 图鉴
  const codex = state.meta.codex;
  codex.items[`${item.slot}_${q}`] = true;
  if (q > (codex.bestQuality || 0)) codex.bestQuality = q;
  state.runStats.itemsFound += 1;

  let auto = !!state.settings.autoDismantle[q];
  if (q === 2) auto = auto && mods.autoDismantle;
  if (q >= 3) auto = false;

  if (auto) {
    const y = dismantleToResources(state, item, mods);
    return { kept: false, dismantled: true, yield: y };
  }

  // 背包已满：与背包中最差的一件比较，保留更好的一件，另一件自动分解
  if (state.inventory.length >= INVENTORY_CAP) {
    let worstIdx = 0, worstScore = Infinity;
    for (let i = 0; i < state.inventory.length; i++) {
      const it = state.inventory[i];
      const sc = it.quality * 100 + it.tier * 10 + it.enh + (it.quality === 4 ? 50 : 0);
      if (sc < worstScore) { worstScore = sc; worstIdx = i; }
    }
    const newScore = q * 100 + item.tier * 10 + item.enh + (q === 4 ? 50 : 0);
    if (newScore <= worstScore) {
      const y = dismantleToResources(state, item, mods);
      return { kept: false, dismantled: true, yield: y, overflow: true };
    }
    const removed = state.inventory.splice(worstIdx, 1)[0];
    const cap = capture(state);
    if (cap && Array.isArray(cap.itemsKept)) {
      const idx = cap.itemsKept.indexOf(removed);
      if (idx >= 0) cap.itemsKept.splice(idx, 1);
    }
    dismantleToResources(state, removed, mods);
  }

  state.inventory.push(item);
  const cap = capture(state);
  if (cap && Array.isArray(cap.itemsKept)) cap.itemsKept.push(item);
  if (q >= 2) pushLog(state, `🎁 获得 ${itemName(item)}`, q >= 4 ? 'gold' : q >= 3 ? 'purple' : 'blue');
  return { kept: true, dismantled: false, item };
}

export function setAutoDismantle(state, quality, enabled) {
  const mods = getMods(state);
  if (quality <= 1) return { ok: false, reason: '白装与绿装始终自动分解' };
  if (quality >= 3) return { ok: false, reason: '紫装与金装永远保留' };
  if (quality === 2 && !mods.autoDismantle) return { ok: false, reason: '需研究「自动分解协议」' };
  state.settings.autoDismantle[quality] = !!enabled;
  return { ok: true };
}

export function findItem(state, itemId) {
  const idx = state.inventory.findIndex(it => it.id === itemId);
  if (idx >= 0) return { item: state.inventory[idx], where: 'inventory', index: idx };
  for (const m of state.squad.members) {
    for (const slot of SLOTS) {
      const it = m.gear[slot];
      if (it && it.id === itemId) return { item: it, where: 'equipped', member: m, slot };
    }
  }
  return null;
}

// 背包内单件分解
export function dismantleItem(state, itemId) {
  const idx = state.inventory.findIndex(it => it.id === itemId);
  if (idx < 0) return { ok: false, reason: '背包中没有这件装备' };
  const [item] = state.inventory.splice(idx, 1);
  const y = dismantleToResources(state, item);
  return { ok: true, yield: y, item };
}

// 穿戴装备（同部位替换，旧装备回到背包；被替换的芯片会卸下强化等级保留）
export function equipItem(state, memberId, itemId) {
  const member = state.squad.members.find(m => m.id === memberId);
  if (!member) return { ok: false, reason: '没有这名队员' };
  const idx = state.inventory.findIndex(it => it.id === itemId);
  if (idx < 0) return { ok: false, reason: '背包中没有这件装备' };
  const item = state.inventory[idx];
  const old = member.gear[item.slot];
  state.inventory.splice(idx, 1);
  if (old) state.inventory.push(old);
  member.gear[item.slot] = item;
  delete state.combat.hp[member.id];
  return { ok: true };
}

// 一键穿戴最强：按职业权重为每名队员每个槽位挑选背包中评分最高的装备
export function equipBest(state) {
  const mods = getMods(state);
  let changed = 0;
  for (const slot of SLOTS) {
    for (const member of state.squad.members) {
      const cur = member.gear[slot];
      const curScore = cur ? itemScore(cur, member.cls, mods.enhancePowerMult) : -1;
      let bestIdx = -1, bestScore = curScore + 0.001;
      for (let i = 0; i < state.inventory.length; i++) {
        const it = state.inventory[i];
        if (it.slot !== slot) continue;
        const sc = itemScore(it, member.cls, mods.enhancePowerMult);
        // 同分时优先保留已有强化等级的装备
        if (sc > bestScore || (Math.abs(sc - bestScore) < 0.001 && cur && it.enh > cur.enh)) {
          bestScore = sc; bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        const item = state.inventory[bestIdx];
        state.inventory.splice(bestIdx, 1);
        if (cur) state.inventory.push(cur);
        member.gear[slot] = item;
        delete state.combat.hp[member.id];
        changed++;
      }
    }
  }
  return { ok: true, changed };
}

// 芯片强化（+1 ~ +10）：可强化背包中或已装备的战术芯片
export function enhanceChip(state, itemId) {
  const found = findItem(state, itemId);
  if (!found) return { ok: false, reason: '找不到该装备' };
  const item = found.item;
  if (item.slot !== 'chip') return { ok: false, reason: '只能强化战术芯片' };
  if (item.enh >= ENHANCE_MAX) return { ok: false, reason: '已达强化上限 +10' };
  const mods = getMods(state);
  const cost = chipEnhanceCost(item, mods.enhanceCostMult);
  if ((state.resources.chips || 0) + 1e-9 < cost) return { ok: false, reason: `强化芯片不足（需要 ${cost}）` };
  state.resources.chips -= cost;
  item.enh += 1;
  if (found.where === 'equipped') delete state.combat.hp[found.member.id];
  return { ok: true, enh: item.enh, cost, item };
}

// 计算某件已装备物品的实际属性（含芯片强化），供 UI 与测试使用
export function effectiveStats(state, item) {
  const mods = getMods(state);
  return getItemStats(item, mods.enhancePowerMult);
}

// 仅用于模拟用的克隆工具（避免 UI/测试重复实现）
export function snapshotInventory(state) {
  return cloneState(state.inventory);
}

export { QUALITIES, SLOTS, SLOT_META, CLASSES, itemName };
