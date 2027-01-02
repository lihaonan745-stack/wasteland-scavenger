// 营地经济引擎：补给档位、产出/消耗、建筑指数造价、人力岗位、自动均衡
// 纯逻辑零 DOM，所有建筑/岗位卡片上的数字都必须由这里的公式实时计算

import {
  BUILDINGS, BUILDING_MAP, MANUAL_BOOST_SECONDS, MANUAL_BOOST_COOLDOWN,
  computePhase, computeCampTier, isBuildingAvailable,
} from '../config/buildings.js';
import { SUPPLY_TIGHT_SECONDS, SUPPLY_TIERS } from '../config/resources.js';
import { BASE_OFFLINE_CAP_HOURS, BASE_OFFLINE_EFFICIENCY, TECHS, TECH_MAP } from '../config/tech.js';
import { dustBonusFromTotal, ARK_CORE_STEP } from '../config/prestige.js';
import { ACHIEVEMENT_BONUS_PER_ACH } from '../config/achievements.js';
import { SLOTS, getItemStats } from '../config/gear.js';
import {
  WONDERS, WONDER_MAP, CAMP_MODES, CAMP_MODE_IDS, RECRUIT_BASE_COST,
  getWonderLevel, wonderCost, describeWonder, recruitCost,
} from '../config/wonders.js';
import { JOBS, MAX_SURVIVORS, getMaxSurvivors, pushLog } from './state.js';
import { pushStageEvent } from './stage.js';
import { getCompanionBuffMult } from './companions.js';
import { getRareBonuses, rollRareRecruit } from './rare-roster.js';

export const FOOD_PER_SURVIVOR = 0.016;
export const WATER_PER_SURVIVOR = 0.016;
export const AUTO_FARM_MULT = 1 + MANUAL_BOOST_SECONDS / MANUAL_BOOST_COOLDOWN; // 1.5

export function getPhase(state) {
  return computePhase(state.buildings);
}

export function getCampTier(state) {
  return computeCampTier(state.buildings);
}

export function getTalent(state, id) {
  return (state.meta && state.meta.talents && state.meta.talents[id]) || 0;
}

export function hasTech(state, id) {
  return Array.isArray(state.techs) && state.techs.includes(id);
}

// 机制解锁：科技或天赋
export function hasAuto(state, kind) {
  if (kind === 'farm') return hasTech(state, 'auto_farm') || getTalent(state, 'pioneer') > 0;
  if (kind === 'balance') return hasTech(state, 'auto_balance') || getTalent(state, 'pioneer') > 0;
  if (kind === 'advance') return hasTech(state, 'auto_advance') || getTalent(state, 'pioneer') > 0;
  if (kind === 'dismantle') return hasTech(state, 'auto_dismantle');
  if (kind === 'radioAI') return hasTech(state, 'radio_ai');
  return false;
}

// 汇总已研究科技的数值效果
export function sumTechEffect(state, key, sub = null) {
  let total = 0;
  for (const id of state.techs || []) {
    const def = TECH_MAP[id];
    if (!def || !def.effects) continue;
    const v = def.effects[key];
    if (v === undefined) continue;
    if (sub !== null) {
      if (typeof v === 'object' && v[sub] !== undefined) total += v[sub];
    } else if (typeof v === 'number') total += v;
  }
  return total;
}

// 装备反哺营地词条汇总（计入芯片强化倍率）
export function getGearCampBonuses(state, enhancePowerMult = null) {
  const epm = enhancePowerMult === null ? 1 + sumTechEffect(state, 'enhancePower') : enhancePowerMult;
  let campProd = 0, offline = 0, power = 0;
  for (const m of state.squad?.members || []) {
    for (const slot of SLOTS) {
      const it = m.gear && m.gear[slot];
      if (!it) continue;
      const st = getItemStats(it, epm);
      campProd += st.campProd || 0;
      offline += st.offline || 0;
      power += st.power || 0;
    }
  }
  return { campProd, offline, power };
}

// 事件临时增益汇总
export function getBuffTotals(state) {
  const out = { prod: 0, loot: 1, drop: 1, rest: 1, crit: 0 };
  for (const b of state.buffs || []) {
    if (!b || b.sec <= 0) continue;
    if (b.stat === 'prod') out.prod += Math.max(0, b.mult - 1);
    else if (b.stat === 'loot') out.loot *= b.mult;
    else if (b.stat === 'drop') out.drop *= b.mult;
    else if (b.stat === 'rest') out.rest = Math.min(out.rest, b.mult);
    else if (b.stat === 'crit') out.crit += Math.max(0, b.mult);
  }
  return out;
}

// 汇总奇观加成（全 0 时所有倍率严格为 1，加成项为 0，保证旧公式零漂移）
export function getWonderBonuses(state) {
  const wt = getWonderLevel(state, 'water_tower');
  const fg = getWonderLevel(state, 'fusion_grid');
  const ob = getWonderLevel(state, 'orbital_beacon');
  return {
    waterTower: wt, fusionGrid: fg, orbitalBeacon: ob,
    foodMult: 1 + 0.25 * wt,
    waterMult: 1 + 0.25 * wt,
    offlineEffAdd: 0.02 * wt,
    powerMult: 1 + 0.30 * fg,
    scrapMult: 1 + 0.30 * fg,
    partsMult: 1 + 0.30 * fg,
    squadAtkMult: 1 + 0.12 * fg,
    dataMult: 1 + 0.25 * ob,
    dropChanceMult: 1 + 0.25 * ob,
    dustMult: 1 + 0.15 * ob,
  };
}

