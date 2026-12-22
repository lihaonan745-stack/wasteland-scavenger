#!/usr/bin/env node
// 《废土拾荒》v3.0 Phase 2 独立黑盒 QA（零依赖，node tests/qa-blackbox.mjs）
// 覆盖：离线补产边界 / 零死人红线与无线电收件箱 / 大迁徙不变量 / 旧档迁移与 Base64 导入鲁棒性 / 文案数值一致性
// 说明：全部断言只通过公开的引擎/配置接口执行，不读取 DOM 私有实现；
//       浏览器端的阈值、按钮与文案核验见 tests/qa-blackbox-browser.mjs。

import assert from 'node:assert/strict';
import {
  createInitialState, normalizeState, cloneState, SAVE_KEY, MAX_SURVIVORS,
  INVENTORY_CAP, applyStarterLoadout, START_RESOURCES,
} from '../js/engine/state.js';
import { getRates, getMods, getPhase, hasAuto, getTalent } from '../js/engine/economy.js';
import { tick, advanceState, checkPrestige, calcDustGain, prestige, setRadioProtocol, buyTalent } from '../js/engine/game.js';
import { syncSquad, ensureHp, getSquadStats } from '../js/engine/combat.js';
import { tickEvents, deliverEvent, autoResolveInbox, chooseAIIndex, canChooseEvent } from '../js/engine/events.js';
import { simulateOffline, formatDuration } from '../js/engine/offline.js';
import {
  loadGame, saveGame, exportSave, importSave, encodeBase64, createMemoryStorage, findLegacySave,
} from '../js/engine/save.js';
import { EVENTS, EVENT_MAP, EVENT_INBOX_MAX, EVENT_RETRY_SEC } from '../js/config/events.js';
import { TECHS, TECH_MAP, BASE_OFFLINE_CAP_HOURS, BASE_OFFLINE_EFFICIENCY } from '../js/config/tech.js';
import {
  PRESTIGE_REQ, DUST_BASE, DUST_PER_ZONE, DUST_PER_ARK, DUST_TECH_DIVISOR,
  DUST_MAX_TECH_BONUS, DUST_ARK_MULT, TALENT_MAP, TALENTS,
} from '../js/config/prestige.js';
import { COMBAT_TIMING, ZONES } from '../js/config/zones.js';
import { CLASSES, QUALITIES, SLOTS } from '../js/config/gear.js';
import { ACHIEVEMENT_BONUS_PER_ACH } from '../js/config/achievements.js';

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
const NOW = 1762000000000; // 固定时间戳（2026-11 附近），仅用于可复现测试
function fresh(seed = 1001, now = NOW) { return createInitialState(now, { seed }); }
function grantTechs(s, ids) { for (const id of ids) if (!s.techs.includes(id)) s.techs.push(id); }
function approx(a, b, eps = 1e-6, msg = '') {
  assert.ok(Math.abs(a - b) <= eps, `${msg} 期望 ${b}，实际 ${a}（误差 ${Math.abs(a - b)}）`);
}
function allFinite(obj, label = '') {
  const walk = (v, path) => {
    if (typeof v === 'number') assert.ok(Number.isFinite(v), `${label} ${path} 非有限数：${v}`);
    else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        if (k === '_capture' || k === '_offlineEff') continue;
        walk(v[k], `${path}.${k}`);
      }
    }
  };
  walk(obj, '');
}
function assertSafeState(s, label = '') {
  for (const k of Object.keys(s.resources)) {
    assert.ok(Number.isFinite(s.resources[k]), `${label} 资源 ${k} 非有限：${s.resources[k]}`);
    assert.ok(s.resources[k] >= -1e-9, `${label} 资源 ${k} 为负：${s.resources[k]}`);
  }
  assert.ok(Number.isInteger(s.survivors) && s.survivors >= 1 && s.survivors <= MAX_SURVIVORS, `${label} 人口越界：${s.survivors}`);
  const jobSum = Object.values(s.jobs).reduce((a, b) => a + b, 0);
  assert.ok(jobSum <= s.survivors, `${label} 岗位总数 ${jobSum} > 人口 ${s.survivors}`);
  assert.ok(s.inventory.length <= INVENTORY_CAP, `${label} 背包爆仓：${s.inventory.length}`);
  assert.ok(Number.isFinite(s.combat.timer) && s.combat.timer >= 0, `${label} 战斗计时异常：${s.combat.timer}`);
}

// =========================================================================
section('1. 离线补产边界：60s 阈值语义 / 8-12-18-24h 封顶 / 75% 与沉睡协议 / 12-24h 自动刷图与分解');
// =========================================================================
test('离线引擎 59s / 61s：时长精确写入战报，字段完整且无 NaN（60s 弹窗阈值由浏览器端用例覆盖）', () => {
  const a = fresh(110);
  const ra = simulateOffline(a, 59);
  assert.equal(ra.simulatedSec, 59);
  assert.equal(ra.requestedSec, 59);
  assert.equal(ra.capped, false);
  assert.equal(ra.elapsedText, '59 秒');
  allFinite(ra, '59s 战报');
  const b = fresh(110);
  const rb = simulateOffline(b, 61);
  assert.equal(rb.simulatedSec, 61);
  assert.equal(rb.elapsedText, formatDuration(61));
  assert.equal(rb.elapsedText, '1 分 1 秒');
  assert.equal(rb.efficiency, BASE_OFFLINE_EFFICIENCY);
  assert.ok(rb.kills >= 0 && rb.eventsPending <= EVENT_INBOX_MAX);
  allFinite(rb, '61s 战报');
  assertSafeState(a, '59s 后');
  assertSafeState(b, '61s 后');
  // 0 / 负数 / NaN / Infinity 输入安全
  for (const bad of [0, -10, NaN, Infinity, -Infinity]) {
    const r = simulateOffline(fresh(110), bad);
    assert.equal(r.simulatedSec, 0, `非法时长 ${bad} 应返回 0 秒战报`);
    assert.equal(r.kills, 0);
  }
});

