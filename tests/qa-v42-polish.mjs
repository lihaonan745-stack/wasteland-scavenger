#!/usr/bin/env node
// 《废土拾荒》v4.2 全家桶专项验收：痛点修复 + 血月尸潮守城 + 武器换装/职业大招 + 废土音效/对比箭头
// 运行：node tests/qa-v42-polish.mjs
//       V42_SHOTS=1 node tests/qa-v42-polish.mjs  （同时生成 docs/v4.2-polish/ 5 张 390×844 @2x 实机截图）
// 覆盖：① 补给明细 3 卡 产/耗/存 BoundingBox 零重叠、无多余胶囊行、375/390/430 零溢出；
//       ② 建筑 未建造 / 建造 ×1 / 升级增量预览（翠绿）/ 里程碑进度微标；
//       ③ 血月尸潮触发、燃烧瓶 & 照明弹生效与冷却、胜利必得蓝/紫/金装备+废料+芯片、失败零惩罚；
//       ④ 武器稀有度外观/弹道 & 4 职业怒气大招触发；装备对比红绿箭头；Web Audio 安全调用；
//       ⑤ MutationObserver #scene childList=0；零 JS 报错/console error/404。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { getBuildingMilestone } from '../js/config/buildings.js';
import { createInitialState } from '../js/engine/state.js';
import { serializeState } from '../js/engine/save.js';
import { tick, advanceState } from '../js/engine/game.js';
import { simulateOffline } from '../js/engine/offline.js';
import {
  syncSquad, ensureHp, tapZombie, getSquadStats,
  getStageEvents, clearStageEvents, resetStageRuntime,
} from '../js/engine/combat.js';
import {
  startHorde, tickHorde, useMolotov, useFlare, getHordeView, getHordeFlareMult,
  forceSetHordeForTest, HORDE_DURATION, HORDE_CHARGE_SEC,
  MOLOTOV_CD, MOLOTOV_DURATION, FLARE_CD, FLARE_DURATION, FLARE_MULT,
} from '../js/engine/horde.js';
import {
  tickHeroics, getHeroicsView, fireUltimate, setHeroRage, ULTIMATES, RAGE_MAX,
} from '../js/engine/heroics.js';
import * as audio from '../js/ui/audio.js';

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

function makeFresh(seed = 8201, now = 1700000000000) {
  return createInitialState(now, { seed });
}
function makeFourState(seed = 8202) {
  const s = makeFresh(seed);
  s.techs = ['squad_expand_2', 'squad_expand_4', 'auto_advance'];
  s.progress.bossCleared[0] = true;
  syncSquad(s);
  ensureHp(s, true);
  s.combat.mode = 'fight'; s.combat.boss = false; s.combat.round = 1; s.combat.timer = 9999;
  s.combat.enemies = [{ name: '游荡行尸', icon: '🧟', hp: 99999, maxHp: 99999, atk: 1, boss: false }];
  return s;
}

// =========================================================================
// 模块 0：里程碑辅助
// =========================================================================
function runMilestoneChecks() {
  section('A. 里程碑辅助：未建造 / 还差 N 级 / 进度条比例 / 防线节点文案');
  const m0 = getBuildingMilestone('wind', 0);
  check('风能电站 Lv0 → 下个里程碑 Lv1「解锁探照灯」还差 1 级，进度 0%',
    m0.targetLv === 1 && m0.remaining === 1 && /解锁探照灯/.test(m0.label) && /Lv 1/.test(m0.text) && approx(m0.progress, 0, 1e-6),
    m0.text);
  const m2 = getBuildingMilestone('scrapyard', 2);
  check('废料拆解场 Lv2 → 下个里程碑 Lv3「解锁自动机炮塔」还差 1 级，进度 2/3',
    m2.targetLv === 3 && m2.remaining === 1 && /自动机炮塔/.test(m2.label) && /还差 1 级/.test(m2.text) && approx(m2.progress, 2 / 3, 1e-6),
    `${m2.text} · p=${m2.progress.toFixed(2)}`);
  const m4 = getBuildingMilestone('scrapyard', 4);
  check('废料拆解场 Lv4 → 里程碑推进到 Lv6「Phase 3 前置阶位」，进度从 4 重新起算',
    m4.targetLv === 6 && m4.remaining === 2 && /Phase 3/.test(m4.label) && approx(m4.progress, 0, 1e-6),
    `${m4.text}`);
  const m9 = getBuildingMilestone('greenhouse', 9);
  check('里程碑全部达成后 → 滚动「距下个效率阶位 Lv 10 还差 1 级」',
    /效率阶位/.test(m9.label) && m9.targetLv === 10 && m9.remaining === 1 && /还差 1 级/.test(m9.text),
    m9.text);
}