// 汇总全部修正（单次遍历科技表，供每 tick 高频调用）
export function getMods(state) {
  const T = state.meta.talents || {};
  const b = state.buildings;
  const arkLv = b.ark || 0;
  const tacticalLv = b.tactical || 0;
  const dustEarned = state.meta.dustEarned || 0;
  const achievements = state.meta.achievements || {};
  let achCount = 0;
  for (const k in achievements) if (achievements[k]) achCount++;

  // 单遍汇总全部科技数值
  let enhancePower = 0, squadAtkTech = 0, squadHpTech = 0, squadCritTech = 0, healTech = 0, restTech = 0;
  let offlineCapHours = BASE_OFFLINE_CAP_HOURS;
  const prodTech = { food: 0, water: 0, scrap: 0, power: 0, parts: 0, data: 0 };
  const consumeTech = { food: 0, water: 0 };
  const bldMult = {};
  for (const d of BUILDINGS) bldMult[d.id] = 1;
  const jobMult = {};
  for (const j of JOBS) jobMult[j] = 1;
  const techs = state.techs || [];
  let hasAutoDismantle = false, hasMasterwork = false, hasSquad2 = false, hasSquad4 = false;
  for (let i = 0; i < techs.length; i++) {
    const id = techs[i];
    if (id === 'auto_dismantle') hasAutoDismantle = true;
    else if (id === 'masterwork') hasMasterwork = true;
    else if (id === 'squad_expand_2') hasSquad2 = true;
    else if (id === 'squad_expand_4') hasSquad4 = true;
    const eff = TECH_MAP[id]?.effects;
    if (!eff) continue;
    if (eff.enhancePower) enhancePower += eff.enhancePower;
    if (eff.squadAtk) squadAtkTech += eff.squadAtk;
    if (eff.squadHp) squadHpTech += eff.squadHp;
    if (eff.squadCrit) squadCritTech += eff.squadCrit;
    if (eff.heal) healTech += eff.heal;
    if (eff.rest) restTech += eff.rest;
    if (eff.offlineCapHours && eff.offlineCapHours > offlineCapHours) offlineCapHours = eff.offlineCapHours;
    if (eff.prod) for (const k in eff.prod) if (k in prodTech) prodTech[k] += eff.prod[k];
    if (eff.consume) for (const k in eff.consume) if (k in consumeTech) consumeTech[k] += eff.consume[k];
    if (eff.buildingProd) for (const k in eff.buildingProd) if (k in bldMult) bldMult[k] += eff.buildingProd[k];
    if (eff.jobProd) for (const k in eff.jobProd) if (k in jobMult) jobMult[k] += eff.jobProd[k];
  }

  const enhancePowerMult = 1 + enhancePower;
  const gear = getGearCampBonuses(state, enhancePowerMult);
  const buff = getBuffTotals(state);

  const dustBonus = dustBonusFromTotal(dustEarned);
  const talentProdMaster = T.prodMaster || 0;
  const talentResonance = T.resonance || 0;
  const talentGlobal = 0.12 * talentProdMaster + 0.08 * talentResonance;
  const achBonus = ACHIEVEMENT_BONUS_PER_ACH * achCount;
  const globalAdd = talentGlobal + dustBonus + achBonus + gear.campProd + buff.prod;
  // v4.3 方舟核心强化（永久、无上限）：核心产能作用于营地/小队产出，小队战备作用于全队 ATK/HP
  const core = state.arkCore && typeof state.arkCore === 'object' ? state.arkCore : {};
  const coreEcoLv = Math.max(0, Math.floor(Number(core.economy) || 0));
  const coreCombatLv = Math.max(0, Math.floor(Number(core.combat) || 0));
  const coreEcoMult = 1 + ARK_CORE_STEP * coreEcoLv;
  const coreCombatMult = 1 + ARK_CORE_STEP * coreCombatLv;
  const wonders = getWonderBonuses(state);
  const rare = getRareBonuses(state);
  const companionBuff = getCompanionBuffMult(state);
  const campDef = CAMP_MODES[state.campMode] || CAMP_MODES.normal;
  const campMode = campDef.id;
  const campProdMult = campDef.prod;
  const campConsumeMult = campDef.consume;
  const prodAll = (1 + globalAdd) * (1 + 0.25 * arkLv) * campProdMult * coreEcoMult;

  const squadAll = (1 + 0.08 * tacticalLv) * (1 + 0.25 * arkLv) * (1 + 0.08 * talentResonance) * (1 + dustBonus) * coreEcoMult;
  const veteranMult = 1 + 0.15 * (T.veterans || 0);

  const resMult = {
    food: (1 + prodTech.food) * wonders.foodMult * rare.foodMult * companionBuff,
    water: (1 + prodTech.water) * wonders.waterMult * rare.waterMult * companionBuff,
    scrap: (1 + prodTech.scrap) * wonders.scrapMult * rare.scrapMult * companionBuff,
    power: (1 + prodTech.power) * (1 + gear.power) * wonders.powerMult,
    parts: (1 + prodTech.parts) * wonders.partsMult,
    data: (1 + prodTech.data) * wonders.dataMult * rare.dataMult,
    chips: 1,
    dust: 1,
  };

  const consumeMult = {
    food: Math.max(0.2, 1 + consumeTech.food),
    water: Math.max(0.2, 1 + consumeTech.water),
  };

  const offlineEff = Math.min(1, Math.max(0.5, BASE_OFFLINE_EFFICIENCY + 0.125 * (T.sleep || 0) + gear.offline + wonders.offlineEffAdd));
  const pioneer = (T.pioneer || 0) > 0;

  return {
    arkLv, tacticalLv, dustBonus, achCount, enhancePowerMult, gear, buff,
    coreEcoLv, coreCombatLv, coreEcoMult, coreCombatMult,
    wonders, rareBonuses: rare, companionBuff, campMode, campProdMult, campConsumeMult,
    prodAll, squadAll, veteranMult,
    resMult, bldMult, jobMult, consumeMult,
    discardMult: 1 - Math.min(0.6, 0.06 * (T.discount || 0)),
    offlineCapHours,
    offlineEff,
    autoFarm: pioneer || techs.includes('auto_farm'),
    autoBalance: pioneer || techs.includes('auto_balance'),
    autoAdvance: pioneer || techs.includes('auto_advance'),
    autoDismantle: hasAutoDismantle,
    radioAI: techs.includes('radio_ai'),
    dismantleYieldMult: 1 + (hasAutoDismantle ? 0.5 : 0),
    enhanceCostMult: 1 - 0.15 * (hasMasterwork ? 1 : 0),
    squadAtkMult: (1 + squadAtkTech) * squadAll * veteranMult * wonders.squadAtkMult * coreCombatMult * rare.squadAtkMult,
    squadHpMult: (1 + squadHpTech) * squadAll * veteranMult * coreCombatMult,
    squadCritAdd: squadCritTech + buff.crit,
    healMult: (1 + healTech) * rare.healMult,
    restMult: Math.max(0.3, (1 + restTech) * buff.rest),
    lootQtyMult: (1 + 0.15 * (T.haul || 0)) * buff.loot,
    dropChanceMult: buff.drop * wonders.dropChanceMult,
    lootLuck: 0.25 * (T.luck || 0),
    squadSlotsBonus: (hasSquad2 ? 1 : 0) + (hasSquad4 ? 1 : 0),
  };
}