test('离线封顶：默认 8h；读取科技真实上限 12h / 18h / 24h 且截断标记准确', () => {
  const baseMods = getMods(fresh(111));
  assert.equal(BASE_OFFLINE_CAP_HOURS, 8);
  assert.equal(baseMods.offlineCapHours, 8);

  const s = fresh(111);
  grantTechs(s, ['auto_advance']);
  // 默认 8h 封顶：请求 9h → 只结算 8h
  const r8 = simulateOffline(s, 9 * 3600);
  assert.equal(r8.capped, true, '超过 8h 应标记 capped');
  assert.equal(r8.simulatedSec, 8 * 3600);
  assert.equal(r8.requestedSec, 9 * 3600);
  assert.equal(r8.capSec, 8 * 3600);
  allFinite(r8, '8h 截断战报');

  // 离线扩容 I → 12h
  grantTechs(s, ['offline_1']);
  assert.equal(getMods(s).offlineCapHours, 12);
  const r12 = simulateOffline(s, 13 * 3600);
  assert.equal(r12.capped, true);
  assert.equal(r12.simulatedSec, 12 * 3600);
  assert.equal(r12.capSec, 12 * 3600);

  // 离线扩容 II → 18h
  grantTechs(s, ['offline_2']);
  assert.equal(getMods(s).offlineCapHours, 18);
  const r18 = simulateOffline(s, 19 * 3600);
  assert.equal(r18.capped, true);
  assert.equal(r18.simulatedSec, 18 * 3600);

  // 离线扩容 III → 24h：24h 整不截断，超过才截断
  grantTechs(s, ['offline_3']);
  assert.equal(getMods(s).offlineCapHours, 24);
  const r24 = simulateOffline(s, 24 * 3600);
  assert.equal(r24.capped, false, '24h 整不应截断');
  assert.equal(r24.simulatedSec, 24 * 3600);
  assert.equal(r24.capSec, 24 * 3600);
  const r25 = simulateOffline(s, 25 * 3600);
  assert.equal(r25.capped, true);
  assert.equal(r25.simulatedSec, 24 * 3600);
  assertSafeState(s, '24h 离线后');
});

test('离线效率：默认 75% → 沉睡协议 Lv1 87.5% → Lv2 100%，100% 离线收益显著高于默认且比例合理', () => {
  const s = fresh(112);
  assert.equal(BASE_OFFLINE_EFFICIENCY, 0.75);
  assert.equal(getMods(s).offlineEff, 0.75);
  const r0 = simulateOffline(s, 120);
  assert.equal(r0.efficiency, 0.75);

  // 通过真实车队天赋购买路径升级「沉睡协议」Lv1 / Lv2
  const t = fresh(112);
  t.resources.dust = 100;
  const b1 = buyTalent(t, 'sleep');
  assert.equal(b1.ok, true);
  assert.equal(getTalent(t, 'sleep'), 1);
  assert.equal(getMods(t).offlineEff, 0.875);
  const b2 = buyTalent(t, 'sleep');
  assert.equal(b2.ok, true);
  assert.equal(getTalent(t, 'sleep'), 2);
  assert.equal(getMods(t).offlineEff, 1);

  // 同种子同初始状态：75%（无天赋）vs 100%（沉睡协议 Lv2）离线 6 小时
  const a = fresh(113), b = fresh(113);
  grantTechs(a, ['auto_farm', 'auto_advance']);
  grantTechs(b, ['auto_farm', 'auto_advance']);
  b.meta.talents.sleep = 2;
  for (const x of [a, b]) { x.buildings.greenhouse = 3; x.buildings.well = 2; x.jobs = { farmer: 2, water: 1, scavenger: 1, technician: 0 }; }
  const ra = simulateOffline(a, 6 * 3600);
  const rb = simulateOffline(b, 6 * 3600);
  assert.equal(ra.efficiency, 0.75);
  assert.equal(rb.efficiency, 1);
  assert.ok(ra.delta.scrap > 0 && rb.delta.scrap > ra.delta.scrap, '100% 效率废料收益应高于 75%');
  const ratio = rb.delta.scrap / ra.delta.scrap;
  assert.ok(ratio > 1.1 && ratio < 1.6, `100%/75% 废料收益比应在 1.33 附近，实际 ${ratio.toFixed(3)}`);
  assert.ok(rb.delta.food >= ra.delta.food, '食物收益不应低于 75% 效率');
  allFinite(ra, '75% 离线');
  allFinite(rb, '100% 离线');
  assertSafeState(a, '75% 离线后');
  assertSafeState(b, '100% 离线后');
});

// 构造一个中后期强力小队状态（真实引擎公式驱动，仅数值由 QA 设定）
function makeStrongState(seed = 777) {
  const s = createInitialState(NOW, { seed });
  s.survivors = 10;
  s.resources = { food: 2e6, water: 2e6, scrap: 2e6, power: 2e6, parts: 2e5, data: 2e5, chips: 5000, dust: 0 };
  s.buildings = { greenhouse: 12, well: 12, scrapyard: 6, wind: 14, partsFactory: 3, research: 2, tactical: 2, ark: 0 };
  s.jobs = { farmer: 2, water: 2, scavenger: 2, technician: 4 };
  s.techs = ['auto_advance', 'squad_expand_2', 'squad_expand_4', 'offline_1', 'offline_2', 'offline_3'];
  s.progress = {
    zone: 4, floor: 5, maxFloorByZone: [10, 10, 10, 10, 10, 1], unlockedZones: 5,
    bossCleared: [true, true, true, true, false, false], zonesCleared: 4, blocked: null,
  };
  syncSquad(s);
  ensureHp(s, true);
  s.squad.members.forEach((m, i) => {
    m.gear.weapon = { id: `qa_w${i}`, slot: 'weapon', quality: 4, tier: 6, enh: 0, stats: { atk: 15000, hp: 0, crit: 0.3, loot: 0.2, campProd: 0, offline: 0, power: 0 } };
    m.gear.armor = { id: `qa_a${i}`, slot: 'armor', quality: 4, tier: 6, enh: 0, stats: { atk: 0, hp: 60000, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 } };
  });
  return s;
}

