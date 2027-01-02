#!/usr/bin/env node
// 《废土拾荒》v3.0 核心引擎单元测试（零依赖，node tests/engine.test.mjs）
import assert from 'node:assert/strict';
import {
  createInitialState, normalizeState, cloneState, SAVE_KEY, grantVeteranGift,
} from '../js/engine/state.js';
import {
  getRates, getMods, getPhase, getCampTier, buyBuilding, quoteBuilding, buildingCost,
  buildingCostFor, autoBalanceJobs, manualBoost, addJobCount, setJobCount, getBuildingDisplayOutput,
  getJobDisplayOutput, sumTechEffect, hasAuto, addResource, getTalent, tickEconomy,
} from '../js/engine/economy.js';
import {
  tick, advanceState, researchTech, techRequirementMet, getTechTreeState,
  checkPrestige, calcDustGain, prestige, buyTalent, getTalentStateList, setRadioProtocol, checkAchievements,
} from '../js/engine/game.js';
import {
  startEncounter, stepCombat, combatRound, getMemberStats, getSquadStats, getSquadSlots,
  syncSquad, ensureHp, selectZone, selectFloor, changeClass, estimateSquadHourly,
} from '../js/engine/combat.js';
import {
  generateItem, grantItem, dismantleItem, equipItem, equipBest, enhanceChip, setAutoDismantle,
  findItem,
} from '../js/engine/loot.js';
import {
  tickEvents, deliverEvent, resolveEventChoice, canChooseEvent, autoResolveInbox, chooseAIIndex,
} from '../js/engine/events.js';
import { simulateOffline, formatDuration } from '../js/engine/offline.js';
import {
  loadGame, saveGame, exportSave, importSave, serializeState, deserializeState,
  createMemoryStorage, findLegacySave, clearSave,
} from '../js/engine/save.js';
import { EVENTS, EVENT_MAP, EVENT_INBOX_MAX } from '../js/config/events.js';
import { BUILDINGS, BUILDING_MAP } from '../js/config/buildings.js';
import { TECHS, TECH_MAP } from '../js/config/tech.js';
import { TALENTS, PRESTIGE_REQ } from '../js/config/prestige.js';
import { QUALITIES, chipEnhanceCost, getItemStats, itemScore, CLASSES, SLOTS, dismantleYield } from '../js/config/gear.js';
import { ZONES } from '../js/config/zones.js';
import { ACHIEVEMENTS } from '../js/config/achievements.js';
// v6.1 追加测试专用导入（原有 48 项保持不变）。
import { recruitSurvivor } from '../js/engine/economy.js';
import {
  getUnlockedCompanions, petCompanion, getCompanionBuffMult, tickCompanions,
} from '../js/engine/companions.js';
import {
  getRareBonuses, getRareRosterView, rollRareRecruit, unlockRareSurvivorForTest,
} from '../js/engine/rare-roster.js';
import {
  spawnEncounterForTest, buyCaravanOffer, salvageWreck, tickEncounters, getEncounterView,
} from '../js/engine/encounters.js';
import { startHorde, tickHorde, getHordeView, forceSetHordeForTest } from '../js/engine/horde.js';
import { RARE_SURVIVOR_IDS } from '../js/config/rare-survivors.js';

let passed = 0, failed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    failures.push({ name, error: e });
    console.log(`  ❌ ${name}\n     ${e && e.message ? e.message.split('\n').slice(0, 4).join('\n     ') : e}`);
  }
}
function section(title) { console.log(`\n── ${title} ──`); }
function approx(a, b, eps = 1e-6, msg = '') {
  assert.ok(Math.abs(a - b) <= eps, `${msg} 期望 ${b}，实际 ${a}（误差 ${Math.abs(a - b)}）`);
}
function fresh(seed = 12345, now = 1700000000000) { return createInitialState(now, { seed }); }
function give(s, res) { Object.assign(s.resources, res); }
function grantTechs(s, ids) { for (const id of ids) if (!s.techs.includes(id)) s.techs.push(id); }
function assertFiniteState(s, label = '') {
  for (const k of Object.keys(s.resources)) {
    assert.ok(Number.isFinite(s.resources[k]), `${label} 资源 ${k} 非有限数：${s.resources[k]}`);
    assert.ok(s.resources[k] >= -1e-9, `${label} 资源 ${k} 为负：${s.resources[k]}`);
  }
  assert.ok(Number.isFinite(s.survivors) && s.survivors >= 1, `${label} 人口异常`);
  for (const m of s.squad.members) {
    const st = getMemberStats(s, m);
    assert.ok(Number.isFinite(st.atk) && st.atk > 0, `${label} 队员攻击异常`);
    assert.ok(Number.isFinite(st.maxHp) && st.maxHp > 0, `${label} 队员生命异常`);
  }
  assert.ok(Number.isFinite(s.combat.timer) && s.combat.timer >= 0, `${label} 战斗计时异常`);
}
function allFinite(obj, label = '') {
  const walk = (v, path) => {
    if (typeof v === 'number') assert.ok(Number.isFinite(v), `${label} ${path} 非有限数：${v}`);
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) if (k !== '_capture') walk(v[k], `${path}.${k}`);
  };
  walk(obj, '');
}

// =========================================================================
section('1. 指数造价与 ×1 / ×10 / MAX 购买');
// =========================================================================
test('建筑费用严格符合 base * rate^lv 指数曲线（8 座建筑）', () => {
  assert.ok(BUILDINGS.length >= 8, '至少 8 座建筑');
  const s = fresh();
  for (const def of BUILDINGS) {
    assert.ok(def.costRate >= 1.15 && def.costRate <= 1.28, `${def.name} 系数应在 1.15~1.28`);
    for (let lv = 0; lv < 6; lv++) {
      const c = buildingCost(def, lv, s);
      for (const k of Object.keys(def.costBase)) {
        assert.equal(c[k], Math.ceil(def.costBase[k] * Math.pow(def.costRate, lv)));
      }
      // 不存在折扣天赋时无额外修正
      assert.equal(buildingCost(def, lv, s)[Object.keys(def.costBase)[0]] <= buildingCost(def, lv + 1, s)[Object.keys(def.costBase)[0]], true);
    }
  }
});
test('×1 / ×10 报价与逐级求和一致，购买后扣费与等级正确', () => {
  const s = fresh();
  give(s, { scrap: 100000, water: 100000, food: 100000, power: 100000, parts: 100000, data: 100000 });
  const def = BUILDING_MAP.greenhouse;
  const q1 = quoteBuilding(s, 'greenhouse', 'x1');
  assert.equal(q1.count, 1);
  assert.deepEqual(q1.total, buildingCost(def, 0, s));
  const q10 = quoteBuilding(s, 'greenhouse', 'x10');
  assert.equal(q10.count, 10);
  const manual = buildingCostFor(def, 0, 10, s);
  assert.deepEqual(q10.total, manual.total);
  // 逐级价格严格递增
  for (let i = 1; i < 10; i++) assert.ok(manual.each[i].scrap > manual.each[i - 1].scrap);
  const beforeScrap = s.resources.scrap;
  const r = buyBuilding(s, 'greenhouse', 'x10');
  assert.equal(r.ok, true);
  assert.equal(r.count, 10);
  assert.equal(s.buildings.greenhouse, 10);
  assert.equal(s.resources.scrap, beforeScrap - manual.total.scrap);
  // 下一级价格 = lv10 的费用
  const next = quoteBuilding(s, 'greenhouse', 'x1');
  assert.deepEqual(next.total, buildingCost(def, 10, s));
});
test('MAX 模式连买至买不起为止，剩余资源不足以再买 1 级', () => {
  const s = fresh();
  // 刚好够买 4 级温室菜棚
  const def = BUILDING_MAP.greenhouse;
  const need4 = buildingCostFor(def, 0, 4, s).total;
  give(s, { scrap: need4.scrap + 1, water: need4.water });
  const q = quoteBuilding(s, 'greenhouse', 'max');
  assert.equal(q.count, 4);
  assert.equal(q.affordable, true);
  const r = buyBuilding(s, 'greenhouse', 'max');
  assert.equal(r.ok, true);
  assert.equal(s.buildings.greenhouse, 4);
  const nextCost = buildingCost(def, 4, s);
  assert.ok(s.resources.scrap < nextCost.scrap || s.resources.water < nextCost.water, '剩余资源应不足以再买 1 级');
  // 什么都买不起时 MAX 返回 count 0
  s.resources.scrap = 0; s.resources.water = 0;
  const q0 = quoteBuilding(s, 'greenhouse', 'max');
  assert.equal(q0.count, 0);
  assert.equal(q0.affordable, false);
  assert.equal(buyBuilding(s, 'greenhouse', 'max').ok, false);
});
test('资源不足时购买失败且不扣费；未解锁建筑不可购买', () => {
  const s = fresh();
  s.resources.scrap = 3;
  const before = { ...s.resources };
  const r = buyBuilding(s, 'greenhouse', 'x1');
  assert.equal(r.ok, false);
  assert.deepEqual(s.resources, before);
  const wind = buyBuilding(s, 'wind', 'x1');
  assert.equal(wind.ok, false);
  assert.equal(s.buildings.wind, 0);
});
test('铁皮算盘天赋按 6%/级 降低建筑费用', () => {
  const s = fresh();
  const base = buildingCost(BUILDING_MAP.greenhouse, 5, s).scrap;
  s.meta.talents.discount = 2;
  const disc = buildingCost(BUILDING_MAP.greenhouse, 5, s).scrap;
  assert.equal(disc, Math.ceil(BUILDING_MAP.greenhouse.costBase.scrap * Math.pow(1.18, 5) * 0.88));
  assert.ok(disc < base);
});
test('建筑阶段解锁链：Phase 1 → 2 → 3 → 4 与场景阶 1 → 5', () => {
  const s = fresh();
  give(s, { scrap: 1e9, water: 1e9, food: 1e9, power: 1e9, parts: 1e9, data: 1e9 });
  assert.equal(getPhase(s), 1);
  assert.equal(getCampTier(s), 1);
  s.buildings.scrapyard = 4;
  assert.equal(getPhase(s), 2);
  assert.equal(getCampTier(s), 2);
  s.buildings.wind = 2; s.buildings.partsFactory = 1;
  assert.equal(getCampTier(s), 3);
  s.buildings.partsFactory = 2;
  assert.equal(getPhase(s), 3);
  assert.equal(getCampTier(s), 4);
  s.buildings.research = 1; s.buildings.tactical = 1;
  const ark = buyBuilding(s, 'ark', 'x1');
  assert.equal(ark.ok, true, '科研站 + 整备室建成后方舟可购买');
  assert.equal(getPhase(s), 4);
  assert.equal(getCampTier(s), 5);
});
test('建筑/岗位产出说明由公式实时计算（升级或科技后数字变化）', () => {
  const s = fresh();
  s.buildings.greenhouse = 1;
  const o1 = getBuildingDisplayOutput(s, BUILDING_MAP.greenhouse).food;
  assert.ok(o1 > 0);
  s.buildings.greenhouse = 2;
  const o2 = getBuildingDisplayOutput(s, BUILDING_MAP.greenhouse).food;
  approx(o2, o1 * 2, 1e-9, '2 级产出应为 1 级 2 倍');
  grantTechs(s, ['crop_rotation']);
  const o3 = getBuildingDisplayOutput(s, BUILDING_MAP.greenhouse).food;
  approx(o3, o2 * 1.2, 1e-9, '轮作制度应 +20%');
  grantTechs(s, ['auto_farm']);
  const o4 = getBuildingDisplayOutput(s, BUILDING_MAP.greenhouse).food;
  approx(o4, o3 * 1.5, 1e-9, '温室自动耕种应等效 ×1.5');
  const job1 = getJobDisplayOutput(s, 'farmer').food;
  grantTechs(s, ['greenhouse_study']);
  const job2 = getJobDisplayOutput(s, 'farmer').food;
  approx(job2, job1 * 1.35, 1e-9, '荒地农学应 +35%');
});