// 补给档位：充足 1 / 紧缺 0.5 / 枯竭 0.25
export function supplyTier(stock, prodBase, consBase) {
  if (consBase <= 0) return SUPPLY_TIERS.FULL;
  if (stock <= 1e-9) return SUPPLY_TIERS.DRY;
  const net = prodBase - consBase;
  if (net >= 0) return SUPPLY_TIERS.FULL;
  const t = stock / -net;
  if (t < SUPPLY_TIGHT_SECONDS) return SUPPLY_TIERS.TIGHT;
  return SUPPLY_TIERS.FULL;
}

// v4.3 新手前 12h 补给保底：第 1 周目且本轮 playSec < 12h 时，食物/净水档位不低于 0.75
// （在线与离线 tick 共用，12h 到期自动失效；电力不足仍按实际档位）
export const NEWBIE_SHIELD_HOURS = 12;
export const NEWBIE_SHIELD_FLOOR = 0.75;
export function isNewbieShieldActive(state) {
  if (!state) return false;
  return (state.prestigeCount || 0) === 0 && (state.runStats?.playSec ?? 0) < NEWBIE_SHIELD_HOURS * 3600;
}
function computeSupplyTiers(state, base, phase, stock) {
  const shield = isNewbieShieldActive(state);
  let tierFood = supplyTier(stock.food, base.prod.food, base.cons.food);
  let tierWater = supplyTier(stock.water, base.prod.water, base.cons.water);
  if (shield) {
    tierFood = Math.max(tierFood, NEWBIE_SHIELD_FLOOR);
    tierWater = Math.max(tierWater, NEWBIE_SHIELD_FLOOR);
  }
  const tierPower = phase >= 2 ? supplyTier(stock.power, base.prod.power, base.cons.power) : 1;
  return { tierFood, tierWater, tierPower, shield, eff: Math.min(tierFood, tierWater, tierPower) };
}

// 单个建筑的原始产出（已含建筑专属加成与自动托管，未乘全局/资源倍率/补给效率）
export function getBuildingRawOutput(state, def, lv, mods) {
  const out = {};
  if (lv <= 0) return out;
  const bm = mods.bldMult[def.id] || 1;
  const autoMult = def.manualBoost && mods.autoFarm ? AUTO_FARM_MULT : 1;
  for (const k of Object.keys(def.output)) out[k] = def.output[k] * lv * bm * autoMult;
  return out;
}

// 单个建筑在「当前状态」下每秒的最终产出（含全部倍率 + 当前补给效率），供 UI 卡片实时显示
export function getBuildingDisplayOutput(state, def, lv = state.buildings[def.id] || 0, opts = {}) {
  const mods = opts.mods || getMods(state);
  const eff = opts.eff !== undefined ? opts.eff : getRates(state, mods).eff;
  const raw = getBuildingRawOutput(state, def, lv, mods);
  const out = {};
  for (const k of Object.keys(raw)) out[k] = raw[k] * mods.prodAll * (mods.resMult[k] || 1) * eff;
  return out;
}