test('离线 12h：小队自动刷图，白/绿自动分解不爆仓，蓝/紫/金稀有装备正确入包并写入离线战报', () => {
  const s = makeStrongState(777);
  assert.equal(s.squad.members.length, 4);
  const rep = simulateOffline(s, 12 * 3600);
  assert.equal(rep.simulatedSec, 12 * 3600);
  assert.equal(rep.capped, false);
  assert.ok(rep.kills > 100, `12h 应击杀上百敌人，实际 ${rep.kills}`);
  assert.ok(rep.bossKills >= 1, '应在离线中自动击败 BOSS');
  assert.ok(rep.itemsFound > 100, `12h 应掉落装备，实际 found=${rep.itemsFound}`);
  assert.ok(rep.itemsDismantled > 0, '白/绿装备应自动分解');
  assert.ok(rep.dismantleYield.chips > 0, '分解应产出芯片');
  // 不爆仓
  assert.ok(s.inventory.length <= INVENTORY_CAP, `背包超过上限：${s.inventory.length}`);
  assert.equal(s.inventory.length, INVENTORY_CAP, '长离线后背包应满但不超限（替换最差）');
  // 战报中的保留装备结构完整、品质只含蓝/紫/金，且与最终背包严格一致（不包含已被替换淘汰的旧装）
  assert.ok(Array.isArray(rep.itemsKept) && rep.itemsKept.length > 0);
  assert.ok(rep.itemsKept.length <= INVENTORY_CAP, `战报保留装备数超过背包上限：${rep.itemsKept.length}`);
  const invById = new Map(s.inventory.map(it => [it.id, it]));
  const qSeen = new Set();
  for (const it of rep.itemsKept) {
    assert.ok([2, 3, 4].includes(it.quality), `离线默认设置只保留蓝/紫/金，发现品质 ${it.quality}`);
    assert.ok(SLOTS.includes(it.slot), `装备槽位非法：${it.slot}`);
    assert.ok(typeof it.id === 'string' && typeof it.name === 'string' && it.name.length > 0);
    assert.equal(it.qualityName, QUALITIES[it.quality].name);
    assert.ok(it.name.startsWith(QUALITIES[it.quality].name), `装备名应带品质前缀：${it.name}`);
    assert.equal(typeof it.color, 'string');
    assert.ok(it.stats && typeof it.stats === 'object');
    const invItem = invById.get(it.id);
    assert.ok(invItem, `战报保留装备 ${it.name} 必须真实留在最终背包中`);
    assert.equal(invItem.quality, it.quality, '战报装备品质应与最终背包一致');
    qSeen.add(it.quality);
  }
  assert.ok(qSeen.has(4), '离线高击杀下最终背包应保留金色传说装备');
  // 离线过程中确实产出过蓝/紫/金（图鉴记录），最终背包只保留评分最高的稀有装备
  const codexQs = new Set(Object.keys(s.meta.codex.items).map(k => Number(k.split('_').pop())));
  assert.ok(codexQs.has(2) && codexQs.has(3) && codexQs.has(4), `离线掉落图鉴应涵盖蓝/紫/金，实际 ${[...codexQs].join(',')}`);
  // 当前背包里也确实存在金装，且不应残留白/绿装
  const invQ = new Set(s.inventory.map(it => it.quality));
  assert.ok(invQ.has(4), '离线结束后背包应包含金色传说装备');
  for (const it of s.inventory) assert.ok(it.quality >= 2, `背包不应残留白/绿装，发现品质 ${it.quality}`);
  // 生存与数值（v4.3：动态人口上限随 Phase 提升，BOSS 首通可招募至新上限，但绝不会减少）
  assert.ok(s.survivors >= 10, '离线 12h 后人口不应减少');
  assert.ok(s.survivors <= MAX_SURVIVORS, '离线 12h 后人口不得超过硬上限 24');
  allFinite(rep, '离线 12h 战报');
  assertSafeState(s, '离线 12h 后');
});

test('离线 24h + 自动分解协议开启：蓝色装备被自动分解（不进包/不进战报），紫/金保留', () => {
  const s = makeStrongState(778);
  grantTechs(s, ['auto_dismantle']);
  s.settings.autoDismantle[2] = true;
  const rep = simulateOffline(s, 24 * 3600);
  assert.equal(rep.capped, false);
  assert.equal(rep.simulatedSec, 24 * 3600);
  assert.ok(rep.kills > 100);
  assert.ok(rep.itemsDismantled > 100);
  assert.ok(s.inventory.length <= INVENTORY_CAP);
  assert.ok(rep.itemsKept.length > 0 && rep.itemsKept.length <= INVENTORY_CAP, `战报保留装备数应 ≤ 背包上限，实际 ${rep.itemsKept.length}`);
  const invIds = new Set(s.inventory.map(it => it.id));
  for (const it of rep.itemsKept) {
    assert.ok(it.quality >= 3, `开启蓝装自动分解后战报不应出现蓝色以下，发现品质 ${it.quality}`);
    assert.ok(invIds.has(it.id), `战报装备 ${it.name} 必须真实留在最终背包中`);
  }
  assert.ok(rep.itemsKept.some(it => it.quality === 4), '应保留金色装备');
  // 24h 高击杀最终背包由评分最高的金装占满；图鉴证明过程中掉落过紫/金
  const codexQs = new Set(Object.keys(s.meta.codex.items).map(k => Number(k.split('_').pop())));
  assert.ok(codexQs.has(3) && codexQs.has(4), '图鉴应涵盖紫/金装备掉落');
  for (const it of s.inventory) assert.ok(it.quality >= 3, '背包中不应有蓝装（已开启自动分解）');
  allFinite(rep, '离线 24h 战报');
  assertSafeState(s, '离线 24h 后');
});

// =========================================================================
section('2. 零死人红线 & 无线电收件箱');
// =========================================================================
test('断供 1 小时（食物/净水/电力全为 0）：人口 100% 零减少，补给档位降为枯竭 25%，资源非负', () => {
  const s = fresh(201);
  s.prestigeCount = 1; // v4.3：非首轮（关闭新手 12h 补给保底）以验证原始枯竭档位
  s.survivors = 6;
  s.jobs = { farmer: 2, water: 2, scavenger: 1, technician: 1 };
  s.buildings = { greenhouse: 0, well: 0, scrapyard: 4, wind: 0, partsFactory: 2, research: 0, tactical: 0, ark: 0 };
  assert.equal(getPhase(s), 3, '应进入 Phase 3 以启用电力扣减');
  s.resources = { food: 0, water: 0, scrap: 50, power: 0, parts: 0, data: 0, chips: 0, dust: 0 };
  s.progress.zone = 0; s.progress.floor = 1;
  s.combat.mode = 'rest'; s.combat.timer = 1e9; // 冻结战斗，隔离经济断供测试
  const beforePop = s.survivors;
  const r0 = getRates(s);
  assert.equal(r0.eff, 0.25, '三项全断供应为枯竭 25%');
  assert.equal(r0.tiers.food, 0.25);
  assert.equal(r0.tiers.water, 0.25);
  assert.equal(r0.tiers.power, 0.25);
  advanceState(s, 3600);
  assert.equal(s.survivors, beforePop, '断供 1 小时后人口必须 100% 保留');
  assert.equal(s.survivors, 6);
  assertSafeState(s, '断供 1h 后');
  // 紧缺 50% 档位也存在：食物只够撑 30 秒，其余充足
  const t = fresh(202);
  t.prestigeCount = 1; // v4.3：非首轮（关闭新手 12h 补给保底）
  t.resources.food = 2; t.resources.water = 1000;
  t.jobs = { farmer: 0, water: 1, scavenger: 2, technician: 1 };
  t.combat.mode = 'rest'; t.combat.timer = 1e9; // 冻结战斗，隔离经济断供测试
  const rt = getRates(t);
  assert.equal(rt.tiers.food, 0.5, '紧缺档位应为 50%');
  advanceState(t, 120);
  assert.equal(t.resources.food, 0);
  assert.equal(t.survivors, 4, '紧缺到枯竭全程零死亡');
  assert.equal(getRates(t).tiers.food, 0.25);
});