// =========================================================================
section('2. 零焦虑生存：断供只降效，绝对不死人');
// =========================================================================
test('补给档位：充足 100% / 紧缺 50% / 枯竭 25%', () => {
  const s = fresh();
  s.prestigeCount = 1; // v4.3：非首轮（关闭新手 12h 补给保底）以验证原始 100/50/25 档位
  // 初始：2 农夫 1 取水员，食物净产出为正 → 充足
  assert.equal(getRates(s).tiers.food, 1);
  // 断粮（库存 0）→ 枯竭 25%
  s.resources.food = 0;
  assert.equal(getRates(s).tiers.food, 0.25);
  assert.equal(getRates(s).eff, 0.25);
  // 库存 3，无人务农（净 -0.1/s，只够 30 秒 < 180 秒）→ 紧缺 50%
  s.jobs = { farmer: 0, water: 1, scavenger: 3, technician: 0 };
  s.resources.food = 3;
  assert.equal(getRates(s).tiers.food, 0.5);
  // 库存 100（可撑 1000 秒）→ 充足
  s.resources.food = 100;
  assert.equal(getRates(s).tiers.food, 1);
});
test('食物归零持续 1 小时：人口不减少、资源不为负、产出按 25% 结算', () => {
  const s = fresh(7);
  s.prestigeCount = 1; // v4.3：非首轮（关闭新手 12h 补给保底）
  s.resources.food = 0;
  s.resources.water = 0;
  s.jobs = { farmer: 0, water: 0, scavenger: 4, technician: 0 };
  s.buildings.greenhouse = 0; s.buildings.well = 0;
  const survBefore = s.survivors;
  const scrap0 = s.resources.scrap;
  for (let i = 0; i < 3600; i++) tickEconomy(s, 1); // 仅经济结算，排除打怪掉落干扰
  assert.equal(s.survivors, survBefore, '绝不饿死人');
  assert.equal(s.resources.food, 0, '食物保持 0 且不为负');
  assert.equal(s.resources.water, 0);
  approx(s.resources.scrap - scrap0, 4 * 0.045 * 0.25 * 3600, 1e-3, '枯竭档位废料 = 4×0.045×0.25×3600 = 162');
  assertFiniteState(s, '断供 1h 后');
});
test('电力不足（Phase 2 后）只降效，不删人口；Phase 1 不检查电力', () => {
  const s = fresh(9);
  s.prestigeCount = 1; // v4.3：非首轮（关闭新手 12h 补给保底）
  s.resources.power = 0;
  assert.equal(getRates(s).tiers.power, 1, 'Phase 1 电力未激活');
  s.buildings.scrapyard = 4; // Phase 2
  s.buildings.wind = 0; s.buildings.partsFactory = 1; // 耗电但无发电
  const rates = getRates(s);
  assert.equal(rates.tiers.powerActive, true);
  assert.equal(rates.tiers.power, 0.25);
  assert.equal(rates.eff, 0.25);
  const surv = s.survivors;
  advanceState(s, 600);
  assert.equal(s.survivors, surv);
  assert.ok(s.resources.power >= 0);
  assertFiniteState(s, '缺电 10 分钟后');
});
test('产出超过消耗时不断供；紧缺→枯竭过程平滑且无负库存', () => {
  const s = fresh(11);
  s.prestigeCount = 1; // v4.3：非首轮（关闭新手 12h 补给保底）
  s.jobs = { farmer: 0, water: 1, scavenger: 3, technician: 0 };
  s.resources.food = 50; // 只够 500 秒？初始无农夫：净 -0.1/s → 充足 500s>180s，随后紧缺
  let seenTight = false;
  for (let i = 0; i < 1200; i++) {
    tickEconomy(s, 1);
    const r = getRates(s).tiers.food;
    if (r === 0.5) seenTight = true;
    assert.ok(s.resources.food >= 0);
  }
  assert.equal(seenTight, true, '应经历紧缺档 50%');
  assert.equal(getRates(s).tiers.food, 0.25, '最终进入枯竭档 25%');
  assert.equal(s.survivors, 4);
});

// =========================================================================
section('3. 人力岗位与手动加速');
// =========================================================================
test('岗位分配受人口约束，一键自动均衡解锁后按瓶颈分配', () => {
  const s = fresh();
  addJobCount(s, 'farmer', 10);
  const total = Object.values(s.jobs).reduce((a, b) => a + b, 0);
  assert.equal(total, s.survivors, '岗位总数不得超过人口');
  const fail = autoBalanceJobs(s);
  assert.equal(fail.ok, false, '未研究科技时不可自动均衡');
  grantTechs(s, ['auto_balance']);
  s.buildings.scrapyard = 4; // Phase 2
  s.buildings.greenhouse = 3; s.buildings.well = 3;
  s.survivors = 8;
  const r = autoBalanceJobs(s);
  assert.equal(r.ok, true);
  const sum = Object.values(s.jobs).reduce((a, b) => a + b, 0);
  assert.equal(sum, 8);
  assert.ok(s.jobs.farmer >= 1 && s.jobs.water >= 1);
  assert.ok(s.jobs.technician >= 1, 'Phase 2 后技术员应至少 1 人');
  assert.ok(s.jobs.scavenger >= 1, '剩余人力应投入拾荒');
  // 自动均衡后食物净产出应为正
  const rates = getRates(s);
  assert.ok(rates.base.prod.food > rates.cons.food, '均衡后食物应自给自足');
  assert.ok(rates.base.prod.water > rates.cons.water, '均衡后净水应自给自足');
});
test('手动加速：立即获得 10 秒产量、20 秒冷却；自动化后禁止手动并等效 ×1.5', () => {
  const s = fresh();
  s.buildings.greenhouse = 2;
  const before = s.resources.food;
  const r = manualBoost(s, 'greenhouse');
  assert.equal(r.ok, true);
  const expected = 0.03 * 2 * 10; // 1 级 0.03 food/s × 2 级 × 10 秒
  approx(s.resources.food - before, expected, 1e-6);
  const r2 = manualBoost(s, 'greenhouse');
  assert.equal(r2.ok, false, '冷却中不可再次加速');
  advanceState(s, 20.1);
  // 20 秒内自动恢复的食物会叠加，这里只检查冷却已重置
  assert.ok(s.boostCd.greenhouse <= 0 || s.boostCd.greenhouse > 10, '冷却已重置');
  grantTechs(s, ['auto_farm']);
  const r3 = manualBoost(s, 'greenhouse');
  assert.equal(r3.ok, false, '自动化科技后由系统托管');
  assert.equal(getMods(s).autoFarm, true);
});
test('科技树 24 节点 / 4 分支 / 前置与资源校验，初始资源不足时不可研究', () => {
  assert.ok(TECHS.length >= 20 && TECHS.length <= 24, `科技数量应 20~24，实际 ${TECHS.length}`);
  const branches = new Set(TECHS.map(t => t.branch));
  assert.deepEqual([...branches].sort(), ['automation', 'industry', 'logistics', 'tactics']);
  const s = fresh();
  assert.equal(researchTech(s, 'crop_rotation').ok, false, '废料不足 350');
  give(s, { scrap: 1000, food: 1000, water: 1000 });
  assert.equal(researchTech(s, 'greenhouse_study').ok, false, '前置未满足');
  const r = researchTech(s, 'crop_rotation');
  assert.equal(r.ok, true);
  assert.equal(s.resources.scrap, 650);
  assert.equal(s.techs.includes('crop_rotation'), true);
  assert.equal(researchTech(s, 'crop_rotation').ok, false, '不可重复研究');
  assert.equal(techRequirementMet(s, 'greenhouse_study'), true);
  assert.equal(techRequirementMet(s, 'water_filter'), true);
  const tree = getTechTreeState(s);
  assert.equal(tree.logistics.find(x => x.def.id === 'crop_rotation').researched, true);
  assert.equal(techRequirementMet(s, 'offline_2'), false, 'offline_2 需要 offline_1');
});
test('离线扩容 I/II/III 与无线电 AI、自动分解等机制解锁', () => {
  const s = fresh();
  assert.equal(getMods(s).offlineCapHours, 8);
  grantTechs(s, ['offline_1']);
  assert.equal(getMods(s).offlineCapHours, 12);
  grantTechs(s, ['offline_2']);
  assert.equal(getMods(s).offlineCapHours, 18);
  grantTechs(s, ['offline_3']);
  assert.equal(getMods(s).offlineCapHours, 24);
  assert.equal(hasAuto(s, 'dismantle'), false);
  grantTechs(s, ['auto_dismantle']);
  assert.equal(hasAuto(s, 'dismantle'), true);
  assert.equal(getMods(s).dismantleYieldMult, 1.5);
  assert.equal(hasAuto(s, 'radioAI'), false);
  grantTechs(s, ['radio_ai']);
  assert.equal(hasAuto(s, 'radioAI'), true);
});

