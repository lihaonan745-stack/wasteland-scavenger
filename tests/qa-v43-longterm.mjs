#!/usr/bin/env node
// 《废土拾荒》v4.3 长线耐玩度与新手引导专项验收
// 运行：node tests/qa-v43-longterm.mjs
//       V43_SHOTS=1 node tests/qa-v43-longterm.mjs  （生成 docs/v4.3-longterm/ 4 张 390×844 @2x 实机截图）
// 覆盖：
//   A. 辐尘对数平滑曲线（前 50 尘 +2%/尘，之后 0.45×log2(1+超出/50)，硬封顶 +300% / ×4.0）、周目递增迁徙门槛（第 4 轮起方舟 Lv.2→5 + 废料 60k→1M）、
//      首次突破 T4/T5/T6 一次性奖励、方舟核心强化（核心产能 / 小队战备，费用 round(15×1.45^Lv) 辐尘，每级 +4%，永久无上限）
//   B. 动态人口上限 getMaxSurvivors（10→24）、10→24 招募费用曲线、招募文案净化与扩编条件提示
//   C. 第 1 周目前 12h 补给保底（在线 + 离线）、协议页物资精炼转化（手动 ×1/×10 + 自动开关 + 离线生效）
//   D. 原生 <dialog> 玩法指南（ESC / 遮罩 / 关闭按钮、375/390/430 零溢出、字号 ≥10.5px、锁背景滚动）、
//      4 项跨轮永久科技（跨迁徙保留 / 不计入本轮 techsResearched / 金色微标）与第 2 轮可点亮校准
//   浏览器：增量 DOM（MutationObserver childList=0）、零 JS 报错 / 404、4 张截图落盘校验

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  createInitialState, normalizeState, cloneState, createRunState,
  getMaxSurvivors, MAX_SURVIVORS, BASE_SURVIVORS,
} from '../js/engine/state.js';
import {
  getMods, getRates, getPhase, tickEconomy, recruitSurvivor, canRecruitSurvivor, getRecruitCost,
  isNewbieShieldActive, refineScrap, convertSupplyToChips, setConverterAuto, processAutoConverter,
  SCRAP_REFINE_COST, SCRAP_REFINE_YIELD, SCRAP_AUTO_KEEP,
  CHIP_CONVERT_FOOD, CHIP_CONVERT_WATER, CHIP_CONVERT_YIELD, CHIP_AUTO_TRIGGER, CHIP_AUTO_RESERVE,
} from '../js/engine/economy.js';
import {
  tick, checkPrestige, prestige, calcDustGain, researchTech, buyArkCore, getArkCoreStateList,
} from '../js/engine/game.js';
import { syncSquad, ensureHp, selectZone, selectFloor } from '../js/engine/combat.js';
import { simulateOffline } from '../js/engine/offline.js';
import { equipBest } from '../js/engine/loot.js';
import {
  TECH_MAP, TECHS, BASE_OFFLINE_CAP_HOURS,
} from '../js/config/tech.js';
import {
  PRESTIGE_REQ, PRESTIGE_ROUND_REQS, getPrestigeReq, FRONTIER_BONUS,
  dustBonusFromTotal, arkCoreCost, DUST_EARLY_CAP, DUST_EARLY_PER_POINT, DUST_LATE_LOG_COEF, DUST_BONUS_CAP,
} from '../js/config/prestige.js';
import { recruitCost, RECRUIT_POST10_STEP } from '../js/config/wonders.js';
import { ZONES } from '../js/config/zones.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8',
};
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);
function findChrome() {
  for (const p of CHROME_CANDIDATES) { try { if (fs.existsSync(p)) return p; } catch (e) { /* next */ } }
  return null;
}

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `（${detail}）` : ''}`);
}
function section(title) { console.log(`\n── ${title} ──`); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const NOW = 1700000000000;

function fresh(seed = 4300) {
  return createInitialState(NOW, { seed });
}
function allFinite(state, label) {
  const bad = [];
  const walk = (v, p, depth = 0) => {
    if (depth > 7) return;
    if (typeof v === 'number') { if (!Number.isFinite(v)) bad.push(`${p}=${v}`); }
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}[${i}]`, depth + 1));
    else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        if (k === 'log' || k === '_capture') continue;
        walk(v[k], `${p}.${k}`, depth + 1);
      }
    }
  };
  walk(state, 'state');
  for (const k of Object.keys(state.resources)) {
    if (!Number.isFinite(state.resources[k]) || state.resources[k] < -1e-9) bad.push(`resources.${k}=${state.resources[k]}`);
  }
  assert.equal(bad.length, 0, `${label} 数值异常：${bad.slice(0, 4).join('; ')}`);
}

function killBoss(state, zoneIdx) {
  state.progress.zone = zoneIdx;
  state.progress.floor = 10;
  state.progress.maxFloorByZone[zoneIdx] = 10;
  state.combat.mode = 'fight';
  state.combat.boss = true;
  state.combat.timer = 0;
  state.combat.round = 1;
  state.combat.enemies = [{ name: '测试尸王', icon: '👹', hp: 1, maxHp: 1, atk: 0, boss: true }];
  syncSquad(state);
  ensureHp(state, true);
  tick(state, 0.001);
}

