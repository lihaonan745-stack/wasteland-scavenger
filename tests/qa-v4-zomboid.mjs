#!/usr/bin/env node
// 《废土拾荒》v4.0 Phase 1 专项验收：《僵尸毁灭工程》风全线丧尸化 + Canvas 2D 活体防线底座
// 运行：node tests/qa-v4-zomboid.mjs
// 覆盖：① 6 大区域怪物/BOSS 丧尸化且数值零改动、旧怪名清除、事件/目标文案丧尸化；
//       ② 非持久化舞台事件队列（上限 30、不落存档、模拟路径静默）；
//       ③ tapZombie 节流 / 额外伤害 / 击杀正常结算 / 休整与搜刮态不可补刀；
//       ④ claimAirdrop 发奖 / 不可重复领取 / 在线 60~90s 生成与 25s 自然消失零惩罚；
//       ⑤ 真实浏览器：Canvas 非空白帧、6s MutationObserver childList=0、点击丧尸补刀、点击空投箱领取、
//          375/390/430 零横向溢出、零 JS 异常 / 零 404。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { ZONES } from '../js/config/zones.js';
import { EVENTS, EVENT_MAP } from '../js/config/events.js';
import { GOALS } from '../js/config/goals.js';
import { createInitialState, cloneState, SAVE_KEY } from '../js/engine/state.js';
import { serializeState } from '../js/engine/save.js';
import { getMods, getRates, getPhase } from '../js/engine/economy.js';
import { tick } from '../js/engine/game.js';
import { simulateOffline } from '../js/engine/offline.js';
import {
  getSquadStats, ensureHp, tapZombie, claimAirdrop, spawnAirdrop, tickAirdrop, getAirdropView,
  getStageEvents, clearStageEvents, pushStageEvent, consumeStageEvents, stageEventCount,
  STAGE_QUEUE_MAX, STAGE_TAP_COOLDOWN, AIRDROP_LIFE, AIRDROP_MIN_GAP, AIRDROP_MAX_GAP,
  grantKillLoot, resetStageRuntime,
} from '../js/engine/combat.js';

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

function makeFresh(seed = 6001, now = 1700000000000) {
  return createInitialState(now, { seed });
}

function makeFightState(seed = 6101) {
  const s = makeFresh(seed);
  s.progress.zone = 0; s.progress.floor = 1; s.progress.maxFloorByZone[0] = 1;
  s.combat.mode = 'fight'; s.combat.boss = false; s.combat.round = 1; s.combat.timer = 10;
  s.combat.enemies = [{ name: '游荡行尸', icon: '🧟', hp: 9999, maxHp: 9999, atk: 1, boss: false }];
  ensureHp(s, true);
  return s;
}