// =========================================================================
section('4. 小队：自动战斗、推进、撤退恢复、槽位扩编');
// =========================================================================
test('小队槽位：初始 1 人 → 扩编科技 2 人 → 通关 T2 后 3 人 → 满编科技 4 人', () => {
  const s = fresh();
  assert.equal(getSquadSlots(s), 1);
  assert.equal(s.squad.members.length, 1);
  grantTechs(s, ['squad_expand_2']);
  syncSquad(s);
  assert.equal(getSquadSlots(s), 2);
  assert.equal(s.squad.members.length, 2);
  assert.equal(s.squad.members[1].cls, 'tank');
  s.progress.bossCleared[0] = true;
  syncSquad(s);
  assert.equal(getSquadSlots(s), 3);
  assert.equal(s.squad.members[2].cls, 'medic');
  grantTechs(s, ['squad_expand_4']);
  syncSquad(s);
  assert.equal(getSquadSlots(s), 4);
  assert.equal(s.squad.members.length, 4);
  assert.equal(s.squad.members[3].cls, 'scavenger');
  assert.equal(new Set(s.squad.members.map(m => m.id)).size, 4, '队员 id 唯一');
});
test('自动战斗：全自动遭遇→击杀→掉落→进入下一场（未解锁自动推进时原地刷层）', () => {
  const s = fresh(2024);
  const scrapBefore = s.runStats.scrapEarned;
  advanceState(s, 120);
  assert.ok(s.runStats.kills >= 10, `120 秒应击杀 >=10，实际 ${s.runStats.kills}`);
  assert.ok(s.runStats.scrapEarned > scrapBefore);
  assert.equal(s.progress.zone, 0);
  assert.equal(s.progress.floor, 1, '未研究自动推进时停留在选定层');
  assert.ok(s.progress.maxFloorByZone[0] >= 2, '通关后下一层应解锁供手动选择');
  assertFiniteState(s, '战斗 120s 后');
});
test('自动推进：清层后逐层推进，击败第 10 层 BOSS 解锁下一区域并 +1 幸存者', () => {
  const s = fresh(77);
  grantTechs(s, ['auto_advance']);
  s.settings.autoAdvance = true;
  // 直接构造：第 1 区第 1 层，敌人 1 血 0 攻，一回合结束
  startEncounter(s);
  for (const e of s.combat.enemies) { e.hp = 1; e.atk = 0; }
  stepCombat(s, 1);
  assert.equal(s.progress.floor, 2, '清层后自动推进到第 2 层');
  assert.equal(s.progress.maxFloorByZone[0], 2);
  // 跳到第 10 层 BOSS
  s.progress.floor = 10;
  s.progress.maxFloorByZone[0] = 10;
  s.combat.mode = 'search'; s.combat.timer = 1;
  startEncounter(s);
  assert.equal(s.combat.boss, true);
  assert.equal(s.combat.enemies.length, 1);
  for (const e of s.combat.enemies) { e.hp = 1; e.atk = 0; }
  const survBefore = s.survivors;
  stepCombat(s, 1);
  assert.equal(s.progress.bossCleared[0], true);
  assert.equal(s.progress.zonesCleared, 1);
  assert.equal(s.progress.maxFloorByZone[1], 1, '第 2 区解锁');
  assert.equal(s.progress.zone, 1, '自动推进进入第 2 区');
  assert.equal(s.progress.floor, 1);
  assert.equal(s.survivors, survBefore + 1, '首通 BOSS 新增 1 名营地幸存者');
  assert.equal(s.meta.codex.zones.store, true);
  // 关闭自动推进时：击杀 BOSS 后不换区
  const s2 = fresh(78);
  s2.settings.autoAdvance = false;
  s2.progress.floor = 10; s2.progress.maxFloorByZone[0] = 10;
  startEncounter(s2);
  for (const e of s2.combat.enemies) { e.hp = 1; e.atk = 0; }
  stepCombat(s2, 1);
  assert.equal(s2.progress.zonesCleared, 1);
  assert.equal(s2.progress.zone, 0, '未开启自动推进则留在原区域');
  assert.equal(s2.progress.maxFloorByZone[1], 1);
});
test('全队倒下绝不死亡：休整 10 秒（缺补给 20 秒）后满血再出击', () => {
  const s = fresh(5);
  s.progress.zone = 5; s.progress.floor = 10; s.progress.maxFloorByZone[5] = 10; // 0 号避难所 BOSS
  s.combat.mode = 'search'; s.combat.timer = 0;
  startEncounter(s);
  assert.equal(s.combat.boss, true);
  const surv = s.survivors;
  let guard = 0;
  while (s.combat.mode !== 'rest' && guard++ < 5) stepCombat(s, 1);
  assert.equal(s.combat.mode, 'rest', '应进入休整');
  assert.equal(s.combat.timer, 10, '补给充足休整 10 秒');
  assert.equal(s.survivors, surv, '人口不变（不死人）');
  assert.equal(s.squad.members.length, 1, '队员不会阵亡离队');
  const m = s.squad.members[0];
  const maxHp = getMemberStats(s, m).maxHp;
  assert.equal(s.combat.hp[m.id], 0, '倒地进入休整时保持 hp=0，不在回合内自动复活');
  assert.ok(s.runStats.wipes >= 1);
  // 休整结束后重新进入搜索/战斗并满血再出击
  stepCombat(s, 10);
  assert.ok(s.combat.mode === 'search' || s.combat.mode === 'fight');
  assert.equal(s.combat.hp[m.id], maxHp, '休整结束后满血再出击');
  // 补给降效 → 休整 20 秒
  const s2 = fresh(6);
  s2.resources.food = 0; s2.resources.water = 0;
  s2.jobs = { farmer: 0, water: 0, scavenger: 4, technician: 0 };
  s2.progress.zone = 5; s2.progress.floor = 10; s2.progress.maxFloorByZone[5] = 10;
  s2.combat.mode = 'search'; s2.combat.timer = 0;
  startEncounter(s2);
  guard = 0;
  while (s2.combat.mode !== 'rest' && guard++ < 5) stepCombat(s2, 1);
  assert.equal(s2.combat.mode, 'rest');
  assert.equal(s2.combat.timer, 20, '补给不足时休整 20 秒');
  assert.equal(s2.survivors, 4);
});
test('连续受挫时自动回退一层，避免离线死循环', () => {
  const s = fresh(8);
  grantTechs(s, ['auto_advance']);
  s.settings.autoAdvance = true;
  s.progress.zone = 5; s.progress.floor = 5; s.progress.maxFloorByZone[5] = 9;
  s.squad.members[0].cls = 'medic'; // 极弱
  s.combat.mode = 'search'; s.combat.timer = 0;
  startEncounter(s);
  for (const e of s.combat.enemies) { e.atk = 99999; }
  let guard = 0;
  while (s.combat.mode !== 'rest' && guard++ < 5) stepCombat(s, 1);
  assert.equal(s.combat.mode, 'rest');
  assert.equal(s.progress.floor, 4, '第 5 层团灭后立即回退到第 4 层');
  assert.ok(s.progress.blocked && s.progress.blocked.floor === 5 && s.progress.blocked.zone === 5, '记录受挫层与战力用于战力 +8% 后再挑战');
  // 第 4 层继续被打穿：再次团灭再回退一层
  s.combat.mode = 'search'; s.combat.timer = 0;
  startEncounter(s);
  for (const e of s.combat.enemies) { e.atk = 99999; }
  guard = 0;
  while (s.combat.mode !== 'rest' && guard++ < 5) stepCombat(s, 1);
  assert.equal(s.progress.floor, 3, '第 4 层团灭后再回退到第 3 层');
  assert.ok(s.progress.blocked && s.progress.blocked.floor === 4);
  assert.equal(s.progress.zone, 5);
});
test('回归：2 人低配队挑战终局 T6 BOSS 真实倒地团灭进入休整，不会回合内自动复活', () => {
  const s = fresh(909);
  grantTechs(s, ['squad_expand_2']);
  syncSquad(s);
  assert.equal(s.squad.members.length, 2, '2 人小队');
  s.progress.zone = 5; s.progress.floor = 10; s.progress.maxFloorByZone[5] = 10;
  s.combat.mode = 'search'; s.combat.timer = 0;
  startEncounter(s);
  assert.equal(s.combat.boss, true, '应进入终局 T6 BOSS 战');
  ensureHp(s, true);
  assert.equal(s.combat.mode, 'fight');
  let guard = 0;
  while (s.combat.mode === 'fight' && guard++ < 20) combatRound(s);
  assert.equal(s.combat.mode, 'rest', '2 人低配队挑战 T6 BOSS 应真实团灭进入休整');
  assert.equal(s.runStats.wipes, 1, '应记录 1 次团灭');
  for (const m of s.squad.members) {
    assert.equal(s.combat.hp[m.id], 0, `${m.name} 倒地后应保持 HP=0，不被 ensureHp 自动回满`);
  }
  // 休整期间再次调用 ensureHp 也不能偷偷复活已倒地队员
  ensureHp(s);
  for (const m of s.squad.members) assert.equal(s.combat.hp[m.id], 0, '休整期间不得回合内自动复活');
  // 休整结束后才全员满血再出击
  stepCombat(s, 10);
  assert.ok(s.combat.mode === 'search' || s.combat.mode === 'fight');
  for (const m of s.squad.members) {
    assert.equal(s.combat.hp[m.id], getMemberStats(s, m).maxHp, '休整结束后全员满血');
  }
});
test('职业切换与 4 职业协同：医官治疗、护卫分摊、技师掉落加成', () => {
  const s = fresh(31);
  for (const cls of ['ranger', 'tank', 'medic', 'scavenger']) {
    assert.equal(changeClass(s, 'm1', cls).ok, true);
    const st = getMemberStats(s, s.squad.members[0]);
    assert.equal(st.cls, cls);
  }
  assert.equal(changeClass(s, 'm1', 'wizard').ok, false);
  const tank = CLASSES.tank, ranger = CLASSES.ranger, medic = CLASSES.medic, scav = CLASSES.scavenger;
  assert.ok(tank.hp > ranger.hp && tank.def > ranger.def, '护卫高血高防');
  assert.ok(ranger.atk > tank.atk, '游侠高攻');
  assert.ok(scav.loot > 0, '技师有掉落加成');
  assert.ok(medic.heal > 0, '医官有治疗');
  // 医官治疗验证：两人小队，游侠受伤后医官回血
  const s2 = fresh(32);
  grantTechs(s2, ['squad_expand_2']);
  syncSquad(s2);
  s2.squad.members[0].cls = 'ranger';
  s2.squad.members[1].cls = 'medic';
  ensureHp(s2, true);
  s2.combat.mode = 'search'; s2.combat.timer = 0;
  startEncounter(s2);
  s2.combat.enemies = [{ name: '木桩', icon: '🎯', hp: 99999, maxHp: 99999, atk: 5, boss: false }];
  s2.combat.hp.r_missing = 0; delete s2.combat.hp.r_missing;
  s2.combat.hp.m1 = 20; // 游侠残血
  const before = s2.combat.hp.m1;
  stepCombat(s2, 1);
  assert.ok(s2.combat.hp.m1 > before, '医官应治疗残血队友');
  assert.ok(s2.combat.hp.m1 <= getMemberStats(s2, s2.squad.members[0]).maxHp);
});
test('抽取每小时收益估算：返回有限数值与续航状态', () => {
  const s = fresh(3);
  advanceState(s, 60);
  const e = estimateSquadHourly(s, 120);
  allFinite(e, 'hourly');
  assert.ok(e.killsPerHour > 0);
  assert.ok(e.scrapPerHour > 0);
  assert.ok(typeof e.sustain === 'string' && e.sustain.length > 0);
  assert.ok(['稳定farm', '偶有压力', '频繁撤退'].includes(e.sustain));
});
test('手动切换区域与层数受解锁进度限制', () => {
  const s = fresh(4);
  assert.equal(selectZone(s, 1).ok, false, '未解锁区域');
  s.progress.maxFloorByZone[0] = 3;
  assert.equal(selectFloor(s, 4).ok, false);
  assert.equal(selectFloor(s, 3).ok, true);
  assert.equal(s.progress.floor, 3);
  assert.equal(s.progress.maxFloorByZone[0], 3);
  assert.equal(selectZone(s, 0).ok, true);
});