// 单个岗位每名幸存者的原始产出（未乘全局/资源倍率/补给效率）
export function getJobRawOutput(state, job, mods, phase = getPhase(state)) {
  const b = state.buildings;
  const out = {};
  if (job === 'farmer') {
    out.food = 0.035 * (1 + 0.3 * (b.greenhouse || 0)) * (mods.jobMult.farmer || 1);
  } else if (job === 'water') {
    out.water = 0.035 * (1 + 0.3 * (b.well || 0)) * (mods.jobMult.water || 1);
  } else if (job === 'scavenger') {
    out.scrap = 0.045 * (1 + 0.3 * (b.scrapyard || 0));
  } else if (job === 'technician') {
    out.scrap = 0.01 * (1 + 0.3 * (b.scrapyard || 0));
    if (phase >= 2) out.parts = 0.015 * (1 + 0.3 * (b.partsFactory || 0));
    if (phase >= 3) out.data = 0.01 * (1 + 0.3 * (b.research || 0));
  }
  return out;
}

// 单个岗位每名幸存者的最终产出（当前补给效率下），供 UI 卡片实时显示
export function getJobDisplayOutput(state, job, opts = {}) {
  const mods = opts.mods || getMods(state);
  const eff = opts.eff !== undefined ? opts.eff : getRates(state, mods).eff;
  const phase = getPhase(state);
  const raw = getJobRawOutput(state, job, mods, phase);
  const out = {};
  for (const k of Object.keys(raw)) out[k] = raw[k] * mods.prodAll * (mods.resMult[k] || 1) * eff;
  return out;
}

// 计算基础产销（100% 补给效率下，含全部全局/资源倍率）
export function computeBaseRates(state, mods = getMods(state)) {
  const b = state.buildings;
  const prod = { food: 0, water: 0, scrap: 0, power: 0, parts: 0, data: 0, chips: 0 };
  const cons = { food: 0, water: 0, power: 0 };
  for (const def of BUILDINGS) {
    const lv = b[def.id] || 0;
    if (lv <= 0) continue;
    const raw = getBuildingRawOutput(state, def, lv, mods);
    for (const k of Object.keys(raw)) prod[k] += raw[k] * mods.prodAll * (mods.resMult[k] || 1);
    if (def.consume) for (const k of Object.keys(def.consume)) cons[k] = (cons[k] || 0) + def.consume[k] * lv;
  }
  for (const job of JOBS) {
    const n = state.jobs[job] || 0;
    if (n <= 0) continue;
    const raw = getJobRawOutput(state, job, mods);
    for (const k of Object.keys(raw)) prod[k] += n * raw[k] * mods.prodAll * (mods.resMult[k] || 1);
  }
  cons.food += state.survivors * FOOD_PER_SURVIVOR * mods.consumeMult.food;
  cons.water += state.survivors * WATER_PER_SURVIVOR * mods.consumeMult.water;
  // 营地运转策略（标准 ×1 严格零漂移 / 超频 ×1.25 / 节能 ×0.7）作用于全部消耗
  const modeCons = mods.campConsumeMult || 1;
  for (const k of Object.keys(cons)) cons[k] *= modeCons;
  return { prod, cons };
}

// 当前完整速率：补给档位 + 实际产消 + 净值
export function getRates(state, mods = getMods(state)) {
  const phase = getPhase(state);
  const base = computeBaseRates(state, mods);
  const stock = state.resources;
  const { tierFood, tierWater, tierPower, shield, eff } = computeSupplyTiers(state, base, phase, stock);
  const prod = {};
  const net = {};
  for (const k of Object.keys(base.prod)) prod[k] = base.prod[k] * eff;
  for (const k of ['food', 'water', 'power']) {
    const c = base.cons[k] || 0;
    let n = prod[k] - c;
    if ((stock[k] || 0) <= 1e-9 && n < 0) n = 0; // 库存见底时消耗被钳制为实际可用量
    net[k] = n;
  }
  for (const k of ['scrap', 'parts', 'data', 'chips']) net[k] = prod[k] || 0;
  return {
    phase, eff, mods, base, prod, cons: base.cons, net,
    tiers: {
      food: tierFood, water: tierWater,
      power: tierPower, powerActive: phase >= 2,
      newbieShield: shield,
    },
  };
}

// 增加 / 扣除资源（自动保持 >= 0 并记录累计获得）
// 离线补产期间通过 state._offlineEff 对正收益统一乘以离线效率（默认 0.75，可升至 1.0）
export function addResource(state, k, amount) {
  if (!Number.isFinite(amount) || amount === 0) return;
  if (!(k in state.resources)) return;
  if (amount > 0) {
    const offEff = state._offlineEff;
    if (offEff !== undefined && offEff !== null && Number.isFinite(offEff)) amount *= offEff;
    state.resources[k] += amount;
    const earnedKey = `${k}Earned`;
    if (earnedKey in state.runStats) state.runStats[earnedKey] += amount;
    if (k === 'scrap') state.stats.lifetimeScrap += amount;
  } else {
    state.resources[k] = Math.max(0, state.resources[k] + amount);
  }
}