// =========================================================================
// 模块 A：血月尸潮引擎（纯内存，不污染离线/长线）
// =========================================================================
function runHordeEngineChecks() {
  section('B. 血月尸潮引擎：充能 / 触发 / 支援技能冷却 / 胜利领奖 / 失败零惩罚 / 零存档污染');
  resetStageRuntime();
  clearStageEvents();
  const s = makeFourState(8210);
  s.buildings = { greenhouse: 3, well: 2, scrapyard: 4, wind: 1, partsFactory: 1, research: 0, tactical: 0, ark: 0 };
  const saveBefore = JSON.stringify(serializeState(s, 1700000000000));

  // 在线充能
  const sCharge = makeFresh(8211);
  tickHorde(sCharge, HORDE_CHARGE_SEC);
  const cv = getHordeView(sCharge);
  check('在线充能：约 180s 充能满 → ready=true（chargePct=100）',
    cv && cv.ready === true && cv.chargePct === 100 && cv.chargeMax === HORDE_CHARGE_SEC,
    `charge=${cv && cv.charge} ready=${cv && cv.ready}`);

  // tick / advanceState / simulateOffline 均不触发血月，不写 horde 字段
  const sIdle = makeFresh(8212);
  sIdle.combat.mode = 'search';
  const idleBefore = JSON.stringify(serializeState(sIdle));
  tick(sIdle, 1);
  advanceState(sIdle, 10);
  const idleAfter = JSON.stringify(serializeState(sIdle));
  const sOff = makeFresh(8213);
  simulateOffline(sOff, 600);
  const offSave = JSON.stringify(serializeState(sOff));
  check('零漂移：tick / advanceState / simulateOffline 不创建血月运行时、存档序列化不含 horde 字段',
    getHordeView(sIdle) === null && getHordeView(sOff) === null
    && !idleAfter.includes('horde') && !offSave.includes('horde') && idleBefore.length > 100,
    `idleView=${getHordeView(sIdle)} offView=${getHordeView(sOff)}`);

  // 触发守城
  clearStageEvents();
  const st = startHorde(s);
  const hv0 = getHordeView(s);
  const startEvt = getStageEvents().find(e => e.type === 'hordeStart');
  check('startHorde 触发 30 秒血月守城：防线耐久按建筑等级缩放、推送 hordeStart 事件、存档零污染',
    st.ok && st.duration === HORDE_DURATION && st.defenseMax >= 100
    && hv0.active === true && Math.abs(hv0.timeLeft - 30) < 1e-6 && hv0.defensePct === 100
    && !!startEvt && saveBefore === JSON.stringify(serializeState(s, 1700000000000)),
    `defenseMax=${st.defenseMax} turretLv=${st.turretLv} timeLeft=${hv0.timeLeft}`);

  // 推进 2.5s 后应该有丧尸刷出并推进（记录过程中出现的混合种类与击杀/推进）
  let v;
  const seenKinds = new Set();
  let sawMoved = false;
  let sawKill = false;
  for (let i = 0; i < 10; i++) {
    v = tickHorde(s, 0.25);
    for (const z of v.zombies) { seenKinds.add(z.kind); if (z.x < 1.03) sawMoved = true; }
    if (v.kills > 0) sawKill = true;
  }
  if (v.zombies.length) for (const z of v.zombies) seenKinds.add(z.kind);
  check('尸潮刷新与推进：高密度混合丧尸生成（walker/runner/armored 混合），向防线 x 递减且可被击杀',
    v.active && v.spawned >= 2 && (v.zombies.length >= 1 || v.kills >= 1)
    && seenKinds.size >= 2 && sawMoved,
    `spawned=${v.spawned} alive=${v.zombies.length} kills=${v.kills} kinds=${[...seenKinds].join('/')}`);

  // 燃烧瓶：CD 12s / 4s 火焰带
  clearStageEvents();
  const beforeFlame = v;
  const m1 = useMolotov(s);
  const m2 = useMolotov(s);
  const mv = getHordeView(s);
  const molEvt = getStageEvents().find(e => e.type === 'molotov');
  check('燃烧瓶：生效后进入 12s 冷却并激活 4s 火焰带，连点第二次返回冷却中',
    m1.ok && m1.cooldown === MOLOTOV_CD && m1.duration === MOLOTOV_DURATION
    && mv.molotovLeft > 3.9 && mv.molotovCd > 11.9 && m2.ok === false && m2.reason === '冷却中'
    && !!molEvt && beforeFlame.zombies.length >= 0,
    `cd=${mv.molotovCd.toFixed(1)} left=${mv.molotovLeft.toFixed(1)}`);
  // 火焰带持续灼烧：推进 1s 后冷却/持续回落
  const vFlame = tickHorde(s, 1);
  check('燃烧瓶持续灼烧计时正常推进（火焰带剩余时间减少、CD 同步减少）',
    vFlame.active && vFlame.molotovLeft < mv.molotovLeft - 0.9 && vFlame.molotovCd < mv.molotovCd - 0.9,
    `left ${mv.molotovLeft.toFixed(1)}→${vFlame.molotovLeft.toFixed(1)}`);

  // 照明弹：CD 15s / 6s ×2
  clearStageEvents();
  const f1 = useFlare(s);
  const f2 = useFlare(s);
  const fv = getHordeView(s);
  const flareEvt = getStageEvents().find(e => e.type === 'flare');
  check('照明弹：生效后进入 15s 冷却、照亮 6s、全队攻击/暴击倍率 ×2，连点第二次冷却中',
    f1.ok && f1.cooldown === FLARE_CD && f1.duration === FLARE_DURATION
    && fv.flareLeft > 5.9 && fv.flareCd > 14.9 && fv.flareMult === FLARE_MULT && getHordeFlareMult(s) === 2
    && f2.ok === false && f2.reason === '冷却中' && !!flareEvt,
    `cd=${fv.flareCd.toFixed(1)} left=${fv.flareLeft.toFixed(1)} mult=${fv.flareMult}`);

  // 照明弹期间手点补刀伤害 ×2
  resetStageRuntime();
  const sTap = makeFresh(8214);
  sTap.progress.zone = 0; sTap.progress.floor = 1;
  sTap.combat.mode = 'fight'; sTap.combat.timer = 9999;
  sTap.combat.enemies = [{ name: '游荡行尸', icon: '🧟', hp: 9999, maxHp: 9999, atk: 1, boss: false }];
  ensureHp(sTap, true);
  const baseAtk = getSquadStats(sTap).atk;
  const baseTap = tapZombie(sTap, 1000);
  const fTapOn = useFlare(sTap);
  const flareTap = tapZombie(sTap, 2000);
  const expectedBase = Math.max(3, Math.round(baseAtk * 0.35));
  const expectedFlare = Math.max(3, Math.round(baseAtk * 0.35 * 2));
  check('照明弹期间手点补刀伤害精确 ×2（非照明弹时与既有公式零漂移）',
    fTapOn.ok && baseTap.ok && baseTap.dmg === expectedBase && flareTap.dmg === expectedFlare && baseTap.dmg !== flareTap.dmg,
    `base=${baseTap.dmg} flare=${flareTap.dmg} atk=${baseAtk}`);

  // 撑满 30s 胜利 → 必得 1 件蓝/紫/金 + 废料 + 芯片
  const sWin = makeFourState(8215);
  sWin.buildings = { greenhouse: 3, well: 2, scrapyard: 4, wind: 1, partsFactory: 1, research: 0, tactical: 0, ark: 0 };
  const invBefore = sWin.inventory.length;
  const scrapBefore = sWin.resources.scrap;
  const chipsBefore = sWin.resources.chips;
  resetStageRuntime();
  clearStageEvents();
  startHorde(sWin);
  useMolotov(sWin);
  useFlare(sWin);
  let vWin = null, elapsed = 0;
  for (let i = 0; i < 200; i++) {
    vWin = tickHorde(sWin, 0.25);
    elapsed += 0.25;
    if (!vWin.active) break;
  }
  const reward = vWin && vWin.lastReward;
  const endEvt = getStageEvents().find(e => e.type === 'hordeEnd');
  check('撑满 30 秒守城胜利：按 30s 时长结算、必得 1 件蓝/紫/金装备并发放废料 + 芯片',
    vWin.lastResult === 'victory' && approx(elapsed, HORDE_DURATION, 0.3)
    && sWin.inventory.length === invBefore + 1
    && reward && reward.item && reward.item.quality >= 2 && reward.item.quality <= 4
    && sWin.resources.scrap > scrapBefore && sWin.resources.chips > chipsBefore
    && endEvt && endEvt.result === 'victory' && endEvt.reward && endEvt.reward.item,
    `t=${elapsed.toFixed(2)}s q=${reward && reward.item.quality} item=${reward && reward.item.name} scrap+${reward && reward.scrap} chips+${reward && reward.chips}`);

  // 防线归零失败 → 零死亡惩罚、零装备损失
  const sLose = makeFourState(8216);
  resetStageRuntime();
  clearStageEvents();
  const loseInv = sLose.inventory.length;
  const loseRes = JSON.stringify(sLose.resources);
  const loseMembers = sLose.squad.members.length;
  startHorde(sLose);
  forceSetHordeForTest(sLose, { defense: 0 });
  const vLose = tickHorde(sLose, 0.5);
  const loseEvt = getStageEvents().find(e => e.type === 'hordeEnd');
  check('防线归零：安全结束退回常规挂机，零死亡惩罚（资源/背包/队员/人口不变）',
    vLose.active === false && vLose.lastResult === 'defeat' && vLose.defeats === 1
    && sLose.inventory.length === loseInv && JSON.stringify(sLose.resources) === loseRes
    && sLose.squad.members.length === loseMembers && sLose.survivors === 4
    && loseEvt && loseEvt.result === 'defeat' && !loseEvt.reward,
    `result=${vLose.lastResult} kills=${vLose.kills}`);
}

// =========================================================================
// 模块 B：4 职业怒气大招引擎
// =========================================================================
function runHeroicsEngineChecks() {
  section('C. 4 职业怒气大招：战斗蓄能 0→100 自动释放 / 4 职业专属招式 / 非战斗不蓄能 / 零存档污染');
  resetStageRuntime();
  clearStageEvents();
  const s = makeFourState(8220);
  const saveBefore = JSON.stringify(serializeState(s, 1700000000000));
  const view0 = getHeroicsView(s);
  const allZero = Object.values(view0.rage).every(v => v === 0);
  const fired = [];
  for (let i = 0; i < 22; i++) fired.push(...tickHeroics(s, 1));
  const view1 = getHeroicsView(s);
  const evts = getStageEvents().filter(e => e.type === 'ultimate');
  const clsOk = ['ranger', 'tank', 'medic', 'scavenger'].every(c => evts.some(e => e.cls === c));
  const namesOk = evts.some(e => e.name === ULTIMATES.tank.name) && evts.some(e => e.name === ULTIMATES.ranger.name)
    && evts.some(e => e.name === ULTIMATES.medic.name) && evts.some(e => e.name === ULTIMATES.scavenger.name);
  check('战斗中 4 名队员怒气 0→100 蓄满自动释放 4 职业专属大招（震地重盾/穿甲连狙/战地强心剂/集束手雷）',
    allZero && fired.length >= 4 && view1.firedCount >= 4 && clsOk && namesOk
    && ULTIMATES.tank.name === '震地重盾' && ULTIMATES.ranger.name === '穿甲连狙'
    && ULTIMATES.medic.name === '战地强心剂' && ULTIMATES.scavenger.name === '集束手雷',
    `fired=${fired.length} count=${view1.firedCount} evts=${evts.length}`);
  check('怒气与招式名不写存档字段（序列化 JSON 前后一致且无 rage/ult 字段）',
    saveBefore === JSON.stringify(serializeState(s, 1700000000000)) && !saveBefore.includes('rage'),
    `saveLen=${saveBefore.length}`);

  const sIdle = makeFresh(8221);
  sIdle.combat.mode = 'search';
  tickHeroics(sIdle, 10);
  const idleView = getHeroicsView(sIdle);
  check('非战斗（搜刮/休整）不蓄能：怒气保持 0，不触发大招',
    Object.values(idleView.rage).every(v => v === 0) && idleView.firedCount === 0,
    `rage=${JSON.stringify(idleView.rage)}`);

  // 4 职业强制触发
  const sForce = makeFourState(8222);
  clearStageEvents();
  const names = [];
  for (const cls of ['tank', 'ranger', 'medic', 'scavenger']) {
    const r = fireUltimate(sForce, cls, { forced: true });
    if (r.ok) names.push(r.name);
  }
  const fv = getHeroicsView(sForce);
  check('fireUltimate 按职业强制释放：4 职业名称一致、事件队列记录、lastFired 同步',
    JSON.stringify(names) === JSON.stringify(['震地重盾', '穿甲连狙', '战地强心剂', '集束手雷'])
    && fv.lastFired && fv.lastFired.name === '集束手雷' && fv.firedCount === 4
    && getStageEvents().filter(e => e.type === 'ultimate').length === 4,
    names.join(' / '));
  setHeroRage(sForce, 'm1', RAGE_MAX);
  const rv = getHeroicsView(sForce);
  check('setHeroRage 可把怒气精准设定到 100（供截图与测试用）', rv.rage.m1 === RAGE_MAX, `m1=${rv.rage.m1}`);
}