// =========================================================================
section('5. 装备：词条、自动分解、一键最强、芯片强化');
// =========================================================================
test('装备生成：4 槽位 / 5 品质 / 词条齐全且随品质与区域层级成长', () => {
  const s = fresh(100);
  const seen = new Set();
  for (let i = 0; i < 400; i++) {
    const it = generateItem(s, { tier: 3 });
    seen.add(it.slot);
    assert.ok(SLOTS.includes(it.slot));
    assert.ok(QUALITIES[it.quality]);
    assert.ok(it.tier === 3);
    const st = it.stats;
    for (const k of ['atk', 'hp', 'crit', 'loot', 'campProd', 'offline', 'power']) assert.ok(Number.isFinite(st[k]) && st[k] >= 0);
    if (it.slot === 'weapon') assert.ok(st.atk > 0);
    if (it.slot === 'armor') assert.ok(st.hp > 0);
    if (it.slot === 'trinket') assert.ok(st.crit > 0 && st.loot > 0);
    if (it.slot === 'chip') assert.ok(st.campProd > 0 && st.atk > 0);
  }
  assert.equal(seen.size, 4, '4 个槽位都会掉落');
  // 高品质 / 高层级更强
  const w0 = generateItem(s, { slot: 'weapon', quality: 0, tier: 1 });
  const w4 = generateItem(s, { slot: 'weapon', quality: 4, tier: 6 });
  assert.ok(w4.stats.atk > w0.stats.atk * 10);
  // 反哺营地词条：芯片必定带 campProd；非芯片有概率带 campProd/offline/power
  let affix = 0;
  for (let i = 0; i < 300; i++) {
    const it = generateItem(s, { slot: 'weapon', quality: 3, tier: 4 });
    if (it.stats.campProd > 0 || it.stats.offline > 0 || it.stats.power > 0) affix++;
  }
  assert.ok(affix > 100, '史诗武器应大概率带反哺营地词条');
});
test('装备词条实际生效：穿戴后战力与营地加成提高', () => {
  const s = fresh(101);
  const before = getSquadStats(s);
  const campBefore = getMods(s).gear.campProd;
  const w = generateItem(s, { slot: 'weapon', quality: 3, tier: 4 });
  w.stats.campProd = 0.06;
  const chip = generateItem(s, { slot: 'chip', quality: 2, tier: 2 });
  chip.stats.campProd = 0.05;
  s.inventory.push(w, chip);
  assert.equal(equipItem(s, 'm1', w.id).ok, true);
  assert.equal(equipItem(s, 'm1', chip.id).ok, true);
  const after = getSquadStats(s);
  assert.ok(after.atk > before.atk, '武器提高攻击');
  assert.ok(after.members[0].maxHp > before.members[0].maxHp, '芯片提高生命');
  approx(getMods(s).gear.campProd, campBefore + 0.11, 1e-9, '营地产出词条汇总 +11%');
});
test('自动分解：白/绿默认分解，蓝装需科技解锁，紫/金永远保留，背包不爆仓', () => {
  const s = fresh(102);
  const inv0 = s.inventory.length;
  const rW = grantItem(s, generateItem(s, { slot: 'weapon', quality: 0, tier: 1 }));
  assert.equal(rW.dismantled, true);
  assert.equal(s.inventory.length, inv0);
  assert.ok(s.resources.chips >= 1, '白装分解得芯片');
  const chips1 = s.resources.chips;
  const rG = grantItem(s, generateItem(s, { slot: 'armor', quality: 1, tier: 2 }));
  assert.equal(rG.dismantled, true);
  assert.ok(s.resources.chips > chips1, '绿装分解得芯片');
  const rB = grantItem(s, generateItem(s, { slot: 'weapon', quality: 2, tier: 3 }));
  assert.equal(rB.kept, true, '未解锁自动分解协议时蓝装保留');
  assert.equal(s.inventory.length, inv0 + 1);
  assert.equal(setAutoDismantle(s, 2, true).ok, false, '未研究科技不可开启蓝装分解');
  grantTechs(s, ['auto_dismantle']);
  assert.equal(setAutoDismantle(s, 2, true).ok, true);
  const chipsBefore = s.resources.chips, partsBefore = s.resources.parts;
  const rB2 = grantItem(s, generateItem(s, { slot: 'weapon', quality: 2, tier: 3 }));
  assert.equal(rB2.dismantled, true, '解锁后蓝装自动分解');
  assert.ok(s.resources.chips > chipsBefore && s.resources.parts > partsBefore);
  const rP = grantItem(s, generateItem(s, { slot: 'weapon', quality: 3, tier: 4 }));
  const rG2 = grantItem(s, generateItem(s, { slot: 'trinket', quality: 4, tier: 6 }));
  assert.equal(rP.kept, true, '紫装永远保留');
  assert.equal(rG2.kept, true, '金装永远保留');
  assert.equal(s.meta.codex.bestQuality, 4);
  // 背包上限：塞满后新垃圾被分解，好装备保留
  const s2 = fresh(103);
  for (let i = 0; i < 60; i++) s2.inventory.push(generateItem(s2, { slot: 'armor', quality: 0, tier: 1 }));
  const junk = generateItem(s2, { slot: 'weapon', quality: 0, tier: 1 });
  const rJ = grantItem(s2, junk);
  assert.equal(rJ.kept, false, '背包满时低品质装备自动分解');
  assert.equal(s2.inventory.length, 60);
  const gold = generateItem(s2, { slot: 'weapon', quality: 4, tier: 6 });
  const rGold = grantItem(s2, gold);
  assert.equal(rGold.kept, true, '背包满时金装替换最差装备');
  assert.ok(s2.inventory.some(it => it.id === gold.id));
});
test('分解产出公式与一键穿戴最强（按职业权重，换下装备回背包）', () => {
  const s = fresh(104);
  const blue = generateItem(s, { slot: 'weapon', quality: 2, tier: 2 });
  const y = dismantleYield(blue, 1);
  assert.ok(y.chips >= 4 && y.parts >= 1);
  // 构造背包：给游侠一把高攻武器，给护卫一件高血护甲，再放一件次品
  const strongW = generateItem(s, { slot: 'weapon', quality: 4, tier: 6 });
  const weakW = generateItem(s, { slot: 'weapon', quality: 0, tier: 1 });
  const strongA = generateItem(s, { slot: 'armor', quality: 3, tier: 4 });
  s.inventory.push(weakW, strongA, strongW);
  const statBefore = getSquadStats(s);
  const r = equipBest(s);
  assert.ok(r.changed >= 2);
  assert.equal(s.squad.members[0].gear.weapon.id, strongW.id, '游侠应穿最强武器');
  assert.ok(s.squad.members[0].gear.armor.id === strongA.id, '唯一护甲给队员穿上');
  assert.ok(s.inventory.some(it => it.id === weakW.id), '次品留在背包');
  const statAfter = getSquadStats(s);
  assert.ok(statAfter.power > statBefore.power);
  // 换更差的武器：旧武器回背包
  const old = s.squad.members[0].gear.weapon;
  assert.equal(equipItem(s, 'm1', weakW.id).ok, true);
  assert.ok(s.inventory.some(it => it.id === old.id), '被替换的武器回到背包');
  // 背包分解（被换下的旧武器已在背包中）
  const cnt = s.inventory.length;
  const d = dismantleItem(s, old.id);
  assert.equal(d.ok, true);
  assert.equal(s.inventory.length, cnt - 1);
  assert.equal(dismantleItem(s, old.id).ok, false, '已分解的装备不可重复分解');
  // 多队员时按职业权重分装备：护卫优先护甲，游侠优先武器
  const s2 = fresh(105);
  grantTechs(s2, ['squad_expand_2']);
  syncSquad(s2);
  const wg = generateItem(s2, { slot: 'weapon', quality: 4, tier: 5 });
  s2.inventory.push(wg);
  equipBest(s2);
  assert.equal(s2.squad.members[0].gear.weapon.id, wg.id, '高攻武器归游侠');
  assert.equal(s2.squad.members[1].gear.weapon, null);
});
test('芯片强化：+1 ~ +10、费用指数增长、属性实时提升、资源不足/上限校验', () => {
  const s = fresh(106);
  const chip = generateItem(s, { slot: 'chip', quality: 1, tier: 2 });
  chip.stats = { atk: 10, hp: 40, crit: 0, loot: 0, campProd: 0.05, offline: 0.02, power: 0 };
  s.inventory.push(chip);
  give(s, { chips: 100000 });
  const baseAtk = getItemStats(chip, 1).atk;
  let prevCost = 0;
  const costs = [];
  for (let i = 1; i <= 10; i++) {
    const c = chipEnhanceCost(chip, 1);
    assert.ok(c > prevCost || i === 1, '强化费用随等级递增');
    prevCost = c; costs.push(c);
    const r = enhanceChip(s, chip.id);
    assert.equal(r.ok, true, `+${i} 应成功`);
    assert.equal(chip.enh, i);
  }
  assert.equal(chip.enh, 10);
  const r11 = enhanceChip(s, chip.id);
  assert.equal(r11.ok, false, '+10 后不可继续强化');
  approx(getItemStats(chip, 1).atk, baseAtk * 1.8, 1e-6, '+10 时基础属性 ×1.8');
  // 已装备芯片同样可强化
  equipItem(s, 'm1', chip.id);
  const s2 = fresh(107);
  const chip2 = generateItem(s2, { slot: 'chip', quality: 0, tier: 1 });
  chip2.stats = { atk: 5, hp: 20, crit: 0, loot: 0, campProd: 0.03, offline: 0, power: 0 };
  s2.inventory.push(chip2);
  equipItem(s2, 'm1', chip2.id);
  assert.equal(enhanceChip(s2, chip2.id).ok, false, '芯片不足');
  give(s2, { chips: 5 });
  assert.equal(enhanceChip(s2, chip2.id).ok, true, '已装备芯片可强化');
  assert.equal(s2.squad.members[0].gear.chip.enh, 1);
  // 强化工艺科技：属性 +25%、费用 -15%
  const s3 = fresh(108);
  const c3 = generateItem(s3, { slot: 'chip', quality: 2, tier: 2 });
  s3.inventory.push(c3);
  give(s3, { chips: 1000 });
  grantTechs(s3, ['masterwork']);
  const costT = chipEnhanceCost(c3, getMods(s3).enhanceCostMult);
  enhanceChip(s3, c3.id);
  assert.equal(s3.resources.chips, 1000 - costT);
  assert.ok(getMods(s3).enhancePowerMult === 1.25);
});

// =========================================================================
section('6. 无线电电报收件箱与自动协议');
// =========================================================================
test('事件池 10~12 条，每条 3 个选项且分别带 safe/balanced/bold 标签', () => {
  assert.ok(EVENTS.length >= 10 && EVENTS.length <= 12, `事件数量 ${EVENTS.length}`);
  for (const e of EVENTS) {
    assert.equal(e.choices.length, 3, `${e.title} 应有 3 个选项`);
    const tags = e.choices.map(c => c.tag).sort();
    assert.deepEqual(tags, ['balanced', 'bold', 'safe']);
    for (const c of e.choices) {
      assert.ok(c.label && c.preview && c.effects);
      assert.ok(c.effects.res || c.effects.buffs || c.effects.item || c.effects.survivor, `${e.id} 选项应有实际效果`);
    }
    // 每条事件至少有 1 个免费选项，保证 AI 协议任何资源状况下都能兜底
    assert.ok(e.choices.some(c => !c.cost));
  }
});
test('收件箱最多囤积 5 条未读；满箱后不再投递且不强制弹窗', () => {
  const s = fresh(200);
  s.events.timer = 0.5;
  for (let i = 0; i < 12; i++) { s.events.timer = 0.5; tickEvents(s, 1); }
  assert.ok(s.events.inbox.length <= EVENT_INBOX_MAX);
  // 填满 5 条
  while (s.events.inbox.length < EVENT_INBOX_MAX) deliverEvent(s, EVENTS[0].id);
  assert.equal(s.events.inbox.length, 5);
  s.events.timer = 0.1;
  tickEvents(s, 1);
  assert.equal(s.events.inbox.length, 5, '满箱不新增');
  assert.equal(s.events.timer, 30, '满箱 30 秒后重试');
  assert.equal(deliverEvent(s, EVENTS[1].id), null);
  // 收件箱里没有重复事件
  const s2 = fresh(201);
  for (let i = 0; i < 5; i++) { s2.events.timer = 0.1; tickEvents(s2, 1); }
  const ids = s2.events.inbox.map(e => e.eventId);
  assert.equal(new Set(ids).size, ids.length, '收件箱不应出现重复电报');
});
test('处理电报：选项效果生效、扣费校验、移出收件箱并写入历史', () => {
  const s = fresh(202);
  give(s, { scrap: 100, food: 100, water: 100 });
  const e1 = deliverEvent(s, 'caravan');
  const scrap0 = s.resources.scrap, food0 = s.resources.food;
  const r = resolveEventChoice(s, e1.uid, 1); // 公平交易：-40 废料 → +80 食物 +60 净水
  assert.equal(r.ok, true);
  assert.equal(s.resources.scrap, scrap0 - 40);
  assert.equal(s.resources.food, food0 + 80);
  assert.equal(s.events.inbox.length, 0);
  assert.equal(s.events.history.length, 1);
  assert.equal(s.runStats.eventsResolved, 1);
  // 资源不足不可选
  const e2 = deliverEvent(s, 'wandering_medic');
  s.resources.scrap = 0;
  assert.equal(canChooseEvent(s, 'wandering_medic', 2), false);
  assert.equal(resolveEventChoice(s, e2.uid, 2).ok, false, '废料不足无法换购');
  // 免费选项仍可选
  assert.equal(canChooseEvent(s, 'wandering_medic', 0), true);
  assert.equal(resolveEventChoice(s, e2.uid, 0).ok, true);
  assert.ok(s.buffs.some(b => b.stat === 'rest' && b.mult < 1));
  // 事件 Buff 会随时间衰减
  const restBuff = s.buffs.find(b => b.stat === 'rest');
  advanceState(s, restBuff.sec + 1);
  assert.equal(s.buffs.length, 0, '临时增益应随在线/离线时间衰减');
});
test('事件效果：装备/幸存者/增益/负资源钳制', () => {
  const s = fresh(203);
  const inv = s.inventory.length;
  const e = deliverEvent(s, 'wandering_medic');
  give(s, { scrap: 100, food: 100 });
  resolveEventChoice(s, e.uid, 2); // 换购急救箱：-45 废料 → 1 件稀有装备（蓝装保留）+ 休整 buff
  assert.equal(s.inventory.length, inv + 1);
  assert.equal(s.inventory[inv].quality, 2);
  assert.ok(s.buffs.some(b => b.stat === 'rest'));
  // 精良（绿）装备奖励会被自动分解为芯片，不占背包
  const eGreen = deliverEvent(s, 'distress_signal');
  const chipsBefore = s.resources.chips;
  resolveEventChoice(s, eGreen.uid, 2); // -25 废料 → 精良装备（绿装自动分解）+ 掉落 buff
  assert.ok(s.resources.chips > chipsBefore);
  assert.equal(s.inventory.length, inv + 1);
  assert.ok(s.buffs.some(b => b.stat === 'loot'));
  const e2 = deliverEvent(s, 'vending_machine');
  s.resources.food = 3;
  resolveEventChoice(s, e2.uid, 2); // 整机拖走：+65 废料，食物 -10（钳制为 0）
  assert.equal(s.resources.food, 0, '负资源被钳制为 0');
  const e3 = deliverEvent(s, 'distress_signal');
  s.resources.food = 50;
  const surv = s.survivors;
  resolveEventChoice(s, e3.uid, 1); // 回应并指路：-30 食物 → +1 幸存者
  assert.equal(s.survivors, surv + 1);
  assert.equal(s.resources.food, 20);
});
test('无线电自动协议：解锁后新电报自动处理，3 种协议按标签选择并兜底免费选项', () => {
  const s = fresh(204);
  give(s, { scrap: 5000, food: 5000, water: 5000, parts: 5000, data: 5000 });
  const before = s.events.inbox.length;
  s.events.timer = 0.1;
  tickEvents(s, 1);
  assert.equal(s.events.inbox.length, before + 1, '未解锁 AI 时电报留在收件箱');
  s.events.inbox.length = 0;
  // 研究无线电自动协议
  assert.equal(researchTech(s, 'radio_ai').ok, true);
  assert.equal(getMods(s).radioAI, true);
  s.settings.radioProtocol = 'safe';
  assert.equal(setRadioProtocol(s, 'bold').ok, true);
  assert.equal(s.settings.radioProtocol, 'bold');
  // 进取协议：选择 bold 标签
  const scrap0 = s.resources.scrap;
  deliverEvent(s, 'supply_crate'); // bold: 支付 15 食物 → 废料 +90
  assert.equal(s.events.inbox.length, 1);
  const n = autoResolveInbox(s);
  assert.equal(n, 1);
  assert.equal(s.events.inbox.length, 0);
  assert.equal(s.resources.scrap, scrap0 + 90, 'bold 协议应选择暴力破拆');
  // 稳健协议：选择 safe 标签
  s.settings.radioProtocol = 'safe';
  const scrap1 = s.resources.scrap;
  deliverEvent(s, 'supply_crate'); // safe: 废料 +30
  s.events.timer = 0.1;
  tickEvents(s, 1);
  assert.equal(s.events.inbox.length, 0, '新到电报自动处理，不堆积');
  assert.equal(s.resources.scrap, scrap1 + 30);
  // 资源不足时自动降级到免费选项
  const s2 = fresh(205);
  grantTechs(s2, ['radio_ai']);
  s2.settings.radioProtocol = 'bold';
  s2.resources.scrap = 0; s2.resources.food = 0; s2.resources.water = 0;
  const idx = chooseAIIndex(s2, EVENT_MAP.vending_machine, 'bold'); // bold 免费
  assert.equal(EVENT_MAP.vending_machine.choices[idx].tag, 'bold');
  const idx2 = chooseAIIndex(s2, EVENT_MAP.caravan, 'balanced'); // balanced 需 40 废料 → 降级 safe
  assert.equal(EVENT_MAP.caravan.choices[idx2].tag, 'safe');
  deliverEvent(s2, 'caravan');
  assert.equal(autoResolveInbox(s2), 1);
  assert.equal(s2.events.inbox.length, 0);
  // 每个事件在三种协议下都能自动结算且不产生非有限数
  for (const e of EVENTS) {
    for (const proto of ['safe', 'balanced', 'bold']) {
      const t = fresh(300);
      grantTechs(t, ['radio_ai']);
      t.settings.radioProtocol = proto;
      give(t, { scrap: 500, food: 500, water: 500 });
      deliverEvent(t, e.id);
      autoResolveInbox(t);
      assert.equal(t.events.inbox.length, 0, `${e.id}/${proto} 应自动处理`);
      assertFiniteState(t, `${e.id}/${proto}`);
    }
  }
});