export function canAfford(state, cost) {
  for (const k of Object.keys(cost)) {
    const have = k === 'survivors' ? state.survivors : state.resources[k] || 0;
    if (have + 1e-9 < cost[k]) return false;
  }
  return true;
}

export function payCost(state, cost) {
  for (const k of Object.keys(cost)) {
    if (k === 'survivors') state.survivors = Math.max(0, state.survivors - cost[k]);
    else state.resources[k] = Math.max(0, (state.resources[k] || 0) - cost[k]);
  }
}

// 经济引擎单步：产出、消耗、自动托管
export function tickEconomy(state, dt) {
  const mods = getMods(state);
  const phase = getPhase(state);
  const base = computeBaseRates(state, mods);
  const stock = state.resources;
  const { eff } = computeSupplyTiers(state, base, phase, stock);

  for (const k of ['food', 'water', 'scrap', 'power', 'parts', 'data', 'chips']) {
    const p = (base.prod[k] || 0) * eff;
    if (p > 0) addResource(state, k, p * dt);
    const c = (base.cons[k] || 0) * dt;
    if (c > 0) stock[k] = Math.max(0, stock[k] - c);
  }
  // v4.3 新手前 12h 补给保底：应急储备兜底不低于 1（在线/离线 tick 通用，消耗后不跌破 1；12h 到期/二周目自动失效）
  if (isNewbieShieldActive(state)) {
    if (stock.food < 1) stock.food = 1;
    if (stock.water < 1) stock.water = 1;
  }

  // 手工加速冷却 / 自动托管动画计时
  for (const id of ['greenhouse', 'well']) {
    const lv = state.buildings[id] || 0;
    if (state.boostCd[id] > 0) state.boostCd[id] = Math.max(0, state.boostCd[id] - dt);
    if (mods.autoFarm && lv > 0 && state.boostCd[id] <= 0) state.boostCd[id] = MANUAL_BOOST_COOLDOWN;
  }

  // v4.3 物资精炼转化（自动开关开启时每 tick / 离线结算同样生效）
  processAutoConverter(state);
}

// ===== 建筑费用与购买 =====
export function buildingCost(def, lv, state) {
  const discount = getMods(state).discardMult;
  const out = {};
  for (const k of Object.keys(def.costBase)) {
    out[k] = Math.ceil(def.costBase[k] * Math.pow(def.costRate, lv) * discount);
  }
  return out;
}

export function addCosts(a, b) {
  const out = { ...a };
  for (const k of Object.keys(b)) out[k] = (out[k] || 0) + b[k];
  return out;
}

export function buildingCostFor(def, lv, count, state) {
  const total = {};
  const each = [];
  for (let i = 0; i < count; i++) {
    const c = buildingCost(def, lv + i, state);
    each.push(c);
    for (const k of Object.keys(c)) total[k] = (total[k] || 0) + c[k];
  }
  return { total, each };
}

// 当前资源最多能连买多少级（MAX 模式），上限 500 级防死循环
export function maxAffordable(def, lv, state) {
  let n = 0;
  const have = { ...state.resources };
  const discount = getMods(state).discardMult;
  while (n < 500) {
    let ok = true;
    const step = {};
    for (const k of Object.keys(def.costBase)) {
      const c = Math.ceil(def.costBase[k] * Math.pow(def.costRate, lv + n) * discount);
      step[k] = c;
      if ((have[k] || 0) + 1e-9 < c) { ok = false; break; }
    }
    if (!ok) break;
    for (const k of Object.keys(step)) have[k] -= step[k];
    n++;
  }
  return n;
}

// 计算某购买模式的报价：{ count, total, each, affordable }
export function quoteBuilding(state, id, mode = 'x1') {
  const def = BUILDING_MAP[id];
  if (!def) return { count: 0, total: {}, each: [], affordable: false, available: false };
  const available = isBuildingAvailable(def, state);
  const lv = state.buildings[id] || 0;
  if (!available) return { count: 0, total: {}, each: [], affordable: false, available: false };
  if (!state.techs) { /* noop */ }
  let count = 1;
  if (mode === 'x10') count = 10;
  let q = buildingCostFor(def, lv, count, state);
  if (mode === 'max') {
    count = maxAffordable(def, lv, state);
    q = count > 0 ? buildingCostFor(def, lv, count, state) : { total: {}, each: [] };
  }
  const affordable = mode === 'max' ? count > 0 : canAfford(state, q.total);
  if (mode === 'max' && count === 0) {
    // 买不起时展示下一级价格
    const next = buildingCost(def, lv, state);
    return { count: 0, total: next, each: [next], affordable: false, available: true, level: lv };
  }
  return { count, total: q.total, each: q.each, affordable, available: true, level: lv };
}