test('断供时小队休整时间延长：充足 10s vs 断供 20s（并受战地救援 -20% 影响为 8s/16s）', () => {
  function timerAfterWipe({ food, water, withMedicine = false }) {
    const s = fresh(203);
    if (withMedicine) grantTechs(s, ['field_medicine']);
    s.resources.food = food; s.resources.water = water;
    // 用 1 人小队单挑终局 BOSS，确保首回合全队倒地进入休整（不改变 bossCleared 以保持 1 人槽位）
    s.progress = {
      zone: 5, floor: 10, maxFloorByZone: [10, 10, 10, 10, 10, 10], unlockedZones: 1,
      bossCleared: [false, false, false, false, false, false], zonesCleared: 0, blocked: null,
    };
    s.combat.mode = 'search';
    s.combat.timer = 0.01;
    let guard = 0;
    while (s.combat.mode !== 'rest' && guard++ < 300) tick(s, 1);
    assert.equal(s.combat.mode, 'rest', '弱小队挑战终局 BOSS 应触发全队倒地休整');
    return s.combat.timer;
  }
  const supplied = timerAfterWipe({ food: 1e6, water: 1e6 });
  const shortage = timerAfterWipe({ food: 0, water: 0 });
  assert.equal(supplied, COMBAT_TIMING.restSec, '充足时休整应为 10s');
  assert.equal(shortage, COMBAT_TIMING.restPenaltySec, '断供降效时休整应为 20s');
  assert.ok(shortage > supplied);
  assert.equal(timerAfterWipe({ food: 1e6, water: 1e6, withMedicine: true }), +(COMBAT_TIMING.restSec * 0.8).toFixed(2), '战地救援使休整 -20% → 8s');
  assert.equal(timerAfterWipe({ food: 0, water: 0, withMedicine: true }), +(COMBAT_TIMING.restPenaltySec * 0.8).toFixed(2), '断供 + 战地救援 → 16s');
});

test('无线电收件箱：最多囤 5 条、不溢出、不重复；满箱 30s 重试；新电报不会强制弹窗（无 UI 依赖）', () => {
  const s = fresh(211);
  s.events.timer = 0;
  let maxLen = 0;
  for (let i = 0; i < 2500; i++) {
    tick(s, 1);
    maxLen = Math.max(maxLen, s.events.inbox.length);
    assert.ok(s.events.inbox.length <= EVENT_INBOX_MAX, `第 ${i}s 收件箱溢出：${s.events.inbox.length}`);
  }
  assert.equal(maxLen, EVENT_INBOX_MAX, '应能囤满 5 条');
  assert.equal(s.events.inbox.length, EVENT_INBOX_MAX);
  assert.equal(s.events.seq, EVENT_INBOX_MAX + 1, '满箱后不应再消耗序号/重复投递');
  const ids = s.events.inbox.map(e => e.eventId);
  assert.equal(new Set(ids).size, ids.length, '收件箱内不应出现重复电报');
  assert.ok(ids.every(id => !!EVENT_MAP[id]));
  // 满箱重试节奏：timer 到 0 后重置为 30s，不新增
  s.events.timer = 0;
  tickEvents(s, 0.5);
  assert.equal(s.events.inbox.length, EVENT_INBOX_MAX);
  assert.equal(s.events.timer, EVENT_RETRY_SEC, '满箱应延迟 30s 再试');
  s.events.timer = 0.1;
  tickEvents(s, 1);
  assert.equal(s.events.inbox.length, EVENT_INBOX_MAX);
  assert.equal(s.events.timer, EVENT_RETRY_SEC);
  // 直接投递也受 5 条上限拦截
  assert.equal(deliverEvent(s, 'caravan'), null, '满箱时 deliverEvent 应返回 null');
});

test('无线电自动协议：安全/均衡/进取三档均按标签正确自动结算（12 条事件 × 3 协议）', () => {
  assert.equal(EVENTS.length, 12);
  for (const ev of EVENTS) {
    for (const tag of ['safe', 'balanced', 'bold']) {
      assert.ok(ev.choices.some(c => c.tag === tag), `${ev.id} 缺少 ${tag} 选项`);
    }
  }
  const results = { safe: 0, balanced: 0, bold: 0 };
  for (const proto of ['safe', 'balanced', 'bold']) {
    for (const ev of EVENTS) {
      const s = fresh(221);
      grantTechs(s, ['radio_ai']);
      assert.equal(getMods(s).radioAI, true);
      s.resources = { food: 9999, water: 9999, scrap: 9999, power: 9999, parts: 9999, data: 9999, chips: 999, dust: 0 };
      s.settings.radioProtocol = proto;
      const entry = deliverEvent(s, ev.id);
      assert.ok(entry, '投递应成功');
      const n = autoResolveInbox(s);
      assert.equal(n, 1, `${proto}/${ev.id} 应自动结算 1 条`);
      assert.equal(s.events.inbox.length, 0);
      assert.equal(s.runStats.eventsResolved, 1);
      const h = s.events.history[s.events.history.length - 1];
      assert.equal(h.eventId, ev.id);
      const chosen = ev.choices[h.choice];
      assert.equal(chosen.tag, proto, `${proto}/${ev.id} 应优先选 ${proto}，实际 ${chosen.tag}`);
      assert.equal(h.tag, proto);
      allFinite(s, `${proto}/${ev.id}`);
      assertSafeState(s, `${proto}/${ev.id}`);
      results[proto]++;
    }
  }
  assert.deepEqual(results, { safe: 12, balanced: 12, bold: 12 });
});

test('无线电自动协议：资源不足自动降级到免费选项；切换协议立即清算收件箱；新到电报自动处理', () => {
  // 每条事件都至少存在一个免费（无 cost）选项
  for (const ev of EVENTS) {
    assert.ok(ev.choices.some(c => !c.cost || Object.keys(c.cost).length === 0), `${ev.id} 缺少免费兜底选项`);
  }
  for (const proto of ['safe', 'balanced', 'bold']) {
    for (const ev of EVENTS) {
      const s = fresh(222);
      grantTechs(s, ['radio_ai']);
      // 资源全 0，确保付不起任何有 cost 的选项
      s.resources = { food: 0, water: 0, scrap: 0, power: 0, parts: 0, data: 0, chips: 0, dust: 0 };
      s.settings.radioProtocol = proto;
      deliverEvent(s, ev.id);
      const idx = chooseAIIndex(s, ev, proto);
      const chosen = ev.choices[idx];
      assert.ok(!chosen.cost || Object.keys(chosen.cost).length === 0, `${proto}/${ev.id} 资源不足时应降级到免费项`);
      assert.equal(canChooseEvent(s, ev.id, idx), true);
      const n = autoResolveInbox(s);
      assert.equal(n, 1, `${proto}/${ev.id} 降级后应结算`);
      assert.equal(s.events.inbox.length, 0);
      assertSafeState(s, `${proto}/${ev.id} 降级`);
    }
  }
  // 切换协议立即清算已有收件箱
  const s = fresh(223);
  grantTechs(s, ['radio_ai']);
  s.resources = { food: 999, water: 999, scrap: 999, power: 999, parts: 999, data: 999, chips: 99, dust: 0 };
  deliverEvent(s, 'caravan');
  deliverEvent(s, 'supply_crate');
  assert.equal(s.events.inbox.length, 2);
  const r = setRadioProtocol(s, 'bold');
  assert.equal(r.ok, true);
  assert.equal(r.autoResolved, 2, '切换协议应立即清算 2 条电报');
  assert.equal(s.events.inbox.length, 0);
  assert.equal(s.settings.radioProtocol, 'bold');
  // 新电报到达时自动处理
  s.events.timer = 0.05;
  tick(s, 1);
  assert.ok(s.events.inbox.length === 0, '解锁无线电自动协议后，新到电报不应停留在收件箱');
  assert.ok(s.runStats.eventsResolved >= 3);
  allFinite(s, '无线电自动协议');
});