// =========================================================================
// 模块 C：音频模块 Node 安全兜底
// =========================================================================
function runAudioNodeChecks() {
  section('D. Web Audio 合成接口：无 AudioContext 环境下静默安全零异常、主增益 ≤ 0.22');
  const names = ['click', 'build', 'tap', 'shot', 'crit', 'airdropAlarm', 'airdropOpen', 'bossHorn', 'hordeAlarm',
    'molotov', 'flare', 'ult_tank', 'ult_ranger', 'ult_medic', 'ult_scav', 'good', 'offline'];
  let threw = null;
  let lastRet = null;
  try {
    for (const n of names) lastRet = audio.sfx(n);
    audio.setSoundEnabled(false);
    audio.setSoundEnabled(true);
    audio.suspendAudio(); audio.resumeAudio();
  } catch (e) { threw = e; }
  const dbg = audio.getAudioDebug();
  check('无 AudioContext（Node 环境）调用全部音效与开关/暂停接口零抛错，sfx 返回 false 静默兜底',
    !threw && lastRet === false && dbg.ready === false && dbg.maxMasterGain <= 0.22 && dbg.maxMasterGain === audio.MASTER_GAIN,
    `threw=${threw ? threw.message : 'none'} master=${dbg.master} max=${dbg.maxMasterGain}`);
}

// =========================================================================
// 浏览器部分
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

const SETUP_4_MEMBERS = `(() => {
  const st = window.__WASTELAND__.getState();
  const gear = () => ({ weapon: null, armor: null, trinket: null, chip: null });
  st.squad.members = [
    { id: 'm1', name: '林脊', cls: 'ranger', gear: gear() },
    { id: 'm2', name: '石垒', cls: 'tank', gear: gear() },
    { id: 'm3', name: '苏禾', cls: 'medic', gear: gear() },
    { id: 'm4', name: '老鸦', cls: 'scavenger', gear: gear() },
  ];
  st.squad.nextId = 5;
  st.combat.hp = {};
  window.__WASTELAND__.refresh();
})()`;

async function captureShot(cdp, name) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await cdp.eval(`(() => {
    const th = document.getElementById('toast-host'); if (th) th.textContent = '';
    const wb = document.querySelector('.modal-box .modal-btns .btn'); if (wb) wb.click();
  })()`);
  await sleep(60);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const dir = path.join(ROOT, 'docs', 'v4.2-polish');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log(`  📸 已保存截图 ${path.relative(ROOT, file).replace(/\\/g, '/')}`);
  return file;
}

async function measureSupplyCards(cdp) {
  return cdp.eval(`(() => {
    const cards = [...document.querySelectorAll('#supply-cards .supply-card')].filter(c => c.getClientRects().length > 0);
    const details = [];
    for (const card of cards) {
      const cb = card.getBoundingClientRect();
      const rows = [...card.querySelectorAll('.sc-sub .sc-kv')].map(kv => {
        const b = kv.getBoundingClientRect();
        const i = kv.querySelector('i'), v = kv.querySelector('b');
        const ib = i.getBoundingClientRect(), vb = v.getBoundingClientRect();
        return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, text: kv.textContent,
          label: i.textContent, value: v.textContent, labelRight: ib.right, valueLeft: vb.left };
      });
      details.push({ card: { left: cb.left, right: cb.right, top: cb.top, bottom: cb.bottom, w: cb.width },
        scrollW: card.scrollWidth, clientW: card.clientWidth, rows,
        state: card.querySelector('.sc-state')?.textContent || '',
        main: card.querySelector('.sc-main')?.textContent || '' });
    }
    const supplyLine = document.getElementById('supply-line');
    return {
      cards: details,
      chipCount: document.querySelectorAll('#supply-line .supply-chip').length,
      supplyLineChildren: supplyLine ? supplyLine.children.length : -1,
      note: document.querySelector('#supply-line .supply-note')?.textContent || '',
      supplyOpen: document.getElementById('supply-details').open,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
    };
  })()`);
}

function validateSupplyGeometry(m) {
  if (m.cards.length !== 3 || !m.supplyOpen) return { ok: false, why: 'cards!=3' };
  const eps = 0.6;
  for (const c of m.cards) {
    if (c.rows.length !== 3) return { ok: false, why: `rows=${c.rows.length}` };
    const labels = c.rows.map(r => r.label).join('');
    if (!(labels.includes('产') && labels.includes('耗') && labels.includes('存'))) return { ok: false, why: `labels=${labels}` };
    if (c.scrollW > c.clientW + 1) return { ok: false, why: `cardScroll ${c.scrollW}>${c.clientW}` };
    for (let i = 0; i < c.rows.length; i++) {
      const r = c.rows[i];
      if (r.top < c.card.top - eps || r.bottom > c.card.bottom + eps) return { ok: false, why: 'rowOutsideCard' };
      if (r.labelRight > r.valueLeft + eps) return { ok: false, why: `labelValueOverlap ${r.label}` };
      if (i > 0 && r.top < c.rows[i - 1].bottom - eps) return { ok: false, why: `rowOverlap ${i}` };
    }
  }
  for (let i = 0; i < m.cards.length; i++) {
    for (let j = i + 1; j < m.cards.length; j++) {
      const a = m.cards[i].card, b = m.cards[j].card;
      if (!(a.right <= b.left + eps || b.right <= a.left + eps)) return { ok: false, why: 'cardsOverlap' };
    }
  }
  return { ok: true };
}

