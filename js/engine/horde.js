// v4.2 模块 A：血月尸潮守城（Horde Night）+ 2 个主动支援技能
// 纯内存运行时（WeakMap 按 state 隔离）：不写存档字段、不消耗 state RNG、不影响离线/长线模拟。
// 仅由在线主循环 main.js 调用 tickHorde；离线模拟 simulateOffline 与 sim-longterm 不调用 → 数值零漂移。

import { CLASSES, SLOTS, getItemStats, itemName } from '../config/gear.js';
import { getMods, addResource } from './economy.js';
import { pushLog, nextRandom } from './state.js';
import { pushStageEvent, getCampDefenses } from './stage.js';
import { generateItem } from './loot.js';
import { getPatrolDroneDpsMult } from './companions.js';
import { getRareBonuses } from './rare-roster.js';

export const HORDE_CHARGE_SEC = 180;      // 在线战斗自动充能满约 180s
export const HORDE_DURATION = 30;         // 守城时长 30s
export const HORDE_SPAWN_BASE = 1.7;      // 约 1.5~2s 刷出混合丧尸
export const HORDE_MAX_ZOMBIES = 26;
export const MOLOTOV_CD = 12;
export const MOLOTOV_DURATION = 4;
export const MOLOTOV_DPS = 26;
export const MOLOTOV_X0 = 0.42;
export const MOLOTOV_X1 = 0.9;
export const FLARE_CD = 15;
export const FLARE_DURATION = 6;
export const FLARE_MULT = 2;

const runtimeMap = new WeakMap();
const ZOMBIE_TYPES = [
  { kind: 'walker', name: '血月行尸', speed: 0.072, dmg: 3.2, hpMul: 1.0 },
  { kind: 'runner', name: '狂奔感染者', speed: 0.105, dmg: 2.6, hpMul: 0.78 },
  { kind: 'armored', name: '重甲腐尸', speed: 0.05, dmg: 5.0, hpMul: 1.65 },
];

function createRuntime() {
  return {
    charge: 0,
    active: false,
    timeLeft: 0,
    elapsed: 0,
    defense: 100,
    defenseMax: 100,
    kills: 0,
    spawned: 0,
    spawnTimer: 0,
    wave: 0,
    seq: 0,
    molotovCd: 0,
    flareCd: 0,
    flareLeft: 0,
    molotovLeft: 0,
    zombies: [],
    victories: 0,
    defeats: 0,
    lastResult: null,
    lastReward: null,
    lastStartAt: 0,
    burstMask: 0,
  };
}

function getRuntime(state, create = true) {
  if (!state || typeof state !== 'object') return null;
  let rt = runtimeMap.get(state);
  if (!rt && create) {
    rt = createRuntime();
    runtimeMap.set(state, rt);
  }
  return rt || null;
}

function squadAtkOf(state, mods) {
  let atk = 0;
  for (const m of state.squad?.members || []) {
    const cls = CLASSES[m.cls] || CLASSES.ranger;
    let a = cls.atk;
    for (const slot of SLOTS) {
      const it = m.gear && m.gear[slot];
      if (it) a += getItemStats(it, mods.enhancePowerMult).atk || 0;
    }
    atk += a * mods.squadAtkMult;
  }
  return Math.max(1, atk * getPatrolDroneDpsMult(state));
}

function flareMultOf(rt) {
  return rt && rt.flareLeft > 0 ? FLARE_MULT : 1;
}

// 照明弹期间全队攻击/暴击与手点补刀伤害 ×2（常规状态严格返回 1，零漂移）
export function getHordeFlareMult(state) {
  const rt = getRuntime(state, false);
  return flareMultOf(rt);
}

function defenseMaxOf(state) {
  const defs = getCampDefenses(state);
  return Math.round(100 + defs.totalLevels * 5 + defs.turret.level * 8 + defs.searchlight.level * 3);
}

// ===== 触发血月守城 =====
export function startHorde(state, opts = {}) {
  const rt = getRuntime(state, true);
  if (!rt) return { ok: false, reason: '无效状态' };
  if (rt.active) return { ok: false, reason: '血月守城进行中' };
  const mods = getMods(state);
  const defs = getCampDefenses(state);
  const defenseMax = defenseMaxOf(state);
  rt.active = true;
  rt.timeLeft = HORDE_DURATION;
  rt.elapsed = 0;
  rt.defense = defenseMax;
  rt.defenseMax = defenseMax;
  rt.kills = 0;
  rt.spawned = 0;
  rt.spawnTimer = 0.6;
  rt.wave = 0;
  rt.seq += 1;
  rt.zombies = [];
  rt.molotovCd = 0;
  rt.flareCd = 0;
  rt.flareLeft = 0;
  rt.molotovLeft = 0;
  rt.charge = HORDE_CHARGE_SEC;
  rt.lastResult = null;
  rt.lastStartAt = Date.now();
  rt.burstMask = 0;
  const turretLv = defs.turret.level;
  pushStageEvent({
    type: 'hordeStart', duration: HORDE_DURATION, defenseMax, turretLv,
    charge: HORDE_CHARGE_SEC, squadAtk: +squadAtkOf(state, mods).toFixed(2),
  });
  return { ok: true, duration: HORDE_DURATION, defenseMax, turretLv };
}