// =========================================================================
section('3. 大迁徙（Prestige）门槛与多周目不变量');
// =========================================================================
function makePrestigeReady(seed = 500, opts = {}) {
  const s = fresh(seed);
  s.survivors = 6;
  s.jobs = { farmer: 2, water: 1, scavenger: 2, technician: 1 };
  s.resources = { food: 5000, water: 5000, scrap: 40000, power: 2000, parts: 1000, data: 1000, chips: 500, dust: 7 };
  // v4.3：默认使用非跨轮永久科技，避免默认夹具带入永久科技影响旧用例
  const techIds = opts.techs || TECHS.slice(0, 14).filter(t => !t.permanentAcrossRuns).map(t => t.id);
  s.techs = [...techIds];
  s.runStats.techsResearched = opts.techsResearched ?? 12;
  s.runStats.scrapEarned = 30000;
  s.runStats.kills = 321;
  s.runStats.bossKills = 33;
  s.buildings = { greenhouse: 3, well: 2, scrapyard: 5, wind: 3, partsFactory: 2, research: 1, tactical: 2, ark: 1 };
  s.progress = {
    zone: 3, floor: 2, maxFloorByZone: [10, 10, 10, 2, 0, 0], unlockedZones: 4,
    bossCleared: [true, true, true, false, false, false], zonesCleared: 3, blocked: null,
  };
  s.meta.talents = opts.talents || { ember: 1, prodMaster: 1, memory: 1, pioneer: 1, sleep: 1, discount: 1 };
  s.meta.achievements = { scrap_100: true, zone_1: true, builder_10: true, zone_2: true };
  s.meta.codex = { zones: { store: true, subway: true }, items: { weapon_3: true, armor_4: true }, bestQuality: 4 };
  s.meta.dustEarned = 11;
  s.stats.prestiges = 0;
  s.prestigeCount = 0; // v4.3：默认夹具为第 1 轮（T3 + 12 科技 + 方舟 1）
  syncSquad(s);
  ensureHp(s, true);
  return s;
}

test('大迁徙门槛：4 项里程碑逐项临界校验，任一不达标即不可迁徙', () => {
  const s = makePrestigeReady(501);
  const chk = checkPrestige(s);
  assert.equal(chk.eligible, true);
  assert.equal(chk.items.length, 4);
  assert.deepEqual(chk.items.map(i => i.key), ['zones', 'ark', 'techs', 'scrap']);
  // 逐项压到门槛以下
  const below = [
    { key: 'zones', apply: (x) => { x.progress.zonesCleared = PRESTIGE_REQ.zonesCleared - 1; } },
    { key: 'ark', apply: (x) => { x.buildings.ark = PRESTIGE_REQ.arkLevel - 1; } },
    { key: 'techs', apply: (x) => { x.techs = x.techs.slice(0, PRESTIGE_REQ.techsResearched - 1); x.runStats.techsResearched = PRESTIGE_REQ.techsResearched - 1; } },
    { key: 'scrap', apply: (x) => { x.runStats.scrapEarned = PRESTIGE_REQ.scrapEarned - 1; } },
  ];
  for (const b of below) {
    const x = makePrestigeReady(501);
    b.apply(x);
    const c = checkPrestige(x);
    assert.equal(c.eligible, false, `${b.key} 低于门槛时应不可迁徙`);
    assert.equal(c.items.find(i => i.key === b.key).ok, false, `${b.key} 应标记未达标`);
    assert.equal(prestige(x, NOW).ok, false, `${b.key} 未达标时 prestige() 应拒绝`);
  }
  // 恰好等于门槛时通过
  const exact = makePrestigeReady(501);
  exact.progress.zonesCleared = PRESTIGE_REQ.zonesCleared;
  exact.buildings.ark = PRESTIGE_REQ.arkLevel;
  exact.runStats.techsResearched = PRESTIGE_REQ.techsResearched;
  exact.runStats.scrapEarned = PRESTIGE_REQ.scrapEarned;
  assert.equal(checkPrestige(exact).eligible, true);
});

test('辐尘公式与配置常量一致：3 区 + 方舟 1 + 12 科技 → 13 枚', () => {
  const s = makePrestigeReady(502);
  const techBonus = Math.min(DUST_MAX_TECH_BONUS, Math.floor(12 / DUST_TECH_DIVISOR));
  const expected = Math.max(1, Math.floor((DUST_BASE + DUST_PER_ZONE * 3 + DUST_PER_ARK * 1 + techBonus) * (1 + DUST_ARK_MULT * 1)));
  assert.equal(expected, 13);
  assert.equal(calcDustGain(s), expected);
  // 无通关区域时保底 0
  const empty = fresh(502);
  assert.equal(calcDustGain(empty), 0);
});

test('大迁徙重置本轮进度并保留局外永久项（历史辐尘/天赋/成就/图鉴）', () => {
  const prev = makePrestigeReady(503);
  prev.runStats.techsResearched = 14;
  const dustGain = calcDustGain(prev);
  const prevTechs = prev.techs.slice();
  const prevAchievements = { ...prev.meta.achievements };
  const prevCodex = JSON.parse(JSON.stringify(prev.meta.codex));
  const prevTalents = { ...prev.meta.talents };
  const prevDustEarned = prev.meta.dustEarned;
  const r = prestige(prev, NOW + 1000);
  assert.equal(r.ok, true);
  assert.equal(r.dust, dustGain);
  const next = r.state;
  // 重置项
  assert.equal(next.prestigeCount, 1, '迁徙次数 +1');
  assert.equal(next.progress.zonesCleared, 0);
  assert.equal(next.progress.zone, 0);
  assert.equal(next.progress.floor, 1);
  assert.equal(next.progress.unlockedZones, 1);
  assert.deepEqual(next.progress.bossCleared, [false, false, false, false, false, false]);
  assert.equal(next.squad.members.length, 1, '小队重置为 1 人');
  assert.equal(next.runStats.techsResearched, 0);
  assert.equal(next.runStats.scrapEarned, 0);
  assert.equal(next.runStats.kills, 0);
  assert.equal(next.runStats.bossKills, 0);
  assert.equal(next.stats.buildingLevels, 3, '余烬火种 Lv1 赠送 3 座 Lv1 建筑');
  // 保留项
  assert.deepEqual(next.meta.achievements, prevAchievements, '成就永久保留');
  assert.deepEqual(next.meta.codex, prevCodex, '图鉴永久保留');
  assert.deepEqual(next.meta.talents, prevTalents, '车队天赋永久保留');
  assert.equal(next.meta.dustEarned, prevDustEarned + dustGain, '历史辐尘累计保留');
  assert.equal(next.resources.dust, 7 + dustGain, '持有辐尘 = 原有 + 本次获取');
  assert.equal(next.stats.prestiges, 1);
  // 余烬火种 Lv1：温室菜棚 / 深井水站 / 废料拆解场 Lv1 + 资源赠送
  assert.equal(next.buildings.greenhouse, 1);
  assert.equal(next.buildings.well, 1);
  assert.equal(next.buildings.scrapyard, 1);
  for (const k of ['wind', 'partsFactory', 'research', 'tactical', 'ark']) assert.equal(next.buildings[k], 0, `${k} 应重置为 0`);
  assert.equal(next.resources.food, START_RESOURCES.food + 120);
  assert.equal(next.resources.water, START_RESOURCES.water + 100);
  assert.equal(next.resources.scrap, START_RESOURCES.scrap + 60);
  for (const k of ['power', 'parts', 'data', 'chips']) assert.equal(next.resources[k], 0, `${k} 应重置为 0`);
  // 文明残卷：保留最近 3 项科技（原 techs 最后 3 项），其余清空；跨轮永久科技同样保留并去重
  const expectedKept = prevTechs.slice(-3);
  const expectedPermanent = prevTechs.filter(id => TECH_MAP[id]?.permanentAcrossRuns);
  const expectedTechs = [...new Set([...expectedPermanent, ...expectedKept])];
  assert.deepEqual(next.techs.slice().sort(), expectedTechs.slice().sort(), '应保留最近 3 项科技 + 跨轮永久科技');
  assert.deepEqual(next.keptTechs, expectedKept);
  // 新一周目尚未满足任何迁徙里程碑
  assert.equal(checkPrestige(next).eligible, false);
  assertSafeState(next, '迁徙后新一轮');
});