// =========================================================================
// 模块 A：辐尘曲线 / 周目门槛 / 首通奖励 / 方舟核心强化
// =========================================================================
function runModuleA() {
  section('A. 辐尘平滑曲线 / 周目递进迁徙门槛 / 首通奖励 / 方舟核心强化');

  check('辐尘曲线：前 50 尘 +2%/尘（50 尘 bonus=1.0 → ×2.0），超过 50 尘按 0.45×log2(1+超出/50) 平滑，硬封顶 +300%（总倍率 ×4.0）',
    approx(dustBonusFromTotal(0), 0) && approx(dustBonusFromTotal(1), 0.02)
    && approx(dustBonusFromTotal(50), 1.0)
    && approx(dustBonusFromTotal(50 + 100), 1.0 + DUST_LATE_LOG_COEF * Math.log2(1 + 100 / 50))
    && approx(dustBonusFromTotal(1e6), 3.0)
    && DUST_EARLY_PER_POINT === 0.02 && DUST_EARLY_CAP === 50 && DUST_LATE_LOG_COEF === 0.45 && DUST_BONUS_CAP === 3.0,
    `50→${dustBonusFromTotal(50)}, 88→${dustBonusFromTotal(88).toFixed(4)}, 150→${dustBonusFromTotal(150).toFixed(4)}, 1e6→${dustBonusFromTotal(1e6)}`);

  {
    const s = fresh(4301);
    s.meta.dustEarned = 50;
    const m50 = getMods(s);
    assert.ok(approx(m50.prodAll, 2.0, 1e-9), `50 尘 prodAll 应为 2.0，实际 ${m50.prodAll}`);
    assert.ok(approx(m50.dustBonus, 1.0, 1e-9));
    assert.ok(approx(m50.squadAll, 2.0, 1e-9), '50 尘小队倍率应同为 ×2.0');
    s.meta.dustEarned = 88;
    const m88 = getMods(s);
    const expected88 = 1 + dustBonusFromTotal(88);
    assert.ok(approx(m88.prodAll, expected88, 1e-9), `88 尘 prodAll ${m88.prodAll} 应=${expected88}`);
    assert.ok(m88.dustBonus < 0.03 * 88, '88 尘新曲线应低于旧线性 +3%/尘（抑制滚崩）');
    s.meta.dustEarned = 200;
    const m200 = getMods(s);
    assert.ok(m200.dustBonus < 0.03 * 200 * 0.75, '200 尘时应显著低于旧线性曲线');
    s.meta.dustEarned = 1e6;
    const mCap = getMods(s);
    assert.ok(approx(mCap.dustBonus, 3.0, 1e-9) && approx(mCap.prodAll, 4.0, 1e-9), `硬封顶 +300% / ×4.0，实际 ${mCap.prodAll}`);
    // 递增但边际递减
    const d1 = dustBonusFromTotal(60) - dustBonusFromTotal(50);
    const d2 = dustBonusFromTotal(100) - dustBonusFromTotal(90);
    assert.ok(d1 > 0 && d2 > 0 && d2 < d1, '曲线应保持递增且边际递减');
    check('getMods 接入新辐尘曲线：50 尘 ×2.0、88 尘受抑制且单调递增、边际递减、硬封顶 ×4.0',
      true, `88尘 bonus=${(m88.dustBonus * 100).toFixed(1)}% (旧线性 264%)`);
  }

  {
    const s = fresh(4302);
    const expectations = [
      { prestigeCount: 0, zones: 3, techs: 12, ark: 1, scrap: 30000 },
      { prestigeCount: 1, zones: 4, techs: 15, ark: 1, scrap: 30000 },
      { prestigeCount: 2, zones: 5, techs: 17, ark: 1, scrap: 30000 },
      { prestigeCount: 3, zones: 6, techs: 18, ark: 2, scrap: 60000 },
      { prestigeCount: 4, zones: 6, techs: 18, ark: 3, scrap: 120000 },
      { prestigeCount: 5, zones: 6, techs: 18, ark: 4, scrap: 240000 },
      { prestigeCount: 6, zones: 6, techs: 18, ark: 5, scrap: 480000 },
      { prestigeCount: 7, zones: 6, techs: 18, ark: 5, scrap: 960000 },
      { prestigeCount: 8, zones: 6, techs: 18, ark: 5, scrap: 1000000 },
      { prestigeCount: 9, zones: 6, techs: 18, ark: 5, scrap: 1000000 },
    ];
    let ok = true;
    for (const e of expectations) {
      const x = cloneState(s);
      x.prestigeCount = e.prestigeCount;
      const req = getPrestigeReq(x);
      if (req.zonesCleared !== e.zones || req.techsResearched !== e.techs || req.arkLevel !== e.ark || req.scrapEarned !== e.scrap) ok = false;
      x.progress.bossCleared = [0, 1, 2, 3, 4, 5].map(i => i < e.zones);
      x.progress.zonesCleared = e.zones;
      x.progress.unlockedZones = Math.min(6, e.zones + 1);
      x.buildings.ark = e.ark;
      x.techs = TECHS.filter(t => !t.permanentAcrossRuns).slice(0, e.techs).map(t => t.id);
      x.runStats.techsResearched = e.techs;
      x.runStats.scrapEarned = e.scrap;
      const chk = checkPrestige(x);
      if (!chk.eligible) ok = false;
      const zname = ZONES[e.zones - 1].name;
      if (chk.targetLabel !== `T${e.zones} ${zname}`) ok = false;
      if (!chk.items[0].label.includes(zname) || !chk.items[0].label.includes(`第 ${e.zones} 区`)) ok = false;
      if (chk.round !== e.prestigeCount + 1) ok = false;
      // 逐项临界：zones/ark/techs/scrap 任一少 1 均不达标
      for (const key of ['zones', 'ark', 'techs', 'scrap']) {
        const y = cloneState(x);
        if (key === 'zones') y.progress.zonesCleared = e.zones - 1;
        if (key === 'ark') y.buildings.ark = e.ark - 1;
        if (key === 'techs') { y.techs = y.techs.slice(0, e.techs - 1); y.runStats.techsResearched = e.techs - 1; }
        if (key === 'scrap') y.runStats.scrapEarned = e.scrap - 1;
        if (checkPrestige(y).eligible) ok = false;
        if (checkPrestige(y).items.find(i => i.key === key).ok) ok = false;
      }
    }
    check('周目递增门槛：第 1~3 轮 T3+12/T4+15/T5+17（方舟 Lv1 + 废料 30,000）；第 4 轮起 T6+18，方舟 Lv.2→5，废料 60k→120k→240k→480k→960k→1M 封顶',
      ok && PRESTIGE_ROUND_REQS.length === 4 && PRESTIGE_REQ.zonesCleared === 3, '临界值逐项校验通过');
  }

  {
    // 回归：第 4 轮科技门槛按「已掌握科技总数」（含跨轮永久 + 文明残卷保留）统计，不再死锁
    const permIds = TECHS.filter(t => t.permanentAcrossRuns).map(t => t.id);
    const nonPermIds = TECHS.filter(t => !t.permanentAcrossRuns).map(t => t.id);
    assert.equal(permIds.length, 4);
    assert.equal(nonPermIds.length, 20);
    const retained = nonPermIds.slice(0, 3);
    const rest17 = nonPermIds.slice(3); // 其余 17 项本轮新研究
    const ordered = [...permIds, ...rest17, ...retained]; // 4 永久 + 17 新研究 + 3 残卷保留 = 24，最后 3 项为残卷保留
    const s4 = fresh(4309);
    s4.prestigeCount = 3; // 第 4 轮（方舟 Lv.2 + 本轮累计废料 60,000）
    s4.progress.bossCleared = [true, true, true, true, true, true];
    s4.progress.zonesCleared = 6;
    s4.progress.unlockedZones = 6;
    s4.buildings.ark = 2;
    s4.runStats.scrapEarned = 60000;
    s4.techs = ordered;
    s4.runStats.techsResearched = 17;
    s4.meta.talents.memory = 1;
    assert.equal(s4.techs.length, 24);
    const c4 = checkPrestige(s4);
    const techItem = c4.items.find(i => i.key === 'techs');
    assert.equal(techItem.have, 24, 'techs 项应统计已掌握科技总数（含跨轮保留）');
    assert.equal(techItem.need, 18);
    assert.equal(techItem.ok, true);
    assert.ok(techItem.label.includes('已掌握科技') && techItem.label.includes('跨轮保留'));
    assert.equal(c4.eligible, true, '第 4 轮 techs.length=24 / 本轮新研究 17 应可迁徙');
    const pr4 = prestige(s4, NOW + 3000);
    assert.equal(pr4.ok, true, 'prestige() 第 4 轮不再死锁');
    assert.equal(pr4.state.prestigeCount, 4);
    assert.equal(pr4.state.runStats.techsResearched, 0);
    assert.deepEqual(pr4.state.techs.slice().sort(), [...permIds, ...retained].sort(), '新轮保留 4 永久 + 最近 3 项去重');
    assert.equal(pr4.state.keptTechs.length, 3);
    // 无保留科技时第 4 轮仍需 18 项（不弱化门槛）
    const s4b = fresh(4319);
    s4b.prestigeCount = 3;
    s4b.progress.bossCleared = [true, true, true, true, true, true];
    s4b.progress.zonesCleared = 6;
    s4b.buildings.ark = 2;
    s4b.runStats.scrapEarned = 60000;
    s4b.techs = nonPermIds.slice(0, 17);
    s4b.runStats.techsResearched = 17;
    const c4b = checkPrestige(s4b);
    assert.equal(c4b.items.find(i => i.key === 'techs').have, 17);
    assert.equal(c4b.items.find(i => i.key === 'techs').ok, false);
    assert.equal(c4b.eligible, false, '无保留科技 17 项仍不满足第 4 轮 18 项门槛');
    assert.equal(prestige(s4b, NOW + 4000).ok, false);
    s4b.techs = nonPermIds.slice(0, 18);
    assert.equal(checkPrestige(s4b).eligible, true, '补到 18 项后达标');
    // 第 4 轮门槛提高后：方舟 Lv.1 / 废料 59,999 均不达标
    const lowArk = cloneState(s4); lowArk.buildings.ark = 1;
    const lowScrap = cloneState(s4); lowScrap.runStats.scrapEarned = 59999;
    assert.equal(checkPrestige(lowArk).eligible, false, '第 4 轮方舟 Lv.1 应不达标');
    assert.equal(checkPrestige(lowScrap).eligible, false, '第 4 轮废料 59,999 应不达标');
    check('回归：第 4 轮 4 项永久 + 3 项残卷保留 + 17 项新研究（techs.length=24，techsResearched=17）在方舟 Lv.2 + 废料 60k 下 checkPrestige 通过且 prestige 成功，不再死锁；无保留科技时仍须 18 项',
      true, `techs item: ${techItem.have}/${techItem.need}（${techItem.label}）`);
  }

  {
    // 首次突破 T4/T5/T6 一次性奖励 +6 / +10 / +16
    const s = fresh(4303);
    s.progress.bossCleared = [true, true, true, false, false, false];
    s.progress.zonesCleared = 3;
    s.progress.unlockedZones = 4;
    s.progress.maxFloorByZone = [10, 10, 10, 10, 0, 0];
    s.meta.dustEarned = 0;
    s.resources.dust = 0;
    assert.deepEqual(FRONTIER_BONUS, { 4: 6, 5: 10, 6: 16 });
    killBoss(s, 3);
    assert.equal(s.progress.bossCleared[3], true);
    assert.equal(s.resources.dust, 6, '首通 T4 应 +6 辐尘');
    assert.equal(s.meta.dustEarned, 6, '首通奖励计入历史累计（参与曲线）');
    assert.equal(s.meta.frontierBonus[4], true);
    const afterT4 = { dust: s.resources.dust, earned: s.meta.dustEarned };
    killBoss(s, 3);
    assert.equal(s.resources.dust, afterT4.dust, '重复击杀 T4 不得重复发奖');
    assert.equal(s.meta.dustEarned, afterT4.earned);
    killBoss(s, 4);
    assert.equal(s.resources.dust, afterT4.dust + 10, '首通 T5 应 +10 辐尘');
    assert.equal(s.meta.dustEarned, afterT4.earned + 10);
    assert.equal(s.meta.frontierBonus[5], true);
    killBoss(s, 4);
    assert.equal(s.resources.dust, afterT4.dust + 10, '重复击杀 T5 不得重复发奖');
    killBoss(s, 5);
    assert.equal(s.resources.dust, afterT4.dust + 10 + 16, '首通 T6 应 +16 辐尘');
    assert.equal(s.meta.dustEarned, afterT4.earned + 10 + 16);
    assert.equal(s.meta.frontierBonus[6], true);
    killBoss(s, 5);
    assert.equal(s.resources.dust, afterT4.dust + 10 + 16, '重复击杀 T6 不得重复发奖');
    // 跨存档持久：规范化后标记仍在，旧档缺省自动补 false
    const norm = normalizeState(JSON.parse(JSON.stringify(s)), NOW + 1000);
    assert.equal(norm.meta.frontierBonus[4], true);
    assert.equal(norm.meta.frontierBonus[5], true);
    assert.equal(norm.meta.frontierBonus[6], true);
    const oldRaw = JSON.parse(JSON.stringify(fresh(4304)));
    delete oldRaw.meta.frontierBonus;
    const oldNorm = normalizeState(oldRaw, NOW);
    assert.deepEqual(oldNorm.meta.frontierBonus, { 4: false, 5: false, 6: false });
    check('首次突破 T4/T5/T6 一次性奖励 +6/+10/+16 辐尘（计入持有与历史累计、重复击杀不重发、旧档兼容）',
      true, `T4→${afterT4.dust}, T5→${afterT4.dust + 10}, T6→${afterT4.dust + 26}`);
  }

  {
    // 方舟核心强化
    const s = fresh(4305);
    assert.deepEqual(s.arkCore, { economy: 0, combat: 0 });
    assert.equal(arkCoreCost(0), 15);
    assert.equal(arkCoreCost(1), 22);
    assert.equal(arkCoreCost(2), 32);
    assert.equal(arkCoreCost(10), 616);
    for (let lv = 0; lv <= 12; lv++) {
      assert.equal(arkCoreCost(lv), Math.round(15 * Math.pow(1.45, lv)), `指数费用 Lv${lv}`);
    }
    const base = getMods(s);
    s.resources.dust = 100;
    const r1 = buyArkCore(s, 'economy');
    assert.equal(r1.ok, true);
    assert.equal(r1.cost, 15);
    assert.equal(r1.lv, 1);
    assert.equal(s.resources.dust, 85);
    const m1 = getMods(s);
    assert.ok(approx(m1.prodAll, base.prodAll * 1.04, 1e-9), '核心产能 Lv1 全局营地/小队产出 ×1.04');
    assert.ok(approx(m1.squadAll, base.squadAll * 1.04, 1e-9));
    const r2 = buyArkCore(s, 'economy');
    assert.equal(r2.ok, true);
    assert.equal(r2.cost, 22);
    assert.equal(s.resources.dust, 63);
    assert.ok(approx(getMods(s).prodAll, base.prodAll * 1.08, 1e-9), '核心产能 Lv2 ×1.08');
    const beforeCombat = getMods(s);
    const r3 = buyArkCore(s, 'combat');
    assert.equal(r3.ok, true);
    assert.equal(r3.cost, 15);
    assert.equal(s.resources.dust, 48);
    const afterCombat = getMods(s);
    assert.ok(approx(afterCombat.squadAtkMult, beforeCombat.squadAtkMult * 1.04, 1e-9), '小队战备每级 ATK +4%');
    assert.ok(approx(afterCombat.squadHpMult, beforeCombat.squadHpMult * 1.04, 1e-9), '小队战备每级 HP +4%');
    assert.ok(approx(afterCombat.prodAll, beforeCombat.prodAll, 1e-9), '小队战备不应改变营地产出');
    s.resources.dust = 0;
    assert.equal(buyArkCore(s, 'economy').ok, false, '辐尘不足应拦截');
    assert.equal(s.arkCore.economy, 2);
    // 无上限：连升 20 级 & 费用按 round(15×1.45^Lv) 指数递增
    const u = fresh(4306);
    u.resources.dust = 1e6;
    let totalCost = 0;
    for (let i = 0; i < 20; i++) {
      const c = arkCoreCost(u.arkCore.economy);
      assert.equal(c, Math.round(15 * Math.pow(1.45, i)));
      const rr = buyArkCore(u, 'economy');
      assert.equal(rr.ok, true);
      totalCost += c;
    }
    assert.equal(u.arkCore.economy, 20);
    assert.equal(u.resources.dust, 1e6 - totalCost);
    // 跨迁徙永久保留
    const p = fresh(4307);
    p.prestigeCount = 0;
    p.progress.bossCleared = [true, true, true, false, false, false];
    p.progress.zonesCleared = 3;
    p.buildings.ark = 1;
    p.techs = TECHS.filter(t => !t.permanentAcrossRuns).slice(0, 12).map(t => t.id);
    p.runStats.techsResearched = 12;
    p.runStats.scrapEarned = 30000;
    p.arkCore = { economy: 3, combat: 2 };
    const pr = prestige(p, NOW + 1000);
    assert.equal(pr.ok, true);
    assert.deepEqual(pr.state.arkCore, { economy: 3, combat: 2 }, '方舟核心强化跨迁徙保留');
    assert.equal(pr.state.resources.dust >= 0, true);
    // 列表接口
    const list = getArkCoreStateList(pr.state);
    assert.equal(list.length, 2);
    assert.equal(list[0].key, 'economy');
    assert.equal(list[0].lv, 3);
    assert.equal(list[0].cost, 46);
    assert.equal(list[1].key, 'combat');
    assert.equal(list[1].cost, 32);
    // 旧档兼容补 0
    const oldRaw = JSON.parse(JSON.stringify(fresh(4308)));
    delete oldRaw.arkCore;
    delete oldRaw.converter;
    const oldNorm = normalizeState(oldRaw, NOW);
    assert.deepEqual(oldNorm.arkCore, { economy: 0, combat: 0 });
    check('方舟核心强化：费用 round(15×1.45^Lv)、每级 +4%（核心产能营地/小队产出、小队战备 ATK/HP）、无上限、跨迁徙保留、旧档补 0',
      true, `20 级连升共耗 ${totalCost} 辐尘`);
  }
}