function spawnZombie(state, rt, mods) {
  const squadAtk = squadAtkOf(state, mods);
  const wave = Math.min(5, Math.floor(rt.elapsed / 6));
  const tpl = ZOMBIE_TYPES[(rt.seq + rt.spawned) % ZOMBIE_TYPES.length];
  const hp = Math.max(16, (squadAtk * 1.9 + 22 + wave * 5) * tpl.hpMul);
  const lane = (rt.spawned + (rt.seq % 3)) % 3;
  const z = {
    id: ++rt.seq,
    kind: tpl.kind,
    name: tpl.name,
    hp,
    maxHp: hp,
    x: 1.04 + (rt.spawned % 3) * 0.035,
    lane,
    speed: tpl.speed,
    dps: tpl.dmg + wave * 0.5,
    attacking: false,
    hitUntil: 0,
  };
  rt.zombies.push(z);
  rt.spawned += 1;
  rt.wave = wave;
  pushStageEvent({ type: 'hordeSpawn', id: z.id, kind: z.kind, x: z.x, lane: z.lane });
}

function killZombie(state, rt, z, now = 0) {
  z.hp = 0;
  z.dead = true;
  rt.kills += 1;
  pushStageEvent({
    type: 'hordeKill', x: z.x, lane: z.lane, kind: z.kind,
    byFlame: rt.molotovLeft > 0 && z.x >= MOLOTOV_X0 && z.x <= MOLOTOV_X1,
  });
  void state; void now;
}

function grantHordeReward(state, rt) {
  const mods = getMods(state);
  const tier = Math.max(1, Math.min(6, (state.progress?.zone || 0) + 1));
  // 随机 蓝/紫/金（品质 2/3/4），必得 1 件并确保落入背包
  const roll = nextRandom(state);
  const quality = roll < 0.55 ? 2 : roll < 0.86 ? 3 : 4;
  const item = generateItem(state, { tier, quality, mods });
  if (state.inventory.length >= 60) state.inventory.shift();
  state.inventory.push(item);
  const codex = state.meta.codex || (state.meta.codex = { zones: {}, items: {}, bestQuality: 0 });
  codex.items[`${item.slot}_${item.quality}`] = true;
  if (item.quality > (codex.bestQuality || 0)) codex.bestQuality = item.quality;
  state.runStats.itemsFound = (state.runStats.itemsFound || 0) + 1;
  const phase = Math.max(1, Math.min(4, Math.round(1 + (state.progress?.zone || 0) / 1.6)));
  const scrap = Math.round(28 + (state.progress?.zone || 0) * 22 + phase * 14 + rt.kills * 1.5);
  const chips = 2 + Math.floor(item.quality / 2);
  addResource(state, 'scrap', scrap);
  addResource(state, 'chips', chips);
  const reward = {
    item: { id: item.id, name: itemName(item), slot: item.slot, quality: item.quality, tier: item.tier },
    scrap, chips, kills: rt.kills,
  };
  rt.lastReward = reward;
  pushLog(state, `🩸 血月守城胜利！击杀 ${rt.kills} · 获得 ${reward.item.name} · 废料 +${scrap} · 芯片 +${chips}`, 'gold');
  return reward;
}

function finishHorde(state, rt, result) {
  rt.active = false;
  rt.timeLeft = 0;
  rt.molotovLeft = 0;
  rt.flareLeft = 0;
  rt.zombies = [];
  rt.charge = 0;
  rt.lastResult = result;
  if (result === 'victory') {
    rt.victories += 1;
    const reward = grantHordeReward(state, rt);
    pushStageEvent({
      type: 'hordeEnd', result: 'victory', kills: rt.kills,
      reward: { item: reward.item, scrap: reward.scrap, chips: reward.chips },
    });
    return { result: 'victory', reward };
  }
  // 防线归零：安全结束退回常规挂机，零死亡惩罚
  rt.defeats += 1;
  pushStageEvent({ type: 'hordeEnd', result: 'defeat', kills: rt.kills });
  pushLog(state, `🌒 血月守城结束：防线暂时失守（击杀 ${rt.kills}），小队安全撤回常规挂机，零惩罚`, 'warn');
  return { result: 'defeat', kills: rt.kills };
}