// =========================================================================
section('7. 离线补产引擎：1h / 8h / 24h');
// =========================================================================
test('离线 1 小时：结构化战报、75% 效率、零 NaN/负数、白绿自动分解', () => {
  const s = fresh(400);
  advanceState(s, 30);
  give(s, { scrap: 100, food: 100, water: 100 });
  buyBuilding(s, 'scrapyard', 'x1');
  grantTechs(s, ['auto_advance']);
  const rep = simulateOffline(s, 3600);
  assert.equal(rep.simulatedSec, 3600);
  assert.equal(rep.capped, false);
  assert.equal(rep.capSec, 8 * 3600);
  approx(rep.efficiency, 0.75, 1e-9);
  assert.ok(rep.kills > 0);
  assert.ok(rep.delta.scrap > 0);
  assert.ok(rep.delta.parts >= 0);
  assert.ok(Array.isArray(rep.itemsKept));
  assert.ok(rep.itemsKept.length <= s.inventory.length, '战报保留装备数不得超过最终背包实际数量');
  for (const it of rep.itemsKept) {
    assert.ok(it.quality >= 2, '白/绿装备应已自动分解');
    assert.ok(s.inventory.some(inv => inv.id === it.id), '战报保留装备必须真实留在最终背包中');
  }
  assert.ok(typeof rep.elapsedText === 'string' && rep.elapsedText.includes('小时'));
  assert.ok(rep.eventsPending <= EVENT_INBOX_MAX);
  assert.ok(rep.after.zonesCleared >= rep.before.zonesCleared);
  allFinite(rep, '离线战报 1h');
  assertFiniteState(s, '离线 1h 后');
  // 离线期间同样遵守零死亡
  assert.ok(s.survivors >= 4);
});
test('离线效率 75%：同种子下离线收益 = 在线同时间收益 × 0.75（资源口径），100% 效率时与在线完全一致', () => {
  const a = fresh(401, 1700000000000);
  const b = fresh(401, 1700000000000);
  const c = fresh(401, 1700000000000);
  for (const x of [a, b, c]) {
    grantTechs(x, ['auto_farm', 'auto_advance']);
    x.buildings.greenhouse = 3;
    x.jobs = { farmer: 2, water: 1, scavenger: 1, technician: 0 };
  }
  const ra = simulateOffline(a, 3600); // 默认 0.75
  const rb = simulateOffline(b, 3600, { efficiency: 1 }); // 100% 效率
  advanceState(c, 3600); // 在线 1 小时
  assert.ok(rb.delta.scrap > 0);
  // 75% 效率下营地供给更慢、休整可能更久，击杀数会略少；资源收益应落在 100% 的 65%~80%
  const ratio = ra.delta.scrap / rb.delta.scrap;
  assert.ok(ratio > 0.6 && ratio < 0.82, `75% 效率废料收益比应在 0.75 附近，实际 ${ratio.toFixed(3)}`);
  assert.ok(ra.delta.food < rb.delta.food, '食物收益同样被 75% 效率缩放');
  // 100% 效率离线与在线同种子完全一致
  approx(rb.delta.scrap, c.runStats.scrapEarned, 0.05, '100% 离线与在线收益一致（战报保留 2 位小数）');
});
test('离线 8 小时 / 24 小时封顶：默认上限 8h，离线扩容 III 后 24h 不再截断', () => {
  const s = fresh(402);
  grantTechs(s, ['auto_advance']);
  const r8 = simulateOffline(s, 8 * 3600);
  assert.equal(r8.capped, false);
  assert.equal(r8.simulatedSec, 8 * 3600);
  const r24 = simulateOffline(s, 24 * 3600);
  assert.equal(r24.capped, true, '默认 8h 封顶');
  assert.equal(r24.simulatedSec, 8 * 3600);
  assert.ok(r24.requestedSec === 24 * 3600);
  allFinite(r24, '离线 24h 截断战报');
  assertFiniteState(s, '24h 截断后');
  // 解锁三级离线扩容
  grantTechs(s, ['offline_1', 'offline_2', 'offline_3']);
  const r24b = simulateOffline(s, 24 * 3600);
  assert.equal(r24b.capped, false);
  assert.equal(r24b.simulatedSec, 24 * 3600);
  assert.ok(r24b.kills > 0);
  assert.ok(r24b.delta.scrap > 0);
  allFinite(r24b, '离线 24h 战报');
  assertFiniteState(s, '离线 24h 后');
  // 离线期间不动手也能自动处理电报（若有 AI）与自动分解，紫/金保留
  const r7d = simulateOffline(s, 7 * 24 * 3600);
  assert.equal(r7d.capped, true);
  assert.equal(r7d.simulatedSec, 24 * 3600, '上限 24h');
});
test('沉睡协议天赋：离线效率 75% → 88% → 100%；长时间离线资源封顶且无溢出', () => {
  const s = fresh(403);
  assert.equal(getMods(s).offlineEff, 0.75);
  s.meta.talents.sleep = 1;
  assert.equal(getMods(s).offlineEff, 0.875);
  s.meta.talents.sleep = 2;
  assert.equal(getMods(s).offlineEff, 1);
  const rep = simulateOffline(s, 3600);
  assert.equal(rep.efficiency, 1);
  // 0 秒 / 非法输入不报错
  const r0 = simulateOffline(s, 0);
  assert.equal(r0.simulatedSec, 0);
  const rBad = simulateOffline(s, NaN);
  assert.equal(rBad.simulatedSec, 0);
  assert.equal(formatDuration(3661), '1 小时 1 分');
});
test('离线期间自动打怪推进并可通关 BOSS、保留蓝/紫/金装备', () => {
  const s = fresh(404);
  // 强化小队使其能在离线 2 小时内通关第 1 区
  s.squad.members[0].gear.weapon = { id: 'it_w', slot: 'weapon', quality: 4, tier: 6, enh: 0, stats: { atk: 900, hp: 0, crit: 0.3, loot: 0, campProd: 0, offline: 0, power: 0 } };
  s.squad.members[0].gear.armor = { id: 'it_a', slot: 'armor', quality: 4, tier: 6, enh: 0, stats: { atk: 0, hp: 4000, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 } };
  grantTechs(s, ['auto_advance']);
  const rep = simulateOffline(s, 7200);
  assert.ok(rep.bossKills >= 1, '离线应击败至少 1 个 BOSS');
  assert.ok(rep.after.zonesCleared >= 1);
  assert.ok(rep.before.zonesCleared === 0);
  assert.ok(rep.zoneNamesUnlocked.length >= 1);
  assert.ok(rep.kills > 50);
  for (const it of rep.itemsKept) assert.ok(it.quality >= 2);
  assertFiniteState(s, '离线通关后');
});