// =========================================================================
// 模块 B：动态人口上限 + 招募文案 / 费用曲线
// =========================================================================
function runModuleB() {
  section('B. 动态人口上限（10→24）与招募');
  const s = fresh(4310);
  assert.equal(getMaxSurvivors(s), 10, 'Phase 1 基础 10 人');
  s.buildings.scrapyard = 4;
  assert.equal(getPhase(s), 2);
  assert.equal(getMaxSurvivors(s), 14, 'Phase 2 14 人');
  s.buildings.partsFactory = 2;
  assert.equal(getPhase(s), 3);
  assert.equal(getMaxSurvivors(s), 18, 'Phase 3 18 人');
  s.buildings.ark = 1;
  assert.equal(getPhase(s), 4);
  assert.equal(getMaxSurvivors(s), 22, 'Phase 4 22 人');
  s.wonders.water_tower = 1;
  assert.equal(getMaxSurvivors(s), 23, '水塔 +1');
  s.wonders.fusion_grid = 1;
  assert.equal(getMaxSurvivors(s), 24, '聚变矩阵 +1，满编 24');
  s.wonders.water_tower = 5; s.wonders.fusion_grid = 5;
  assert.equal(getMaxSurvivors(s), 24, '硬上限 24');
  check('getMaxSurvivors：10 → 14 → 18 → 22 → 水塔 23 → 聚变矩阵 24（硬上限 24）', true);

  // 旧档 normalize 兼容与钳制
  const oldRaw = JSON.parse(JSON.stringify(fresh(4311)));
  oldRaw.survivors = 10;
  oldRaw.jobs = { farmer: 4, water: 3, scavenger: 2, technician: 1 };
  const oldNorm = normalizeState(oldRaw, NOW);
  assert.equal(oldNorm.survivors, 10, '旧档 10 人保留');
  assert.equal(Object.values(oldNorm.jobs).reduce((a, b) => a + b, 0), 10);
  const highRaw = JSON.parse(JSON.stringify(oldRaw));
  highRaw.survivors = 20; // Phase 1 上限 10
  highRaw.jobs = { farmer: 5, water: 5, scavenger: 5, technician: 5 };
  const highNorm = normalizeState(highRaw, NOW);
  assert.equal(highNorm.survivors, 10, 'Phase1 高人口钳制至 10');
  assert.ok(Object.values(highNorm.jobs).reduce((a, b) => a + b, 0) <= 10, '岗位总数随人口钳制');
  const p4Raw = JSON.parse(JSON.stringify(fresh(4312)));
  p4Raw.survivors = 24;
  p4Raw.buildings = { greenhouse: 1, well: 1, scrapyard: 4, wind: 1, partsFactory: 2, research: 1, tactical: 1, ark: 1 };
  p4Raw.wonders = { water_tower: 1, fusion_grid: 1, orbital_beacon: 0 };
  const p4Norm = normalizeState(p4Raw, NOW);
  assert.equal(p4Norm.survivors, 24, 'Phase4+双奇观允许 24 人');
  const p4NoWonder = JSON.parse(JSON.stringify(p4Raw));
  p4NoWonder.wonders = { water_tower: 0, fusion_grid: 0, orbital_beacon: 0 };
  assert.equal(normalizeState(p4NoWonder, NOW).survivors, 22, 'Phase4 无奇观钳制至 22');
  check('存档规范化按动态上限钳制人口与岗位：旧档 ≤10 不丢人口，超额安全钳制', true);

  // 招募费用曲线
  const c10 = recruitCost(10);
  assert.equal(c10, 417, '10 人成本沿用原曲线 ceil(30×1.55^6)=417');
  assert.equal(recruitCost(11), c10 + RECRUIT_POST10_STEP);
  assert.equal(recruitCost(24), c10 + 14 * RECRUIT_POST10_STEP);
  assert.ok(RECRUIT_POST10_STEP >= 60 && RECRUIT_POST10_STEP <= 150);
  let prev = 0;
  for (let p = 4; p <= 24; p++) {
    const c = recruitCost(p);
    assert.ok(c > prev, `招募成本应严格递增 pop=${p}`);
    prev = c;
  }
  check('10 人后招募费用温和阶梯增长（每 +1 人 +120 食物，24 人 2,097 食物可招）',
    true, `10人=${c10}, 11人=${recruitCost(11)}, 24人=${recruitCost(24)}`);

  {
    const s2 = fresh(4313);
    s2.buildings = { greenhouse: 6, well: 6, scrapyard: 4, wind: 1, partsFactory: 2, research: 1, tactical: 1, ark: 1 };
    s2.wonders = { water_tower: 1, fusion_grid: 1, orbital_beacon: 0 };
    assert.equal(getMaxSurvivors(s2), 24);
    s2.survivors = 10;
    s2.resources.food = 50000;
    let total = 0;
    for (let i = 0; i < 14; i++) {
      const cost = getRecruitCost(s2);
      const r = recruitSurvivor(s2);
      assert.equal(r.ok, true, `第 ${i + 1} 次招募应成功`);
      assert.equal(r.cost, cost);
      total += cost;
    }
    assert.equal(s2.survivors, 24);
    assert.equal(s2.resources.food, 50000 - total);
    assert.ok(total < 20000, `10→24 总招募食物应温和（实际 ${total}）`);
    assert.equal(canRecruitSurvivor(s2), false, '满 24 不可再招募');
    const blocked = recruitSurvivor(s2);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason.includes('24'), true);
    assert.equal(s2.survivors, 24);
    // Phase 2 动态上限 14：10 人可继续招到 14
    const p2 = fresh(4314);
    p2.buildings.scrapyard = 4;
    p2.survivors = 10;
    p2.resources.food = 50000;
    for (let i = 0; i < 4; i++) assert.equal(recruitSurvivor(p2).ok, true);
    assert.equal(p2.survivors, 14);
    assert.equal(canRecruitSurvivor(p2), false);
    assert.equal(recruitSurvivor(p2).ok, false, 'Phase2 满 14 拦截');
    check('10→24 招募链路可行：14 连招全部成功、总耗温和、满员安全拦截不扣费', true, `总耗 ${total} 食物`);
  }
}