export function buyBuilding(state, id, mode = 'x1') {
  const def = BUILDING_MAP[id];
  if (!def) return { ok: false, reason: '未知建筑' };
  if (!isBuildingAvailable(def, state)) return { ok: false, reason: '尚未解锁' };
  const q = quoteBuilding(state, id, mode);
  if (q.count <= 0) return { ok: false, reason: '资源不足' };
  if (!canAfford(state, q.total)) return { ok: false, reason: '资源不足' };
  const beforePhase = getPhase(state);
  payCost(state, q.total);
  state.buildings[id] = (state.buildings[id] || 0) + q.count;
  state.runStats.buildingsBought += q.count;
  state.stats.buildingLevels = Object.values(state.buildings).reduce((a, b) => a + b, 0);
  const afterPhase = getPhase(state);
  if (afterPhase > beforePhase) {
    state.stats.maxPhase = Math.max(state.stats.maxPhase || 1, afterPhase);
    pushLog(state, `🏕️ 营地进化为 Phase ${afterPhase}：${['', '荒野篝火', '铁皮前哨', '地下掩体', '末日方舟'][afterPhase]}`, 'good');
  } else if (id === 'ark') {
    state.stats.maxPhase = Math.max(state.stats.maxPhase || 1, 4);
  }
  // v4.1 方案 B：建筑升级成功 → 顶部舞台施工火花 / 飘字（纯内存事件，不落存档、不耗 RNG）
  pushStageEvent({ type: 'buildingUpgrade', id, name: def.name, level: state.buildings[id], count: q.count });
  return { ok: true, id, count: q.count, cost: q.total, level: state.buildings[id] };
}

// ===== 人力岗位 =====
export function jobAssigned(state, job) {
  return state.jobs[job] || 0;
}

export function totalAssigned(state) {
  return JOBS.reduce((a, j) => a + (state.jobs[j] || 0), 0);
}

export function idleSurvivors(state) {
  return Math.max(0, state.survivors - totalAssigned(state));
}

export function setJobCount(state, job, n) {
  if (!JOBS.includes(job)) return false;
  const old = state.jobs[job] || 0;
  const others = totalAssigned(state) - old;
  const max = Math.max(0, state.survivors - others);
  let target = Math.max(0, Math.min(max, Math.floor(n)));
  // 如果存在未分配的闲置人口，也允许把 target 上限抬到 survivors
  if (totalAssigned(state) < state.survivors) target = Math.min(target, state.survivors - others);
  state.jobs[job] = target;
  return target !== old;
}

export function addJobCount(state, job, delta) {
  return setJobCount(state, job, (state.jobs[job] || 0) + delta);
}

// 均衡分配算法：先保证食物/净水自给（含 10% 余量），Phase 2 起留约 1/3 人力做技术员，其余拾荒
export function computeBalancedJobs(state) {
  const mods = getMods(state);
  const phase = getPhase(state);
  const surv = state.survivors;
  // 以 100% 效率下的每工人产出计算需求
  const farmerRaw = getJobRawOutput(state, 'farmer', mods, phase).food * mods.prodAll * mods.resMult.food;
  const waterRaw = getJobRawOutput(state, 'water', mods, phase).water * mods.prodAll * mods.resMult.water;
  const foodCons = surv * FOOD_PER_SURVIVOR * mods.consumeMult.food * (mods.campConsumeMult || 1);
  const waterCons = surv * WATER_PER_SURVIVOR * mods.consumeMult.water * (mods.campConsumeMult || 1);
  // 建筑自身已在产出，可由岗位补足差额（留 10% 余量）
  const bGreen = (getBuildingRawOutput(state, BUILDING_MAP.greenhouse, state.buildings.greenhouse || 0, mods).food || 0) * mods.prodAll * mods.resMult.food;
  const bWell = (getBuildingRawOutput(state, BUILDING_MAP.well, state.buildings.well || 0, mods).water || 0) * mods.prodAll * mods.resMult.water;
  let nF = foodCons * 1.1 > bGreen && farmerRaw > 0 ? Math.ceil((foodCons * 1.1 - bGreen) / farmerRaw) : 0;
  let nW = waterCons * 1.1 > bWell && waterRaw > 0 ? Math.ceil((waterCons * 1.1 - bWell) / waterRaw) : 0;
  // 富余时至少保留 1 人维持基础岗位（若人口允许）
  if (nF === 0 && surv >= 3) nF = 1;
  if (nW === 0 && surv >= 3) nW = 1;
  if (nF + nW > surv) {
    const scale = surv / (nF + nW);
    nF = Math.min(surv, Math.floor(nF * scale));
    nW = Math.min(surv - nF, Math.floor(nW * scale));
    let rest = surv - nF - nW;
    if (rest > 0) { if (nF <= nW) nF += rest; else nW += rest; }
  }
  let left = surv - nF - nW;
  let tech = 0;
  if (phase >= 2 && left > 0) {
    if (left <= 2) tech = 1;
    else tech = Math.max(1, Math.floor(left * (phase >= 3 ? 0.4 : 0.3)));
    if (tech > left) tech = left;
  }
  const scav = left - tech;
  return { farmer: nF, water: nW, scavenger: scav, technician: tech };
}

// 一键自动均衡分配（需科技 auto_balance 或天赋 pioneer）
export function autoBalanceJobs(state) {
  if (!hasAuto(state, 'balance')) return { ok: false, reason: '尚未解锁「自动均衡人力」' };
  state.jobs = computeBalancedJobs(state);
  return { ok: true, jobs: { ...state.jobs } };
}