test('文明残卷 / 余烬火种 / 先驱视野：起始加成天赋各自生效且边界正确', () => {
  // 无记忆天赋：科技清空
  const noMemory = makePrestigeReady(504, { talents: { ember: 0, pioneer: 0 }, techs: TECHS.slice(0, 14).filter(t => !t.permanentAcrossRuns).map(t => t.id), techsResearched: 14 });
  const r1 = prestige(noMemory, NOW);
  assert.equal(r1.ok, true);
  assert.equal(r1.state.techs.length, 0, '未拥有文明残卷时科技应全部清空');
  assert.equal(r1.state.buildings.greenhouse, 0, '无余烬火种不赠送建筑');
  assert.equal(r1.state.resources.food, START_RESOURCES.food);
  const m1 = getMods(r1.state);
  assert.equal(m1.autoFarm, false, '无先驱视野/科技时不应自动托管农场');
  assert.equal(m1.autoAdvance, false);
  assert.equal(m1.autoBalance, false);

  // 余烬火种 Lv2：建筑 Lv2、食物 +240 / 净水 +200 / 废料 +120
  const ember2 = makePrestigeReady(505, { talents: { ember: 2 }, techsResearched: 14 });
  const r2 = prestige(ember2, NOW);
  assert.equal(r2.ok, true);
  assert.equal(r2.state.buildings.greenhouse, 2);
  assert.equal(r2.state.buildings.well, 2);
  assert.equal(r2.state.buildings.scrapyard, 2);
  assert.equal(r2.state.resources.food, START_RESOURCES.food + 240);
  assert.equal(r2.state.resources.water, START_RESOURCES.water + 200);
  assert.equal(r2.state.resources.scrap, START_RESOURCES.scrap + 120);
  assert.equal(r2.state.techs.length, 0, '无文明残卷时科技清空');

  // 先驱视野 Lv1：下一轮开局自动托管 农场/自动推进/自动均衡
  const pioneer = makePrestigeReady(506, { talents: { pioneer: 1 }, techsResearched: 14, techs: TECHS.filter(t => t.branch !== 'automation' && !t.permanentAcrossRuns).map(t => t.id) });
  const r3 = prestige(pioneer, NOW);
  assert.equal(r3.ok, true);
  const m3 = getMods(r3.state);
  assert.equal(m3.autoFarm, true, '先驱视野应让开局自动耕种生效');
  assert.equal(m3.autoAdvance, true, '先驱视野应让开局自动推进生效');
  assert.equal(m3.autoBalance, true, '先驱视野应让开局自动均衡人力生效');
  assert.equal(hasAuto(r3.state, 'farm'), true);
  assert.equal(hasAuto(r3.state, 'advance'), true);
  assert.equal(hasAuto(r3.state, 'balance'), true);
  // 先驱视野不应赠送科技
  assert.equal(r3.state.techs.length, 0);
});

test('多周目不变量：连续两次迁徙后成就/图鉴/天赋持续保留、辐尘累计可复算', () => {
  const s1 = makePrestigeReady(507, { techsResearched: 14 });
  const r1 = prestige(s1, NOW + 1000);
  assert.equal(r1.ok, true);
  const s2 = r1.state;
  // 第二轮重新达成迁徙条件（v4.3 第 2 轮门槛：T4 锈蚀工业区 + 15 科技 + 方舟 1）
  s2.buildings = { greenhouse: 4, well: 3, scrapyard: 6, wind: 2, partsFactory: 2, research: 1, tactical: 1, ark: 1 };
  s2.progress = {
    zone: 4, floor: 4, maxFloorByZone: [10, 10, 10, 10, 4, 0], unlockedZones: 5,
    bossCleared: [true, true, true, true, false, false], zonesCleared: 4, blocked: null,
  };
  s2.runStats.techsResearched = 15;
  s2.techs = TECHS.filter(t => !t.permanentAcrossRuns && !t.id.startsWith('squad_expand')).slice(0, 15).map(t => t.id);
  s2.runStats.scrapEarned = 35000;
  s2.meta.achievements.zone_2 = true;
  s2.meta.codex.zones.hospital = true;
  const dust1 = r1.dust;
  const dust2 = calcDustGain(s2);
  const achBefore = { ...s2.meta.achievements };
  const codexBefore = JSON.parse(JSON.stringify(s2.meta.codex));
  const talentsBefore = { ...s2.meta.talents };
  const r2 = prestige(s2, NOW + 5000);
  assert.equal(r2.ok, true);
  assert.equal(r2.dust, dust2);
  const s3 = r2.state;
  assert.equal(s3.prestigeCount, 2);
  assert.deepEqual(s3.meta.achievements, achBefore);
  assert.deepEqual(s3.meta.codex, codexBefore);
  assert.deepEqual(s3.meta.talents, talentsBefore);
  assert.equal(s3.meta.dustEarned, 11 + dust1 + dust2);
  const heldDust = 7 + dust1 + dust2;
  assert.equal(s3.resources.dust, heldDust);
  assert.equal(s3.progress.zonesCleared, 0);
  assert.equal(s3.squad.members.length, 1);
  assert.equal(s3.buildings.greenhouse, 1, '余烬火种仍在后续周目生效');
  assertSafeState(s3, '第二次迁徙后');
});