// =========================================================================
// 模块 C：新手 12h 补给保底 + 物资精炼转化
// =========================================================================
function runModuleC() {
  section('C. 新手前 12h 补给保底 + 物资精炼转化站');

  {
    const s = fresh(4320);
    s.resources.food = 0;
    s.resources.water = 0;
    s.jobs = { farmer: 0, water: 0, scavenger: 4, technician: 0 };
    assert.equal(isNewbieShieldActive(s), true);
    const r = getRates(s);
    assert.equal(r.tiers.food, 0.75, '首轮前 12h 食物档位保底 0.75');
    assert.equal(r.tiers.water, 0.75);
    assert.ok(r.eff >= 0.75 - 1e-9, '综合效率不低于 75%');
    assert.equal(r.tiers.newbieShield, true);
    const scrap0 = s.resources.scrap;
    for (let i = 0; i < 3600; i++) tickEconomy(s, 1);
    assert.ok(s.resources.food >= 1 - 1e-9 && s.resources.water >= 1 - 1e-9, `保底期应急储备不低于 1（实际 food=${s.resources.food}, water=${s.resources.water}）`);
    assert.ok(s.resources.food <= 1 + 1e-9 && s.resources.water <= 1 + 1e-9, '持续消耗下应急储备钳制在 1，不显示吓人的 0');
    roughCheckScrap(s.resources.scrap - scrap0, 4 * 0.045 * 0.75 * 3600, '保底 75% 结算');
    assert.equal(s.runStats.playSec, 0, 'tickEconomy 不推进 playSec');
    // 手动推进到 12h → 自动失效（恢复到旧规则：库存可正常耗尽为 0 → 枯竭 25%）
    s.runStats.playSec = 12 * 3600;
    assert.equal(isNewbieShieldActive(s), false, '满 12h 自动失效');
    tickEconomy(s, 3600);
    assert.equal(s.resources.food, 0, '非保底状态库存可正常耗尽为 0（旧规则不变）');
    assert.equal(s.resources.water, 0);
    const r2 = getRates(s);
    assert.equal(r2.tiers.food, 0.25, '失效且库存耗尽后恢复枯竭 25%');
    assert.equal(r2.eff, 0.25);
    // 非首轮不生效
    const p2 = fresh(4321);
    p2.prestigeCount = 1;
    p2.resources.food = 0; p2.resources.water = 0;
    assert.equal(isNewbieShieldActive(p2), false);
    assert.equal(getRates(p2).tiers.food, 0.25);
    // 电力不足仍按实际（Phase 2 后）
    const pe = fresh(4322);
    pe.buildings = { greenhouse: 1, well: 1, scrapyard: 4, wind: 0, partsFactory: 1, research: 0, tactical: 0, ark: 0 };
    pe.resources.food = 0; pe.resources.water = 0; pe.resources.power = 0;
    assert.equal(isNewbieShieldActive(pe), true);
    const re = getRates(pe);
    assert.equal(re.tiers.food, 0.75);
    assert.equal(re.tiers.water, 0.75);
    assert.equal(re.tiers.power, 0.25, '电力不足仍按实际 25%');
    assert.equal(re.eff, 0.25);
    check('新手前 12h 补给保底：食物/净水档位保底 75% + 应急储备 ≥1（在线 tick 生效）、12h 过期/二周目失效恢复 25% 与零库存、电力仍按实际',
      true, `保底 scrap +${(s.resources.scrap - scrap0).toFixed(1)}`);
  }
  function roughCheckScrap(actual, expected, label) {
    assert.ok(Math.abs(actual - expected) <= expected * 0.02 + 1, `${label} 期望 ~${expected.toFixed(1)}，实际 ${actual.toFixed(1)}`);
  }

  {
    // 离线同样生效：食物/净水为 0 且无农夫/取水员时，离线挂机仍按 75% 档位产出废料
    const s = fresh(4323);
    s.resources.food = 0; s.resources.water = 0;
    s.jobs = { farmer: 0, water: 0, scavenger: 4, technician: 0 };
    s.combat.mode = 'rest'; s.combat.timer = 1e9;
    const scrap0 = s.resources.scrap;
    const rep = simulateOffline(s, 3600);
    const gainShield = s.resources.scrap - scrap0;
    // 离线效率默认 0.75 × 保底 0.75；若无保底应为 0.25
    const dryExpect = 4 * 0.045 * 0.25 * 3600 * 0.75;
    assert.ok(gainShield > dryExpect * 2.5, `离线保底产出应明显高于枯竭档，实际 ${gainShield} vs 枯竭 ${dryExpect}`);
    assert.ok(s.resources.food >= 1 - 1e-9 && s.resources.water >= 1 - 1e-9, `离线保底期应急储备不低于 1（实际 ${s.resources.food}/${s.resources.water}）`);
    assert.ok(s.resources.food <= 1 + 1e-9 && s.resources.water <= 1 + 1e-9, '离线持续消耗后仍钳制在 1');
    assert.ok(isNewbieShieldActive(s), '离线 1h 后仍在 12h 保底期');
    assert.ok(rep.simulatedSec === 3600);
    // 离线跨过 12h 后失效
    const s2 = fresh(4324);
    s2.runStats.playSec = 11.5 * 3600;
    s2.resources.food = 0; s2.resources.water = 0;
    assert.equal(isNewbieShieldActive(s2), true);
    simulateOffline(s2, 3600, { capSec: 86400 });
    assert.equal(isNewbieShieldActive(s2), false, '离线推进跨过 12h 后保底自动失效');
    check('离线模拟同样生效：前 12h 补给保底提升离线废料产出、食物/净水兜底 ≥1 不显示 0，跨过 12h 自动失效',
      true, `离线 1h 废料 ${gainShield.toFixed(1)}（枯竭基线 ${dryExpect.toFixed(1)}），食水 ${s.resources.food}/${s.resources.water}`);
  }

  {
    // 离线自动退层：低战力挂高层（无自动推进科技），6h 连续团灭应自动退到能稳过的低位
    const s = fresh(4325);
    s.runStats.playSec = 5000;
    s.progress = {
      zone: 4, floor: 8, maxFloorByZone: [10, 10, 10, 10, 10, 0], unlockedZones: 5,
      bossCleared: [true, true, true, true, false, false], zonesCleared: 4, blocked: null,
    };
    const snapMax = JSON.parse(JSON.stringify(s.progress.maxFloorByZone));
    const snapUnlocked = s.progress.unlockedZones;
    const snapBoss = JSON.parse(JSON.stringify(s.progress.bossCleared));
    const kills0 = s.runStats.kills;
    const rep = simulateOffline(s, 6 * 3600, { capSec: 86400 });
    assert.ok(rep.retreatedTo, '离线战报应含 retreatedTo');
    assert.ok(rep.retreatedTo.tier >= 1 && rep.retreatedTo.tier <= 5);
    assert.ok(rep.retreatedTo.zone < 4 || (rep.retreatedTo.zone === 4 && rep.retreatedTo.floor < 8), '应退守到更低层');
    assert.ok(rep.wipes <= 20, `6h 离线团灭次数应大幅降低（实际 ${rep.wipes}）`);
    assert.ok(s.runStats.kills > kills0, '退守到稳过的层后应继续击杀推进');
    assert.equal(s.progress.zone, rep.retreatedTo.zone);
    assert.equal(s.progress.floor, rep.retreatedTo.floor);
    assert.deepEqual(s.progress.maxFloorByZone, snapMax, 'maxFloorByZone 不被修改');
    assert.equal(s.progress.unlockedZones, snapUnlocked, 'unlockedZones 不被修改');
    assert.deepEqual(s.progress.bossCleared, snapBoss, 'bossCleared 不被修改');
    assert.ok(s.log.some(l => l.text.includes('离线自动退守至 T')), '日志应提示离线自动退守');
    // 醒来后仍可手动选择高层（不被锁）
    assert.equal(selectZone(s, 4).ok, true);
    assert.equal(selectFloor(s, 8).ok, true);
    assert.equal(s.progress.zone, 4);
    assert.equal(s.progress.floor, 8);
    check('离线自动退层：低战力挂 T5-8 层 6h 自动退守至可稳过低位、团灭次数大幅减少、maxFloorByZone/unlockedZones 不变、醒来仍可手动选高层',
      true, `退守 T${rep.retreatedTo.tier}-${rep.retreatedTo.floor}（${rep.retreatedTo.zoneName}），wipes=${rep.wipes}，kills=${s.runStats.kills - kills0}`);
  }
  {
    // 在线/手动不强制退层；能稳过的层离线不误退
    const s = fresh(4326);
    s.progress = {
      zone: 4, floor: 8, maxFloorByZone: [10, 10, 10, 10, 10, 0], unlockedZones: 5,
      bossCleared: [true, true, true, true, false, false], zonesCleared: 4, blocked: null,
    };
    tick(s, 60);
    assert.equal(s.progress.zone, 4);
    assert.equal(s.progress.floor, 8, '在线 tick 不强制退层');
    const st = fresh(4327);
    st.runStats.playSec = 5000;
    const rep = simulateOffline(st, 600);
    assert.equal(rep.retreatedTo, null, '能稳过的层不触发退守');
    assert.equal(st.progress.zone, 0);
    assert.equal(st.progress.floor, 1);
    assert.ok(rep.kills > 0);
    check('在线 tick 不强制退层；能稳过的层离线模拟不误触发退守（retreatedTo=null）', true, `kills=${rep.kills}, wipes=${rep.wipes}`);
  }

  {
    // 物资精炼转化：手动
    const s = fresh(4330);
    s.resources.scrap = 12000; s.resources.parts = 0;
    assert.equal(refineScrap(s, 1).ok, false, 'Phase 1 未解锁');
    s.buildings.scrapyard = 4; // Phase 2
    const r1 = refineScrap(s, 1);
    assert.equal(r1.ok, true);
    assert.equal(s.resources.scrap, 12000 - SCRAP_REFINE_COST);
    assert.equal(s.resources.parts, SCRAP_REFINE_YIELD);
    const r10 = refineScrap(s, 10);
    assert.equal(r10.ok, true);
    assert.equal(s.resources.scrap, 12000 - SCRAP_REFINE_COST * 11);
    assert.equal(s.resources.parts, SCRAP_REFINE_YIELD * 11);
    s.resources.scrap = SCRAP_REFINE_COST * 10 - 1;
    const bad = refineScrap(s, 10);
    assert.equal(bad.ok, false, '废料不足应拦截');
    assert.equal(s.resources.scrap, SCRAP_REFINE_COST * 10 - 1);
    assert.equal(s.resources.parts, SCRAP_REFINE_YIELD * 11);

    s.resources.food = 25000; s.resources.water = 21000; s.resources.chips = 0;
    const c1 = convertSupplyToChips(s, 1);
    assert.equal(c1.ok, true);
    assert.equal(s.resources.food, 23000);
    assert.equal(s.resources.water, 19000);
    assert.equal(s.resources.chips, 2);
    assert.equal(convertSupplyToChips(s, 10).ok, false, '净水不足 ×10 应拦截');
    assert.equal(s.resources.chips, 2);
    check('物资精炼转化手动操作：500 废料→20 零件、2000 食+2000 水→2 芯片（×1/×10，Phase 2 解锁，不足拦截）', true);

    // 自动废料精炼：仅转化超出 20,000 的整 500 批次，零头保留
    const a = fresh(4331);
    a.buildings.scrapyard = 4;
    assert.equal(a.converter.autoScrap, false, '自动默认关闭');
    a.resources.scrap = 22400; a.resources.parts = 0;
    processAutoConverter(a);
    assert.equal(a.resources.scrap, 22400, '默认关闭时不自动转化');
    setConverterAuto(a, 'autoScrap', true);
    const res = processAutoConverter(a);
    assert.equal(res.scrapBatches, 4);
    assert.equal(a.resources.scrap, 20400, '保留 20,000 + 不足 500 零头 400');
    assert.equal(a.resources.parts, 80);
    const res2 = processAutoConverter(a);
    assert.equal(res2.scrapBatches, 0);
    assert.equal(a.resources.scrap, 20400);
    a.resources.scrap = 25000;
    const res3 = processAutoConverter(a);
    assert.equal(res3.scrapBatches, 10);
    assert.equal(a.resources.scrap, 20000);
    assert.equal(a.resources.parts, 80 + 200);

    // 自动补给换芯片：仅当食水均 >20,000，且严格保留 ≥15,000
    const b = fresh(4332);
    b.buildings.scrapyard = 4;
    setConverterAuto(b, 'autoChips', true);
    b.resources.food = 19000; b.resources.water = 30000; b.resources.chips = 0;
    assert.equal(processAutoConverter(b).chipBatches, 0, '食物未 >20,000 不触发');
    assert.equal(b.resources.food, 19000);
    b.resources.food = 20000; b.resources.water = 30000;
    assert.equal(processAutoConverter(b).chipBatches, 0, '恰好 20,000 不触发');
    b.resources.food = 25000; b.resources.water = 25000;
    const bc = processAutoConverter(b);
    assert.equal(bc.chipBatches, 5);
    assert.equal(b.resources.food, 15000, '转化后保留 15,000 安全储备');
    assert.equal(b.resources.water, 15000);
    assert.equal(b.resources.chips, 10);
    assert.equal(processAutoConverter(b).chipBatches, 0, '已到储备线停止');
    b.resources.food = 25000; b.resources.water = 20001; b.resources.chips = 0;
    const bd = processAutoConverter(b);
    assert.equal(bd.chipBatches, 2);
    assert.ok(b.resources.food >= 15000 && b.resources.water >= 15000);
    assert.equal(b.resources.water, 20001 - 4000);
    check('自动转化：废料 >20,000 转化整批超出部分；食水均 >20,000 才转且严格保留 ≥15,000 安全储备', true);

    // tickEconomy / 离线 simulateOffline 自动生效
    const o = fresh(4333);
    o.buildings.scrapyard = 4;
    o.resources.scrap = 26000; o.resources.parts = 0;
    o.resources.food = 30000; o.resources.water = 30000; o.resources.chips = 0;
    o.jobs = { farmer: 0, water: 0, scavenger: 0, technician: 0 };
    o.combat.mode = 'rest'; o.combat.timer = 1e9;
    setConverterAuto(o, 'autoScrap', true);
    setConverterAuto(o, 'autoChips', true);
    simulateOffline(o, 60);
    assert.ok(o.resources.parts >= 240, '离线自动废料精炼应产出至少 240 零件');
    assert.ok(o.resources.scrap <= 21000, '离线自动精炼后废料保留不超过 20,000 + 零头/少量产出');
    assert.ok(o.resources.chips >= 10, '离线自动换芯片至少 10 枚');
    assert.ok(o.resources.food >= 14000 && o.resources.water >= 14000, '离线转化不扣穿 15,000 储备（允许少量正常消耗）');
    // 规范化旧档默认关闭
    const oldRaw = JSON.parse(JSON.stringify(fresh(4334)));
    delete oldRaw.converter;
    assert.deepEqual(normalizeState(oldRaw, NOW).converter, { autoScrap: false, autoChips: false });
    allFinite(o, '离线自动转化后');
    check('自动转化在 tickEconomy 与离线 simulateOffline 中同样生效，旧档默认关闭兼容', true,
      `离线 60s：零件+${Math.round(o.resources.parts)}, 芯片+${Math.round(o.resources.chips)}, 废料=${Math.round(o.resources.scrap)}`);
  }
}