// =========================================================================
section('8. 大迁徙（Prestige）与车队天赋');
// =========================================================================
function makePrestigeReady(seed = 500) {
  const s = fresh(seed);
  s.progress.bossCleared = [true, true, true, false, false, false];
  s.progress.zonesCleared = 3;
  s.progress.unlockedZones = 4;
  s.progress.maxFloorByZone = [10, 10, 10, 1, 0, 0];
  s.progress.zone = 3; s.progress.floor = 1;
  s.runStats.scrapEarned = 40000;
  s.runStats.techsResearched = 16;
  s.techs = TECHS.filter(t => !t.permanentAcrossRuns).slice(0, 16).map(t => t.id);
  Object.assign(s.buildings, { greenhouse: 8, well: 8, scrapyard: 7, wind: 4, partsFactory: 3, research: 2, tactical: 2, ark: 1 });
  give(s, { scrap: 5000, food: 3000, water: 3000, parts: 500, data: 400, chips: 120 });
  s.meta.achievements = { scrap_100: true, zone_1: true };
  s.meta.codex.bestQuality = 3;
  s.meta.dustEarned = 0;
  s.stats.prestiges = 0;
  return s;
}
test('大迁徙资格与辐尘公式正确', () => {
  const s = fresh(500);
  assert.equal(checkPrestige(s).eligible, false);
  assert.equal(prestige(s).ok, false, '未达成里程碑不可迁徙');
  assert.equal(calcDustGain(s), 0);
  const p = makePrestigeReady();
  const chk = checkPrestige(p);
  assert.equal(chk.eligible, true);
  assert.equal(chk.items.length, 4);
  // floor((3 + 1.5*3 + 1.5*1 + min(6, floor(16/4))) * (1 + 0.15*1)) = floor(13 * 1.15) = floor(14.95) = 14
  assert.equal(calcDustGain(p), 14);
  p.buildings.ark = 2;
  // floor((3 + 4.5 + 3 + 4) * 1.3) = floor(18.85) = 18
  assert.equal(calcDustGain(p), 18);
});
test('大迁徙重置本轮进度，保留成就/图鉴/辐尘/天赋，发放辐尘', () => {
  const p = makePrestigeReady();
  p.meta.talents.prodMaster = 1;
  p.resources.dust = 2; // 之前剩余的辐尘
  const oldCreatedAt = p.createdAt;
  const res = prestige(p, 1800000000000);
  assert.equal(res.ok, true);
  assert.equal(res.dust, 14);
  const n = res.state;
  assert.notEqual(n, p, '返回全新状态对象');
  // 重置项
  assert.equal(n.prestigeCount, 1);
  assert.equal(n.stats.prestiges, 1);
  assert.equal(n.buildings.greenhouse, 0);
  assert.equal(n.buildings.ark, 0);
  assert.equal(n.techs.length, 0);
  assert.equal(n.runStats.techsResearched, 0);
  assert.equal(n.runStats.scrapEarned, 0);
  assert.equal(n.progress.zone, 0);
  assert.equal(n.progress.floor, 1);
  assert.equal(n.progress.zonesCleared, 0);
  assert.equal(n.progress.bossCleared.filter(Boolean).length, 0);
  assert.equal(n.squad.members.length, 1);
  assert.equal(n.inventory.length, 0);
  assert.equal(n.events.inbox.length, 0);
  assert.equal(n.resources.scrap, 45, '本轮资源重置为基础值');
  assert.equal(n.survivors, 4);
  assert.equal(n.createdAt, oldCreatedAt);
  // 保留项
  assert.equal(n.resources.dust, 16, '剩余 2 + 新获 14');
  assert.equal(n.meta.dustEarned, 14, '历史累计辐尘保留');
  assert.equal(n.meta.achievements.scrap_100, true);
  assert.equal(n.meta.achievements.zone_1, true);
  assert.equal(n.meta.codex.bestQuality, 3);
  assert.equal(n.meta.bestZoneCleared, 3);
  assert.equal(n.meta.talents.prodMaster, 1);
  assert.equal(n.log.length >= 1, true);
  assertFiniteState(n, '迁徙后新档');
  // v4.3 辐尘平滑曲线：前 50 尘每点 +2% → 14 点历史辐尘 +28%
  const mods = getMods(n);
  assert.ok(mods.prodAll >= 1 + 0.02 * 14 - 1e-9, `14 点历史辐尘应至少 +28% 全局产出，实际 ${mods.prodAll}`);
});
test('车队天赋：10 个天赋、消耗辐尘升级、上限与余额校验、效果真实生效', () => {
  assert.ok(TALENTS.length >= 8 && TALENTS.length <= 10);
  const s = fresh(501);
  give(s, { dust: 0 });
  assert.equal(buyTalent(s, 'prodMaster').ok, false, '辐尘不足');
  give(s, { dust: 50 });
  s.meta.dustEarned = 1; // 历史累计 1 点辐尘 → 全局 +2%（v4.3 曲线）
  const base = getMods(s).prodAll;
  assert.ok(base >= 1.02 - 1e-9);
  const r = buyTalent(s, 'prodMaster');
  assert.equal(r.ok, true);
  assert.equal(s.meta.talents.prodMaster, 1);
  assert.equal(s.resources.dust, 48, '拾荒教条 1 级花费 2 辐尘');
  approx(getMods(s).prodAll, base + 0.12, 1e-9, '天赋 +12% 与历史辐尘 +2% 叠加');
  assert.equal(buyTalent(s, 'prodMaster').ok, true);
  assert.equal(buyTalent(s, 'prodMaster').ok, true);
  assert.equal(s.resources.dust, 48 - 4 - 6);
  assert.equal(buyTalent(s, 'prodMaster').ok, false, '已满 3 级');
  // 先驱视野：解锁三项基础自动化
  s.resources.dust = 60;
  assert.equal(buyTalent(s, 'pioneer').ok, true);
  assert.equal(hasAuto(s, 'farm'), true);
  assert.equal(hasAuto(s, 'balance'), true);
  assert.equal(hasAuto(s, 'advance'), true);
  // 沉睡协议
  assert.equal(buyTalent(s, 'sleep').ok, true);
  assert.equal(buyTalent(s, 'sleep').ok, true);
  assert.equal(buyTalent(s, 'sleep').ok, false);
  assert.equal(getMods(s).offlineEff, 1);
  // 老兵血统 + 满载而归
  const atkBefore = getMemberStats(s, s.squad.members[0]).atk;
  assert.equal(buyTalent(s, 'veterans').ok, true);
  assert.ok(getMemberStats(s, s.squad.members[0]).atk > atkBefore, '老兵血统提升攻击');
  assert.equal(buyTalent(s, 'haul').ok, true);
  assert.ok(getMods(s).lootQtyMult > 1);
  // 天赋列表状态
  const list = getTalentStateList(s);
  assert.equal(list.length, TALENTS.length);
  for (const item of list) {
    assert.equal(typeof item.lv, 'number');
    assert.equal(typeof item.desc, 'string');
    if (!item.maxed) assert.ok(Number.isFinite(item.cost));
  }
  // 幸运拾荒提高高品质掉落
  assert.equal(buyTalent(s, 'luck').ok, true);
  assert.ok(getMods(s).lootLuck >= 0.25);
});
test('余烬火种与文明残卷：迁徙后赠送开局建筑与保留最近 3 项科技', () => {
  const p = makePrestigeReady(502);
  p.meta.talents.ember = 2;
  p.meta.talents.memory = 1;
  p.meta.talents.pioneer = 1;
  p.techs = ['crop_rotation', 'water_filter', 'rationing', 'greenhouse_study', 'water_cycle', 'wind_grid', 'precision_machining', 'data_compression', 'squad_expand_2', 'auto_farm', 'scrap_sorting', 'squad_doctrine'];
  const res = prestige(p, 1800000000000);
  assert.equal(res.ok, true);
  const n = res.state;
  assert.equal(n.buildings.greenhouse, 2);
  assert.equal(n.buildings.well, 2);
  assert.equal(n.buildings.scrapyard, 2);
  assert.ok(n.resources.food >= 120 && n.resources.water >= 100 && n.resources.scrap >= 60);
  assert.deepEqual(n.techs.slice().sort(), ['auto_farm', 'scrap_sorting', 'squad_doctrine'].sort(), '保留最近 3 项科技');
  assert.equal(n.runStats.techsResearched, 0, '本轮研究计数从 0 开始');
  assert.equal(getMods(n).autoFarm, true, '先驱视野开局自带自动化');
  assert.equal(getSquadSlots(n), 1);
  // 开局即可直接推进（无需再研究 auto_advance）
  n.settings.autoAdvance = true;
  startEncounter(n);
  for (const e of n.combat.enemies) { e.hp = 1; e.atk = 0; }
  stepCombat(n, 1);
  assert.equal(n.progress.floor, 2);
});

// =========================================================================
section('9. 存档：新 key、旧版 v2/v3 迁移礼包、导出导入、容错');
// =========================================================================
test('旧版 wasteland_scavenger_v3 存档自动迁移并发放「旧世界先驱礼包」（仅一次）', () => {
  const storage = createMemoryStorage();
  storage.setItem('wasteland_scavenger_v3', JSON.stringify({ day: 12, food: 999, people: 6, lastTick: 1699999999000 }));
  const res = loadGame(storage, 1700000000000);
  assert.equal(res.migrated, true);
  assert.equal(res.legacyKey, 'wasteland_scavenger_v3');
  assert.equal(res.loaded, false);
  const s = res.state;
  assert.equal(s.meta.veteranGift, true);
  assert.equal(s.meta.legacyKeyFound, true);
  assert.equal(s.resources.food, 60 + 200);
  assert.equal(s.resources.water, 60 + 200);
  assert.equal(s.resources.scrap, 45 + 300);
  assert.equal(s.resources.chips, 20);
  assert.equal(s.resources.parts, 15);
  assert.ok(s.log.some(l => l.text.includes('旧世界先驱礼包')));
  // 旧 key 被备份并移除，避免重复领取；迁移后立即落盘到新 key
  assert.equal(storage.getItem('wasteland_scavenger_v3'), null);
  assert.ok(storage.getItem('wasteland_scavenger_v3_backup'));
  assert.ok(storage.getItem(SAVE_KEY), '迁移后应立即写入新 key');
  // 模拟进程异常退出后直接重新读取：从已落盘的新 key 恢复，礼包不重复发放
  const res2 = loadGame(storage, 1700000000000);
  assert.equal(res2.loaded, true);
  assert.equal(res2.migrated, false);
  assert.equal(res2.state.meta.veteranGift, true);
  assert.equal(res2.state.resources.food, 60 + 200);
  assert.equal(res2.state.resources.scrap, 45 + 300);
  // grantVeteranGift 幂等
  assert.equal(grantVeteranGift(res.state), false);
});
test('新存档 key 为 wasteland_scavenger_v3_idle；保存后读取还原全部进度', () => {
  assert.equal(SAVE_KEY, 'wasteland_scavenger_v3_idle');
  const storage = createMemoryStorage();
  const s = fresh(600);
  advanceState(s, 95);
  give(s, { scrap: 777 });
  s.buildings.scrapyard = 3;
  s.techs.push('auto_farm');
  s.meta.talents.prodMaster = 2;
  const ok = saveGame(s, storage, 1700000123456);
  assert.equal(ok, true);
  assert.ok(storage.getItem('wasteland_scavenger_v3_idle'));
  const res = loadGame(storage, 1700000123456 + 5000);
  assert.equal(res.loaded, true);
  assert.equal(res.migrated, false);
  assert.equal(res.savedLastTick, 1700000123456);
  const l = res.state;
  assert.equal(l.buildings.scrapyard, 3);
  assert.ok(l.techs.includes('auto_farm'));
  assert.equal(l.meta.talents.prodMaster, 2);
  approx(l.resources.scrap, 777, 1e-6);
  assert.equal(l.resources.dust, 0);
  allFinite(l, '读档');
});
test('Base64 导出 / 导入往返一致，非法输入安全报错', () => {
  const s = fresh(601);
  advanceState(s, 150);
  give(s, { scrap: 12345.5, data: 88, chips: 42 });
  s.techs.push('crop_rotation', 'radio_ai');
  s.settings.radioProtocol = 'bold';
  const code = exportSave(s);
  assert.ok(typeof code === 'string' && code.length > 50);
  // 纯 ASCII Base64
  assert.equal(/^[A-Za-z0-9+/=]+$/.test(code), true);
  const r = importSave(code);
  assert.equal(r.ok, true);
  const l = r.state;
  approx(l.resources.scrap, s.resources.scrap, 1e-6);
  assert.equal(l.resources.data, 88);
  assert.equal(l.settings.radioProtocol, 'bold');
  assert.deepEqual(l.techs.slice(-2), ['crop_rotation', 'radio_ai']);
  assert.equal(l.squad.members.length, s.squad.members.length);
  // 非法输入
  assert.equal(importSave('!!!not-base64!!!').ok, false);
  assert.equal(importSave(encodeB64('{"hello":"world"}')).ok, false);
  assert.equal(importSave(encodeB64('not json')).ok, false);
});
function encodeB64(str) { return Buffer.from(str, 'utf8').toString('base64'); }
test('存档容错：损坏 / NaN / Infinity / 负数 / 缺失字段自动修复', () => {
  assert.equal(deserializeState('{broken', 1700000000000), null);
  const s = fresh(602);
  s.resources.food = NaN;
  s.resources.scrap = -50;
  s.resources.power = Infinity;
  s.survivors = -3;
  s.jobs = { farmer: 99, water: 99, scavenger: 99, technician: 99 };
  s.buildings.greenhouse = -2;
  s.techs = ['crop_rotation', 'crop_rotation', 123, null];
  s.squad.members = [];
  s.inventory = [{ slot: 'weapon', quality: 99, tier: -1, stats: { atk: 'abc', hp: NaN } }];
  s.buffs = [{ stat: 'prod', mult: 'x', sec: -5 }];
  const n = normalizeState(s, 1700000000000);
  assert.ok(Number.isFinite(n.resources.food) && n.resources.food >= 0);
  assert.equal(n.resources.scrap, 0);
  assert.equal(n.resources.power, 0);
  assert.equal(n.survivors, 1);
  const jobSum = Object.values(n.jobs).reduce((a, b) => a + b, 0);
  assert.ok(jobSum <= n.survivors, '岗位总数不超过人口');
  assert.equal(n.buildings.greenhouse, 0);
  assert.deepEqual(n.techs, ['crop_rotation']);
  assert.equal(n.squad.members.length, 1, '空队伍自动补 1 名游侠');
  assert.equal(n.inventory.length, 1);
  assert.equal(n.inventory[0].quality, 4);
  assert.equal(n.inventory[0].tier, 1);
  assert.equal(n.buffs.length, 0);
  // 未知/缺失关键字段的旧数据也可规范化
  const partial = normalizeState({ resources: { scrap: 10 } }, 1700000000000);
  assert.equal(partial.resources.scrap, 10);
  assert.equal(partial.survivors, 4);
  assert.equal(partial.squad.members.length, 1);
  assert.equal(partial.progress.zone, 0);
  // 规范化后能正常运行
  advanceState(n, 60);
  assertFiniteState(n, '容错修复后');
  // 清理存档
  const st = createMemoryStorage();
  saveGame(n, st, 1700000000000);
  clearSave(st);
  assert.equal(findLegacySave(st), null);
});
test('模拟 2 小时离线+在线混合运行：全程零 NaN / Infinity / 负资源（含 UI 无关纯引擎路径）', () => {
  const s = fresh(700);
  for (let cycle = 0; cycle < 6; cycle++) {
    advanceState(s, 600);
    const rep = simulateOffline(s, 600);
    allFinite(rep, `第 ${cycle} 轮离线战报`);
    assertFiniteState(s, `第 ${cycle} 轮`);
    // 自动处理收件箱（按均衡偏好第一项可负担的选项）
    for (const entry of [...s.events.inbox]) {
      const def = EVENT_MAP[entry.eventId];
      let idx = def.choices.findIndex((c, i) => canChooseEvent(s, entry.eventId, i));
      if (idx >= 0) resolveEventChoice(s, entry.uid, idx);
      else s.events.inbox.shift();
    }
    // 买得起就买
    for (const id of ['greenhouse', 'well', 'scrapyard', 'wind', 'partsFactory']) {
      const q = quoteBuilding(s, id, 'x1');
      if (q.available && q.affordable) buyBuilding(s, id, 'x1');
    }
    assertFiniteState(s, `第 ${cycle} 轮购物后`);
  }
  assert.ok(s.runStats.kills > 100);
});