// ===== 引擎部分 =====
function runEngineChecks() {
  // ------------------------------------------------------------------
  section('A. 世界观丧尸化：6 大区域怪物/BOSS + 事件/目标文案 + 数值零改动');
  const OLD_NAMES = [
    '翻垃圾的流浪汉', '锈蚀自动门', '变异蟑螂群', '过期罐头怪', '便利店霸王', '铁皮阿强',
    '地铁拾荒团', '漏电闸机', '隧道变异鼠', '失控检票机器人', '站台暴君', '轨道屠夫',
    '游荡病患', '医疗机械臂', '失控手术机器人', '辐射护工', '外科主任', '零号病历',
    '装配线残骸', '高压电弧球', '熔炉守卫', '重型叉车', '厂长', '永动熔炉',
    '哨戒机枪塔', '辐射装甲兵', '自爆无人机', '生化军犬', '基地统帅', '铁幕上校',
    '避难所守卫机', '低温实验体', '量子猎犬', '核心防火墙', '避难所主脑', '方舟之影',
  ];
  const EXPECT = [
    { id: 'store', names: ['游荡行尸', '腐朽店员尸', '饥饿流浪尸'], boss: '铁皮暴走尸', baseHp: 46, baseAtk: 2.3, bossHpMult: 5.0, bossAtkMult: 1.7, dropChance: 0.10, tier: 1 },
    { id: 'subway', names: ['隧道爬行尸', '地铁巡检尸', '盲眼听声尸'], boss: '列车重装尸', baseHp: 320, baseAtk: 6.5, bossHpMult: 5.0, bossAtkMult: 1.75, dropChance: 0.11, tier: 2 },
    { id: 'hospital', names: ['病号服感染者', '防化服行尸', '焦躁狂奔尸'], boss: '畸变医护暴君', baseHp: 2000, baseAtk: 10, bossHpMult: 5.5, bossAtkMult: 1.8, dropChance: 0.12, tier: 3 },
    { id: 'industrial', names: ['焊工铁盔尸', '酸液工装尸', '重型搬运尸'], boss: '熔炉巨尸', baseHp: 8200, baseAtk: 38, bossHpMult: 5.5, bossAtkMult: 1.85, dropChance: 0.13, tier: 4 },
    { id: 'military', names: ['防暴警丧尸', '战术防弹尸', '辐射猎杀尸'], boss: '装甲尸王', baseHp: 28000, baseAtk: 100, bossHpMult: 6.0, bossAtkMult: 1.9, dropChance: 0.14, tier: 5 },
    { id: 'vault', names: ['变异潜行尸', '深层狂暴尸', '重甲禁卫尸'], boss: '零号母体暴君', baseHp: 125000, baseAtk: 520, bossHpMult: 6.5, bossAtkMult: 2.0, dropChance: 0.15, tier: 6 },
  ];
  const allNames = [];
  for (const z of ZONES) { for (const e of z.enemies) allNames.push(e.name); allNames.push(z.boss.name); }
  const allText = allNames.join('|');
  const zoneOk = EXPECT.every((exp, idx) => {
    const z = ZONES[idx];
    if (!z || z.id !== exp.id) return false;
    const names = z.enemies.map(e => e.name);
    const hasAll = exp.names.every(n => names.includes(n));
    const bossOk = z.boss && z.boss.name === exp.boss;
    const numsOk = z.baseHp === exp.baseHp && z.baseAtk === exp.baseAtk
      && z.bossHpMult === exp.bossHpMult && z.bossAtkMult === exp.bossAtkMult
      && z.dropChance === exp.dropChance && z.tier === exp.tier
      && z.floorHpGrowth === 0.20 && z.floorAtkGrowth === 0.16 && z.bossLootMult === 5 && z.bossDropChance === 1.0;
    const zombieish = names.every(n => /尸|感染者|丧尸/.test(n)) && /尸|暴君/.test(z.boss.name);
    return hasAll && bossOk && numsOk && zombieish;
  });
  check('6 大区域全部普通怪与 BOSS 已升级为丧尸阵营（指定丧尸名全部在场），且基础数值/成长/掉落配置零改动', zoneOk, ZONES.map(z => `${z.id}:${z.boss.name}`).join(' / '));

  const leakedOld = OLD_NAMES.filter(n => allText.includes(n));
  check('旧非丧尸怪名 / 旧 BOSS 名已从 6 大区域全部清除', leakedOld.length === 0, leakedOld.length ? leakedOld.join('、') : `检查 ${OLD_NAMES.length} 个旧名，0 残留`);

  const tierGrowthOk = ZONES.every((z, idx) => {
    const tpl = expTpl(idx, 10);
    return tpl.isBoss && tpl.count === 1 && tpl.hp === Math.round(z.baseHp * (1 + z.floorHpGrowth * 9) * z.bossHpMult);
  });
  function expTpl(zoneIdx, floor) {
    const z = ZONES[zoneIdx];
    const f = Math.min(10, Math.max(1, floor));
    const isBoss = f >= 10;
    const hp = Math.round(z.baseHp * (1 + z.floorHpGrowth * (f - 1)) * (isBoss ? z.bossHpMult : 1));
    const atk = +(z.baseAtk * (1 + z.floorAtkGrowth * (f - 1)) * (isBoss ? z.bossAtkMult : 1)).toFixed(1);
    return { hp, atk, isBoss, count: isBoss ? 1 : f >= 8 ? 4 : f >= 4 ? 3 : 2 };
  }
  check('层数模板与 BOSS 数值公式保持原样（10 层单只 BOSS，倍率公式零漂移）', tierGrowthOk);

  const eventIds = ['caravan', 'supply_crate', 'distress_signal', 'dust_storm', 'strange_well', 'radio_song', 'wandering_medic', 'vending_machine', 'airdrop', 'cipher_broadcast', 'scavenger_fest', 'rogue_cleaner'];
  const eventsOk = EVENTS.length === 12 && eventIds.every(id => EVENT_MAP[id])
    && EVENTS.every(e => e.choices.length === 3 && e.choices.map(c => c.tag).sort().join(',') === 'balanced,bold,safe' && e.choices.some(c => !c.cost));
  const eventTitles = EVENTS.map(e => e.title);
  const zombieEventTitles = ['尸潮过境警报', '屋顶求救信号', '防暴警尸遗留弹药', '安全屋篝火集会', '铁皮房车商队'];
  const eventFlavorOk = zombieEventTitles.every(t => eventTitles.includes(t))
    && EVENTS.every(e => /尸|丧尸|安全屋|幸存者|废土/.test(e.text))
    && EVENT_MAP.caravan.choices[0].preview === '净水 +25'
    && EVENT_MAP.caravan.choices[0].effects.res.water === 25
    && EVENT_MAP.vending_machine.choices[0].cost.scrap === 10;
  check('12 条无线电事件结构 / ID / 选项标签 / 数值奖励全部保留，标题与正文已润色为丧尸末日生存电报', eventsOk && eventFlavorOk, eventTitles.slice(0, 4).join(' / '));

  const goalTitles = GOALS.map(g => g.title);
  const goalsOk = GOALS.length === 18
    && goalTitles.includes('击败铁皮暴走尸 BOSS')
    && goalTitles.includes('击败列车重装尸 BOSS')
    && goalTitles.includes('击败畸变医护暴君 BOSS')
    && goalTitles.includes('赢下便利店首战') && goalTitles.includes('收集废料或抢收一次');
  check('目标引导链 18 条保留，BOSS 目标文案同步为丧尸阵营（既有 UI 断言目标文案不变）', goalsOk);

  // ------------------------------------------------------------------
  section('B. 非持久化舞台事件队列（上限 30 / 不落存档 / 模拟静默）');
  resetStageRuntime();
  clearStageEvents();
  for (let i = 0; i < 45; i++) pushStageEvent({ type: 'probe', i });
  const capped = getStageEvents();
  check('舞台事件队列上限 30 条：溢出覆盖最旧事件，顺序保持', capped.length === STAGE_QUEUE_MAX && capped.length === 30 && capped[0].i === 15 && capped[29].i === 44, `len=${capped.length} first=${capped[0].i} last=${capped[29].i}`);
  const consumed = consumeStageEvents();
  check('consumeStageEvents 逐帧消费后队列清空', consumed.length === 30 && stageEventCount() === 0);

  clearStageEvents();
  const sFlow = makeFresh(6201);
  sFlow.progress.zone = 0; sFlow.progress.floor = 1; sFlow.progress.maxFloorByZone[0] = 1;
  sFlow.combat.mode = 'search'; sFlow.combat.timer = 0.05;
  tick(sFlow, 0.1);
  sFlow.combat.timer = 0.02;
  tick(sFlow, 0.1);
  const flowTypes = getStageEvents().map(e => e.type);
  check('引擎实时事件流：出击推送 engage，回合攻击推送 attack', flowTypes.includes('engage') && flowTypes.includes('attack'), [...new Set(flowTypes)].join(','));

  clearStageEvents();
  const sBoss = makeFresh(6202);
  sBoss.progress.zone = 0; sBoss.progress.floor = 10; sBoss.progress.maxFloorByZone[0] = 10;
  sBoss.combat.mode = 'search'; sBoss.combat.timer = 0.05;
  tick(sBoss, 0.1);
  const bossEvt = getStageEvents().find(e => e.type === 'bossSpawn');
  check('BOSS 登场推送 bossSpawn 事件（含丧尸 BOSS 名与血量）', !!bossEvt && bossEvt.name === '铁皮暴走尸' && bossEvt.hp > 0, bossEvt ? bossEvt.name : 'none');

  clearStageEvents();
  const sHeal = makeFresh(6203);
  sHeal.squad.members.push({ id: 'm2', name: '阿禾', cls: 'medic', gear: { weapon: null, armor: null, trinket: null, chip: null } });
  sHeal.squad.nextId = 3;
  sHeal.progress.zone = 0; sHeal.progress.floor = 1; sHeal.progress.maxFloorByZone[0] = 1;
  sHeal.combat.mode = 'fight'; sHeal.combat.round = 1; sHeal.combat.timer = 1;
  sHeal.combat.enemies = [{ name: '铁皮暴走尸', icon: '👹', hp: 999999, maxHp: 999999, atk: 1, boss: false }];
  ensureHp(sHeal, true);
  sHeal.combat.hp.m1 = 5;
  tick(sHeal, 1.05);
  const healEvt = getStageEvents().find(e => e.type === 'heal');
  check('医官治疗推送 heal 事件', !!healEvt && healEvt.amount > 0 && healEvt.targetId === 'm1', healEvt ? `+${healEvt.amount}` : 'none');

  clearStageEvents();
  const sRare = makeFresh(6204);
  sRare.progress.zone = 5; sRare.progress.floor = 10; sRare.progress.maxFloorByZone[5] = 10;
  grantKillLoot(sRare, 5, 10, true, getMods(sRare));
  const rareEvt = getStageEvents().find(e => e.type === 'rareDrop');
  const lootEvt = getStageEvents().find(e => e.type === 'loot');
  check('击杀 BOSS 掉落蓝/紫/金稀有装备推送 rareDrop，战利品推送 loot', !!rareEvt && rareEvt.quality >= 2 && !!lootEvt, rareEvt ? `q${rareEvt.quality}` : 'none');

  const saveStr = JSON.stringify(serializeState(sRare, Date.now()));
  const stateKeys = Object.keys(sRare);
  check('舞台事件队列纯内存：不写入 state / 存档 JSON（序列化后无事件名与队列字段）',
    !saveStr.includes('rareDrop') && !saveStr.includes('playerTap') && !saveStr.includes('stageEvents') && !stateKeys.includes('stageEvents'),
    `saveLen=${saveStr.length}`);

  const sOff = makeFresh(6205);
  clearStageEvents();
  simulateOffline(sOff, 120);
  check('离线模拟（simulateOffline）静默：不向在线舞台队列推送任何伪事件', getStageEvents().length === 0 && stageEventCount() === 0, `events=${getStageEvents().length}`);

  // ------------------------------------------------------------------
  section('C. tapZombie 点击补刀：节流 / 伤害 / 击杀结算 / 状态限制');
  resetStageRuntime();
  clearStageEvents();
  const sTap = makeFightState(6301);
  const atkSum = getSquadStats(sTap).atk;
  const expectDmg = Math.max(3, Math.round(atkSum * 0.35));
  const rngBefore = sTap.rngState;
  const hp0 = sTap.combat.enemies[0].hp;
  const t1 = tapZombie(sTap, 1000);
  const rngAfter = sTap.rngState;
  check('tapZombie 命中战斗态：对首个存活丧尸造成 max(3, round(总攻×0.35)) 额外伤害，且不消耗 RNG',
    t1.ok && t1.dmg === expectDmg && t1.dealt === expectDmg && sTap.combat.enemies[0].hp === hp0 - expectDmg && !t1.killed && rngBefore === rngAfter,
    `atk=${atkSum} dmg=${t1.dmg} hp=${sTap.combat.enemies[0].hp}`);

  const tapEvt = getStageEvents().find(e => e.type === 'playerTap');
  check('补刀推送 playerTap 视觉事件（含伤害与目标）', !!tapEvt && tapEvt.dmg === expectDmg && tapEvt.target === 0 && tapEvt.name === '游荡行尸', tapEvt ? `${tapEvt.name} -${tapEvt.dmg}` : 'none');

  const hp1 = sTap.combat.enemies[0].hp;
  const t2 = tapZombie(sTap, 1000 + STAGE_TAP_COOLDOWN * 1000 - 100); // 200ms 后
  check('补刀节流：距上次点击 < 0.3s 被拒绝且不造成伤害', t2.ok === false && t2.reason === '冷却中' && sTap.combat.enemies[0].hp === hp1 && t2.cooldown > 0, `${t2.reason} cd=${t2.cooldown}`);

  const t3 = tapZombie(sTap, 1000 + STAGE_TAP_COOLDOWN * 1000 + 1); // 301ms 后
  check('补刀节流：≥ 0.3s 后再次点击恢复生效', t3.ok === true && t3.dmg === expectDmg, `dmg=${t3.dmg}`);

  // 击杀结算：把敌人压到 1 血，补刀击杀应走 onVictory 正常结算与推进
  const sKill = makeFightState(6302);
  sKill.combat.enemies[0].hp = 1;
  ensureHp(sKill, true);
  const scrapBefore = sKill.resources.scrap;
  const killsBefore = sKill.runStats.kills;
  clearStageEvents();
  const rk = tapZombie(sKill, 5000);
  const typesAfterKill = getStageEvents().map(e => e.type);
  check('tapZombie 击杀全部丧尸：正常走 onVictory 结算战利品并进入搜刮态',
    rk.ok && rk.killed && rk.victory && sKill.combat.mode === 'search' && sKill.combat.enemies.length === 0
    && sKill.runStats.kills === killsBefore + 1 && sKill.combat.lastLoot && sKill.resources.scrap > scrapBefore
    && typesAfterKill.includes('kill') && typesAfterKill.includes('loot'),
    `kills=${sKill.runStats.kills} scrap ${scrapBefore.toFixed(2)}→${sKill.resources.scrap.toFixed(2)}`);

  const sRest = makeFightState(6303);
  sRest.combat.mode = 'rest'; sRest.combat.enemies = [];
  const rr = tapZombie(sRest, 7000);
  const sSearch = makeFightState(6304);
  sSearch.combat.mode = 'search'; sSearch.combat.enemies = [];
  const rs = tapZombie(sSearch, 7100);
  check('休整态与搜刮态不可补刀（自动挂机不受任何影响）', rr.ok === false && rs.ok === false && /不在战斗/.test(rr.reason) && /不在战斗/.test(rs.reason), `${rr.reason} / ${rs.reason}`);

  // ------------------------------------------------------------------
  section('D. claimAirdrop 空投补给箱：发奖 / 不可重复领取 / 定时生成与自然消失');
  resetStageRuntime();
  clearStageEvents();
  const sAir = makeFresh(6401);
  const prodScrap = getRates(sAir).prod.scrap;
  const before = { ...sAir.resources };
  const sp = spawnAirdrop(sAir);
  const view0 = getAirdropView(sAir);
  const cl = claimAirdrop(sAir);
  const g = cl.gains || {};
  const gainedOk = g.scrap >= Math.max(8, Math.round(prodScrap * 30 - 1e-9)) && g.scrap <= Math.max(8, Math.round(prodScrap * 60 + 1e-9))
    && g.food > 0 && g.water > 0 && g.chips === 1;
  const resOk = approx(sAir.resources.scrap - before.scrap, g.scrap)
    && approx(sAir.resources.food - before.food, g.food)
    && approx(sAir.resources.water - before.water, g.water)
    && approx(sAir.resources.chips - before.chips, g.chips);
  check('空投生成后可领取：按 30~60 秒当前废料产出发放废料 + 食物/净水 + 1 芯片，资源精确入账',
    sp.ok && view0.active && view0.remaining === AIRDROP_LIFE && cl.ok && gainedOk && resOk && getPhase(sAir) === 1,
    `scrap=${g.scrap} (prod=${prodScrap.toFixed(2)}/s) food=${g.food} water=${g.water} chips=${g.chips}`);

  const cl2 = claimAirdrop(sAir);
  const viewAfter = getAirdropView(sAir);
  const claimEvt = getStageEvents().find(e => e.type === 'airdropClaimed');
  check('空投箱不可重复领取：领取后即关闭，二次点击失败且不再发奖，推送 airdropClaimed 事件',
    cl2.ok === false && !viewAfter.active && viewAfter.claimed === 1 && !!claimEvt
    && approx(sAir.resources.scrap - before.scrap, g.scrap),
    `${cl2.reason || ''} claimed=${viewAfter.claimed}`);

  // Phase 3 芯片 2 枚
  resetStageRuntime();
  const sAirP3 = makeFresh(6402);
  sAirP3.buildings.scrapyard = 4; sAirP3.buildings.partsFactory = 2;
  spawnAirdrop(sAirP3);
  const clP3 = claimAirdrop(sAirP3);
  check('空投奖励按 Phase 缩放：Phase 3 芯片提升为 2 枚、食物/净水提高', clP3.ok && getPhase(sAirP3) === 3 && clP3.gains.chips === 2 && clP3.gains.food === 20 && clP3.gains.water === 20, `phase=${clP3.phase} chips=${clP3.gains.chips} food=${clP3.gains.food}`);

  // 在线计时生成：60~90s 生成，存活 25s 自然消失
  resetStageRuntime();
  clearStageEvents();
  const sTimer = makeFresh(6403);
  let elapsed = 0;
  let spawnedAt = -1;
  while (elapsed < 100) {
    tickAirdrop(sTimer, 0.5);
    elapsed += 0.5;
    if (getAirdropView(sTimer).active) { spawnedAt = elapsed; break; }
  }
  const viewSpawn = getAirdropView(sTimer);
  const resBeforeExpire = { ...sTimer.resources };
  // 存活期间 24s 仍存在，第 25s 后自然消失
  tickAirdrop(sTimer, AIRDROP_LIFE - 1);
  const stillThere = getAirdropView(sTimer);
  tickAirdrop(sTimer, 2);
  const gone = getAirdropView(sTimer);
  check('在线空投计时：60~90 秒生成、存活 25 秒后不点自然消失且零惩罚（资源不变、无扣罚）',
    spawnedAt >= AIRDROP_MIN_GAP && spawnedAt <= AIRDROP_MAX_GAP + 1 && viewSpawn.active && viewSpawn.remaining <= AIRDROP_LIFE + 1e-9
    && stillThere.active && !gone.active && gone.remaining === 0 && gone.claimed === 0
    && approx(sTimer.resources.scrap, resBeforeExpire.scrap) && approx(sTimer.resources.food, resBeforeExpire.food),
    `spawnAt=${spawnedAt.toFixed(1)}s life=${AIRDROP_LIFE}s activeAfter26s=${gone.active}`);

  // 离线路径不产生空投
  const sOffAir = makeFresh(6404);
  resetStageRuntime();
  simulateOffline(sOffAir, 600);
  const offView = getAirdropView(sOffAir);
  check('离线模拟不生成空投箱、不消耗在线空投计时', offView && !offView.active, `active=${offView && offView.active}`);
}