// ===== 在线主循环驱动：充能 / 尸潮推进 / 射击 / 技能计时 =====
export function tickHorde(state, dt) {
  if (!(dt > 0) || !Number.isFinite(dt)) return getHordeView(state);
  const rt = getRuntime(state, true);
  if (!rt) return null;
  // 冷却始终随在线时间回落
  if (rt.molotovCd > 0) rt.molotovCd = Math.max(0, rt.molotovCd - dt);
  if (rt.flareCd > 0) rt.flareCd = Math.max(0, rt.flareCd - dt);
  if (rt.flareLeft > 0) rt.flareLeft = Math.max(0, rt.flareLeft - dt);
  if (rt.molotovLeft > 0) rt.molotovLeft = Math.max(0, rt.molotovLeft - dt);

  if (!rt.active) {
    // 在线自动充能（约 180s 满）；血月进行中不充能
    if (rt.charge < HORDE_CHARGE_SEC) rt.charge = Math.min(HORDE_CHARGE_SEC, rt.charge + dt);
    return getHordeView(state);
  }

  const mods = getMods(state);
  const defs = getCampDefenses(state);
  const squadAtk = squadAtkOf(state, mods);
  const turretMult = 1 + defs.turret.level * 0.18;
  const flareMult = flareMultOf(rt);

  rt.elapsed += dt;
  rt.timeLeft = Math.max(0, HORDE_DURATION - rt.elapsed);

  // 1) 刷怪：每 ~1.5–2s 一只（血月推进到中后段略微加密）
  rt.spawnTimer -= dt;
  while (rt.spawnTimer <= 0 && rt.zombies.length < HORDE_MAX_ZOMBIES) {
    spawnZombie(state, rt, mods);
    const gap = rt.elapsed > 20 ? 1.42 : rt.elapsed > 10 ? 1.56 : HORDE_SPAWN_BASE;
    rt.spawnTimer += gap;
  }
  // 10s / 20s 两波小高潮：额外 2 只混合丧尸压境（高密度尸潮）
  for (const stage of [10, 20]) {
    const bit = stage === 10 ? 1 : 2;
    if (!(rt.burstMask & bit) && rt.elapsed >= stage) {
      rt.burstMask |= bit;
      for (let k = 0; k < 2 && rt.zombies.length < HORDE_MAX_ZOMBIES; k++) spawnZombie(state, rt, mods);
    }
  }

  // 2) 小队自动火力（含机炮塔支援与照明弹 ×2）+ 燃烧瓶持续灼烧
  let dps = squadAtk * 1.0 * turretMult * flareMult;
  // 照明弹额外提升暴击期望
  if (flareMult > 1) dps *= 1.12;
  let pool = dps * dt;
  // 先打最靠近防线的僵尸（x 最小）
  const aliveSorted = rt.zombies.filter(z => z.hp > 0).sort((a, b) => a.x - b.x);
  for (const z of aliveSorted) {
    if (pool <= 0) break;
    let take = Math.min(z.hp, pool);
    // 燃烧瓶火焰带持续灼烧（4s，对 x∈[MOLOTOV_X0, MOLOTOV_X1] 内目标）
    if (rt.molotovLeft > 0 && z.x >= MOLOTOV_X0 && z.x <= MOLOTOV_X1) {
      take += MOLOTOV_DPS * (1 + defs.turret.level * 0.04) * flareMult * dt;
    }
    z.hp -= take;
    z.hitUntil = rt.elapsed + 0.12;
    pool -= Math.min(pool, take);
    if (z.hp <= 1e-6) killZombie(state, rt, z, rt.elapsed);
  }
  // 清理已死
  if (rt.zombies.some(z => z.dead)) rt.zombies = rt.zombies.filter(z => !z.dead);

  // 3) 丧尸推进 / 冲击防线
  const lineX = 0.42;
  const damageTakenMult = getRareBonuses(state).damageTakenMult;
  for (const z of rt.zombies) {
    if (z.x > lineX) {
      z.x = Math.max(lineX, z.x - z.speed * dt);
      z.attacking = false;
    } else {
      z.attacking = true;
      rt.defense = Math.max(0, rt.defense - z.dps * dt * damageTakenMult);
    }
  }
  if (rt.defense <= 0) {
    finishHorde(state, rt, 'defeat');
    return getHordeView(state);
  }

  // 4) 撑满 30s → 守城胜利
  if (rt.timeLeft <= 1e-9) {
    finishHorde(state, rt, 'victory');
    return getHordeView(state);
  }
  return getHordeView(state);
}