// 轻度手动加速：立即获得冷却时长对应的瞬发产出（10 秒产量），冷却 20 秒
export function manualBoost(state, id) {
  const def = BUILDING_MAP[id];
  if (!def || !def.manualBoost) return { ok: false, reason: '该建筑不支持手动加速' };
  if (getMods(state).autoFarm) return { ok: false, reason: '已由自动化科技托管' };
  const lv = state.buildings[id] || 0;
  if (lv <= 0) return { ok: false, reason: '尚未建成' };
  if ((state.boostCd[id] || 0) > 0) return { ok: false, reason: `冷却中 ${Math.ceil(state.boostCd[id])}s` };
  const mods = getMods(state);
  const rates = getRates(state, mods);
  const raw = getBuildingRawOutput(state, def, lv, mods);
  let gained = 0;
  for (const k of Object.keys(raw)) {
    const amt = raw[k] * MANUAL_BOOST_SECONDS * mods.prodAll * (mods.resMult[k] || 1) * rates.eff;
    addResource(state, k, amt);
    gained += amt;
  }
  state.boostCd[id] = MANUAL_BOOST_COOLDOWN;
  return { ok: true, gain: gained, res: Object.keys(raw)[0], amount: gained };
}

// ===== v3.3 营地「协议」：广播招募 + 运转策略 =====
export function getRecruitCost(state) {
  return recruitCost(state?.survivors ?? 4);
}

export function canRecruitSurvivor(state) {
  if ((state.survivors || 0) >= getMaxSurvivors(state)) return false;
  return (state.resources?.food || 0) + 1e-9 >= getRecruitCost(state);
}

// 广播招募：消耗食物立即 +1 幸存者；不足/满员安全拦截，绝不折损现有人口
export function recruitSurvivor(state) {
  const maxPop = getMaxSurvivors(state);
  if ((state.survivors || 0) >= maxPop) return { ok: false, reason: `营地人口已满（${maxPop} 人）`, max: maxPop };
  const cost = getRecruitCost(state);
  if ((state.resources.food || 0) + 1e-9 < cost) return { ok: false, reason: `食物不足（需要 ${cost}）`, cost };
  state.resources.food = Math.max(0, (state.resources.food || 0) - cost);
  state.survivors += 1;
  const rare = rollRareRecruit(state); // 每次成功招募 +1，独立 RNG，不扰动核心序列
  if (rare.ok) {
    pushLog(state, `✨ 稀有幸存者「${rare.def.name}」加入图鉴：${rare.def.desc}`, 'gold');
  }
  pushLog(state, `📻 广播招募：1 名幸存者加入营地（人口 ${state.survivors}，消耗食物 ${cost}）`, 'good');
  return { ok: true, cost, survivors: state.survivors, max: maxPop, rare };
}

export function setCampMode(state, mode) {
  if (!CAMP_MODE_IDS.includes(mode)) return { ok: false, reason: '未知营地运转策略' };
  const unchanged = state.campMode === mode;
  state.campMode = mode;
  if (!unchanged) {
    const def = CAMP_MODES[mode];
    pushLog(state, `⚙️ 营地运转策略切换为「${def.name}」：${def.desc}`, '');
  }
  return { ok: true, mode, name: CAMP_MODES[mode].name, unchanged };
}

// ===== v3.3 大型奇观工程 =====
export function isWonderAvailable(state, def) {
  if (!def) return false;
  return getPhase(state) >= def.phase;
}

export function quoteWonder(state, id) {
  const def = WONDER_MAP[id];
  if (!def) return null;
  const available = isWonderAvailable(state, def);
  const lv = getWonderLevel(state, id);
  const maxed = lv >= def.maxLv;
  const cost = maxed ? {} : wonderCost(def, lv);
  return {
    def, id, lv, maxLv: def.maxLv, available, maxed, cost,
    affordable: !maxed && available && canAfford(state, cost),
  };
}

export function buyWonder(state, id) {
  const def = WONDER_MAP[id];
  if (!def) return { ok: false, reason: '未知奇观' };
  if (!isWonderAvailable(state, def)) return { ok: false, reason: `Phase ${def.phase} 解锁` };
  if (!state.wonders || typeof state.wonders !== 'object') state.wonders = {};
  const lv = getWonderLevel(state, id);
  if (lv >= def.maxLv) return { ok: false, reason: '已达最高阶' };
  const cost = wonderCost(def, lv);
  if (!canAfford(state, cost)) return { ok: false, reason: '资源不足' };
  payCost(state, cost);
  state.wonders[id] = lv + 1;
  if (!state.meta) state.meta = {};
  if (!state.meta.wondersBest || typeof state.meta.wondersBest !== 'object') state.meta.wondersBest = {};
  state.meta.wondersBest[id] = Math.max(state.meta.wondersBest[id] || 0, lv + 1);
  state.meta.wondersUnlocked = true;
  pushLog(state, `${lv === 0 ? '🏛️ 奇观建成' : '🏛️ 奇观升级'}：${def.name} ${lv + 1}/${def.maxLv} 阶`, 'gold');
  return { ok: true, id, level: lv + 1, lv: lv + 1, cost, maxed: lv + 1 >= def.maxLv, name: def.name };
}