// =========================================================================
section('4. 旧版 v2.1 存档迁移 & Base64 导入鲁棒性');
// =========================================================================
const V21_RAW = JSON.stringify({
  day: 12, run: 2, rad: 36, survivor: 5, food: 480, water: 310, scrap: 220,
  jobs: { farmer: 1, well: 1, scav: 1 }, lv: { farm: 2, well: 1, yard: 1, radio: 0 },
  plots: [{ progress: 0.2, ready: false, planted: true }], waterCd: 0, missions: [], squadSize: 2,
  stats: { harvest: 500, exped: 10, deaths: 0, recruited: 2 }, ach: {},
  shop: { plow: false, pump: false, dog: false, pack: false, fridge: false, radio2: false },
  tutorial: 1, sound: true, eventCd: 45, lastTick: NOW - 30000,
});

test('旧版 v2.1（wasteland_scavenger_v3）自动迁移：发一次旧世界先驱礼包、旧 key 备份后移除', () => {
  const storage = createMemoryStorage({ wasteland_scavenger_v3: V21_RAW });
  const r1 = loadGame(storage, NOW);
  assert.equal(r1.migrated, true);
  assert.equal(r1.loaded, false);
  assert.equal(r1.fresh, true);
  assert.equal(r1.legacyKey, 'wasteland_scavenger_v3');
  assert.equal(r1.state.meta.veteranGift, true);
  assert.equal(r1.state.meta.legacyKeyFound, true);
  // 礼包：食物+200 净水+200 废料+300 芯片+20 零件+15
  assert.equal(r1.state.resources.food, START_RESOURCES.food + 200);
  assert.equal(r1.state.resources.water, START_RESOURCES.water + 200);
  assert.equal(r1.state.resources.scrap, START_RESOURCES.scrap + 300);
  assert.equal(r1.state.resources.chips, 20);
  assert.equal(r1.state.resources.parts, 15);
  // 旧 key 已备份为 _backup 并移除；迁移后立即写入新 key（无需等待 5 秒自动存盘）
  const dump = storage._dump();
  assert.equal(dump.wasteland_scavenger_v3, undefined);
  assert.equal(dump.wasteland_scavenger_v3_backup, V21_RAW);
  assert.equal(findLegacySave(storage), null);
  assert.ok(storage.getItem(SAVE_KEY), '迁移后应立即落盘到新 key');
  // 再次存盘仍正常
  const saved = saveGame(r1.state, storage, NOW + 1000);
  assert.equal(saved, true);
  assert.ok(storage.getItem(SAVE_KEY));
  // 刷新后：从新 key 读取，不再迁移、不再重复发礼包
  const r2 = loadGame(storage, NOW + 2000);
  assert.equal(r2.loaded, true);
  assert.equal(r2.migrated, false);
  assert.equal(r2.fresh, false);
  assert.equal(r2.state.meta.veteranGift, true);
  assert.equal(r2.state.resources.food, START_RESOURCES.food + 200, '刷新后不得重复发放礼包');
  assert.equal(r2.state.resources.scrap, START_RESOURCES.scrap + 300);
  // 旧版 v2 key 也能识别迁移
  const v2Raw = JSON.stringify({ version: 2, survivors: 3, food: 10, water: 10, scrap: 10 });
  const st2 = createMemoryStorage({ wasteland_scavenger_v2: v2Raw });
  const r3 = loadGame(st2, NOW);
  assert.equal(r3.migrated, true);
  assert.equal(r3.legacyKey, 'wasteland_scavenger_v2');
  assert.equal(r3.state.meta.veteranGift, true);
  allFinite(r1.state, '迁移后状态');
  assertSafeState(r1.state, '迁移后状态');
});

test('旧档迁移后立即落盘：未手动 saveGame 直接刷新/崩溃，新档与礼包仍完整保留且不重复发放', () => {
  const storage = createMemoryStorage({ wasteland_scavenger_v3: V21_RAW });
  const r1 = loadGame(storage, NOW);
  assert.equal(r1.migrated, true);
  // 不手动调用 saveGame，直接再次 loadGame（模拟迁移后立刻刷新/异常退出）
  const r2 = loadGame(storage, NOW + 500);
  assert.ok(r2.state, '第二次读取必须有合法状态');
  assert.equal(r2.loaded, true, '迁移后应立即落盘，二次读取直接命中新 key');
  assert.equal(r2.migrated, false, '不应再次触发迁移');
  assert.equal(r2.state.meta.veteranGift, true, '礼包在崩溃重启后仍保留');
  assert.equal(r2.state.resources.food, START_RESOURCES.food + 200, '礼包不被重复发放');
  assert.equal(r2.state.resources.water, START_RESOURCES.water + 200);
  assert.equal(r2.state.resources.scrap, START_RESOURCES.scrap + 300);
  assert.equal(r2.state.resources.chips, 20);
  assert.equal(r2.state.resources.parts, 15);
  assertSafeState(r2.state, '二次读取状态');
  assert.equal(loadGame(createMemoryStorage(), NOW).fresh, true);
});

test('主存档损坏时：有旧档则迁移礼包，无旧档则回到全新状态且不抛异常', () => {
  const withLegacy = createMemoryStorage({ [SAVE_KEY]: '{broken-json', wasteland_scavenger_v3: V21_RAW });
  const r1 = loadGame(withLegacy, NOW);
  assert.equal(r1.migrated, true);
  assert.equal(r1.state.meta.veteranGift, true);
  const noLegacy = createMemoryStorage({ [SAVE_KEY]: '{"resources":null}' });
  const r2 = loadGame(noLegacy, NOW);
  assert.equal(r2.fresh, true);
  assert.equal(r2.migrated, false);
  assert.ok(r2.state && r2.state.resources.food === START_RESOURCES.food);
  assertSafeState(r2.state, '损坏存档回退');
});

test('Base64 导入：空串/乱码/截断 JSON/缺字段/非对象 一律优雅拦截并报错', () => {
  const invalidInputs = [
    '', '   ', '!!!not-base64!!!', '====',
    encodeBase64('{"resources":'),              // 截断 JSON
    encodeBase64('not json'),
    encodeBase64('{"foo":1}'),                   // 缺 resources 字段
    encodeBase64('{"buildings":{"greenhouse":2}}'),
    encodeBase64('[]'),
    encodeBase64('null'),
    encodeBase64('"a string"'),
    encodeBase64('123'),
    encodeBase64('{"resources":null}'),
    encodeBase64('{"resources":"oops"}'),
    encodeBase64('{"resources":[]}'),            // resources 类型错误（数组）
    encodeBase64('{"resources":[1,2,3]}'),
    encodeBase64('{"resources":{"food":NaN}}'),  // 非法 JSON 字面量
  ];
  for (const code of invalidInputs) {
    const r = importSave(code, NOW);
    assert.equal(r.ok, false, `非法导入应被拒绝：${JSON.stringify(String(code).slice(0, 30))}`);
    assert.ok(typeof r.reason === 'string' && r.reason.length > 0, '拒绝时应给出原因');
  }
});