// ===== 主动支援技能 1：燃烧瓶（CD 12s，右侧公路 4s 火焰带高额持续灼烧） =====
export function useMolotov(state) {
  const combatOk = state && state.combat && state.combat.mode === 'fight';
  const rt = getRuntime(state, !!(state && state.combat));
  if (!rt) return { ok: false, reason: '无效状态' };
  if (!rt.active && !combatOk) return { ok: false, reason: '仅在战斗或血月时可用' };
  if (rt.molotovCd > 1e-9) return { ok: false, reason: '冷却中', cooldown: +rt.molotovCd.toFixed(2) };
  rt.molotovCd = MOLOTOV_CD;
  rt.molotovLeft = MOLOTOV_DURATION;
  let burned = 0;
  if (rt.active) {
    const flare = flareMultOf(rt);
    for (const z of rt.zombies) {
      if (z.hp <= 0) continue;
      if (z.x >= MOLOTOV_X0 && z.x <= MOLOTOV_X1) {
        z.hp -= 18 * flare;
        if (z.hp <= 1e-6) { killZombie(state, rt, z, rt.elapsed); burned += 1; }
      }
    }
    if (rt.zombies.some(z => z.dead)) rt.zombies = rt.zombies.filter(z => !z.dead);
  }
  pushStageEvent({ type: 'molotov', x: 0.62, duration: MOLOTOV_DURATION, burned });
  return { ok: true, cooldown: MOLOTOV_CD, duration: MOLOTOV_DURATION, burned };
}

// ===== 主动支援技能 2：照明弹（CD 15s，升空照亮 6s，全队攻击/暴击与补刀 ×2） =====
export function useFlare(state) {
  const combatOk = state && state.combat && state.combat.mode === 'fight';
  const rt = getRuntime(state, !!(state && state.combat));
  if (!rt) return { ok: false, reason: '无效状态' };
  if (!rt.active && !combatOk) return { ok: false, reason: '仅在战斗或血月时可用' };
  if (rt.flareCd > 1e-9) return { ok: false, reason: '冷却中', cooldown: +rt.flareCd.toFixed(2) };
  rt.flareCd = FLARE_CD;
  rt.flareLeft = FLARE_DURATION;
  pushStageEvent({ type: 'flare', duration: FLARE_DURATION, mult: FLARE_MULT });
  return { ok: true, cooldown: FLARE_CD, duration: FLARE_DURATION, mult: FLARE_MULT };
}

// 供 UI / Canvas 读取的轻量视图（不暴露内部可变引用）
export function getHordeView(state) {
  const rt = getRuntime(state, false);
  if (!rt) return null;
  const defensePct = rt.defenseMax > 0 ? Math.max(0, Math.min(100, (rt.defense / rt.defenseMax) * 100)) : 0;
  const chargePct = rt.active ? 100 : Math.max(0, Math.min(100, (rt.charge / HORDE_CHARGE_SEC) * 100));
  return {
    active: rt.active,
    charge: rt.charge,
    chargeMax: HORDE_CHARGE_SEC,
    chargePct,
    ready: !rt.active && rt.charge >= HORDE_CHARGE_SEC - 1e-9,
    timeLeft: rt.timeLeft,
    remaining: rt.timeLeft,
    duration: HORDE_DURATION,
    elapsed: rt.elapsed,
    defense: rt.defense,
    defenseMax: rt.defenseMax,
    defensePct,
    kills: rt.kills,
    spawned: rt.spawned,
    zombies: rt.zombies.map(z => ({
      id: z.id, kind: z.kind, x: z.x, lane: z.lane, hp: Math.max(0, z.hp), maxHp: z.maxHp,
      attacking: z.attacking, hit: rt.elapsed < z.hitUntil,
    })),
    molotovCd: rt.molotovCd,
    molotovCdMax: MOLOTOV_CD,
    molotovLeft: rt.molotovLeft,
    molotovDuration: MOLOTOV_DURATION,
    flareCd: rt.flareCd,
    flareCdMax: FLARE_CD,
    flareLeft: rt.flareLeft,
    flareDuration: FLARE_DURATION,
    flareMult: flareMultOf(rt),
    supportDpsMult: getPatrolDroneDpsMult(state),
    damageTakenMult: getRareBonuses(state).damageTakenMult,
    victories: rt.victories,
    defeats: rt.defeats,
    lastResult: rt.lastResult,
    lastReward: rt.lastReward,
    lastStartAt: rt.lastStartAt,
  };
}

// 测试 / 重开辅助
export function resetHordeRuntime() {
  // WeakMap 不可遍历；若需彻底隔离请使用新 state。保留接口供测试调用覆盖单个 state。
  void runtimeMap;
}

export function forceSetHordeForTest(state, patch = {}) {
  const rt = getRuntime(state, true);
  if (!rt) return null;
  Object.assign(rt, patch);
  return rt;
}