export function getWonderStateList(state) {
  return WONDERS.map(def => {
    const q = quoteWonder(state, def.id);
    const text = describeWonder(def.id, q.lv);
    return { ...q, currentText: text.current, nextText: q.maxed ? '已满阶' : text.next };
  });
}

// ===== v4.3 物资精炼转化（协议页，Phase 2 解锁）=====
export const SCRAP_REFINE_COST = 500;
export const SCRAP_REFINE_YIELD = 20;
export const SCRAP_AUTO_KEEP = 20000;
export const CHIP_CONVERT_FOOD = 2000;
export const CHIP_CONVERT_WATER = 2000;
export const CHIP_CONVERT_YIELD = 2;
export const CHIP_AUTO_TRIGGER = 20000;
export const CHIP_AUTO_RESERVE = 15000;

function ensureConverter(state) {
  if (!state.converter || typeof state.converter !== 'object') state.converter = { autoScrap: false, autoChips: false };
  if (typeof state.converter.autoScrap !== 'boolean') state.converter.autoScrap = false;
  if (typeof state.converter.autoChips !== 'boolean') state.converter.autoChips = false;
  return state.converter;
}

// 手动废料精炼：每批 500 废料 → 20 零件（times = 1 / 10）
export function refineScrap(state, times = 1) {
  const n = Math.max(1, Math.floor(Number(times) || 1));
  if (getPhase(state) < 2) return { ok: false, reason: 'Phase 2 解锁物资精炼转化' };
  const need = SCRAP_REFINE_COST * n;
  if ((state.resources.scrap || 0) + 1e-9 < need) return { ok: false, reason: `废料不足（需要 ${need}）` };
  state.resources.scrap = Math.max(0, state.resources.scrap - need);
  state.resources.parts = (state.resources.parts || 0) + SCRAP_REFINE_YIELD * n;
  return { ok: true, times: n, scrapSpent: need, partsGained: SCRAP_REFINE_YIELD * n };
}

// 手动补给换芯片：每批 2,000 食物 + 2,000 净水 → 2 芯片
export function convertSupplyToChips(state, times = 1) {
  const n = Math.max(1, Math.floor(Number(times) || 1));
  if (getPhase(state) < 2) return { ok: false, reason: 'Phase 2 解锁物资精炼转化' };
  const need = CHIP_CONVERT_FOOD * n;
  if ((state.resources.food || 0) + 1e-9 < need || (state.resources.water || 0) + 1e-9 < need) {
    return { ok: false, reason: `食物/净水不足（每批需要食物 ${CHIP_CONVERT_FOOD} + 净水 ${CHIP_CONVERT_WATER}）` };
  }
  state.resources.food = Math.max(0, state.resources.food - need);
  state.resources.water = Math.max(0, state.resources.water - need);
  state.resources.chips = (state.resources.chips || 0) + CHIP_CONVERT_YIELD * n;
  return { ok: true, times: n, foodSpent: need, waterSpent: need, chipsGained: CHIP_CONVERT_YIELD * n };
}

export function setConverterAuto(state, key, enabled) {
  if (key !== 'autoScrap' && key !== 'autoChips') return { ok: false, reason: '未知自动转化项' };
  const conv = ensureConverter(state);
  conv[key] = !!enabled;
  return { ok: true, key, enabled: conv[key] };
}

// 自动转化：每个 tick（含离线）调用；默认关闭，保留安全储备绝不扣穿
export function processAutoConverter(state) {
  const result = { scrapBatches: 0, chipBatches: 0 };
  const conv = state.converter;
  if (!conv || (!conv.autoScrap && !conv.autoChips)) return result;
  if (getPhase(state) < 2) return result;
  if (conv.autoScrap) {
    const scrap = state.resources.scrap || 0;
    const excess = scrap - SCRAP_AUTO_KEEP;
    if (excess >= SCRAP_REFINE_COST) {
      const batches = Math.floor(excess / SCRAP_REFINE_COST);
      state.resources.scrap = scrap - batches * SCRAP_REFINE_COST;
      state.resources.parts = (state.resources.parts || 0) + batches * SCRAP_REFINE_YIELD;
      result.scrapBatches = batches;
    }
  }
  if (conv.autoChips) {
    const food = state.resources.food || 0;
    const water = state.resources.water || 0;
    if (food > CHIP_AUTO_TRIGGER && water > CHIP_AUTO_TRIGGER) {
      const maxByFood = Math.floor((food - CHIP_AUTO_RESERVE) / CHIP_CONVERT_FOOD);
      const maxByWater = Math.floor((water - CHIP_AUTO_RESERVE) / CHIP_CONVERT_WATER);
      const batches = Math.max(0, Math.min(maxByFood, maxByWater));
      if (batches > 0) {
        state.resources.food = food - batches * CHIP_CONVERT_FOOD;
        state.resources.water = water - batches * CHIP_CONVERT_WATER;
        state.resources.chips = (state.resources.chips || 0) + batches * CHIP_CONVERT_YIELD;
        result.chipBatches = batches;
      }
    }
  }
  return result;
}

// 建筑/岗位说明用的资源速率（供 UI 工具与测试复用）
export { BUILDINGS, BUILDING_MAP, WONDERS, WONDER_MAP, CAMP_MODES, RECRUIT_BASE_COST };