// =========================================================================
section('10. v6.1 伴侣 / 稀有图鉴 / 公路奇遇（Stage 1）');
// =========================================================================
test('v4/v5/v6.0 老档迁移：三类字段默认完整、已有进度不丢、可立即运行', () => {
  for (const version of [3, 4, 5, 6]) {
    const s = normalizeState({
      version, resources: { scrap: 1234, food: 456 }, survivors: 7,
      buildings: { scrapyard: 4 }, techs: ['auto_farm'],
      rareRoster: version === 3 ? undefined : { discovered: ['gasmask_vet'], pity: 3 },
    }, 1700000000000);
    assert.deepEqual(s.companions, {
      buffUntil: 0, cooldowns: { rust_dog: 0, scrap_crawler: 0, patrol_drone: 0 },
      crawlerTimer: 0, lastCrawlerLoot: null, totalPets: 0,
    });
    assert.deepEqual(s.encounter, { nextSpawnIn: 540, active: null, completedCount: 0, lastResult: null });
    if (version === 3) assert.deepEqual(s.rareRoster, { discovered: [], pity: 0, lastUnlocked: null });
    else assert.deepEqual(s.rareRoster.discovered, ['gasmask_vet']);
    assert.equal(s.resources.scrap, 1234);
    assert.equal(s.resources.food, 456);
    assert.equal(s.survivors, 7);
    advanceState(s, 1);
    assertFiniteState(s, `v${version} 迁移`);
  }
});

test('v6.1 容错：新字段 NaN / 负数 / 重复图鉴 / 非法奇遇均被清洗', () => {
  const s = normalizeState({
    companions: { buffUntil: NaN, totalPets: -9, crawlerTimer: Infinity, cooldowns: { rust_dog: -2 }, lastCrawlerLoot: { amount: NaN, at: Infinity } },
    rareRoster: { discovered: ['gasmask_vet', 'gasmask_vet', 'fake'], pity: 999, lastUnlocked: { id: 'fake', at: NaN } },
    encounter: { nextSpawnIn: -1, completedCount: NaN, active: { type: 'bad', remaining: NaN }, lastResult: { amount: Infinity } },
  }, 1700000000000);
  assert.equal(s.companions.buffUntil, 0);
  assert.equal(s.companions.totalPets, 0);
  assert.equal(s.companions.cooldowns.rust_dog, 0);
  assert.equal(s.companions.lastCrawlerLoot, null);
  assert.deepEqual(s.rareRoster.discovered, ['gasmask_vet']);
  assert.equal(s.rareRoster.pity, 11);
  assert.equal(s.rareRoster.lastUnlocked, null);
  assert.equal(s.encounter.nextSpawnIn, 0);
  assert.equal(s.encounter.active, null);
  assert.equal(s.encounter.lastResult.amount, 0);
  allFinite(s, 'v6.1 容错');
});

test('三阶伴侣按营地时代 1/2/3 解锁，未解锁与冷却中安全拦截', () => {
  const s = fresh(6101);
  assert.deepEqual(getUnlockedCompanions(s).companions.map(c => c.id), ['rust_dog']);
  assert.equal(petCompanion(s, 'scrap_crawler').ok, false);
  assert.equal(petCompanion(s, 'patrol_drone').ok, false);
  s.buildings.scrapyard = 4;
  assert.deepEqual(getUnlockedCompanions(s).companions.map(c => c.id), ['rust_dog', 'scrap_crawler']);
  s.buildings.wind = 2; s.buildings.partsFactory = 2;
  assert.deepEqual(getUnlockedCompanions(s).companions.map(c => c.id), ['rust_dog', 'scrap_crawler', 'patrol_drone']);
  assert.equal(petCompanion(s, 'missing').ok, false);
  const first = petCompanion(s, 'rust_dog');
  assert.deepEqual(first, { ok: true, id: 'rust_dog', buffSec: 30, cooldownSec: 180 });
  assert.equal(petCompanion(s, 'rust_dog').ok, false);
  advanceState(s, 179);
  assert.equal(petCompanion(s, 'rust_dog').ok, false);
  advanceState(s, 1);
  assert.equal(petCompanion(s, 'rust_dog').ok, true);
  assert.equal(s.companions.totalPets, 2);
});

test('伴侣鼓舞仅基础 scrap/food/water +10%，刷新不叠加且 30 秒到期', () => {
  const s = fresh(6102);
  s.prestigeCount = 1;
  const before = getRates(s);
  assert.equal(getCompanionBuffMult(s), 1);
  petCompanion(s, 'rust_dog');
  const during = getRates(s);
  for (const k of ['food', 'water', 'scrap']) approx(during.prod[k], before.prod[k] * 1.10, 1e-9, `${k} +10%`);
  for (const k of ['power', 'parts', 'data', 'chips']) approx(during.prod[k], before.prod[k], 1e-9, `${k} 不受鼓舞`);
  advanceState(s, 20);
  petCompanion(s, 'scrap_crawler'); // 未解锁，不会刷新
  approx(getCompanionBuffMult(s), 1.10);
  s.buildings.scrapyard = 4;
  const phase2BaseMult = getMods(s).resMult.scrap / 1.10;
  petCompanion(s, 'scrap_crawler');
  approx(getCompanionBuffMult(s), 1.10);
  approx(getMods(s).resMult.scrap, phase2BaseMult * 1.10, 1e-9, '刷新仍仅 +10%');
  advanceState(s, 29.5);
  approx(getCompanionBuffMult(s), 1.10);
  advanceState(s, 0.5);
  approx(getCompanionBuffMult(s), 1);
});

test('履带机每 300 秒带回实时废料，15/2500 双封顶且记录时间戳', () => {
  const low = fresh(6103);
  low.buildings.scrapyard = 4;
  low.jobs = { farmer: 0, water: 0, scavenger: 0, technician: 0 };
  low.resources.food = 0; low.resources.water = 0; low.prestigeCount = 1;
  tickCompanions(low, 299.9, 0.01);
  assert.equal(low.companions.lastCrawlerLoot, null);
  const lowBefore = low.resources.scrap;
  const lo = tickCompanions(low, 0.1, 0.01).loot;
  assert.equal(lo.amount, 15);
  assert.equal(low.resources.scrap, lowBefore + 15);
  assert.deepEqual(low.companions.lastCrawlerLoot, { amount: 15, at: 0 });
  const high = fresh(6104);
  high.buildings.scrapyard = 4;
  tickCompanions(high, 300, 1e9);
  assert.equal(high.companions.lastCrawlerLoot.amount, 2500);
  assert.equal(high.companions.crawlerTimer, 0);
  const mid = fresh(6105);
  mid.buildings.scrapyard = 4;
  mid.resources.scrap = 100;
  tickCompanions(mid, 300, 12.34);
  assert.equal(mid.resources.scrap, 100 + Math.floor(12.34 * 20));
  tickCompanions(mid, 300, NaN);
  assert.equal(mid.companions.lastCrawlerLoot.amount, 15);
});

test('巡逻无人机血月有效 DPS +5%，未解锁时旧血月零漂移', () => {
  const make = () => {
    const s = fresh(6106);
    forceSetHordeForTest(s, { active: true, timeLeft: 30, elapsed: 0, defense: 100, defenseMax: 100, zombies: [], spawnTimer: 99, burstMask: 3 });
    return s;
  };
  const off = make();
  assert.equal(getHordeView(off).supportDpsMult, 1);
  tickHorde(off, 0.01);
  const lockedAtk = getHordeView(off).zombies.length; // 无刷怪，只验证倍率字段
  assert.equal(lockedAtk, 0);
  const on = make();
  on.buildings.scrapyard = 4; on.buildings.wind = 2; on.buildings.partsFactory = 2;
  assert.equal(getHordeView(on).supportDpsMult, 1.05);
  // 同一批目标、同一秒：无人机的实际伤害池严格为基础 1.05 倍。
  const damageFor = (s) => {
    const z = { id: 999, kind: 'armored', hp: 1e9, maxHp: 1e9, x: 0.8, lane: 0, speed: 0, dps: 0, attacking: false };
    forceSetHordeForTest(s, { zombies: [z], spawnTimer: 99, elapsed: 1, timeLeft: 29 });
    const hp0 = z.hp;
    tickHorde(s, 1);
    return hp0 - z.hp;
  };
  const d0 = damageFor(make());
  const d1 = damageFor(on);
  approx(d1 / (1 + 0.18 * 2), d0 * 1.05, 1e-6, '扣除双级炮坦后，血月有效 DPS +5%');
});

test('稀有招募第 12 抽硬保底、8% 独立随机、核心 RNG 不被扰动', () => {
  const forced = fresh(6107);
  forced.rareRoster.pity = 11;
  const rng0 = forced.rngState;
  const r = rollRareRecruit(forced);
  assert.equal(r.ok, true);
  assert.equal(forced.rareRoster.pity, 0);
  assert.equal(forced.rareRoster.discovered.length, 1);
  assert.equal(forced.rngState, rng0);
  // 找一个 pity=0 时独立随机 <8% 的核心种子，验证 8% 分支与未命中分支。
  let lucky = null;
  for (let seed = 1; seed < 1000; seed++) {
    const s = fresh(seed);
    const roll = rollRareRecruit(s);
    if (roll.ok) { lucky = s; break; }
    assert.equal(s.rareRoster.pity, 1);
  }
  assert.ok(lucky, '应找到 8% 确定性样本');
  assert.equal(lucky.rareRoster.discovered.length, 1);
  assert.equal(lucky.rareRoster.pity, 0);
});

test('六位稀有全部集齐不重复，pity 停止累计，招募函数确实挂钩判定', () => {
  const s = fresh(6108);
  for (const id of RARE_SURVIVOR_IDS) assert.equal(unlockRareSurvivorForTest(s, id).ok, true);
  assert.equal(new Set(s.rareRoster.discovered).size, 6);
  assert.equal(getRareRosterView(s).complete, true);
  assert.equal(rollRareRecruit(s).ok, false);
  assert.equal(s.rareRoster.pity, 0);
  const t = fresh(6109);
  for (let i = 0; i < 24; i++) {
    t.survivors = 4; t.resources.food = 1e9;
    const r = recruitSurvivor(t);
    assert.equal(r.ok, true);
    assert.ok(r.rare && typeof r.rare.ok === 'boolean');
  }
  assert.ok(t.rareRoster.discovered.length >= 1);
  assert.ok(t.rareRoster.pity <= 11);
});