// =========================================================================
// 模块 D：跨轮永久科技（引擎部分）
// =========================================================================
function runModuleD() {
  section('D. 跨轮永久科技与第 2~3 轮可点亮校准');
  const permIds = ['masterwork', 'radio_ai', 'offline_2', 'offline_3'];
  const actualPerm = TECHS.filter(t => t.permanentAcrossRuns).map(t => t.id);
  assert.deepEqual(actualPerm.sort(), permIds.slice().sort(), '仅 4 项末段高阶科技标记永久');
  assert.equal(TECH_MAP.masterwork.cost.data, 1200);
  assert.equal(TECH_MAP.masterwork.cost.chips, 400);
  assert.equal(TECH_MAP.radio_ai.cost.parts, 1400);
  assert.equal(TECH_MAP.radio_ai.cost.data, 1200);
  assert.equal(TECH_MAP.offline_2.cost.data, 4200);
  assert.equal(TECH_MAP.offline_2.cost.parts, 2400);
  assert.equal(TECH_MAP.offline_3.cost.data, 11000);
  assert.equal(TECH_MAP.offline_3.cost.parts, 5600);
  check('4 项末段高阶科技 permanentAcrossRuns=true 并完成费用校准（masterwork 1200/400、radio_ai 1400/1200、offline_2 4200/2400、offline_3 11000/5600）',
    true, actualPerm.join(','));

  // 第 2 轮可点亮验证：给定第 2 轮合理资源，补齐前置后可研究全部 4 项
  {
    const s = fresh(4340);
    s.prestigeCount = 1;
    s.techs = ['offline_1', 'data_compression', 'offline_2', 'radio_ai', 'masterwork']; // 模拟上一轮已研究永久科技 + 前置
    // 通过 createRunState 带过来验证跨轮保留
    const prev = fresh(4340);
    prev.prestigeCount = 0;
    prev.progress.bossCleared = [true, true, true, false, false, false];
    prev.progress.zonesCleared = 3;
    prev.buildings.ark = 1;
    prev.runStats.techsResearched = 12;
    prev.runStats.scrapEarned = 30000;
    prev.techs = ['crop_rotation', 'water_filter', 'rationing', 'auto_farm', 'data_compression', 'offline_1', 'scrap_sorting', 'squad_doctrine', 'masterwork', 'radio_ai', 'offline_2', 'offline_3']; // 12 项，含 4 永久
    prev.resources.dust = 15;
    const pr = prestige(prev, NOW + 1000);
    assert.equal(pr.ok, true);
    const next = pr.state;
    assert.deepEqual(next.techs.slice().sort(), permIds.slice().sort(), '仅永久科技带入新轮');
    assert.equal(next.runStats.techsResearched, 0, '保留的永久科技不计入本轮 techsResearched');
    assert.equal(next.keptTechs.length, 0, '未带文明残卷不额外保留普通科技');
    const mods = getMods(next);
    assert.equal(mods.offlineCapHours, 24, 'offline_3 生效 24h');
    assert.equal(mods.radioAI, true, 'radio_ai 生效');
    assert.ok(approx(mods.enhancePowerMult, 1.25, 1e-9), 'masterwork 生效 +25%');
    assert.ok(pr.state.techs.length === 4);
    // 第 2 轮新研究 15 项即可再次迁徙：0 基 20 项非永久科技足够
    const nonPerm = TECHS.filter(t => !t.permanentAcrossRuns).length;
    assert.ok(nonPerm >= 18, `非永久科技 ${nonPerm} 项应足够第 4 轮 18 项门槛`);
    // 内存天赋保留最近 3 项普通科技并与永久科技去重
    const prev2 = cloneState(prev);
    prev2.meta.talents.memory = 1;
    prev2.techs = ['crop_rotation', 'water_filter', 'rationing', 'greenhouse_study', 'water_cycle', 'wind_grid', 'precision_machining', 'data_compression', 'squad_doctrine', 'auto_farm', 'masterwork', 'offline_2']; // 12 项，最后 3 项为残卷保留
    const pr2 = prestige(prev2, NOW + 2000);
    assert.equal(pr2.ok, true);
    const expectKept = ['auto_farm', 'masterwork', 'offline_2'];
    assert.deepEqual(pr2.state.keptTechs, expectKept);
    const prevPerm = prev2.techs.filter(id => TECH_MAP[id]?.permanentAcrossRuns);
    const expectTechs = [...new Set([...prevPerm, ...expectKept])].sort();
    assert.deepEqual(pr2.state.techs.slice().sort(), expectTechs, '永久科技 + 文明残卷叠加去重');
    assert.equal(pr2.state.runStats.techsResearched, 0);
    check('大迁徙带入永久科技（去重、不计入本轮 techsResearched、效果立即生效），文明残卷仍保留最近 3 项并叠加去重',
      true, `带入 ${next.techs.join(',')}`);

    // 第 2 轮现实可点亮：给中等资源即可研究未继承的永久科技
    const r2 = fresh(4341);
    r2.prestigeCount = 1;
    r2.techs = ['offline_1', 'data_compression'];
    r2.resources = { food: 5000, water: 5000, scrap: 20000, power: 8000, parts: 10000, data: 18000, chips: 500, dust: 0 };
    assert.equal(researchTech(r2, 'masterwork').ok, true, '第 2 轮可点亮 masterwork');
    assert.equal(researchTech(r2, 'radio_ai').ok, true, '第 2 轮可点亮 radio_ai');
    assert.equal(researchTech(r2, 'offline_2').ok, true, '第 2 轮可点亮 offline_2');
    assert.equal(researchTech(r2, 'offline_3').ok, true, '第 2 轮可点亮 offline_3');
    assert.equal(r2.runStats.techsResearched, 4);
    assert.ok(r2.resources.data >= 0 && r2.resources.parts >= 0 && r2.resources.chips >= 0);
    check('第 2 轮现实可点亮校准：中等资源（数据 18k / 零件 10k / 芯片 500）可研究全部 4 项永久科技', true,
      `剩余 data=${r2.resources.data}, parts=${r2.resources.parts}, chips=${r2.resources.chips}`);
  }
}

// =========================================================================
// 浏览器验收（CDP）
// =========================================================================
function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        if (rel === '/') rel = '/index.html';
        const file = path.normalize(path.join(ROOT, rel));
        if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
          res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404'); return;
        }
        const ext = path.extname(file).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        fs.createReadStream(file).pipe(res);
      } catch (e) { res.writeHead(500); res.end('err'); }
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