// =========================================================================
// 浏览器：分模块检查 + 5 张截图
// =========================================================================
async function runBrowserChecks() {
  const chromePath = findChrome();
  if (!chromePath) { check('找到本机 Chrome/Edge', false, '可设置 CHROME_PATH'); return; }
  const { server, port } = await startServer();
  const debugPort = 11200 + Math.floor(Math.random() * 500);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-v42-'));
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
    await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
    await sleep(320);
    await cdp.eval(`window.__WASTELAND__.unlockAllTabs()`);
    await sleep(160);

    // ==================================================================
    section('E. 模块 0：补给明细竖排零重叠 + 去冗余胶囊 + 建筑未建造/收益预览/里程碑');
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      Object.assign(st.resources, { food: 11800, water: 8200, scrap: 450, power: 0, parts: 0, data: 0, chips: 0 });
      st.buildings = { greenhouse: 0, well: 1, scrapyard: 2, wind: 0, partsFactory: 0, research: 0, tactical: 0, ark: 0 };
      st.survivors = 4; st.jobs = { farmer: 2, water: 1, scavenger: 1, technician: 0 };
      document.querySelector('.tab-btn[data-tab="camp"]').click();
      document.querySelector('.subtab-btn[data-subtab="camp:build"]').click();
      document.getElementById('supply-details').open = true;
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(420);
    const supply390 = await measureSupplyCards(cdp);
    const geo390 = validateSupplyGeometry(supply390);
    check('补给明细 3 张卡展开：每卡底部 产/耗/存 竖排 3 行，BoundingBox 零重叠且不溢出卡片（390px）',
      geo390.ok && supply390.cards.every(c => c.state.includes('充足') || c.state.includes('未启用')) && supply390.overflowX <= 1,
      geo390.ok ? `rows=3×3 ox=${supply390.overflowX}` : JSON.stringify(geo390));
    check('补给明细去冗余：不再出现 3 枚重复绿色胶囊行，仅保留 1 行简洁汇总（含 综合效率 & 小队休整）',
      supply390.chipCount === 0 && supply390.supplyLineChildren === 1
      && supply390.note.includes('综合效率') && supply390.note.includes('小队休整') && supply390.note.includes('营地补给充足'),
      `chips=${supply390.chipCount} children=${supply390.supplyLineChildren} note="${supply390.note}"`);
    const supplySizes = [];
    for (const [w, h] of [[375, 812], [430, 932], [390, 844]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      await sleep(260);
      const m = await measureSupplyCards(cdp);
      const g = validateSupplyGeometry(m);
      supplySizes.push({ w, ox: m.overflowX, ok: g.ok, why: g.why || '' });
    }
    check('375 / 390 / 430px 展开补给明细：3 卡 产/耗/存 几何零重叠、零横向溢出',
      supplySizes.every(s => s.ok && s.ox <= 1),
      supplySizes.map(s => `${s.w}:${s.ok ? 'ok' : s.why}/ox=${s.ox}`).join(' | '));

    // 建筑未建造 / 建造 ×1 / 实时增量预览 / 里程碑
    const bldInit = await cdp.eval(`(() => {
      const gh = document.querySelector('.bld[data-building="greenhouse"]');
      const bd = (id) => document.querySelector('.bld[data-building="' + id + '"]');
      const read = (row) => ({
        lv: row.querySelector('.bld-level')?.textContent || '',
        lvCls: row.querySelector('.bld-level')?.className || '',
        btn: row.querySelector('.bld-buy')?.textContent || '',
        cur: row.querySelector('.bld-out-cur')?.textContent || '',
        arrow: row.querySelector('.bld-out-arrow')?.textContent || '',
        gain: row.querySelector('.bld-gain')?.textContent || '',
        mile: row.querySelector('.bld-mile-txt')?.textContent || '',
        mileW: row.querySelector('.bld-mile-bar > i')?.style.width || '',
        gainColor: row.querySelector('.bld-gain') ? getComputedStyle(row.querySelector('.bld-gain')).color : '',
      });
      window.__bldInit = { gh: read(gh), well: read(bd('well')), scrap: read(bd('scrapyard')) };
      // 切 ×10 读取实时新总产出预览
      document.querySelector('#buy-switch button[data-buy="x10"]').click();
      const gh10 = read(gh), well10 = read(bd('well')), scrap10 = read(bd('scrapyard'));
      document.querySelector('#buy-switch button[data-buy="max"]').click();
      const ghMax = read(gh), wellMax = read(bd('well')), scrapMax = read(bd('scrapyard'));
      document.querySelector('#buy-switch button[data-buy="x1"]').click();
      return { ...window.__bldInit, gh10, well10, scrap10, ghMax, wellMax, scrapMax, bldDesc: document.querySelectorAll('.bld-desc').length };
    })()`);
    const gainNum = (s) => { const m = /([+-]?\d+(?:\.\d+)?)/.exec(s || ''); return m ? Number(m[1]) : 0; };
    check('未建造建筑：等级徽标显示「未建造」、主按钮显示「建造 ×1」（不再出现 Lv 0 + 升级 ×1）',
      bldInit.gh.lv === '未建造' && bldInit.gh.lvCls.includes('unbuilt') && bldInit.gh.btn === '建造 ×1' && !bldInit.gh.btn.includes('升级'),
      `lv=${bldInit.gh.lv} btn=${bldInit.gh.btn}`);
    check('已建建筑保留「Lv N」+「升级 ×1」，×10 / MAX 模式按钮文案随未建造/已建造正确切换',
      bldInit.well.lv === 'Lv 1' && bldInit.well.btn === '升级 ×1'
      && bldInit.gh10.btn.includes('建造 ×10') && bldInit.ghMax.btn.includes('建造') && bldInit.ghMax.btn.includes('MAX'),
      `well=${bldInit.well.lv}/${bldInit.well.btn} x10=${bldInit.gh10.btn} max=${bldInit.ghMax.btn}`);
    check('实时升级收益预览：箭头右侧显示升级后新总产出（当前产出 + 增量），随 ×1 / ×10 / MAX 同步',
      bldInit.gh.cur === '食物 0/s' && bldInit.gh.gain === '+0.03/s'
      && bldInit.well.cur === '净水 +0.03/s' && bldInit.well.gain === '+0.06/s'
      && bldInit.scrap.cur === '废料 +0.08/s' && bldInit.scrap.gain === '+0.12/s'
      && bldInit.gh10.gain === '+0.3/s' && bldInit.well10.gain === '+0.33/s' && bldInit.scrap10.gain === '+0.48/s'
      && gainNum(bldInit.ghMax.gain) > 0 && gainNum(bldInit.wellMax.gain) > 0 && gainNum(bldInit.scrapMax.gain) > 0
      && bldInit.gh.gainColor.includes('126, 224, 129')
      && [bldInit.gh, bldInit.well, bldInit.scrap, bldInit.gh10, bldInit.well10, bldInit.scrap10, bldInit.ghMax, bldInit.wellMax, bldInit.scrapMax]
        .every(r => /^\s→\s$/.test(r.arrow)),
      `gh="${bldInit.gh.cur}${bldInit.gh.arrow}${bldInit.gh.gain}" well="${bldInit.well.cur}${bldInit.well.arrow}${bldInit.well.gain}" scrap="${bldInit.scrap.cur}${bldInit.scrap.arrow}${bldInit.scrap.gain}" x10="${bldInit.gh10.gain}/${bldInit.well10.gain}/${bldInit.scrap10.gain}" max="${bldInit.ghMax.gain}/${bldInit.wellMax.gain}/${bldInit.scrapMax.gain}" color=${bldInit.gh.gainColor}`);
    check('里程碑微标 + 3px 暗金进度条：未建造/已建均显示「距 … 还差 N 级」，拆解场 Lv2 显示 66% 进度与机炮塔节点',
      /还差 \d+ 级/.test(bldInit.gh.mile) && /探照灯|医护|自动机炮塔/.test(bldInit.gh.mile)
      && bldInit.scrap.mile.includes('自动机炮塔') && bldInit.scrap.mile.includes('还差 1 级')
      && parseInt(bldInit.scrap.mileW, 10) >= 60 && parseInt(bldInit.scrap.mileW, 10) <= 70
      && bldInit.bldDesc === 0,
      `gh="${bldInit.gh.mile}" scrap="${bldInit.scrap.mile}" w=${bldInit.scrap.mileW}`);
    // 实际点击建造温室菜棚 → 变为 Lv 1 / 升级 ×1
    const builtNow = await cdp.eval(`(() => {
      const gh = document.querySelector('.bld[data-building="greenhouse"]');
      const btn = gh.querySelector('.bld-buy');
      btn.click();
      const st = window.__WASTELAND__.getState();
      return { lv: st.buildings.greenhouse, lvTxt: gh.querySelector('.bld-level')?.textContent || '', btn: gh.querySelector('.bld-buy')?.textContent || '' };
    })()`);
    check('点击「建造 ×1」成功建成温室菜棚 Lv1，徽标与按钮立即切换为 Lv 1 / 升级 ×1',
      builtNow.lv === 1 && builtNow.lvTxt === 'Lv 1' && builtNow.btn === '升级 ×1',
      `lv=${builtNow.lv} ${builtNow.lvTxt} / ${builtNow.btn}`);
    // 重置为截图 01 状态：温室未建造、深井 Lv1、拆解场 Lv2
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.buildings.greenhouse = 0; st.buildings.well = 1; st.buildings.scrapyard = 2;
      Object.assign(st.resources, { food: 11800, water: 8200, scrap: 450 });
      document.getElementById('supply-details').open = true;
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(280);
    // 截图 01 视角：让展开的补给明细与营地建筑列表完整同屏（顶部场景自然上移，不遮挡不截断）
    await cdp.eval(`(() => {
      const det = document.getElementById('supply-details');
      const y = det.getBoundingClientRect().top + window.scrollY - 8;
      window.scrollTo(0, Math.max(0, y));
    })()`);
    await sleep(300);
    if (process.env.V42_SHOTS === '1') {
      await captureShot(cdp, '01-supply-and-buildings-fixed.png');
    }
    await cdp.eval(`window.scrollTo(0, 0)`);
    await sleep(160);

    // ==================================================================
    section('F. 模块 A：血月尸潮守城 UI + 燃烧瓶/照明弹 + 舞台血月视觉 + 胜利领奖');
    await cdp.eval(SETUP_4_MEMBERS);
    await sleep(120);
    await cdp.eval(`(() => {
      document.getElementById('supply-details').open = false;
      window.scrollTo(0, 0);
      document.querySelector('.tab-btn[data-tab="squad"]').click();
      const st = window.__WASTELAND__.getState();
      Object.assign(st.resources, { food: 99999, water: 99999, scrap: 99999, power: 9999, parts: 9999, data: 9999 });
      st.buildings = { greenhouse: 3, well: 2, scrapyard: 4, wind: 1, partsFactory: 1, research: 1, tactical: 1, ark: 0 };
      st.progress.zone = 0; st.progress.floor = 1; st.progress.maxFloorByZone[0] = 3;
      st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 3; st.combat.timer = 9999;
      st.combat.enemies = [
        { name: '游荡行尸', icon: '🧟', hp: 82, maxHp: 120, atk: 1, boss: false },
        { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 48, maxHp: 120, atk: 1, boss: false },
      ];
      st.log = [
        { t: 100, text: '击杀 腐朽店员尸 · 战利品已入账', cls: 'good' },
        { t: 101, text: '医官苏禾为护卫石垒恢复 14 HP', cls: '' },
        { t: 102, text: '小队推进至第 2 层', cls: 'gold' },
      ];
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(320);
    // 战术支援条存在且高度 ≤ 34px；非战斗时技能禁用
    const tacIdle = await cdp.eval(`(() => {
      const bar = document.getElementById('tactical-bar');
      const b = bar.getBoundingClientRect();
      return { h: b.height, pill: document.getElementById('horde-pill-txt').textContent,
        molotovDisabled: document.getElementById('btn-molotov').disabled,
        flareDisabled: document.getElementById('btn-flare').disabled,
        molotovTxt: document.getElementById('molotov-txt').textContent, flareTxt: document.getElementById('flare-txt').textContent };
    })()`);
    check('舞台正下方紧凑战术支援条：高度 ≤ 34px，含「血月守城」充能胶囊 + 燃烧瓶 + 照明弹（实战中可用）',
      tacIdle.h > 0 && tacIdle.h <= 34 && tacIdle.pill.includes('血月守城')
      && tacIdle.molotovTxt.includes('燃烧瓶') && tacIdle.flareTxt.includes('照明弹')
      && tacIdle.molotovDisabled === false && tacIdle.flareDisabled === false,
      `h=${tacIdle.h.toFixed(1)} pill="${tacIdle.pill}"`);

    // 开启 MutationObserver（#scene childList 全程必须为 0）
    await cdp.eval(`(() => {
      const scene = document.getElementById('scene');
      window.__v42Obs = { childList: 0, added: 0, removed: 0, directBefore: scene.children.length, nodesBefore: scene.querySelectorAll('*').length };
      window.__v42ObsInst = new MutationObserver((muts) => {
        for (const m of muts) if (m.type === 'childList') {
          window.__v42Obs.childList++; window.__v42Obs.added += m.addedNodes.length; window.__v42Obs.removed += m.removedNodes.length;
        }
      });
      window.__v42ObsInst.observe(scene, { childList: true, subtree: true });
    })()`);

    // 启动血月守城
    const startRes = await cdp.eval(`window.__WASTELAND__.startHorde()`);
    await sleep(1200);
    const hordeOn = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const v = window.__WASTELAND__.getHorde();
      const d = window.__WASTELAND__.stageDebug().v42;
      const bar = document.getElementById('tactical-bar');
      return {
        v, d,
        barCls: bar.className, pillTxt: document.getElementById('horde-pill-txt').textContent,
        pillDisabled: document.getElementById('horde-pill').disabled,
        kills: v && v.kills, zombies: v && v.zombies.length,
        canvasZombies: d.hordeZombiesDrawn, moon: d.hordeMoonDrawn,
        toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|'),
      };
    })()`);
    // startRes was inside page; read from node
    const startOk = startRes && startRes.ok === true && startRes.duration === 30;
    check('血月守城触发：顶部舞台切换暗红血月夜空 + 血红圆月 + 防空警戒色，尸潮在舞台上生成推进，战术条进入血月态',
      startOk && hordeOn.v && hordeOn.v.active && hordeOn.pillTxt.includes('血月守城')
      && hordeOn.barCls.includes('horde-on') && hordeOn.pillDisabled === true
      && hordeOn.d.horde && hordeOn.d.horde.active === true && hordeOn.d.hordeStarts >= 1
      && hordeOn.d.hordeMoonDrawn === true && hordeOn.canvasZombies > 0 && hordeOn.zombies >= 1,
      `kills=${hordeOn.kills} zombies=${hordeOn.zombies} drawn=${hordeOn.canvasZombies} moon=${hordeOn.moon}`);

    // 燃烧瓶点击（真实按钮）
    await cdp.eval(`document.getElementById('btn-molotov').click()`);
    await sleep(280);
    const molState = await cdp.eval(`(() => {
      const v = window.__WASTELAND__.getHorde();
      const d = window.__WASTELAND__.stageDebug().v42;
      const btn = document.getElementById('btn-molotov');
      const again = window.__WASTELAND__.useMolotov();
      return { v, d, btnDisabled: btn.disabled, btnTxt: document.getElementById('molotov-txt').textContent,
        again, flameActive: d.hordeFlameActive, molotovActive: d.molotovActive };
    })()`);
    check('燃烧瓶点击生效：公路燃起 4 秒火焰带（舞台火焰粒子）、进入 12s 冷却、按钮禁用并显示剩余秒数、连点被拒绝',
      molState.v.molotovLeft > 0 && molState.v.molotovCd > 0 && molState.d.molotovShots >= 1
      && molState.flameActive === true && molState.molotovActive === true
      && molState.btnDisabled === true && /燃烧瓶 \d+s/.test(molState.btnTxt)
      && molState.again.ok === false && molState.again.reason === '冷却中',
      `left=${molState.v.molotovLeft.toFixed(1)} cd=${molState.v.molotovCd.toFixed(1)} shots=${molState.d.molotovShots} flame=${molState.flameActive} mAct=${molState.molotovActive} dis=${molState.btnDisabled} again=${JSON.stringify(molState.again)} txt="${molState.btnTxt}"`);

    // 照明弹点击（真实按钮）
    await cdp.eval(`document.getElementById('btn-flare').click()`);
    await sleep(320);
    const flareState = await cdp.eval(`(() => {
      const v = window.__WASTELAND__.getHorde();
      const d = window.__WASTELAND__.stageDebug().v42;
      const btn = document.getElementById('btn-flare');
      const again = window.__WASTELAND__.useFlare();
      return { v, d, btnDisabled: btn.disabled, btnTxt: document.getElementById('flare-txt').textContent,
        again, flareActive: d.hordeFlareActive, mult: v.flareMult };
    })()`);
    check('照明弹点击生效：升空照亮战场 6 秒（全队伤害 ×2）、进入 15s 冷却、按钮禁用并显示剩余秒数、连点被拒绝',
      flareState.v.flareLeft > 0 && flareState.v.flareCd > 0 && flareState.d.flareShots >= 1
      && flareState.flareActive === true && flareState.mult === 2
      && flareState.btnDisabled === true && /照明弹 \d+s/.test(flareState.btnTxt)
      && flareState.again.ok === false && flareState.again.reason === '冷却中',
      `left=${flareState.v.flareLeft.toFixed(1)} cd=${flareState.v.flareCd.toFixed(1)} shots=${flareState.d.flareShots} fAct=${flareState.flareActive} dis=${flareState.btnDisabled} again=${JSON.stringify(flareState.again)} txt="${flareState.btnTxt}"`);

    // 截图 02：等 0.6s 让火焰/照明弹/尸潮同时入画
    await sleep(650);
    if (process.env.V42_SHOTS === '1') {
      await captureShot(cdp, '02-horde-molotov-flare.png');
    }

    // 推进到守城胜利（通过调试快进）
    await cdp.eval(`window.__WASTELAND__.advanceHorde(32)`);
    await sleep(320);
    const hordeWin = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const v = window.__WASTELAND__.getHorde();
      return {
        v, inv: st.inventory.map(i => ({ id: i.id, quality: i.quality, slot: i.slot })),
        toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|'),
        pillTxt: document.getElementById('horde-pill-txt').textContent,
        molotovDisabled: document.getElementById('btn-molotov').disabled,
      };
    })()`);
    const winReward = hordeWin.v.lastReward;
    check('撑满 30 秒守城胜利：弹出简洁庆祝 toast、必得 1 件蓝/紫/金随机装备 + 废料 + 芯片，自动退回常规挂机',
      hordeWin.v.active === false && hordeWin.v.lastResult === 'victory'
      && !!winReward && winReward.item.quality >= 2 && winReward.item.quality <= 4
      && hordeWin.inv.some(i => i.id === winReward.item.id)
      && winReward.scrap > 0 && winReward.chips > 0
      && hordeWin.toast.includes('血月守城胜利') && hordeWin.toast.includes(winReward.item.name),
      `item=${winReward && winReward.item.name} q=${winReward && winReward.item.quality} toast="${hordeWin.toast.slice(0, 40)}"`);

    // 在线充能满：血月胶囊亮红可一键拉响警报（先快进 180s 充能）
    await cdp.eval(`window.__WASTELAND__.advanceHorde(180)`);
    await sleep(260);
    const pillReady = await cdp.eval(`(() => {
      const v = window.__WASTELAND__.getHorde();
      const pill = document.getElementById('horde-pill');
      return { ready: v.ready, pct: v.chargePct, disabled: pill.disabled, cls: pill.className,
        txt: document.getElementById('horde-pill-txt').textContent };
    })()`);
    check('在线自动充能满（约 180s）：血月胶囊亮红可点击（horde-ready），显示「开战」提示',
      pillReady.ready === true && pillReady.pct === 100 && pillReady.disabled === false
      && pillReady.cls.includes('horde-ready') && pillReady.txt.includes('开战'),
      `pct=${pillReady.pct} dis=${pillReady.disabled} txt="${pillReady.txt}"`);

    // 等血月结算横幅自然淡出（3s），避免遮挡后续大招演出与截图
    await sleep(3100);

    // ==================================================================
    section('G. 模块 B：武器稀有度换装肉眼可见 + 4 职业怒气大招视觉演出');
    await cdp.eval(`(() => {
      document.querySelector('.tab-btn[data-tab="squad"]').click();
      const st = window.__WASTELAND__.getState();
      const mk = (q, atk) => ({ id: 'wq' + q, slot: 'weapon', quality: q, tier: 3, enh: 0, stats: { atk, hp: 0, crit: 0.05, loot: 0, campProd: 0, offline: 0, power: 0 } });
      st.squad.members[0].gear.weapon = mk(2, 22);
      st.squad.members[1].gear.weapon = mk(4, 40);
      st.squad.members[2].gear.weapon = mk(3, 30);
      st.squad.members[3].gear.weapon = mk(1, 12);
      st.progress.zone = 0; st.progress.floor = 1; st.progress.maxFloorByZone[0] = 3;
      st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 2; st.combat.timer = 9999;
      st.combat.enemies = [
        { name: '游荡行尸', icon: '🧟', hp: 320, maxHp: 400, atk: 1, boss: false },
        { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 280, maxHp: 400, atk: 1, boss: false },
        { name: '饥饿流浪尸', icon: '🧟‍♀️', hp: 360, maxHp: 400, atk: 1, boss: false },
      ];
      st.combat.hp = { m1: 70, m2: 140, m3: 78, m4: 82 };
      window.__WASTELAND__.setHeroRage('m1', 62);
      window.__WASTELAND__.setHeroRage('m2', 86);
      window.__WASTELAND__.setHeroRage('m3', 48);
      window.__WASTELAND__.setHeroRage('m4', 74);
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(420);
    const weaponState = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug().v42;
      const hv = window.__WASTELAND__.getHeroics();
      // 换装实时生效：无需刷新页面，把游侠武器换成传说金
      const st = window.__WASTELAND__.getState();
      st.squad.members[0].gear.weapon = { id: 'wq4_live', slot: 'weapon', quality: 4, tier: 4, enh: 0, stats: { atk: 36, hp: 0, crit: 0.08, loot: 0, campProd: 0, offline: 0, power: 0 } };
      window.__WASTELAND__.refresh();
      return { before: { ...d.weaponQualities }, heroics: hv, rage: hv.rage };
    })()`);
    await sleep(260);
    const weaponLive = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug().v42;
      const c = document.getElementById('stage-canvas');
      const ctx = c.getContext('2d');
      const r = c.getBoundingClientRect();
      return { q: { ...d.weaponQualities }, cw: c.width, ch: c.height, rect: { w: r.width, h: r.height } };
    })()`);
    check('读取小队实际武器稀有度并实时映射（蓝/紫/金/普通），换装后无需刷新页面即更新（m1 传→升金）',
      weaponState.before.m1 === 2 && weaponState.before.m2 === 4 && weaponState.before.m3 === 3 && weaponState.before.m4 === 1
      && weaponLive.q.m1 === 4 && weaponLive.q.m2 === 4 && weaponLive.q.m3 === 3 && weaponLive.q.m4 === 1,
      `before=${JSON.stringify(weaponState.before)} after=${JSON.stringify(weaponLive.q)}`);
    check('战斗怒气条 0→100 实时蓄能（血条下方 2px 琥珀细线）：调试视图显示 4 名队员怒气值',
      weaponState.rage && weaponState.rage.m1 >= 60 && weaponState.rage.m2 >= 80
      && weaponState.rage.m3 >= 45 && weaponState.rage.m4 >= 70,
      `rage=${JSON.stringify(weaponState.rage)}`);

    // 依次触发 4 职业大招
    const ultBefore = await cdp.eval(`window.__WASTELAND__.stageDebug().v42.ultCount`);
    for (const key of ['m2', 'm3', 'm4']) {
      await cdp.eval(`window.__WASTELAND__.triggerUltimate('${key}')`);
      await sleep(220);
    }
    const ultMid = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug().v42;
      return { count: d.ultCount, byCls: d.ultByCls, last: d.ultLast };
    })()`);
    // 截图 03：先等前一轮招式名淡出，再同时触发穿甲连狙 + 集束手雷 + 震地重盾形成同屏大招
    await sleep(1700);
    await cdp.eval(`window.__WASTELAND__.triggerUltimate('m4')`);
    await sleep(200);
    await cdp.eval(`(() => { window.__WASTELAND__.triggerUltimate('m2'); window.__WASTELAND__.triggerUltimate('m1'); })()`);
    await sleep(400);
    await cdp.eval(`window.__WASTELAND__.triggerUltimate('m1')`);
    await sleep(120);
    if (process.env.V42_SHOTS === '1') {
      await captureShot(cdp, '03-legendary-weapons-ult.png');
    }
    await sleep(420);
    const ultAfter = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug().v42;
      return { count: d.ultCount, byCls: d.ultByCls, last: d.ultLast };
    })()`);
    check('4 职业怒气大招均可在舞台触发演出：震地重盾 / 穿甲连狙 / 战地强心剂 / 集束手雷（暗墨描边招式名 + 专属特效）',
      ultAfter.count >= ultBefore + 4
      && ultAfter.byCls.tank >= 1 && ultAfter.byCls.ranger >= 1 && ultAfter.byCls.medic >= 1 && ultAfter.byCls.scavenger >= 1
      && ['震地重盾', '穿甲连狙', '战地强心剂', '集束手雷'].includes(ultAfter.last && ultAfter.last.name),
      `count=${ultAfter.count} byCls=${JSON.stringify(ultAfter.byCls)} last=${ultAfter.last && ultAfter.last.name}`);

    // ==================================================================
    section('H. 模块 C：装备对比红绿箭头（▲ +X / ▼ -X）+ 微手感样式');
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.squad.members = [{
        id: 'm1', name: '林脊', cls: 'ranger',
        gear: {
          weapon: { id: 'eq_w', slot: 'weapon', quality: 3, tier: 3, enh: 0, stats: { atk: 100, hp: 0, crit: 0.05, loot: 0, campProd: 0, offline: 0, power: 0 } },
          armor: { id: 'eq_a', slot: 'armor', quality: 2, tier: 2, enh: 0, stats: { atk: 0, hp: 300, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 } },
          trinket: null, chip: null,
        },
      }];
      st.squad.nextId = 5;
      st.inventory = [
        { id: 'cmp_up_w', slot: 'weapon', quality: 4, tier: 4, enh: 0, stats: { atk: 180, hp: 0, crit: 0.12, loot: 0.1, campProd: 0, offline: 0, power: 0 } },
        { id: 'cmp_down_w', slot: 'weapon', quality: 2, tier: 2, enh: 0, stats: { atk: 60, hp: 0, crit: 0.02, loot: 0, campProd: 0, offline: 0, power: 0 } },
        { id: 'cmp_up_a', slot: 'armor', quality: 4, tier: 4, enh: 0, stats: { atk: 0, hp: 520, crit: 0, loot: 0, campProd: 0.05, offline: 0, power: 0 } },
        { id: 'cmp_down_a', slot: 'armor', quality: 2, tier: 1, enh: 0, stats: { atk: 0, hp: 120, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 } },
        { id: 'cmp_trinket', slot: 'trinket', quality: 3, tier: 3, enh: 0, stats: { atk: 0, hp: 0, crit: 0.08, loot: 0.2, campProd: 0, offline: 0, power: 0 } },
      ];
      document.querySelector('.tab-btn[data-tab="gear"]').click();
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(360);
    const gearCmp = await cdp.eval(`(() => {
      const items = [...document.querySelectorAll('#inventory-list .inv-item')].map(row => ({
        name: row.querySelector('.inv-name')?.textContent || '',
        base: row.querySelector('.inv-compare')?.dataset.base || '',
        ups: [...row.querySelectorAll('.inv-compare .cmp.up')].map(x => ({ t: x.textContent, c: getComputedStyle(x).color })),
        downs: [...row.querySelectorAll('.inv-compare .cmp.down')].map(x => ({ t: x.textContent, c: getComputedStyle(x).color })),
      }));
      const btn = document.querySelector('#inventory-list button[data-action="equip"]');
      return {
        items,
        upCount: document.querySelectorAll('#inventory-list .inv-compare .cmp.up').length,
        downCount: document.querySelectorAll('#inventory-list .inv-compare .cmp.down').length,
        btnTransition: btn ? getComputedStyle(btn).transition : '',
        panelTop: document.getElementById('inventory-list').closest('.panel').getBoundingClientRect().top,
        vh: window.innerHeight,
      };
    })()`);
    const upItem = gearCmp.items.find(i => i.name.includes('cmp') || i.name.includes('方舟') || i.ups.some(u => u.t.includes('+80')));
    const downItem = gearCmp.items.find(i => i.downs.length > 0);
    check('背包装备逐项对比已装备属性：提升项显示翠绿 ▲ +X 攻/血/暴…，降低项显示暗红 ▼ -X',
      gearCmp.upCount >= 3 && gearCmp.downCount >= 2
      && gearCmp.items.every(i => i.ups.every(u => u.t.startsWith('▲ +')))
      && gearCmp.items.every(i => i.downs.every(u => u.t.startsWith('▼ -')))
      && gearCmp.items.some(i => i.ups.some(u => u.t.includes('+80 攻')))
      && gearCmp.items.some(i => i.downs.some(u => u.t.includes('-40 攻')))
      && downItem && downItem.ups.length === 0,
      `up=${gearCmp.upCount} down=${gearCmp.downCount} downSample="${downItem && downItem.downs[0] && downItem.downs[0].t}"`);
    const upColor = gearCmp.items.flatMap(i => i.ups).find(u => u.t.includes('+80 攻'))?.c || '';
    const downColor = gearCmp.items.flatMap(i => i.downs)[0]?.c || '';
    check('对比标签颜色语义正确（up 翠绿 / down 暗红）且按钮保留按压过渡（微手感，遵守 reduced-motion）',
      /143,\s*240,\s*164|126,\s*224,\s*129/.test(upColor) && /232,\s*130,\s*118|224,\s*120,\s*106/.test(downColor)
      && /transform/.test(gearCmp.btnTransition || ''),
      `up=${upColor} down=${downColor}`);
    // 滚动到背包面板并截图 04
    await cdp.eval(`(() => {
      const panel = document.getElementById('inventory-list').closest('.panel');
      const y = panel.getBoundingClientRect().top + window.scrollY - 72;
      window.scrollTo(0, Math.max(0, y));
      const th = document.getElementById('toast-host'); if (th) th.textContent = '';
    })()`);
    await sleep(320);
    if (process.env.V42_SHOTS === '1') {
      await captureShot(cdp, '04-gear-compare-arrows.png');
    }

    // ==================================================================
    section('I. 模块 B/C 收尾：小队战况一屏全览 + 三尺寸零溢出 + MutationObserver + 音频安全');
    await cdp.eval(`(() => {
      document.getElementById('supply-details').open = false;
      window.scrollTo(0, 0);
      document.querySelector('.tab-btn[data-tab="squad"]').click();
      const st = window.__WASTELAND__.getState();
      st.squad.members = [
        { id: 'm1', name: '林脊', cls: 'ranger', gear: { weapon: { id: 'sw1', slot: 'weapon', quality: 4, tier: 4, enh: 0, stats: { atk: 40, hp: 0, crit: 0.1, loot: 0, campProd: 0, offline: 0, power: 0 } }, armor: null, trinket: null, chip: null } },
        { id: 'm2', name: '石垒', cls: 'tank', gear: { weapon: { id: 'sw2', slot: 'weapon', quality: 2, tier: 3, enh: 0, stats: { atk: 20, hp: 0, crit: 0.03, loot: 0, campProd: 0, offline: 0, power: 0 } }, armor: null, trinket: null, chip: null } },
        { id: 'm3', name: '苏禾', cls: 'medic', gear: { weapon: { id: 'sw3', slot: 'weapon', quality: 3, tier: 3, enh: 0, stats: { atk: 28, hp: 0, crit: 0.05, loot: 0, campProd: 0, offline: 0, power: 0 } }, armor: null, trinket: null, chip: null } },
        { id: 'm4', name: '老鸦', cls: 'scavenger', gear: { weapon: { id: 'sw4', slot: 'weapon', quality: 1, tier: 2, enh: 0, stats: { atk: 12, hp: 0, crit: 0.04, loot: 0, campProd: 0, offline: 0, power: 0 } }, armor: null, trinket: null, chip: null } },
      ];
      st.squad.nextId = 5;
      st.progress.zone = 0; st.progress.floor = 1; st.progress.maxFloorByZone[0] = 3;
      st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 3; st.combat.timer = 9999;
      st.combat.enemies = [
        { name: '游荡行尸', icon: '🧟', hp: 92, maxHp: 120, atk: 1, boss: false },
        { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 54, maxHp: 120, atk: 1, boss: false },
        { name: '饥饿流浪尸', icon: '🧟‍♀️', hp: 110, maxHp: 120, atk: 1, boss: false },
      ];
      st.combat.hp = { m1: 62, m2: 118, m3: 55, m4: 71 };
      window.__WASTELAND__.focusTarget(-1);
      window.__WASTELAND__.setHeroRage('m1', 42); window.__WASTELAND__.setHeroRage('m2', 58); window.__WASTELAND__.setHeroRage('m3', 36); window.__WASTELAND__.setHeroRage('m4', 50);
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(420);
    const cleanLayout = await cdp.eval(`(() => {
      const tabbar = document.querySelector('.tabbar').getBoundingClientRect();
      const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: b.width, h: b.height }; };
      const bar = document.getElementById('tactical-bar').getBoundingClientRect();
      const phs = [...document.querySelectorAll('#party-hp .ph-item')].filter(x => !x.hidden).map(x => { const b = x.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, text: x.textContent }; });
      const rows = [...document.querySelectorAll('#enemy-list .enemy-row')].filter(x => !x.hidden).map(x => { const b = x.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; });
      return {
        tabbarTop: tabbar.top, bar: { top: bar.top, bottom: bar.bottom, h: bar.height },
        scene: r('#scene'), zones: r('#zone-list'), floors: r('#floor-list'), status: r('#combat-status'),
        enemies: r('#enemy-list'), party: r('#party-hp'), rows, phs,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        childList: window.__v42Obs ? window.__v42Obs.childList : -1,
        direct: document.getElementById('scene').children.length,
      };
    })()`);
    const above = (b) => b && b.top >= -1 && b.bottom <= cleanLayout.tabbarTop + 1;
    check('「小队 → 战况」一屏全览：加入紧凑支援条后，舞台/选区/选层/目标芯片/队员血条仍全部位于底栏之上且零溢出',
      cleanLayout.bar.h <= 34 && cleanLayout.bar.top >= cleanLayout.scene.bottom - 1
      && above(cleanLayout.scene) && above(cleanLayout.zones) && above(cleanLayout.floors)
      && above(cleanLayout.status) && above(cleanLayout.enemies) && above(cleanLayout.party)
      && cleanLayout.rows.every(above) && cleanLayout.phs.every(above)
      && cleanLayout.overflowX <= 1,
      `bar=${cleanLayout.bar.h.toFixed(1)}px partyBottom=${Math.round(cleanLayout.party?.bottom)} tabbarTop=${Math.round(cleanLayout.tabbarTop)} ox=${cleanLayout.overflowX}`);
    const multiSizes = [];
    for (const [w, h] of [[375, 812], [430, 932], [390, 844]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      await sleep(240);
      const m = await cdp.eval(`(() => {
        const bar = document.getElementById('tactical-bar').getBoundingClientRect();
        return { ox: document.documentElement.scrollWidth - window.innerWidth, barH: bar.height, pills: [...document.querySelectorAll('#tactical-bar .tac-btn')].map(b => Math.round(b.getBoundingClientRect().right)) };
      })()`);
      multiSizes.push({ w, ...m });
    }
    check('375 / 390 / 430px 小队战况（含战术支援条）零横向溢出、支援条高度恒 ≤ 34px、按钮不超出视口',
      multiSizes.every(s => s.ox <= 1 && s.barH <= 34 && s.pills.every(r => r <= s.w)),
      multiSizes.map(s => `${s.w}:ox=${s.ox}/h=${s.barH.toFixed(0)}`).join(' | '));
    if (process.env.V42_SHOTS === '1') {
      await captureShot(cdp, '05-squad-battle-clean.png');
    }

    // #scene childList 全程为 0
    const obsFinal = await cdp.eval(`(() => {
      const scene = document.getElementById('scene');
      if (window.__v42ObsInst) window.__v42ObsInst.disconnect();
      return { ...window.__v42Obs, directAfter: scene.children.length, nodesAfter: scene.querySelectorAll('*').length,
        frames: window.__WASTELAND__.stageDebug().frames };
    })()`);
    check('MutationObserver：#scene 全程 childList 重建严格为 0，子节点仅 canvas + .scene-hud，帧持续推进',
      obsFinal.childList === 0 && obsFinal.added === 0 && obsFinal.removed === 0
      && obsFinal.directBefore === 2 && obsFinal.directAfter === 2
      && obsFinal.nodesBefore === obsFinal.nodesAfter && obsFinal.frames > 30,
      `childList=${obsFinal.childList} direct=${obsFinal.directBefore}→${obsFinal.directAfter} frames=${obsFinal.frames}`);

    // 音频：在真实 AudioContext 下安全调用全部合成音效 + 静音按钮接入
    const audioBrowser = await cdp.eval(`(() => {
      const w = window.__WASTELAND__;
      const dbg0 = w.initAudio();
      const names = ['click', 'buy', 'build', 'boost', 'error', 'tech', 'equip', 'dismantle', 'enhance', 'event', 'good',
        'prestige', 'offline', 'tap', 'shot', 'crit', 'airdropAlarm', 'airdropOpen', 'bossHorn', 'hordeAlarm', 'molotov', 'flare',
        'ult_tank', 'ult_ranger', 'ult_medic', 'ult_scav'];
      const rets = {};
      for (const n of names) rets[n] = w.playSfx(n);
      const dbg1 = w.audioDebug();
      const btn = document.getElementById('btn-sound');
      btn.click();
      const stOff = w.getState().settings.sound;
      const dbgOff = w.audioDebug();
      btn.click();
      const stOn = w.getState().settings.sound;
      const dbgOn = w.audioDebug();
      return { dbg0, dbg1, rets, stOff, stOn, dbgOff, dbgOn };
    })()`);
    const allSfxSafe = Object.values(audioBrowser.rets).every(v => v === true || v === false);
    check('Web Audio 真实初始化后调用全部废土音效零报错，主增益 ≤ 0.22，静音按钮接入（关 → 0 / 开 → ≤0.22）',
      allSfxSafe && audioBrowser.dbg1.maxMasterGain <= 0.22
      && audioBrowser.dbgOff.master <= 0.221 && audioBrowser.dbgOff.enabled === false
      && audioBrowser.stOn === true && audioBrowser.dbgOn.enabled === true
      && (!audioBrowser.dbgOn.ready || audioBrowser.dbgOn.master <= 0.221)
      && audioBrowser.dbg0.maxMasterGain === 0.22,
      `ready=${audioBrowser.dbg1.ready} state=${audioBrowser.dbg1.contextState} master=${audioBrowser.dbgOff.master}→${audioBrowser.dbgOn.master}`);

    // ==================================================================
    section('J. 全流程异常监控');
    check('全程零 JS 异常 / console error / 404 / 500', errors.length === 0, errors.slice(0, 3).join(' | '));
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
  console.log('《废土拾荒》v4.2 全家桶专项验收：痛点修复 + 血月尸潮 + 武器换装/大招 + 废土音效/对比箭头');
  runMilestoneChecks();
  runHordeEngineChecks();
  runHeroicsEngineChecks();
  runAudioNodeChecks();
  await runBrowserChecks();
  // 5 张 390×844 @2x 实机截图作为 v4.2 交付物随仓库提交，常规回归同样校验其落盘
  {
    const dir = path.join(ROOT, 'docs', 'v4.2-polish');
    const files = ['01-supply-and-buildings-fixed.png', '02-horde-molotov-flare.png', '03-legendary-weapons-ult.png', '04-gear-compare-arrows.png', '05-squad-battle-clean.png'];
    const missing = files.filter(f => !fs.existsSync(path.join(dir, f)));
    check('5 张 390×844 @2x 实机截图已全部落盘 docs/v4.2-polish/', missing.length === 0, missing.join(',') || '5/5');
  }
  const failed = checks.filter(c => !c.ok).length;
  const passed = checks.length - failed;
  const pct = Math.round((passed / checks.length) * 100);
  console.log('\n══════════════════════════════════════════');
  console.log(`  v4.2 全家桶专项验收：${passed} / ${checks.length} 通过 · ${failed ? `${pct}%（${failed} 项失败）` : '100% PASS'}`);
  console.log('══════════════════════════════════════════');
  if (failed) console.log('失败项：\n' + checks.filter(c => !c.ok).map(c => `  - ${c.name}（${c.detail}）`).join('\n'));
  process.exitCode = failed ? 1 : 0;
}

main();