test('稀有六项光环精确值、默认零漂移、重复发现不叠加', () => {
  const s = fresh(6110);
  const baseMods = getMods(s);
  assert.equal(baseMods.rareBonuses.squadAtkMult, 1);
  assert.equal(baseMods.rareBonuses.scrapMult, 1);
  const baseRates = getRates(s);
  const baseAtk = getMemberStats(s, s.squad.members[0]).atk;
  for (const id of RARE_SURVIVOR_IDS) unlockRareSurvivorForTest(s, id);
  const b = getRareBonuses(s);
  assert.equal(b.squadAtkMult, 1.06);
  assert.equal(b.scrapMult, 1.08);
  assert.equal(b.foodMult, 1.08);
  assert.equal(b.waterMult, 1.08);
  assert.equal(b.dataMult, 1.10);
  assert.equal(b.defenseMult, 1.10);
  approx(b.damageTakenMult, 1 / 1.10);
  assert.equal(unlockRareSurvivorForTest(s, 'gasmask_vet').ok, false);
  assert.equal(getRareBonuses(s).squadAtkMult, 1.06);
  const mods = getMods(s);
  approx(mods.resMult.scrap, baseMods.resMult.scrap * 1.08, 1e-9);
  approx(mods.resMult.food, baseMods.resMult.food * 1.08, 1e-9);
  approx(mods.resMult.water, baseMods.resMult.water * 1.08, 1e-9);
  approx(getRates(s).prod.scrap, baseRates.prod.scrap * 1.08, 1e-9);
  approx(getRates(s).prod.food, baseRates.prod.food * 1.08, 1e-9);
  approx(getRates(s).prod.water, baseRates.prod.water * 1.08, 1e-9);
  approx(getMemberStats(s, s.squad.members[0]).atk, baseAtk * 1.06, 1e-9);
  const dataState = fresh(6111);
  dataState.buildings.scrapyard = 4; dataState.buildings.wind = 2; dataState.buildings.partsFactory = 2;
  dataState.buildings.research = 1; dataState.jobs.technician = 1;
  give(dataState, { power: 10000, food: 10000, water: 10000 });
  const data0 = getRates(dataState).prod.data;
  assert.ok(data0 > 0);
  unlockRareSurvivorForTest(dataState, 'signal_operator');
  approx(getRates(dataState).prod.data, data0 * 1.10, 1e-9);
});

test('战地军医光环：医官治疗 +10%、血月防线承伤降低 10%', () => {
  const healState = fresh(6112);
  grantTechs(healState, ['squad_expand_2']);
  syncSquad(healState);
  healState.squad.members[0].cls = 'ranger'; healState.squad.members[1].cls = 'medic';
  ensureHp(healState, true);
  const heal0 = getMemberStats(healState, healState.squad.members[1]).heal;
  unlockRareSurvivorForTest(healState, 'field_medic');
  approx(getMemberStats(healState, healState.squad.members[1]).heal, heal0 * 1.10, 0.01, '治疗按现有显示精度四舍五入');
  const make = () => {
    const s = fresh(6113);
    forceSetHordeForTest(s, { active: true, timeLeft: 30, elapsed: 0, defense: 100, defenseMax: 100, zombies: [{ id: 1, kind: 'walker', hp: 1e9, maxHp: 1e9, x: 0.42, lane: 0, speed: 0, dps: 10, attacking: true }], spawnTimer: 99, burstMask: 3 });
    return s;
  };
  const a = make(), b = make();
  unlockRareSurvivorForTest(b, 'field_medic');
  tickHorde(a, 1); tickHorde(b, 1);
  approx(Math.abs(getHordeView(a).defense - getHordeView(b).defense), 10 - 10 / 1.10, 1e-6);
});

test('大迁徙保留 totalPets / discovered / pity，清空临时伴侣与奇遇状态', () => {
  const p = makePrestigeReady(6114);
  p.companions.totalPets = 17; p.companions.buffUntil = 999; p.companions.cooldowns.rust_dog = 88; p.companions.crawlerTimer = 200;
  p.rareRoster = { discovered: ['gasmask_vet', 'well_engineer'], pity: 7, lastUnlocked: { id: 'well_engineer', at: 12 } };
  p.encounter = { nextSpawnIn: 12, active: { type: 'wreck' }, completedCount: 5, lastResult: { kind: 'tip' } };
  const res = prestige(p, 1800000000000);
  assert.equal(res.ok, true);
  const n = res.state;
  assert.equal(n.companions.totalPets, 17);
  assert.equal(n.companions.buffUntil, 0);
  assert.deepEqual(n.companions.cooldowns, { rust_dog: 0, scrap_crawler: 0, patrol_drone: 0 });
  assert.equal(n.companions.crawlerTimer, 0);
  assert.deepEqual(n.rareRoster.discovered, ['gasmask_vet', 'well_engineer']);
  assert.equal(n.rareRoster.pity, 7);
  assert.deepEqual(n.encounter, { nextSpawnIn: 540, active: null, completedCount: 0, lastResult: null });
});

test('公路奇遇首次 540 秒刷新，60% / 40% 分流，停留 60 秒', () => {
  const s = fresh(6115);
  tickEncounters(s, 539.9);
  assert.equal(s.encounter.active, null);
  const r = tickEncounters(s, 0.1);
  assert.equal(r.ok, true);
  assert.ok(['caravan', 'wreck'].includes(r.active.type));
  assert.equal(r.active.remaining, 60);
  assert.equal(r.active.duration, 60);
  const type = r.active.type;
  const after = getEncounterView(s);
  assert.equal(after.active.type, type);
  assert.equal(after.active.offers?.length || 0, type === 'caravan' ? 2 : 0);
});

test('血月期间无奇遇时冻结刷新，已有奇遇仍平稳结束且发小费', () => {
  const s = fresh(6116);
  startHorde(s);
  s.encounter.nextSpawnIn = 0;
  tickEncounters(s, 1);
  assert.equal(s.encounter.active, null);
  assert.equal(s.encounter.nextSpawnIn, 0);
  spawnEncounterForTest(s, 'wreck');
  tickEncounters(s, 59);
  assert.ok(s.encounter.active);
  assert.equal(getHordeView(s).active, true);
  const tip = tickEncounters(s, 1);
  assert.equal(tip.kind, 'tip');
  assert.equal(s.encounter.active, null);
  assert.ok(s.encounter.nextSpawnIn >= 480 && s.encounter.nextSpawnIn <= 720);
});

test('商车按时代生成 2~3 笔报价、每趟限购一笔、扣减到账精确且不可重复', () => {
  const s = fresh(6117);
  s.buildings.scrapyard = 4;
  give(s, { food: 10000, water: 10000, scrap: 100, parts: 0, chips: 0 });
  const spawned = spawnEncounterForTest(s, 'caravan');
  assert.equal(spawned.ok, true);
  const active = spawned.active;
  assert.equal(active.offers.length, 3);
  const offer = active.offers.find(o => o.id === 'caravan_food');
  const before = { ...s.resources };
  const r = buyCaravanOffer(s, offer.id);
  assert.equal(r.ok, true);
  assert.equal(s.resources.food, before.food - offer.cost.food);
  assert.equal(s.resources.parts, before.parts + offer.rewards.parts);
  assert.equal(s.encounter.active, null);
  assert.equal(s.encounter.lastResult.kind, 'trade');
  assert.equal(buyCaravanOffer(s, offer.id).ok, false);
  const s2 = fresh(6118);
  give(s2, { food: 1, water: 10000 });
  spawnEncounterForTest(s2, 'caravan');
  const insufficient = buyCaravanOffer(s2, 'caravan_food');
  assert.equal(insufficient.ok, false);
  assert.ok(s2.encounter.active, '失败不能吞掉奇遇');
});

test('商车装备奖励来自真实 generateItem，报价成本与奖励均无负值', () => {
  const s = fresh(6119);
  give(s, { water: 10000 });
  const { active } = spawnEncounterForTest(s, 'caravan');
  for (const offer of active.offers) {
    for (const v of Object.values(offer.cost)) assert.ok(Number.isFinite(v) && v > 0);
    for (const [k, v] of Object.entries(offer.rewards)) if (k !== 'equipment') assert.ok(Number.isFinite(v) && v >= 0);
  }
  const r = buyCaravanOffer(s, 'caravan_water');
  assert.equal(r.ok, true);
  assert.ok(r.item && ['weapon', 'armor', 'trinket', 'chip'].includes(r.item.slot));
  assert.ok(r.item.quality >= 2 && r.item.stats && Number.isFinite(r.item.stats.atk));
  assert.ok(s.inventory.some(it => it.id === r.item.id), '真实装备已入包');
});

test('残骸拆解按预生成奖励精确到账，真实装备分支可用且只能拆一次', () => {
  const resource = fresh(6120);
  const spawned = spawnEncounterForTest(resource, 'wreck');
  spawned.active.wreckReward = { kind: 'resources', scrap: 321, parts: 17 };
  const before = { ...resource.resources };
  const r = salvageWreck(resource);
  assert.equal(r.ok, true);
  assert.equal(resource.resources.scrap, before.scrap + 321);
  assert.equal(resource.resources.parts, before.parts + 17);
  assert.equal(resource.encounter.active, null);
  assert.equal(salvageWreck(resource).ok, false);
  const gear = fresh(61201);
  const gs = spawnEncounterForTest(gear, 'wreck');
  gs.active.wreckReward = { kind: 'equipment', quality: 3, tier: 2 };
  const gr = salvageWreck(gear);
  assert.equal(gr.ok, true);
  assert.ok(gr.item && gr.item.quality === 3 && gr.item.tier === 2);
  assert.ok(gear.inventory.some(it => it.id === gr.item.id));
});

test('60 秒超时自动发封顶过路小费，零惩罚、零报错、下一轮倒计时重置', () => {
  for (const [seed, expectedCap] of [[6121, null], [6122, 1000]]) {
    const s = fresh(seed);
    s.buildings.scrapyard = 4;
    if (expectedCap) { s.meta.talents.prodMaster = 10; s.meta.dustEarned = 1e6; s.buildings.scrapyard = 1000; }
    spawnEncounterForTest(s, 'wreck');
    const expected = Math.min(1000, Math.max(10, Math.floor(getRates(s).prod.scrap * 15)));
    if (expectedCap) assert.equal(expected, 1000);
    const before = s.resources.scrap;
    const result = tickEncounters(s, 60);
    assert.equal(result.kind, 'tip');
    assert.equal(result.amount, expected);
    assert.equal(s.resources.scrap, before + expected);
    assert.equal(s.encounter.active, null);
    assert.ok(s.encounter.nextSpawnIn >= 480 && s.encounter.nextSpawnIn <= 720);
    assert.equal(s.encounter.lastResult.kind, 'tip');
    assertFiniteState(s, '奇遇超时');
  }
});

test('奇遇生成不推进核心 RNG，正常推进与旧存档事件载荷保持有限', () => {
  const s = fresh(6123);
  const rng = s.rngState;
  spawnEncounterForTest(s, 'caravan');
  assert.equal(s.rngState, rng);
  advanceState(s, 60);
  assertFiniteState(s, '奇遇推进');
  const loaded = normalizeState(JSON.parse(JSON.stringify(s)), 1700000000000);
  allFinite(loaded, '奇遇读档');
  assert.equal(loaded.encounter.active, null);
});

// =========================================================================
console.log(`\n══════════════════════════════════════════════`);
console.log(`  单元测试结果：${passed} 通过 / ${failed} 失败 / 共 ${passed + failed} 项`);
console.log(`══════════════════════════════════════════════`);
if (failed > 0) {
  for (const f of failures) console.error(`\n[FAIL] ${f.name}\n${f.error && f.error.stack ? f.error.stack : f.error}`);
  process.exit(1);
}