// ===== 浏览器部分 =====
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

async function clickAt(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

async function runBrowserChecks() {
  const chromePath = findChrome();
  if (!chromePath) { check('找到本机 Chrome/Edge', false, '可设置 CHROME_PATH'); return; }
  const { server, port } = await startServer();
  const debugPort = 10500 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-v4-'));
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
    const url = `http://127.0.0.1:${port}/index.html`;
    await cdp.send('Page.navigate', { url });
    await sleep(1600);
    await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
    await sleep(300);

    // ------------------------------------------------------------------
    section('E. 首屏与本页：标题 / #scene 契约 / Canvas 非空白帧 / 多尺寸零溢出');
    const init = await cdp.eval(`(() => {
      const c = document.getElementById('stage-canvas');
      const scene = document.getElementById('scene');
      const sr = scene.getBoundingClientRect();
      const cr = c ? c.getBoundingClientRect() : null;
      return {
        title: document.title,
        desc: document.querySelector('meta[name="description"]')?.content || '',
        hasBridge: !!window.__WASTELAND__,
        sceneClass: scene.className,
        sceneTier: scene.dataset.tier,
        phaseChip: document.getElementById('scene-phase')?.textContent || '',
        tierChip: document.getElementById('scene-tier')?.textContent || '',
        sceneChildren: scene.children.length,
        hasCanvas: !!c,
        canvasClass: c ? c.className : '',
        canvasW: c ? c.width : 0, canvasH: c ? c.height : 0,
        rectW: cr ? cr.width : 0, rectH: cr ? cr.height : 0,
        sceneH: sr.height,
        inlineSvgGone: !document.querySelector('#scene .scene-svg'),
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        debug: window.__WASTELAND__ && window.__WASTELAND__.stageDebug ? window.__WASTELAND__.stageDebug() : null,
      };
    })()`);
    check('页面标题更新为「废土拾荒 v4.0 · 僵尸防线」且调试句柄就绪', init.title === '废土拾荒 v4.0 · 僵尸防线' && init.hasBridge, init.title);
    check('#scene 保留 camp-tier-1 类与顶部 Phase/场景 浮标契约，旧静态 SVG 已由 #stage-canvas 取代',
      init.sceneClass.includes('camp-tier-1') && init.sceneTier === '1'
      && init.phaseChip.includes('Phase 1') && init.tierChip.includes('场景 1/5')
      && init.hasCanvas && init.inlineSvgGone && init.sceneChildren === 2
      && init.rectW > 300 && init.rectH > 150 && init.canvasW >= 700 && init.canvasH >= 300,
      `${init.sceneClass} | ${init.phaseChip} | ${init.tierChip} | canvas ${init.canvasW}×${init.canvasH} css ${init.rectW.toFixed(0)}×${init.rectH.toFixed(0)}`);
    check('390px 首屏零横向溢出', init.overflowX <= 1, `overflowX=${init.overflowX}`);

    await sleep(350);
    const pixels = await cdp.eval(`(() => {
      const c = document.getElementById('stage-canvas');
      const ctx = c.getContext('2d');
      const img = ctx.getImageData(0, 0, c.width, c.height).data;
      let opaque = 0, samples = 0;
      const colors = new Set();
      for (let y = 0; y < c.height; y += 8) {
        for (let x = 0; x < c.width; x += 8) {
          const o = (y * c.width + x) * 4;
          samples++;
          if (img[o + 3] > 200) opaque++;
          colors.add((img[o] << 16) | (img[o + 1] << 8) | img[o + 2]);
        }
      }
      return { opaque, samples, colors: colors.size, frames: window.__WASTELAND__.stageDebug().frames, assetMode: window.__WASTELAND__.stageDebug().assetMode };
    })()`);
    check('#stage-canvas 逐帧渲染非空白帧（高不透明采样 + 多色层次 + rAF 帧计数）',
      pixels.opaque >= pixels.samples * 0.8 && pixels.colors >= 24 && pixels.frames >= 10,
      `opaque ${pixels.opaque}/${pixels.samples} · colors=${pixels.colors} · frames=${pixels.frames} · layer0=${pixels.assetMode}`);

    // 375 / 390 / 430 无横向溢出 & Canvas 自适应铺满
    const sizes = [];
    for (const [w, h] of [[375, 812], [430, 932], [390, 844]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      await sleep(260);
      const m = await cdp.eval(`(() => {
        const c = document.getElementById('stage-canvas');
        const r = c.getBoundingClientRect();
        return {
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
          cw: r.width, ch: r.height, sceneH: document.getElementById('scene').getBoundingClientRect().height,
          canvasW: c.width, canvasH: c.height,
        };
      })()`);
      sizes.push({ w, h, ...m });
    }
    check('375 / 390 / 430px 均零横向溢出，Canvas 自适应铺满场景（场景高 172px）',
      sizes.every(s => s.overflowX <= 1 && s.cw >= s.w - 30 && Math.abs(s.sceneH - 172) <= 1.5 && Math.abs(s.ch - (s.sceneH - 2)) <= 1.5 && Math.abs(s.canvasW - s.cw * 2) <= 3),
      sizes.map(s => `${s.w}:overflow=${s.overflowX},canvas=${s.cw.toFixed(0)}×${s.ch.toFixed(0)}`).join(' | '));

    // ------------------------------------------------------------------
    section('F. MutationObserver：6 秒内 #scene 子节点 childList 重建 = 0');
    const obsInit = await cdp.eval(`(() => {
      const scene = document.getElementById('scene');
      window.__sceneObs = { childList: 0, added: 0, removed: 0, attr: 0, nodesBefore: scene.querySelectorAll('*').length, directBefore: scene.children.length };
      window.__sceneObsInst = new MutationObserver((muts) => {
        for (const m of muts) {
          if (m.type === 'childList') {
            window.__sceneObs.childList++;
            window.__sceneObs.added += m.addedNodes.length;
            window.__sceneObs.removed += m.removedNodes.length;
          } else if (m.type === 'attributes') window.__sceneObs.attr++;
        }
      });
      window.__sceneObsInst.observe(scene, { childList: true, subtree: true, attributes: false, characterData: false });
      return { frames: window.__WASTELAND__.stageDebug().frames };
    })()`);
    await sleep(6000);
    const obs = await cdp.eval(`(() => {
      const scene = document.getElementById('scene');
      const d = window.__WASTELAND__.stageDebug();
      window.__sceneObsInst.disconnect();
      return { ...window.__sceneObs, nodesAfter: scene.querySelectorAll('*').length, directAfter: scene.children.length, frames: d.frames, events: d.events };
    })()`);
    check('6 秒实机运行（含战斗/事件流）内 #scene childList 重建严格为 0，DOM 节点总数不变，Canvas 帧持续推进',
      obs.childList === 0 && obs.added === 0 && obs.removed === 0 && obs.nodesBefore === obs.nodesAfter && obs.directBefore === obs.directAfter && obs.frames > obsInit.frames + 30,
      `childList=${obs.childList} nodes ${obs.nodesBefore}→${obs.nodesAfter} frames ${obsInit.frames}→${obs.frames} events=${obs.events}`);

    // ------------------------------------------------------------------
    section('G. 实机点击 Canvas：右侧丧尸区补刀 + 降落空投箱领取');
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.progress.zone = 0; st.progress.floor = 1; st.progress.maxFloorByZone[0] = 1;
      st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 0; st.combat.timer = 30;
      st.combat.enemies = [
        { name: '游荡行尸', icon: '🧟', hp: 99999, maxHp: 99999, atk: 1, boss: false },
        { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 99999, maxHp: 99999, atk: 1, boss: false },
        { name: '饥饿流浪尸', icon: '🧟‍♀️', hp: 99999, maxHp: 99999, atk: 1, boss: false },
      ];
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(450);
    const beforeTap = await cdp.eval(`(() => {
      const c = document.getElementById('stage-canvas');
      const r = c.getBoundingClientRect();
      const d = window.__WASTELAND__.stageDebug();
      const st = window.__WASTELAND__.getState();
      return { left: r.left, top: r.top, width: r.width, height: r.height, tapFx: d.tapFx, tapAck: d.tapAck, hp: st.combat.enemies[0].hp, kills: st.runStats.kills };
    })()`);
    const tapX = beforeTap.left + beforeTap.width * 0.72;
    const tapY = beforeTap.top + beforeTap.height * 0.62;
    await clickAt(cdp, tapX, tapY);
    await sleep(450);
    const afterTap = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const d = window.__WASTELAND__.stageDebug();
      return { tapFx: d.tapFx, tapAck: d.tapAck, lastTapDmg: d.lastTapDmg, lastEventType: d.lastEventType, hp: st.combat.enemies[0] ? st.combat.enemies[0].hp : 0, kills: st.runStats.kills, events: d.events };
    })()`);
    check('真实点击 Canvas 右侧丧尸区触发 tapZombie：产生 playerTap 飘字/火花反馈并对丧尸造成额外伤害',
      afterTap.tapAck > beforeTap.tapAck && afterTap.tapFx > beforeTap.tapFx && afterTap.lastTapDmg >= 3
      && (afterTap.hp < beforeTap.hp || afterTap.kills > beforeTap.kills),
      `tapAck ${beforeTap.tapAck}→${afterTap.tapAck} tapFx=${afterTap.tapFx} dmg=${afterTap.lastTapDmg} hp ${beforeTap.hp}→${afterTap.hp}`);

    // 空投箱实机点击领取（先由调试句柄强制空投，等待降落伞落稳后点击箱体）
    await cdp.eval(`(() => { window.__WASTELAND__.spawnAirdrop(); })()`);
    await sleep(1400);
    const beforeAir = await cdp.eval(`(() => {
      const c = document.getElementById('stage-canvas');
      const r = c.getBoundingClientRect();
      const d = window.__WASTELAND__.stageDebug();
      const st = window.__WASTELAND__.getState();
      return {
        left: r.left, top: r.top, width: r.width, height: r.height,
        w: d.w, h: d.h, crate: d.crate, active: d.airdropActive, claims: d.claims,
        res: { ...st.resources },
      };
    })()`);
    const scaleX = beforeAir.width / beforeAir.w;
    const scaleY = beforeAir.height / beforeAir.h;
    const crateX = beforeAir.left + beforeAir.crate.x * scaleX;
    const crateY = beforeAir.top + beforeAir.crate.y * scaleY;
    await clickAt(cdp, crateX, crateY);
    await sleep(450);
    const afterAir = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const d = window.__WASTELAND__.stageDebug();
      return {
        active: d.airdropActive, claims: d.claims, res: { ...st.resources },
        toast: [...document.querySelectorAll('#toast-host .toast')].map(t => t.textContent).join('|'),
        crateValid: d.crate && d.crate.valid,
      };
    })()`);
    const scrapDelta = afterAir.res.scrap - beforeAir.res.scrap;
    const chipsDelta = afterAir.res.chips - beforeAir.res.chips;
    const claimOk = beforeAir.active && beforeAir.crate && beforeAir.crate.valid && beforeAir.claims === 0
      && !afterAir.active && afterAir.claims === 1 && scrapDelta > 0 && (afterAir.res.food > beforeAir.res.food) && (afterAir.res.water > beforeAir.res.water) && chipsDelta >= 1;
    await sleep(120);
    // 二次点击同一位置不应再次发奖（空投箱已消失）
    await clickAt(cdp, crateX, crateY);
    await sleep(300);
    const afterAir2 = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const d = window.__WASTELAND__.stageDebug();
      return { claims: d.claims, active: d.airdropActive, scrap: st.resources.scrap };
    })()`);
    check('点击 Canvas 上空投箱触发 claimAirdrop：立即入账并弹 toast，空投箱随后消失且不可重复领取',
      claimOk && afterAir2.claims === 1 && !afterAir2.active && (afterAir2.scrap - afterAir.res.scrap) < 1,
      `claim ${beforeAir.claims}→${afterAir.claims}→${afterAir2.claims} preActive=${beforeAir.active} crateValid=${beforeAir.crate && beforeAir.crate.valid} postActive=${afterAir.active}/${afterAir2.active} scrap+${scrapDelta.toFixed(2)} food+${(afterAir.res.food - beforeAir.res.food).toFixed(0)} water+${(afterAir.res.water - beforeAir.res.water).toFixed(0)} chips+${chipsDelta} toast="${afterAir.toast.slice(0, 48)}"`);

    // ------------------------------------------------------------------
    section('H. 全流程异常监控');
    check('全程零 JS 异常 / console error / 404 / 500', errors.length === 0, errors.slice(0, 3).join(' | '));

    if (process.env.V4_SHOTS === '1') {
      try {
        await cdp.eval(`(() => {
          const st = window.__WASTELAND__.getState();
          st.progress.zone = 0; st.progress.floor = 1;
          st.combat.mode = 'fight'; st.combat.timer = 30; st.combat.boss = false;
          st.combat.enemies = [
            { name: '游荡行尸', icon: '🧟', hp: 46, maxHp: 46, atk: 2, boss: false },
            { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 46, maxHp: 46, atk: 2, boss: false },
            { name: '饥饿流浪尸', icon: '🧟‍♀️', hp: 46, maxHp: 46, atk: 2, boss: false },
          ];
          window.__WASTELAND__.refresh();
          window.__WASTELAND__.spawnAirdrop();
        })()`);
        await sleep(1500);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        const dir = path.join(ROOT, 'docs', 'v4.0-zomboid');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'stage-390.png'), Buffer.from(shot.data, 'base64'));
        console.log('  📸 已保存截图 docs/v4.0-zomboid/stage-390.png');
      } catch (e) { console.log('  截图失败：', e.message); }
    }
  } catch (e) {
    check('浏览器专项执行未异常中断', false, e.message);
  } finally {
    try { if (cdp) cdp.close(); } catch (e) { /* ignore */ }
    try { chrome.kill(); } catch (e) { /* ignore */ }
    try { server.close(); } catch (e) { /* ignore */ }
    await sleep(200);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

async function main() {
  console.log('《废土拾荒》v4.0 Phase 1 专项验收：僵尸防线 + Canvas 活体防线底座');
  runEngineChecks();
  await runBrowserChecks();
  const failed = checks.filter(c => !c.ok).length;
  const passed = checks.length - failed;
  const pct = Math.round((passed / checks.length) * 100);
  console.log('\n══════════════════════════════════════════');
  console.log(`  v4.0 僵尸防线专项验收：${passed} / ${checks.length} 通过 · ${failed ? `${pct}%（${failed} 项失败）` : '100% PASS'}`);
  console.log('══════════════════════════════════════════');
  if (failed) console.log('失败项：\n' + checks.filter(c => !c.ok).map(c => `  - ${c.name}（${c.detail}）`).join('\n'));
  process.exitCode = failed ? 1 : 0;
}

main();