test('Base64 导入：带 NaN/Infinity/负数的恶意 JSON 安全规范化，不破坏当前存档', () => {
  const evilJson = '{"resources":{"food":-999,"water":1e400,"scrap":"NaN","power":null,"parts":"1e309","data":-0.5,"chips":1e300,"dust":-10}'
    + ',"survivors":-50,"jobs":{"farmer":999,"water":-3,"scavenger":"x","technician":2}'
    + ',"buildings":{"greenhouse":-2,"well":999999},"techs":["crop_rotation",123,null,"crop_rotation"]'
    + ',"squad":{"members":"oops"},"inventory":[{"slot":"weapon","quality":99,"tier":-9,"enh":99,"stats":{"atk":"NaN","hp":-5}}]'
    + ',"progress":{"zone":99,"floor":-9,"maxFloorByZone":[-1],"bossCleared":"x"}'
    + ',"events":{"inbox":[{"eventId":"caravan","uid":-1}],"timer":-5}'
    + ',"meta":{"talents":{"ember":99,"bogus":3},"codex":{"bestQuality":99}},"prestigeCount":-5}';
  const r = importSave(encodeBase64(evilJson), NOW);
  assert.equal(r.ok, true, '可规范化修复的恶意字段应返回 ok（内部必须洗净）');
  const s = r.state;
  assert.ok(Number.isFinite(s.resources.food) && s.resources.food >= 0);
  assert.ok(Number.isFinite(s.resources.water) && s.resources.water >= 0);
  assert.ok(Number.isFinite(s.resources.scrap) && s.resources.scrap >= 0);
  assert.ok(Number.isFinite(s.resources.parts) && s.resources.parts >= 0);
  assert.equal(s.resources.data, 0);
  assert.equal(s.resources.dust, 0);
  assert.ok(s.survivors >= 1 && s.survivors <= MAX_SURVIVORS);
  const jobSum = Object.values(s.jobs).reduce((a, b) => a + b, 0);
  assert.ok(jobSum <= s.survivors, '岗位总数应被收敛到人口以内');
  assert.ok(Number.isInteger(s.buildings.greenhouse) && s.buildings.greenhouse >= 0);
  assert.deepEqual(s.techs, ['crop_rotation'], '非法/重复科技应被剔除');
  assert.equal(s.squad.members.length, 1, '非法小队字段应回退到 1 名队员');
  assert.equal(s.inventory.length, 1);
  assert.ok(s.progress.zone >= 0 && s.progress.zone <= 5);
  assert.ok(s.progress.floor >= 1 && s.progress.floor <= 10);
  assert.ok(s.meta.talents.ember >= 0 && s.meta.talents.ember <= 10);
  assert.equal(s.meta.talents.bogus, undefined, '未定义天赋应被剔除');
  assert.ok(s.meta.codex.bestQuality >= 0 && s.meta.codex.bestQuality <= 4);
  assert.ok(s.prestigeCount >= 0);
  assertSafeState(s, '恶意 JSON 规范化');
  allFinite(s, '恶意 JSON 规范化');
  // JSON 序列化后不应出现 NaN/Infinity/null 等非法数值
  const round = JSON.parse(JSON.stringify(s));
  assert.ok(!/NaN|Infinity/.test(JSON.stringify(round)), '规范化后状态不得含 NaN/Infinity');
  // 规范化后仍可正常运行
  advanceState(s, 60);
  assertSafeState(s, '恶意 JSON 状态运行 60s 后');

  // 导入失败/尝试导入不得触碰当前存档
  const cur = fresh(601);
  advanceState(cur, 120);
  cur.resources.scrap = 12345.5;
  cur.techs.push('crop_rotation');
  const storage = createMemoryStorage();
  saveGame(cur, storage, NOW);
  const before = storage.getItem(SAVE_KEY);
  const beforeExport = exportSave(cur);
  for (const bad of ['', 'garbage', encodeBase64('{"resources":[]}'), encodeBase64('{broken')]) {
    const rr = importSave(bad, NOW + 10);
    assert.equal(rr.ok, false);
    assert.equal(storage.getItem(SAVE_KEY), before, '失败的导入不得改写 localStorage');
  }
  const reload = loadGame(storage, NOW + 20);
  assert.equal(reload.loaded, true);
  assert.equal(reload.state.resources.scrap, 12345.5);
  assert.deepEqual(reload.state.techs, cur.techs);
  // 合法导出/导入往返仍正常
  const roundTrip = importSave(beforeExport, NOW + 30);
  assert.equal(roundTrip.ok, true);
  approx(roundTrip.state.resources.scrap, 12345.5, 1e-6);
  assert.deepEqual(roundTrip.state.techs, cur.techs);
});

// =========================================================================
section('5. 文案数值与公式一致性（配置/格式化层）');
// =========================================================================
test('余烬火种天赋描述数值与实际发放一致（Lv1：120/100/60；Lv2：240/200/120）', () => {
  const def = TALENT_MAP.ember;
  assert.ok(def && typeof def.desc === 'function');
  const d1 = def.desc(1);
  assert.ok(d1.includes('120') && d1.includes('100') && d1.includes('60'), `Lv1 描述缺少数值：${d1}`);
  const d2 = def.desc(2);
  assert.ok(d2.includes('240') && d2.includes('200') && d2.includes('120'), `Lv2 描述应体现翻倍数值（240/200/120）：${d2}`);
  // 实际发放与描述数值一致
  const s = fresh(701);
  s.meta.talents.ember = 2;
  applyStarterLoadout(s);
  assert.equal(s.resources.food, START_RESOURCES.food + 240);
  assert.equal(s.resources.water, START_RESOURCES.water + 200);
  assert.equal(s.resources.scrap, START_RESOURCES.scrap + 120);
  assert.equal(s.buildings.greenhouse, 2);
  // 天赋列表其余静态描述数字与公式一致
  assert.equal(TALENT_MAP.prodMaster.desc(2).includes('+24%'), true);
  assert.equal(TALENT_MAP.discount.desc(3).includes('-18%'), true);
  assert.equal(TALENT_MAP.sleep.desc(2).includes('100%'), true);
  assert.equal(TALENT_MAP.veterans.desc(3).includes('+45%'), true);
  assert.equal(TALENT_MAP.haul.desc(2).includes('+30%'), true);
  assert.equal(TALENT_MAP.resonance.desc(3).includes('+24%'), true);
  assert.equal(TALENTS.length, 10);
});

test('职业简称数据与顺序符合预期（游侠 / 护卫 / 医官 / 技师）', () => {
  const expect = { ranger: '游侠', tank: '护卫', medic: '医官', scavenger: '技师' };
  for (const [id, short] of Object.entries(expect)) {
    assert.equal(CLASSES[id].short, short, `${id} 职业简称应为「${short}」，实际 ${CLASSES[id].short}`);
  }
});

// =========================================================================
console.log(`\n══════════════════════════════════════════════`);
console.log(`  独立黑盒 QA（引擎/存档/配置）：${passed} 通过 / ${failed} 失败 / 共 ${passed + failed} 项`);
console.log(`══════════════════════════════════════════════`);
if (failed > 0) {
  for (const f of failures) console.error(`\n[FAIL] ${f.name}\n${f.error && f.error.stack ? f.error.stack : f.error}`);
  process.exit(1);
}