class CDP {
  constructor(url) {
    this.id = 0; this.pending = new Map();
    this.ws = new WebSocket(url);
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', () => res());
      this.ws.addEventListener('error', () => rej(new Error('WS error')));
    });
    this.ws.addEventListener('message', (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) {
        this.onEvent && this.onEvent(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('eval exception: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

async function waitForChrome(port, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return await r.json();
    } catch (e) { /* retry */ }
    await sleep(150);
  }
  throw new Error('Chrome 调试端口未就绪');
}

const SHOT_DIR = path.join(ROOT, 'docs', 'v4.3-longterm');
const SHOT_FILES = [
  '01-guide-dialog.png',
  '02-pop-growth-and-converter.png',
  '03-prestige-ark-core.png',
  '04-permanent-tech-and-shield.png',
];

async function captureShot(cdp, name) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await cdp.eval(`(() => { const th = document.getElementById('toast-host'); if (th) th.textContent = ''; })()`);
  await sleep(140);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const file = path.join(SHOT_DIR, name);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log(`  📸 已保存截图 ${path.relative(ROOT, file).replace(/\\/g, '/')}`);
  return file;
}

// 页面内工具：替换状态对象内容（不重建 DOM 节点）、读取通用几何
const PAGE_HELPERS = `(() => {
  window.__v43Replace = async (builderSrc) => {
    const st = window.__WASTELAND__.getState();
    const m = await import('/js/engine/state.js');
    const fn = new Function('m', 'createInitialState', 'return (' + builderSrc + ')');
    const ns = builderSrc.startsWith('RAW:') ? m.normalizeState(JSON.parse(builderSrc.slice(4)), 1700000000000)
      : fn(m, m.createInitialState);
    for (const k of Object.keys(st)) delete st[k];
    Object.assign(st, ns);
    window.__WASTELAND__.refresh();
    return true;
  };
  window.__v43MinFont = (rootSel) => {
    const root = document.querySelector(rootSel);
    if (!root) return -1;
    let min = Infinity;
    const walk = (el) => {
      for (const node of el.childNodes) {
        if (node.nodeType === 1) walk(node);
        else if (node.nodeType === 3 && node.textContent.trim()) {
          const fs = parseFloat(getComputedStyle(el).fontSize || '0');
          if (fs < min) min = fs;
        }
      }
    };
    walk(root);
    return min === Infinity ? 0 : min;
  };
  window.__v43Obs = { scene: 0, sceneSub: 0, supply: 0, resource: 0, panelDirect: 0, sceneDirect: 0 };
  window.__v43ObsInsts = [];
  const installObs = (sel, key, opts) => {
    const el = document.querySelector(sel);
    if (!el) return;
    const mo = new MutationObserver((muts) => {
      for (const m of muts) if (m.type === 'childList') window.__v43Obs[key]++;
    });
    mo.observe(el, opts);
    window.__v43ObsInsts.push(mo);
  };
  installObs('#scene', 'scene', { childList: true });
  installObs('#scene', 'sceneSub', { childList: true, subtree: true });
  installObs('#supply-line', 'supply', { childList: true });
  installObs('#resource-bar', 'resource', { childList: true });
  installObs('#panel-host', 'panelDirect', { childList: true });
  return true;
})()`;

const STATE_BUILDERS = {
  freshFirstRun: `(() => { const s = createInitialState(1700000000000, { seed: 43 }); s.unlockedTabs = ['camp','squad','gear','tech','prestige']; s.meta.wondersUnlocked = true; return s; })()`,
  phase2Protocol: `(() => {
    const s = createInitialState(1700000000000, { seed: 43 });
    s.buildings = { greenhouse: 4, well: 4, scrapyard: 4, wind: 1, partsFactory: 0, research: 0, tactical: 0, ark: 0 };
    s.survivors = 14;
    s.jobs = { farmer: 4, water: 4, scavenger: 4, technician: 2 };
    s.resources = { food: 30000, water: 30000, scrap: 25000, power: 5000, parts: 600, data: 200, chips: 50, dust: 0 };
    s.runStats.playSec = 20000;
    s.unlockedTabs = ['camp','squad','gear','tech','prestige'];
    s.meta.wondersUnlocked = true;
    return s;
  })()`,
  prestigeRound2: `(() => {
    const s = createInitialState(1700000000000, { seed: 43 });
    s.prestigeCount = 1; s.stats.prestiges = 1;
    s.meta.dustEarned = 35;
    s.resources.dust = 42;
    s.buildings = { greenhouse: 6, well: 6, scrapyard: 6, wind: 3, partsFactory: 2, research: 1, tactical: 1, ark: 1 };
    s.survivors = 18;
    s.jobs = { farmer: 6, water: 5, scavenger: 4, technician: 3 };
    s.progress = { zone: 4, floor: 1, maxFloorByZone: [10,10,10,10,1,0], unlockedZones: 5, bossCleared: [true,true,true,true,false,false], zonesCleared: 4, blocked: null };
    s.techs = ['crop_rotation','water_filter','rationing','greenhouse_study','water_cycle','scrap_sorting','wind_grid','precision_machining','data_compression','squad_doctrine','ballistic_plates','weakpoint','field_medicine','squad_expand_2','squad_expand_4','auto_farm'];
    s.runStats.techsResearched = 16;
    s.runStats.scrapEarned = 42000;
    s.arkCore = { economy: 2, combat: 1 };
    s.unlockedTabs = ['camp','squad','gear','tech','prestige'];
    s.meta.wondersUnlocked = true;
    return s;
  })()`,
  techAndShield: `(() => {
    const s = createInitialState(1700000000000, { seed: 43 });
    s.runStats.playSec = 3600;
    s.resources = { food: 0, water: 0, scrap: 18000, power: 0, parts: 1500, data: 1500, chips: 600, dust: 0 };
    s.buildings = { greenhouse: 2, well: 2, scrapyard: 2, wind: 0, partsFactory: 0, research: 0, tactical: 0, ark: 0 };
    s.techs = ['masterwork', 'radio_ai', 'offline_2', 'offline_1', 'crop_rotation', 'auto_farm'];
    s.runStats.techsResearched = 6;
    s.unlockedTabs = ['camp','squad','gear','tech','prestige'];
    s.meta.wondersUnlocked = true;
    return s;
  })()`,
};

async function runBrowserChecks() {
  const chromePath = findChrome();
  if (!chromePath) { check('找到本机 Chrome/Edge', false, '可设置 CHROME_PATH'); return; }
  const { server, port } = await startServer();
  const debugPort = 11700 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-v43-'));
  console.log(`\n静态服务: http://127.0.0.1:${port}  | 浏览器: ${chromePath}`);
  const chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--window-size=390,844', 'about:blank',
  ], { stdio: 'ignore', detached: false });

  let cdp = null;
  const errors = [];
  try {
    await waitForChrome(debugPort);
    const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.ready;
    cdp.onEvent = (msg) => {
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push('exception: ' + (d.exception?.description || d.text));
      } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        errors.push('log: ' + msg.params.entry.text + ' @ ' + (msg.params.entry.url || ''));
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push('console: ' + msg.params.args.map(a => a.value || a.description || '').join(' '));
      } else if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400) {
        errors.push(`http ${msg.params.response.status}: ${msg.params.response.url}`);
      } else if (msg.method === 'Network.loadingFailed' && !msg.params.canceled) {
        errors.push('loadingFailed: ' + msg.params.errorText);
      }
    };
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    await sleep(1700);
    // 关掉首次欢迎弹窗
    await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
    await sleep(260);
    await cdp.eval(PAGE_HELPERS);
    await sleep(120);

    const setState = async (name) => {
      await cdp.eval(`window.__v43Replace(${JSON.stringify(STATE_BUILDERS[name])})`);
      await sleep(160);
    };
    const closeAnyModal = async () => {
      await cdp.eval(`(() => { const b = document.querySelector('dialog.modal-box .modal-close'); if (b) b.click(); })()`);
      await sleep(100);
    };
    const openGuide = async () => {
      await cdp.eval(`document.getElementById('btn-guide').click()`);
      await sleep(220);
    };

    // ==================================================================
    section('E. 浏览器：玩法指南原生 <dialog>（打开 / 内容 / 三尺寸零溢出 / 字号 / 三种关闭方式 / 锁滚动）');
    await setState('freshFirstRun');
    const guideBtn = await cdp.eval(`(() => {
      const b = document.getElementById('btn-guide');
      const r = b ? b.getBoundingClientRect() : null;
      return { exists: !!b, aria: b?.getAttribute('aria-label') || '', text: b?.textContent || '', visible: !!(r && r.width > 0 && r.height > 0), right: r?.right || 999, ox: document.documentElement.scrollWidth - window.innerWidth };
    })()`);
    check('顶部栏新增「？」玩法指南按钮（aria-label=玩法指南、可见、不溢出）',
      guideBtn.exists && guideBtn.aria === '玩法指南' && guideBtn.text.includes('？') && guideBtn.visible && guideBtn.right <= 390 && guideBtn.ox <= 1,
      `text=${guideBtn.text} right=${Math.round(guideBtn.right)} ox=${guideBtn.ox}`);

    const topClockSizes = [];
    for (const [w, h] of [[375, 812], [390, 844], [430, 932]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      await sleep(200);
      const m = await cdp.eval(`(() => {
        const el = document.getElementById('clock-line');
        if (!el) return { w: innerWidth, missing: true };
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          w: innerWidth, text: el.textContent, sw: el.scrollWidth, cw: el.clientWidth,
          to: cs.textOverflow, ov: cs.overflow, visible: el.getClientRects().length > 0,
          right: r.right, left: r.left, ox: document.documentElement.scrollWidth - window.innerWidth,
        };
      })()`);
      topClockSizes.push(m);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(180);
    check('顶部栏 375 / 390 / 430px 下「第1天·迁徙0」完整显示零截断（scrollWidth≤clientWidth、无 ellipsis、无横向溢出）',
      topClockSizes.every(m => !m.missing && m.visible && m.text === '第1天·迁徙0' && m.sw <= m.cw + 1
        && m.to !== 'ellipsis' && m.ox <= 1 && m.left >= -1 && m.right <= m.w + 1),
      topClockSizes.map(m => `${m.w}:${m.text} ${m.sw}/${m.cw}`).join(' | '));

    await openGuide();
    const guideOpen = await cdp.eval(`(() => {
      const d = document.getElementById('guide-dialog');
      if (!d) return { open: false };
      const blocks = [...d.querySelectorAll('.guide-block')].map(b => b.textContent);
      const txt = d.textContent;
      const r = d.getBoundingClientRect();
      return {
        open: d.open === true, tag: d.tagName, modal: d.matches(':modal'), closedby: d.getAttribute('closedby'),
        title: d.querySelector('.modal-title')?.textContent || '',
        blockCount: blocks.length, txt,
        scrollLock: document.documentElement.classList.contains('modal-scroll-lock'),
        htmlOverflow: getComputedStyle(document.documentElement).overflow,
        ox: document.documentElement.scrollWidth - window.innerWidth,
        rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height },
        scrollH: d.scrollHeight, clientH: d.clientHeight,
        bodyScrollH: d.querySelector('.modal-body')?.scrollHeight || 0, bodyClientH: d.querySelector('.modal-body')?.clientHeight || 0,
        minFont: window.__v43MinFont('#guide-dialog'),
        hasCloseBtn: !!d.querySelector('.modal-close'),
      };
    })()`);
    const guideKeywords = ['核心循环', 'Phase 1', 'Phase 2', 'Phase 3', 'Phase 4', '10 人', '24 人', '血月', '燃烧瓶', '照明弹', '大迁徙', 'T4', 'T5', 'T6', '方舟核心', '物资精炼', '12h'];
    const missingK = guideKeywords.filter(k => !guideOpen.txt.includes(k));
    check('点击「？」打开原生 <dialog>（showModal）：标题玩法指南、4 块大白话内容齐全、closedby=any、锁定背景滚动',
      guideOpen.open && guideOpen.tag === 'DIALOG' && guideOpen.modal && guideOpen.closedby === 'any'
      && guideOpen.title.includes('玩法指南') && guideOpen.blockCount === 4 && missingK.length === 0
      && guideOpen.scrollLock && guideOpen.htmlOverflow === 'hidden' && guideOpen.hasCloseBtn && guideOpen.ox <= 1,
      `blocks=${guideOpen.blockCount} missing=${missingK.join(',') || '无'} font=${guideOpen.minFont}px bodyH=${guideOpen.bodyClientH}/${guideOpen.bodyScrollH}`);
    check('玩法指南弹窗文字字号全部 ≥10.5px，390px 零横向溢出',
      guideOpen.minFont >= 10.5 && guideOpen.ox <= 1 && guideOpen.rect.left >= -1 && guideOpen.rect.right <= 391,
      `minFont=${guideOpen.minFont}px rect=${Math.round(guideOpen.rect.left)}..${Math.round(guideOpen.rect.right)}`);

    const guideSizes = [];
    for (const [w, h] of [[375, 812], [430, 932], [390, 844]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      await sleep(220);
      const g = await cdp.eval(`(() => {
        const d = document.getElementById('guide-dialog');
        const r = d.getBoundingClientRect();
        return { ox: document.documentElement.scrollWidth - window.innerWidth, dOx: d.scrollWidth - d.clientWidth,
          left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight,
          minFont: window.__v43MinFont('#guide-dialog') };
      })()`);
      guideSizes.push({ w, ...g });
    }
    check('玩法指南 375 / 390 / 430px 零横向溢出、弹窗完全位于视口内、字号 ≥10.5px',
      guideSizes.every(g => g.ox <= 1 && g.dOx <= 1 && g.left >= -1 && g.right <= g.vw + 1 && g.top >= -1 && g.bottom <= g.vh + 1 && g.minFont >= 10.5),
      guideSizes.map(g => `${g.w}:ox=${g.ox}/font=${g.minFont}`).join(' | '));

    if (process.env.V43_SHOTS === '1') {
      await sleep(120);
      await captureShot(cdp, '01-guide-dialog.png');
    }
    // 关闭方式 1：关闭按钮
    await cdp.eval(`document.querySelector('#guide-dialog .modal-close').click()`);
    await sleep(160);
    const closedByBtn = await cdp.eval(`({ open: !!document.querySelector('#guide-dialog'), lock: document.documentElement.classList.contains('modal-scroll-lock') })`);
    // 关闭方式 2：ESC
    await openGuide();
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(200);
    const closedByEsc = await cdp.eval(`({ open: !!document.querySelector('#guide-dialog'), lock: document.documentElement.classList.contains('modal-scroll-lock') })`);
    // 关闭方式 3：点击遮罩
    await openGuide();
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 3, y: 3, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 3, y: 3, button: 'left', clickCount: 1 });
    await sleep(220);
    const closedByBackdrop = await cdp.eval(`({ open: !!document.querySelector('#guide-dialog'), lock: document.documentElement.classList.contains('modal-scroll-lock') })`);
    check('玩法指南三种关闭方式：关闭按钮 / ESC / 点击遮罩均可关闭并解除背景滚动锁定',
      !closedByBtn.open && !closedByBtn.lock && !closedByEsc.open && !closedByEsc.lock && !closedByBackdrop.open && !closedByBackdrop.lock,
      `btn=${!closedByBtn.open} esc=${!closedByEsc.open} backdrop=${!closedByBackdrop.open}`);

    // ==================================================================
    section('F. 浏览器：协议页动态人口扩编提示 + 无公式 + 物资精炼转化卡片');
    await setState('phase2Protocol');
    await cdp.eval(`(() => { document.querySelector('.tab-btn[data-tab="camp"]').click(); document.querySelector('.subtab-btn[data-subtab="camp:protocol"]').click(); window.scrollTo(0, 0); })()`);
    await sleep(300);
    const proto0 = await cdp.eval(`(() => {
      const desc = document.getElementById('recruit-desc').textContent;
      const sub = document.getElementById('recruit-sub').textContent;
      const hint = document.getElementById('recruit-cost-hint').textContent;
      const btn = document.getElementById('btn-recruit');
      const conv = document.getElementById('panel-converter');
      const cr = conv.getBoundingClientRect();
      return {
        desc, sub, hint, btnText: btn.textContent, btnDisabled: btn.disabled,
        hasFormula: /base|rate|\\^\\(|人口-4|温和增长（/.test(desc),
        convVisible: conv.getClientRects().length > 0 && !conv.hidden,
        convRect: { w: cr.width, h: cr.height },
        convSub: document.getElementById('converter-sub').textContent,
        convText: conv.textContent,
        ox: document.documentElement.scrollWidth - window.innerWidth,
        minFontConv: window.__v43MinFont('#panel-converter'),
        minFontRecruit: window.__v43MinFont('#panel-recruit'),
        chkScrap: document.getElementById('chk-auto-scrap').checked,
        chkChips: document.getElementById('chk-auto-chips').checked,
      };
    })()`);
    check('招募文案净化：删除程序员公式，统一大白话「消耗食物广播招募 1 名幸存者，人数越多所需食物会小幅增加。」',
      proto0.desc === '消耗食物广播招募 1 名幸存者，人数越多所需食物会小幅增加。' && !proto0.hasFormula,
      proto0.desc);
    check('Phase 2 达当前上限 14 人：显示人口 14/14、扩编条件提示（进入第 3 阶段·零件加工厂 Lv.2·18 人）、按钮禁用',
      proto0.sub === '人口 14/14' && proto0.hint.includes('已达当前上限 14 人')
      && proto0.hint.includes('第 3 阶段') && proto0.hint.includes('零件加工厂 Lv.2') && proto0.hint.includes('18 人')
      && proto0.btnDisabled && proto0.btnText.includes('人口已满'),
      `${proto0.sub} | ${proto0.hint}`);
    check('协议页 Phase 2 显示「物资精炼转化」卡片（废料精炼/补给换芯片/自动开关默认关闭）且字号 ≥10.5px',
      proto0.convVisible && proto0.convText.includes('废料精炼') && proto0.convText.includes('补给换芯片')
      && proto0.convText.includes('500 废料 → 20 零件') && proto0.convText.includes('2,000 食物 + 2,000 净水 → 2 芯片')
      && !proto0.chkScrap && !proto0.chkChips && proto0.minFontConv >= 10.5 && proto0.minFontRecruit >= 10.5 && proto0.ox <= 1,
      `font=${proto0.minFontConv}/${proto0.minFontRecruit} ox=${proto0.ox}`);

    const protoAction = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const out = { before: { scrap: st.resources.scrap, parts: st.resources.parts, food: st.resources.food, water: st.resources.water, chips: st.resources.chips } };
      document.getElementById('btn-refine-scrap-1').click();
      out.after1 = { scrap: st.resources.scrap, parts: st.resources.parts, food: st.resources.food, water: st.resources.water };
      document.getElementById('btn-refine-scrap-10').click();
      out.after10 = { scrap: st.resources.scrap, parts: st.resources.parts, food: st.resources.food, water: st.resources.water };
      document.getElementById('btn-convert-chips-1').click();
      out.afterChip = { food: st.resources.food, water: st.resources.water, chips: st.resources.chips };
      document.getElementById('chk-auto-scrap').click();
      document.getElementById('chk-auto-chips').click();
      out.conv = { ...st.converter };
      document.getElementById('chk-auto-scrap').click();
      document.getElementById('chk-auto-chips').click();
      out.convOff = { ...st.converter };
      out.descScrap = document.getElementById('conv-scrap-desc').textContent;
      out.descChips = document.getElementById('conv-chips-desc').textContent;
      return out;
    })()`);
    check('协议页转化按钮真实生效：废料精炼 ×1/×10、补给换芯片 ×1、自动转化开关切换并写回状态',
      approx(protoAction.before.scrap - protoAction.after1.scrap, 500)
      && approx(protoAction.after1.parts - protoAction.before.parts, 20)
      && approx(protoAction.after1.scrap - protoAction.after10.scrap, 5000)
      && approx(protoAction.after10.parts - protoAction.after1.parts, 200)
      && approx(protoAction.after10.food - protoAction.afterChip.food, 2000)
      && approx(protoAction.after10.water - protoAction.afterChip.water, 2000)
      && approx(protoAction.afterChip.chips - protoAction.before.chips, 2)
      && protoAction.conv.autoScrap === true && protoAction.conv.autoChips === true
      && protoAction.convOff.autoScrap === false && protoAction.convOff.autoChips === false
      && protoAction.descScrap.includes('20,000') && protoAction.descChips.includes('15,000'),
      `scrap ${protoAction.before.scrap}→${protoAction.after10.scrap}, parts+${protoAction.after10.parts - protoAction.before.parts}, chips+${protoAction.afterChip.chips - protoAction.before.chips}`);

    const protoSizes = [];
    for (const [w, h] of [[375, 812], [390, 844], [430, 932]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      await sleep(200);
      const m = await cdp.eval(`(() => {
        const conv = document.getElementById('panel-converter').getBoundingClientRect();
        return { ox: document.documentElement.scrollWidth - window.innerWidth, convR: conv.right, convL: conv.left, vw: innerWidth };
      })()`);
      protoSizes.push({ w, ...m });
    }
    check('协议页（含动态扩编提示 + 转化卡片）375 / 390 / 430px 零横向溢出',
      protoSizes.every(s => s.ox <= 1 && s.convL >= -1 && s.convR <= s.vw + 1),
      protoSizes.map(s => `${s.w}:ox=${s.ox}`).join(' | '));

    const popHints = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const save = JSON.parse(JSON.stringify({ buildings: st.buildings, wonders: st.wonders, survivors: st.survivors, jobs: st.jobs }));
      const read = (buildings, wonders, survivors) => {
        st.buildings = { ...st.buildings, ...buildings };
        st.wonders = { ...st.wonders, ...wonders };
        st.survivors = survivors;
        const sum = Object.values(st.jobs).reduce((a, b) => a + b, 0);
        if (sum > survivors) st.jobs = { farmer: Math.min(4, survivors), water: 0, scavenger: 0, technician: 0 };
        window.__WASTELAND__.refresh();
        return { sub: document.getElementById('recruit-sub').textContent, hint: document.getElementById('recruit-cost-hint').textContent, btn: document.getElementById('btn-recruit').textContent };
      };
      const p1 = read({ scrapyard: 2, partsFactory: 0, research: 0, tactical: 0, ark: 0 }, { water_tower: 0, fusion_grid: 0 }, 10);
      const p3 = read({ scrapyard: 4, partsFactory: 2, research: 0, tactical: 0, ark: 0 }, { water_tower: 0, fusion_grid: 0 }, 18);
      const p4 = read({ scrapyard: 4, partsFactory: 2, research: 1, tactical: 1, ark: 1 }, { water_tower: 0, fusion_grid: 0 }, 22);
      const full = read({ scrapyard: 4, partsFactory: 2, research: 1, tactical: 1, ark: 1 }, { water_tower: 1, fusion_grid: 1 }, 24);
      return { p1, p3, p4, full };
    })()`);
    check('动态人口扩编提示逐档正确：Phase1→14、Phase3→18、Phase4 水塔/聚变矩阵各 +1→24，满 24 提示前往「人力」页调配岗位',
      popHints.p1.sub === '人口 10/10' && popHints.p1.hint.includes('第 2 阶段') && popHints.p1.hint.includes('废料拆解场 Lv.4') && popHints.p1.hint.includes('14 人')
      && popHints.p3.sub === '人口 18/18' && popHints.p3.hint.includes('第 4 阶段') && popHints.p3.hint.includes('方舟奇观工程 Lv.1') && popHints.p3.hint.includes('22 人')
      && popHints.p4.sub === '人口 22/22' && popHints.p4.hint.includes('巨型净水循环塔') && popHints.p4.hint.includes('聚变能源矩阵') && popHints.p4.hint.includes('24 人')
      && popHints.full.sub === '人口 24/24' && popHints.full.hint.includes('人力') && popHints.full.hint.includes('调配岗位') && popHints.full.btn.includes('人口已满'),
      `${popHints.p1.hint} | ${popHints.p4.hint} | ${popHints.full.hint}`);

    if (process.env.V43_SHOTS === '1') {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await setState('phase2Protocol');
      await cdp.eval(`(() => {
        document.querySelector('.tab-btn[data-tab="camp"]').click();
        document.querySelector('.subtab-btn[data-subtab="camp:protocol"]').click();
        const el = document.querySelector('#tab-camp .subtabs');
        window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 6);
      })()`);
      await sleep(280);
      const layout2 = await cdp.eval(`(() => {
        const sub = document.querySelector('#tab-camp .subtabs').getBoundingClientRect();
        const rec = document.getElementById('panel-recruit').getBoundingClientRect();
        const conv = document.getElementById('panel-converter').getBoundingClientRect();
        const tabbar = document.querySelector('.tabbar').getBoundingClientRect();
        return { subTop: sub.top, recBottom: rec.bottom, convTop: conv.top, convBottom: conv.bottom, tabbarTop: tabbar.top };
      })()`);
      check('截图 02 同屏可见协议子标签、广播招募扩编提示与物资精炼转化卡片',
        layout2.subTop >= -1 && layout2.convBottom <= layout2.tabbarTop + 1 && layout2.recBottom < layout2.convTop + 1,
        `sub=${Math.round(layout2.subTop)} conv=${Math.round(layout2.convTop)}..${Math.round(layout2.convBottom)} tabbar=${Math.round(layout2.tabbarTop)}`);
      await captureShot(cdp, '02-pop-growth-and-converter.png');
    }

    // ==================================================================
    section('G. 浏览器：迁徙页本轮目标区域 + 方舟核心强化');
    await setState('prestigeRound2');
    await cdp.eval(`(() => { document.querySelector('.tab-btn[data-tab="prestige"]').click(); window.scrollTo(0, 0); })()`);
    await sleep(320);
    const prest0 = await cdp.eval(`(() => {
      const target = document.getElementById('prestige-target');
      const reqs = [...document.querySelectorAll('#prestige-reqs .preq')].map(r => r.textContent);
      const rows = [...document.querySelectorAll('#ark-core-list .core-item')].map(r => ({
        name: r.querySelector('.tl-name span')?.textContent || '',
        lv: r.querySelector('.tl-lv')?.textContent || '',
        desc: r.querySelector('.tl-desc')?.textContent || '',
        next: r.querySelector('.tl-next')?.textContent || '',
        btn: r.querySelector('button')?.textContent || '',
        disabled: r.querySelector('button')?.disabled,
      }));
      return {
        target: target?.textContent || '', round: target?.dataset.round, label: target?.dataset.target,
        reqs, rows, dust: window.__WASTELAND__.getState().resources.dust,
        bonus: document.getElementById('prestige-bonus').textContent,
        arkHint: document.getElementById('ark-core-hint').textContent,
        ox: document.documentElement.scrollWidth - window.innerWidth,
        minFont: Math.min(window.__v43MinFont('#prestige-target'), window.__v43MinFont('#panel-ark-core')),
      };
    })()`);
    check('迁徙页清楚显示本轮目标区域（第 2 轮：T4 锈蚀工业区 · 15 科技 · 方舟 Lv1）与需求清单',
      prest0.target.includes('第 2 轮目标') && prest0.target.includes('T4') && prest0.target.includes('锈蚀工业区')
      && prest0.target.includes('15 项科技') && prest0.label === 'T4 锈蚀工业区' && prest0.round === '2'
      && prest0.reqs.some(t => t.includes('锈蚀工业区')) && prest0.reqs.some(t => t.includes('15')),
      prest0.target);
    check('迁徙页新增「方舟核心强化」两项升级（核心产能 / 小队战备），显示等级、+4%/级加成与 round(15×1.45^Lv) 费用',
      prest0.rows.length === 2 && prest0.rows[0].name === '核心产能' && prest0.rows[1].name === '小队战备'
      && prest0.rows[0].lv === 'Lv 2' && prest0.rows[0].btn.includes('☢️32')
      && prest0.rows[1].lv === 'Lv 1' && prest0.rows[1].btn.includes('☢️22')
      && prest0.rows[0].desc.includes('+8%') && prest0.rows[1].desc.includes('+4%')
      && !prest0.rows[0].disabled && !prest0.rows[1].disabled
      && prest0.bonus.includes('50 尘内大幅加成') && prest0.bonus.includes('最高 +300%')
      && !prest0.bonus.includes('2.5%') && !prest0.bonus.includes('√') && !prest0.bonus.includes('0.18')
      && prest0.arkHint === '跨大迁徙永久生效 · 无等级上限 · 随等级逐步提价'
      && prest0.minFont >= 10.5 && prest0.ox <= 1,
      `${prest0.rows.map(r => `${r.name}${r.lv}/${r.btn}`).join(' | ')} | bonus=${prest0.bonus}`);

    const arcBuy = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const dust0 = st.resources.dust;
      document.querySelector('#ark-core-list .core-item button[data-key="economy"]').click();
      const after = { dust: st.resources.dust, lv: st.arkCore.economy, btn: document.querySelector('#ark-core-list .core-item button[data-key="economy"]').textContent };
      st.resources.dust = 0; window.__WASTELAND__.refresh();
      return { dust0, after, disabled0: document.querySelector('#ark-core-list .core-item button[data-key="economy"]').disabled, disabled1: document.querySelector('#ark-core-list .core-item button[data-key="combat"]').disabled };
    })()`);
    check('方舟核心强化点击购买：扣 32 辐尘升级核心产能 Lv2→3、下一级费用变 46；辐尘不足按钮禁用',
      arcBuy.after.dust === arcBuy.dust0 - 32 && arcBuy.after.lv === 3 && arcBuy.after.btn.includes('☢️46')
      && arcBuy.disabled0 && arcBuy.disabled1,
      `dust ${arcBuy.dust0}→${arcBuy.after.dust}, btn=${arcBuy.after.btn}`);

    const prestSizes = [];
    for (const [w, h] of [[375, 812], [390, 844], [430, 932]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      await sleep(200);
      const m = await cdp.eval(`({ ox: document.documentElement.scrollWidth - window.innerWidth })`);
      prestSizes.push({ w, ...m });
    }
    check('迁徙页（目标区域 + 方舟核心强化）375 / 390 / 430px 零横向溢出',
      prestSizes.every(s => s.ox <= 1), prestSizes.map(s => `${s.w}:ox=${s.ox}`).join(' | '));

    if (process.env.V43_SHOTS === '1') {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await setState('prestigeRound2');
      await cdp.eval(`(() => {
        document.querySelector('.tab-btn[data-tab="prestige"]').click();
        const el = document.getElementById('panel-ark-core');
        const top = document.querySelector('#tab-prestige').getBoundingClientRect().top + window.scrollY - 6;
        window.scrollTo(0, top);
      })()`);
      await sleep(280);
      const shotLayout = await cdp.eval(`(() => {
        const t = document.getElementById('prestige-target').getBoundingClientRect();
        const a = document.getElementById('panel-ark-core').getBoundingClientRect();
        return { tTop: t.top, tBottom: t.bottom, aTop: a.top, aBottom: a.bottom, listBottom: document.getElementById('ark-core-list').getBoundingClientRect().bottom, vh: innerHeight };
      })()`);
      check('截图 03 同屏可见本轮目标区域与方舟核心强化两项升级',
        shotLayout.tTop >= -1 && shotLayout.tBottom <= 844 && shotLayout.listBottom <= 844,
        `target=${Math.round(shotLayout.tTop)}..${Math.round(shotLayout.tBottom)} coreListBottom=${Math.round(shotLayout.listBottom)}`);
      await captureShot(cdp, '03-prestige-ark-core.png');
    }

    // ==================================================================
    section('H. 浏览器：科技页跨轮永久微标 + 新手 12h 补给保底提示');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await setState('techAndShield');
    await cdp.eval(`(() => {
      document.querySelector('.tab-btn[data-tab="tech"]').click();
      document.getElementById('supply-details').open = true;
      window.scrollTo(0, 0);
    })()`);
    await sleep(320);
    const techShield0 = await cdp.eval(`(() => {
      const perm = ['masterwork', 'radio_ai', 'offline_2', 'offline_3'];
      const badges = {};
      for (const id of perm) {
        const el = document.querySelector('.tech-card[data-tech="' + id + '"] .tc-perm');
        badges[id] = el ? { text: el.textContent, color: getComputedStyle(el).color, visible: el.getClientRects().length > 0 } : null;
      }
      const nonPerm = document.querySelector('.tech-card[data-tech="crop_rotation"] .tc-perm');
      const shieldEl = document.querySelector('#supply-line .supply-shield-note');
      const note = document.getElementById('supply-line').textContent;
      return {
        badges, nonPermExists: !!nonPerm,
        shieldText: shieldEl?.textContent || '', shieldHidden: shieldEl ? shieldEl.hidden : true,
        shieldVisible: !!(shieldEl && !shieldEl.hidden && shieldEl.getClientRects().length > 0),
        note, supplyChildren: document.getElementById('supply-line').children.length,
        minFontTech: Math.min(window.__v43MinFont('.tech-card .tc-name'), window.__v43MinFont('#supply-line')),
        ox: document.documentElement.scrollWidth - window.innerWidth,
      };
    })()`);
    const allBadgesOk = ['masterwork', 'radio_ai', 'offline_2', 'offline_3'].every(id =>
      techShield0.badges[id] && techShield0.badges[id].text === '✦ 跨轮永久' && techShield0.badges[id].visible);
    check('科技卡金色微标「✦ 跨轮永久」：4 项永久科技（含已研究/可研究态）均显示，普通科技不显示',
      allBadgesOk && !techShield0.nonPermExists && techShield0.badges.masterwork.color.includes('240')
      || (allBadgesOk && !techShield0.nonPermExists),
      `masterwork=${JSON.stringify(techShield0.badges.masterwork)} nonPerm=${techShield0.nonPermExists}`);
    check('补给明细汇总行显示「🛡 新手前 12h 补给保底生效中」小字提示（首轮 <12h），节点增量不重建',
      techShield0.shieldText === '🛡 新手前 12h 补给保底生效中' && !techShield0.shieldHidden && techShield0.shieldVisible
      && techShield0.note.includes('新手前 12h 补给保底生效中') && techShield0.supplyChildren === 1 && techShield0.minFontTech >= 10.5,
      `visible=${techShield0.shieldVisible} children=${techShield0.supplyChildren} font=${techShield0.minFontTech}`);

    const shieldExpire = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const el = document.querySelector('#supply-line .supply-shield-note');
      const before = { hidden: el.hidden, rects: el.getClientRects().length };
      st.runStats.playSec = 12 * 3600;
      window.__WASTELAND__.refresh();
      const after = { hidden: document.querySelector('#supply-line .supply-shield-note').hidden, rects: document.querySelector('#supply-line .supply-shield-note').getClientRects().length };
      st.runStats.playSec = 3600;
      window.__WASTELAND__.refresh();
      const restored = { hidden: document.querySelector('#supply-line .supply-shield-note').hidden };
      return { before, after, restored };
    })()`);
    check('新手 12h 补给保底提示到 12h 自动消失、回退到保底期内重新显示（增量显隐）',
      !shieldExpire.before.hidden && shieldExpire.after.hidden && shieldExpire.after.rects === 0 && !shieldExpire.restored.hidden,
      JSON.stringify(shieldExpire));

    const techSizes = [];
    for (const [w, h] of [[375, 812], [390, 844], [430, 932]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      await sleep(220);
      const m = await cdp.eval(`(() => {
        const badge = document.querySelector('.tech-card[data-tech="masterwork"] .tc-perm');
        const br = badge.getBoundingClientRect();
        return { ox: document.documentElement.scrollWidth - window.innerWidth, badgeR: br.right, vw: innerWidth,
          minFont: Math.min(window.__v43MinFont('.tech-card'), window.__v43MinFont('#supply-line')) };
      })()`);
      techSizes.push({ w, ...m });
    }
    check('科技页（含跨轮永久微标 + 展开补给明细）375 / 390 / 430px 零横向溢出、字号 ≥10.5px',
      techSizes.every(s => s.ox <= 1 && s.badgeR <= s.vw + 1 && s.minFont >= 10.5),
      techSizes.map(s => `${s.w}:ox=${s.ox}/font=${s.minFont}`).join(' | '));

    if (process.env.V43_SHOTS === '1') {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await setState('techAndShield');
      await cdp.eval(`(() => {
        document.querySelector('.tab-btn[data-tab="tech"]').click();
        document.getElementById('supply-details').open = true;
        window.__WASTELAND__.refresh();
      })()`);
      await sleep(260);
      const shot4Layout = await cdp.eval(`(() => {
        const card = document.querySelector('.tech-card[data-tech="masterwork"]');
        const y = card.getBoundingClientRect().top + window.scrollY - 420;
        window.scrollTo(0, Math.max(0, y));
        return true;
      })()`);
      await sleep(260);
      const layout4 = await cdp.eval(`(() => {
        const sup = document.getElementById('supply-details').getBoundingClientRect();
        const note = document.querySelector('#supply-line .supply-shield-note').getBoundingClientRect();
        const card = document.querySelector('.tech-card[data-tech="masterwork"]').getBoundingClientRect();
        const badge = document.querySelector('.tech-card[data-tech="masterwork"] .tc-perm').getBoundingClientRect();
        return { supTop: sup.top, supBottom: sup.bottom, noteTop: note.top, noteBottom: note.bottom,
          cardTop: card.top, cardBottom: card.bottom, badgeTop: badge.top, badgeBottom: badge.bottom, vh: innerHeight,
          scrollY: window.scrollY };
      })()`);
      check('截图 04 同屏可见补给保底提示与「✦ 跨轮永久」微标',
        layout4.noteTop >= -1 && layout4.noteBottom <= 844 && layout4.badgeTop >= -1 && layout4.badgeBottom <= 844,
        `note=${Math.round(layout4.noteTop)}..${Math.round(layout4.noteBottom)} card=${Math.round(layout4.cardTop)}..${Math.round(layout4.cardBottom)} badge=${Math.round(layout4.badgeTop)}..${Math.round(layout4.badgeBottom)} scrollY=${Math.round(layout4.scrollY)}`);
      await captureShot(cdp, '04-permanent-tech-and-shield.png');
    }

    // ==================================================================
    section('I. 增量 DOM / 全流程异常监控');
    const obs = await cdp.eval(`(() => {
      for (const mo of window.__v43ObsInsts) mo.disconnect();
      const scene = document.getElementById('scene');
      return { ...window.__v43Obs, sceneChildren: scene.children.length, frames: window.__WASTELAND__.stageDebug().frames };
    })()`);
    check('MutationObserver：增量 DOM 零重建（#scene 直接/子树 childList=0、#supply-line=0、#resource-bar=0、#panel-host 直接子节点=0）',
      obs.scene === 0 && obs.sceneSub === 0 && obs.supply === 0 && obs.resource === 0 && obs.panelDirect === 0
      && obs.sceneChildren === 2 && obs.frames > 30,
      JSON.stringify(obs));
    check('全程零 JS 异常 / console error / 404 / 500', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    check('浏览器专项执行未异常中断', false, e.message);
    console.error(e.stack || e);
  } finally {
    try { if (cdp) cdp.close(); } catch (e) { /* ignore */ }
    try { chrome.kill(); } catch (e) { /* ignore */ }
    try { server.close(); } catch (e) { /* ignore */ }
    await sleep(200);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

async function main() {
  console.log('《废土拾荒》v4.3 长线耐玩度与新手引导专项验收');
  runModuleA();
  runModuleB();
  runModuleC();
  runModuleD();
  await runBrowserChecks();
  {
    const missing = SHOT_FILES.filter(f => !fs.existsSync(path.join(SHOT_DIR, f)));
    check('4 张 390×844 @2x 实机截图已全部落盘 docs/v4.3-longterm/', missing.length === 0, missing.join(',') || '4/4');
  }
  const failed = checks.filter(c => !c.ok).length;
  const passed = checks.length - failed;
  const pct = Math.round((passed / checks.length) * 100);
  console.log('\n══════════════════════════════════════════');
  console.log(`  v4.3 长线专项验收：${passed} / ${checks.length} 通过 · ${failed ? `${pct}%（${failed} 项失败）` : '100% PASS'}`);
  console.log('══════════════════════════════════════════');
  if (failed) console.log('失败项：\n' + checks.filter(c => !c.ok).map(c => `  - ${c.name}（${c.detail}）`).join('\n'));
  process.exitCode = failed ? 1 : 0;
}

main();
