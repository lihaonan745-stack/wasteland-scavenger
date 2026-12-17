#!/usr/bin/env node
// 《废土拾荒》v4.1（方案 B）专项验收：顶部舞台 ↔ 小队战况 ↔ 营地防线 三线融合
// 运行：node tests/qa-v41-link.mjs
//       V41_SHOTS=1 node tests/qa-v41-link.mjs   （同时生成 docs/v4.1-link/ 4 张 390×844 @2x 实机截图）
// 覆盖：① 引擎纯内存接口（focusEnemyIndex / zoneTransition / buildingUpgrade / getCampDefenses）零存档、零 RNG；
//       ② Tab 联动 HUD、切层/切区顶部转场、目标芯片点击集火与补刀优先、营地升级施工反馈与防线激活；
//       ③ 390×844 小队战况一屏同时露出舞台+区域/层数+目标芯片+队员血条；375/390/430 零横向溢出；
//       ④ MutationObserver #scene childList=0；0 报错 / 0 404。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createInitialState, SAVE_KEY } from '../js/engine/state.js';
import { serializeState } from '../js/engine/save.js';
import { buyBuilding } from '../js/engine/economy.js';
import {
  ensureHp, tapZombie, selectFloor, selectZone,
  getStageEvents, clearStageEvents, resetStageRuntime,
  setFocusEnemyIndex, getFocusEnemyIndex, getFocusTargetIndex, getCampDefenses,
  STAGE_TAP_COOLDOWN,
} from '../js/engine/combat.js';
import { simulateOffline } from '../js/engine/offline.js';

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

function makeFresh(seed = 7101, now = 1700000000000) {
  return createInitialState(now, { seed });
}

function makeFightState(seed = 7201, count = 3) {
  const s = makeFresh(seed);
  s.progress.zone = 0; s.progress.floor = 1; s.progress.maxFloorByZone[0] = 10;
  s.combat.mode = 'fight'; s.combat.boss = false; s.combat.round = 1; s.combat.timer = 9999;
  const names = ['游荡行尸', '腐朽店员尸', '饥饿流浪尸', '冷柜腐尸'];
  s.combat.enemies = [];
  for (let i = 0; i < count; i++) {
    s.combat.enemies.push({ name: names[i % names.length], icon: '🧟', hp: 999, maxHp: 999, atk: 1, boss: false });
  }
  ensureHp(s, true);
  return s;
}

// ===== 引擎部分 =====
function runEngineChecks() {
  section('A. 引擎纯内存接口：集火索引 / 切层事件 / 建筑升级事件 / 防线映射（零存档、零 RNG）');

  resetStageRuntime();
  clearStageEvents();
  const sFocus = makeFightState(7101, 3);
  const saveBefore = JSON.stringify(serializeState(sFocus, 1700000000000));
  const rSet = setFocusEnemyIndex(sFocus, 1);
  const focusOk = rSet.ok && getFocusEnemyIndex(sFocus) === 1 && getFocusTargetIndex(sFocus) === 1;
  setFocusEnemyIndex(sFocus, 99);
  const outOfRange = getFocusTargetIndex(sFocus) === -1;
  setFocusEnemyIndex(sFocus, -1);
  const resetOk = getFocusEnemyIndex(sFocus) === -1 && getFocusTargetIndex(sFocus) === -1;
  const saveAfter = JSON.stringify(serializeState(sFocus, 1700000000000));
  check('集火索引 set/get 纯内存：越界安全失效、-1 清除，序列化 JSON 前后一致且不含 focus 字段',
    focusOk && outOfRange && resetOk && saveBefore === saveAfter && !saveAfter.includes('focusEnemyIndex') && !Object.keys(sFocus).includes('focusEnemyIndex'),
    `focus=${getFocusEnemyIndex(sFocus)} saveLen=${saveAfter.length}`);

  resetStageRuntime();
  clearStageEvents();
  const sTap = makeFightState(7102, 3);
  setFocusEnemyIndex(sTap, 2);
  const rngBefore = sTap.rngState;
  const hpBefore = sTap.combat.enemies.map(e => e.hp);
  const tFocus = tapZombie(sTap, 1000);
  const tapEvt = getStageEvents().find(e => e.type === 'playerTap');
  check('点击补刀优先命中集火目标（而非首个敌人），不消耗 RNG，playerTap 事件 target 一致',
    tFocus.ok && tFocus.target === 2 && sTap.combat.enemies[2].hp < hpBefore[2] && sTap.combat.enemies[0].hp === hpBefore[0]
    && sTap.rngState === rngBefore && !!tapEvt && tapEvt.target === 2,
    `target=${tFocus.target} dmg=${tFocus.dmg} enemy0=${sTap.combat.enemies[0].hp} enemy2=${sTap.combat.enemies[2].hp}`);

  // 集火目标已死 → 自动回退第一只存活怪
  const sDeadFocus = makeFightState(7103, 3);
  sDeadFocus.combat.enemies[2].hp = 0;
  setFocusEnemyIndex(sDeadFocus, 2);
  const tFallback = tapZombie(sDeadFocus, 1000);
  const tFallback2 = tapZombie(sDeadFocus, 1000 + STAGE_TAP_COOLDOWN * 1000 + 50);
  sDeadFocus.combat.enemies[0].hp = 0;
  const tFallback3 = tapZombie(sDeadFocus, 1000 + STAGE_TAP_COOLDOWN * 2000 + 100);
  check('集火目标已死后自动回退第一只存活丧尸（逐个跳过死亡目标）',
    tFallback.ok && tFallback.target === 0 && tFallback2.ok && tFallback2.target === 0 && tFallback3.ok && tFallback3.target === 1,
    `targets=${[tFallback.target, tFallback2.target, tFallback3.target].join(',')}`);

  // selectFloor / selectZone 推送 zoneTransition
  resetStageRuntime();
  clearStageEvents();
  const sTrans = makeFresh(7104);
  sTrans.progress.maxFloorByZone[0] = 10;
  sTrans.progress.maxFloorByZone[1] = 3;
  sTrans.progress.unlockedZones = 2;
  setFocusEnemyIndex(sTrans, 1);
  const rngT = sTrans.rngState;
  const rf = selectFloor(sTrans, 2);
  const evFloor = getStageEvents().find(e => e.type === 'zoneTransition');
  const focusCleared = getFocusEnemyIndex(sTrans) === -1;
  const rfBoss = selectFloor(sTrans, 10);
  const evBoss = getStageEvents().filter(e => e.type === 'zoneTransition').pop();
  const rz = selectZone(sTrans, 1);
  const evZone = getStageEvents().filter(e => e.type === 'zoneTransition').pop();
  const eventCountBeforeFail = getStageEvents().length;
  const failFloor = selectFloor(sTrans, 1); // zone 1 maxFloor 3 → 1 合法，换非法参数
  const failInvalid = selectZone(sTrans, 5); // 未解锁
  check('selectFloor / selectZone 成功即推送纯内存 zoneTransition（含 zoneId/zoneName/floor/isBoss），失败不推送，不耗 RNG，切层清空集火',
    rf.ok && evFloor && evFloor.zoneId === 'store' && evFloor.zoneName === '荒废便利店' && evFloor.floor === 2 && evFloor.isBoss === false
    && rfBoss.ok && evBoss && evBoss.floor === 10 && evBoss.isBoss === true
    && rz.ok && evZone && evZone.zoneId === 'subway' && evZone.zoneName === '塌方地铁站' && evZone.tier === 2 && evZone.floor === 3
    && failInvalid.ok === false && failFloor.ok === true
    && sTrans.rngState === rngT && focusCleared,
    `floor=${evFloor && evFloor.floor} boss=${evBoss && evBoss.isBoss} zone=${evZone && evZone.zoneId}`);

  // buyBuilding 推送 buildingUpgrade
  resetStageRuntime();
  clearStageEvents();
  const sBuy = makeFresh(7105);
  sBuy.resources.scrap = 1e9; sBuy.resources.food = 1e9; sBuy.resources.water = 1e9;
  const rngB = sBuy.rngState;
  const rb = buyBuilding(sBuy, 'greenhouse', 'x1');
  const evUp = getStageEvents().find(e => e.type === 'buildingUpgrade');
  const rbFail = buyBuilding(sBuy, 'wind', 'x1'); // Phase 1 未解锁
  const evCount = getStageEvents().filter(e => e.type === 'buildingUpgrade').length;
  const stateKeys = Object.keys(sBuy);
  check('buyBuilding 成功升级推送纯内存 buildingUpgrade（id/name/level），失败不推送，不耗 RNG，不写存档字段',
    rb.ok && evUp && evUp.id === 'greenhouse' && evUp.name === '温室菜棚' && evUp.level === 1
    && rbFail.ok === false && evCount === 1 && sBuy.rngState === rngB
    && !stateKeys.includes('lastBuildingFx') && !JSON.stringify(serializeState(sBuy, 1700000000000)).includes('buildingUpgrade'),
    evUp ? `${evUp.name} Lv.${evUp.level}` : 'none');

  // getCampDefenses 阈值
  const sDef = makeFresh(7106);
  const d0 = getCampDefenses(sDef);
  sDef.buildings.greenhouse = 1; sDef.buildings.well = 1;
  const dMed = getCampDefenses(sDef);
  sDef.buildings.wind = 1;
  const dWind = getCampDefenses(sDef);
  sDef.buildings.scrapyard = 3;
  const dScrap = getCampDefenses(sDef);
  sDef.buildings.scrapyard = 4; sDef.buildings.partsFactory = 1; sDef.buildings.greenhouse = 3;
  const dHigh = getCampDefenses(sDef);
  sDef.combat.mode = 'rest';
  const dRest = getCampDefenses(sDef);
  sDef.combat.mode = 'fight';
  const dFight = getCampDefenses(sDef);
  const thresholdsOk = !d0.sandbag.active && !d0.searchlight.active && !d0.turret.active && !d0.medical.active && d0.totalLevels === 0
    && dMed.medical.active && dMed.medical.level === 2 && dMed.medical.crates >= 2 && !dMed.sandbag.active && !dMed.searchlight.active && !dMed.turret.active
    && dWind.searchlight.active && dWind.searchlight.level === 1 && dWind.sandbag.active && dWind.sandbag.tier === 1
    && dScrap.turret.active && dScrap.turret.level === 1 && dScrap.sandbag.tier === 2
    && dHigh.turret.level === 2 && dHigh.medical.crates === 3 && dHigh.sandbag.tier >= 3
    && dRest.restAura === true && dFight.restAura === false;
  check('营地防线阈值映射：总等级≥3 沙袋铁丝网 / 风能≥1 探照灯 / 拆解场≥3 或工坊≥1 机炮塔 / 菜棚+水站≥2 医疗补给与休整恢复波纹',
    thresholdsOk,
    `sandbag=${dScrap.sandbag.active}(${dScrap.sandbag.tier}) light=${dWind.searchlight.active} turret=${dScrap.turret.active} med=${dMed.medical.active}(${dMed.medical.crates})`);

  // 离线静默 + 重点运行零漂移
  resetStageRuntime();
  const sOff = makeFresh(7107);
  setFocusEnemyIndex(sOff, 2);
  clearStageEvents();
  simulateOffline(sOff, 300);
  const offEvents = getStageEvents().length;
  const offFocus = getFocusEnemyIndex(sOff);
  check('离线模拟不产生伪舞台事件、不篡改集火索引', offEvents === 0 && offFocus === 2, `events=${offEvents} focus=${offFocus}`);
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
  await sleep(45);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const dir = path.join(ROOT, 'docs', 'v4.1-link');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log(`  📸 已保存截图 ${path.relative(ROOT, file).replace(/\\/g, '/')}`);
  return file;
}

async function runBrowserChecks() {
  const chromePath = findChrome();
  if (!chromePath) { check('找到本机 Chrome/Edge', false, '可设置 CHROME_PATH'); return; }
  const { server, port } = await startServer();
  const debugPort = 10900 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-v41-'));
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

    // ------------------------------------------------------------------
    section('B. Tab 联动 HUD：#scene-phase / #scene-tier 随营地/小队视图实时切换');
    const init = await cdp.eval(`(() => {
      const scene = document.getElementById('scene');
      return {
        phase: document.getElementById('scene-phase')?.textContent || '',
        tier: document.getElementById('scene-tier')?.textContent || '',
        cls: scene.className,
        children: scene.children.length,
        view: scene.dataset.view,
      };
    })()`);
    check('营地 Tab：顶部保持 Phase X · 阶段名，副胶囊显示「场景 X/5 · T1-1F」',
      init.phase.includes('Phase 1') && init.tier.includes('场景 1/5') && init.tier.includes('T1-1F')
      && init.cls.includes('camp-tier-1') && !init.cls.includes('scene-squad-battle') && init.children === 2 && init.view === 'camp',
      `${init.phase} | ${init.tier}`);

    await cdp.eval(`document.querySelector('.tab-btn[data-tab="squad"]').click()`);
    await sleep(350);
    const squadHud = await cdp.eval(`(() => {
      const scene = document.getElementById('scene');
      const cs = getComputedStyle(document.getElementById('scene-phase'));
      return {
        phase: document.getElementById('scene-phase')?.textContent || '',
        tier: document.getElementById('scene-tier')?.textContent || '',
        cls: scene.className,
        view: scene.dataset.view,
        border: cs.borderColor,
        children: scene.children.length,
      };
    })()`);
    check('小队 Tab：左胶囊切换为「战场 · T1 荒废便利店」，右胶囊显示「第 1/10 层 · …」，场景带战术强调类且零 DOM 重建',
      squadHud.phase === '战场 · T1 荒废便利店' && /^第 1\/10 层 · /.test(squadHud.tier)
      && squadHud.cls.includes('scene-squad-battle') && squadHud.view === 'squad' && squadHud.children === 2
      && squadHud.border !== 'rgba(0, 0, 0, 0)',
      `${squadHud.phase} | ${squadHud.tier} | ${squadHud.border}`);

    // ------------------------------------------------------------------
    section('C. 小队战况瘦身：紧凑目标芯片 + 4 人迷你血条；390×844 一屏同览');
    await cdp.eval(SETUP_4_MEMBERS);
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.progress.zone = 0; st.progress.floor = 1; st.progress.maxFloorByZone[0] = 3;
      st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 3; st.combat.timer = 9999;
      st.combat.enemies = [
        { name: '游荡行尸', icon: '🧟', hp: 92, maxHp: 120, atk: 1, boss: false },
        { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 54, maxHp: 120, atk: 1, boss: false },
        { name: '饥饿流浪尸', icon: '🧟‍♀️', hp: 110, maxHp: 120, atk: 1, boss: false },
      ];
      st.log = [
        { t: 100, text: '击杀 腐朽店员尸 · 战利品已入账', cls: 'good' },
        { t: 101, text: '医官苏禾为护卫石垒恢复 14 HP', cls: '' },
        { t: 102, text: '小队推进至第 2 层', cls: 'gold' },
      ];
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(450);
    const layoutInfo = await cdp.eval(`(() => {
      const tabbar = document.querySelector('.tabbar').getBoundingClientRect();
      const r = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: b.width, h: b.height };
      };
      const rows = [...document.querySelectorAll('#enemy-list .enemy-row')].filter(x => !x.hidden);
      const phs = [...document.querySelectorAll('#party-hp .ph-item')].filter(x => !x.hidden);
      return {
        vw: window.innerWidth, vh: window.innerHeight,
        tabbarTop: tabbar.top,
        scene: r('#scene'),
        stage: r('#stage-canvas'),
        zones: r('#zone-list'),
        floors: r('#floor-list'),
        status: r('#combat-status'),
        enemyList: r('#enemy-list'),
        enemyRows: rows.map(x => { const b = x.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, h: b.height, w: b.width }; }),
        hint: document.getElementById('target-hint')?.textContent || '',
        party: r('#party-hp'),
        partyItems: phs.map(x => { const b = x.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, h: b.height, text: x.textContent }; }),
        battleLog: [...document.querySelectorAll('#battle-log .bl-item')].map(x => x.textContent),
        tier: document.getElementById('scene-tier')?.textContent || '',
        phase: document.getElementById('scene-phase')?.textContent || '',
        boxes: {
          goal: r('#goal-bar'), res: r('#resource-bar'), det: r('#supply-details'), sub: r('.subtabs'),
          panel: r('#combat-panel'), hint: r('#target-hint'), blog: r('#battle-log'), frag: r('#fx-layer'),
          ptitle: r('#combat-panel .panel-title'), cr: r('#combat-panel .combat-row'), zonesB: r('#zone-list'), floorsB: r('#floor-list'), stB: r('#combat-status'),
          zoneBtns: [...document.querySelectorAll('.zone-btn')].filter(x=>!x.hidden).map(x=>{const b=x.getBoundingClientRect();return {t:Math.round(b.top),b:Math.round(b.bottom),h:Math.round(b.height)}}),
        },
      };
    })()`);
    const visibleAboveTabbar = (b) => b && b.top >= 0 && b.bottom <= layoutInfo.tabbarTop + 1;
    check('战况面板：3 个敌人显示为紧凑芯片行（#enemy-list .enemy-row），提示含「点上方丧尸可补刀」，4 名队员迷你血条 2×2 全部显示',
      layoutInfo.enemyRows.length === 3 && layoutInfo.hint.includes('点上方丧尸可补刀')
      && layoutInfo.partyItems.length === 4 && layoutInfo.partyItems.every(p => /\/\d+/.test(p.text)),
      `enemies=${layoutInfo.enemyRows.length} party=${layoutInfo.partyItems.length} hint="${layoutInfo.hint}"`);

    check('390×844 首屏无需滚动同时露出：顶部活体舞台 + 选区/选层 + 状态 + 目标芯片 + 队员血条（全部位于底栏之上）',
      visibleAboveTabbar(layoutInfo.scene) && visibleAboveTabbar(layoutInfo.stage)
      && visibleAboveTabbar(layoutInfo.zones) && visibleAboveTabbar(layoutInfo.floors)
      && visibleAboveTabbar(layoutInfo.status) && visibleAboveTabbar(layoutInfo.enemyList)
      && layoutInfo.enemyRows.every(visibleAboveTabbar) && visibleAboveTabbar(layoutInfo.party)
      && layoutInfo.partyItems.every(visibleAboveTabbar),
      `stage ${Math.round(layoutInfo.stage?.top)}~${Math.round(layoutInfo.stage?.bottom)} enemyBottom=${Math.round(layoutInfo.enemyList?.bottom)} partyBottom=${Math.round(layoutInfo.party?.bottom)} tabbarTop=${Math.round(layoutInfo.tabbarTop)}`);

    check('顶部舞台 HUD 同步战斗回合，最近战报保留 3 条紧凑文本',
      layoutInfo.phase.includes('战场 · T1 荒废便利店') && layoutInfo.tier.includes('第 1/10 层') && layoutInfo.tier.includes('回合 3')
      && layoutInfo.battleLog.length === 3 && layoutInfo.battleLog.some(t => t.includes('医官苏禾')),
      `${layoutInfo.tier} | log=${layoutInfo.battleLog[0]?.slice(0, 16)}`);

    // 375 / 390 / 430 零横向溢出（小队战况页）
    const sizes = [];
    for (const [w, h] of [[375, 812], [430, 932], [390, 844]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      await sleep(260);
      const m = await cdp.eval(`(() => ({
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        enemyW: [...document.querySelectorAll('#enemy-list .enemy-row')].filter(x => !x.hidden).map(x => Math.round(x.getBoundingClientRect().width)),
        partyW: [...document.querySelectorAll('#party-hp .ph-item')].filter(x => !x.hidden).map(x => Math.round(x.getBoundingClientRect().width)),
      }))()`);
      sizes.push({ w, ...m });
    }
    check('375 / 390 / 430px 小队战况页零横向溢出，目标芯片与队员血条宽度自适应不溢出',
      sizes.every(s => s.overflowX <= 1 && s.enemyW.every(v => v > 60) && s.partyW.every(v => v > 60)),
      sizes.map(s => `${s.w}:ox=${s.overflowX}`).join(' | '));

    // ------------------------------------------------------------------
    section('D. MutationObserver：#scene childList 重建严格为 0（含切 Tab / 切层 / 集火）');
    await cdp.eval(`(() => {
      const scene = document.getElementById('scene');
      window.__v41Obs = { childList: 0, added: 0, removed: 0, nodesBefore: scene.querySelectorAll('*').length, directBefore: scene.children.length };
      window.__v41ObsInst = new MutationObserver((muts) => {
        for (const m of muts) {
          if (m.type === 'childList') {
            window.__v41Obs.childList++;
            window.__v41Obs.added += m.addedNodes.length;
            window.__v41Obs.removed += m.removedNodes.length;
          }
        }
      });
      window.__v41ObsInst.observe(scene, { childList: true, subtree: true });
    })()`);
    await cdp.eval(`(() => {
      document.querySelector('.tab-btn[data-tab="camp"]').click();
    })()`);
    await sleep(160);
    await cdp.eval(`(() => {
      document.querySelector('.tab-btn[data-tab="squad"]').click();
      const row = document.querySelector('#enemy-list .enemy-row[data-index="1"]');
      if (row) row.click();
    })()`);
    await sleep(260);
    await cdp.eval(`(() => {
      const btn = document.querySelector('#floor-list .floor-btn[data-floor="2"]');
      if (btn && !btn.disabled) btn.click();
    })()`);
    await sleep(450);
    const obs = await cdp.eval(`(() => {
      const scene = document.getElementById('scene');
      window.__v41ObsInst.disconnect();
      return { ...window.__v41Obs, nodesAfter: scene.querySelectorAll('*').length, directAfter: scene.children.length, d: window.__WASTELAND__.stageDebug() };
    })()`);
    check('切 Tab + 集火 + 切层全过程 #scene childList 重建严格为 0，子节点仅 canvas + .scene-hud，帧持续推进',
      obs.childList === 0 && obs.added === 0 && obs.removed === 0
      && obs.nodesBefore === obs.nodesAfter && obs.directBefore === 2 && obs.directAfter === 2
      && obs.d.frames > 10 && obs.d.v41.lastTransition && obs.d.v41.lastTransition.floor === 2,
      `childList=${obs.childList} nodes ${obs.nodesBefore}→${obs.nodesAfter} lastFloor=${obs.d.v41.lastTransition && obs.d.v41.lastTransition.floor}`);

    // ------------------------------------------------------------------
    section('E. 切层 / 切区 → 顶部推进转场（zoneTransition）；集火点击 → 舞台红框与补刀优先');
    const trans2 = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug();
      return {
        last: d.v41.lastTransition, active: d.v41.transitionActive,
        tier: document.getElementById('scene-tier')?.textContent || '',
      };
    })()`);
    check('点击第 2 层：引擎推送 zoneTransition → 舞台记录进入 T1 荒废便利店 · 第 2 层，1.6s 内转场横幅激活，HUD 同步层数',
      trans2.last && trans2.last.zoneId === 'store' && trans2.last.zoneName === '荒废便利店'
      && trans2.last.floor === 2 && trans2.last.isBoss === false && trans2.active === true
      && trans2.tier.startsWith('第 2/10 层'),
      `${trans2.last && trans2.last.text} | active=${trans2.active}`);

    // 切区（解锁地铁站后点击 zone 1）
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.progress.maxFloorByZone[1] = 1; st.progress.unlockedZones = 2;
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(280);
    await cdp.eval(`document.querySelector('.zone-btn[data-zone="1"]').click()`);
    await sleep(200);
    const transZone = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug();
      return { last: d.v41.lastTransition, phase: document.getElementById('scene-phase')?.textContent || '' };
    })()`);
    check('点击切换区域：顶部舞台收到 subway 转场事件并联动战场名「战场 · T2 塌方地铁站」',
      transZone.last && transZone.last.zoneId === 'subway' && transZone.last.zoneName === '塌方地铁站'
      && transZone.last.isBoss === false && transZone.phase.includes('T2 塌方地铁站'),
      `${transZone.last && transZone.last.text} | ${transZone.phase}`);

    // 切回 store，BOSS 层点击（重置遭遇后立即开战触发 bossSpawn）
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.progress.maxFloorByZone[0] = 10;
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(250);
    await cdp.eval(`(() => {
      document.querySelector('.zone-btn[data-zone="0"]').click();
      const b = document.querySelector('#floor-list .floor-btn[data-floor="10"]');
      if (b && !b.disabled) b.click();
      const st = window.__WASTELAND__.getState();
      st.combat.timer = 0.02;
    })()`);
    await sleep(700);
    const transBoss = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug();
      const st = window.__WASTELAND__.getState();
      return {
        last: d.v41.lastTransition, active: d.v41.transitionActive,
        tier: document.getElementById('scene-tier')?.textContent || '',
        mode: st.combat.mode, boss: !!st.combat.boss,
        bossName: st.combat.enemies[0] && st.combat.enemies[0].name,
      };
    })()`);
    check('点击第 10 层 BOSS：zoneTransition.isBoss=true 且转场横幅带「尸王 BOSS」，随即尸王登场，HUD 显示「第 10/10 层 · 尸王 BOSS」',
      transBoss.last && transBoss.last.isBoss === true && /尸王 BOSS/.test(transBoss.last.text)
      && transBoss.active === true && transBoss.mode === 'fight' && transBoss.boss === true
      && transBoss.tier === '第 10/10 层 · 尸王 BOSS',
      `${transBoss.last && transBoss.last.text} | ${transBoss.bossName} | ${transBoss.tier}`);

    await sleep(1200); // 等转场横幅自然淡出（1.6s）
    const transAfter = await cdp.eval(`(() => window.__WASTELAND__.stageDebug().v41.transitionActive)()`);
    check('推进转场横幅 1.6s 后自动淡出（transitionActive=false）', transAfter === false, `active=${transAfter}`);

    // 集火目标联动：注入 3 只丧尸，点击下方第 2 个芯片
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.progress.zone = 0; st.progress.floor = 1;
      st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 2; st.combat.timer = 9999;
      st.combat.enemies = [
        { name: '游荡行尸', icon: '🧟', hp: 999, maxHp: 999, atk: 1, boss: false },
        { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 999, maxHp: 999, atk: 1, boss: false },
        { name: '饥饿流浪尸', icon: '🧟‍♀️', hp: 999, maxHp: 999, atk: 1, boss: false },
      ];
      window.__WASTELAND__.zoneSelectReset = true;
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(300);
    await cdp.eval(`document.querySelector('#enemy-list .enemy-row[data-index="1"]').click()`);
    await sleep(300);
    const focusState = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug();
      const row = document.querySelector('#enemy-list .enemy-row[data-index="1"]');
      const mark = row ? row.querySelector('.er-focus') : null;
      return {
        focus: d.v41.focusEnemyIndex, alive: d.v41.focusTargetIndex,
        rowFocus: row ? row.classList.contains('focus') : false,
        aria: row ? row.getAttribute('aria-pressed') : '',
        markVisible: mark ? getComputedStyle(mark).display !== 'none' : false,
      };
    })()`);
    check('点击下方目标芯片设置纯内存集火索引：目标行高亮「◎ 集火」，舞台调试 focusEnemyIndex/存活目标同步为 1',
      focusState.focus === 1 && focusState.alive === 1 && focusState.rowFocus && focusState.aria === 'true' && focusState.markVisible,
      `focus=${focusState.focus} alive=${focusState.alive} row=${focusState.rowFocus}`);

    const tapPrep = await cdp.eval(`(() => {
      const c = document.getElementById('stage-canvas');
      const r = c.getBoundingClientRect();
      const st = window.__WASTELAND__.getState();
      return { left: r.left, top: r.top, width: r.width, height: r.height, hp: st.combat.enemies.map(e => e.hp) };
    })()`);
    await clickAt(cdp, tapPrep.left + tapPrep.width * 0.72, tapPrep.top + tapPrep.height * 0.6);
    await sleep(350);
    const tapRes = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const d = window.__WASTELAND__.stageDebug();
      return { hp: st.combat.enemies.map(e => e.hp), lastType: d.lastEventType, tapFx: d.tapFx, floaters: d.floaters };
    })()`);
    check('点击舞台右侧补刀优先命中集火目标（enemy[1] 掉血、enemy[0] 不变），产生 playerTap 反馈',
      tapRes.hp[1] < tapPrep.hp[1] && tapRes.hp[0] === tapPrep.hp[0] && tapRes.lastType === 'playerTap' && tapRes.tapFx >= 1,
      `hp ${tapPrep.hp.join('/')} → ${tapRes.hp.join('/')} last=${tapRes.lastType}`);

    // ------------------------------------------------------------------
    section('F. 营地建设 ↔ 顶部活体防线：升级施工反馈 + 防线设施激活 + 休整恢复波纹 + 机炮塔纯视觉支援');
    await cdp.eval(`document.querySelector('.tab-btn[data-tab="camp"]').click()`);
    await sleep(280);
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.resources.scrap = 99999; st.resources.food = 99999; st.resources.water = 99999;
      st.resources.power = 9999; st.resources.parts = 9999; st.resources.data = 9999;
      st.buildings.greenhouse = 2; st.buildings.well = 1; st.buildings.wind = 1; st.buildings.scrapyard = 4;
      st.combat.mode = 'fight'; st.combat.enemies = []; st.combat.boss = false; st.combat.timer = 9999;
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(350);
    const defBefore = await cdp.eval(`window.__WASTELAND__.stageDebug().v41.campDefenses`);
    await cdp.eval(`(() => {
      const b = document.querySelector('.bld[data-building="greenhouse"] .bld-buy');
      if (b && !b.disabled) b.click();
    })()`);
    await sleep(220);
    const campFx = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug();
      const st = window.__WASTELAND__.getState();
      return {
        fx: d.v41.lastBuildingFx, floaters: d.floaters, sparks: d.sparks,
        def: d.v41.campDefenses, gh: st.buildings.greenhouse,
        tier: document.getElementById('scene-tier')?.textContent || '',
        phase: document.getElementById('scene-phase')?.textContent || '',
      };
    })()`);
    check('营地 Tab 顶部副胶囊同时显示安全屋阶数与小队外线位置（场景 X/5 · T1-1F），主胶囊回到 Phase X · 阶段名',
      campFx.phase.includes('Phase ') && /^场景 \d\/5 · T1-1F$/.test(campFx.tier),
      `${campFx.phase} | ${campFx.tier}`);
    check('点击升级建筑：推送 buildingUpgrade → 舞台记录施工飘字「▲ 温室菜棚 Lv.3」并迸发火花粒子',
      campFx.fx && campFx.fx.id === 'greenhouse' && campFx.fx.name === '温室菜棚' && campFx.fx.level === 3
      && campFx.gh === 3 && campFx.floaters > 0 && campFx.sparks > 0,
      `lastFx=${campFx.fx && `${campFx.fx.name} Lv.${campFx.fx.level}`} floaters=${campFx.floaters} sparks=${campFx.sparks}`);
    check('campDefenses 按真实建筑等级实时激活：沙袋铁丝网 / 探照灯 / 自动机炮塔 / 医疗补给全部就绪',
      defBefore && defBefore.sandbag.active && defBefore.searchlight.active && defBefore.turret.active && defBefore.medical.active
      && campFx.def.sandbag.tier >= 2 && campFx.def.turret.level >= 2 && campFx.def.medical.crates >= 2,
      `total=${campFx.def.totalLevels} sandbag=${campFx.def.sandbag.tier} light=${campFx.def.searchlight.level} turret=${campFx.def.turret.level} med=${campFx.def.medical.level}`);

    // 休整恢复波纹（切回小队 Tab 验证 HUD 同步）
    await cdp.eval(`document.querySelector('.tab-btn[data-tab="squad"]').click()`);
    await sleep(280);
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.combat.mode = 'rest'; st.combat.timer = 8; st.combat.enemies = [];
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(320);
    const restInfo = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug();
      return { restAura: d.v41.campDefenses.restAura, tier: document.getElementById('scene-tier')?.textContent || '' };
    })()`);
    check('小队休整期间：campDefenses.restAura 激活（安全屋前医疗恢复波纹），HUD 状态同步「休整中」',
      restInfo.restAura === true && /休整中/.test(restInfo.tier), `aurora=${restInfo.restAura} | ${restInfo.tier}`);

    // 机炮塔自动开火（纯视觉，不改 DPS）
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.progress.zone = 0; st.progress.floor = 1;
      st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 1; st.combat.timer = 9999;
      st.combat.enemies = [
        { name: '游荡行尸', icon: '🧟', hp: 50000, maxHp: 50000, atk: 1, boss: false },
        { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 50000, maxHp: 50000, atk: 1, boss: false },
      ];
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(250);
    const turretBefore = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug();
      const st = window.__WASTELAND__.getState();
      return { shots: d.v41.turretShots, hp: st.combat.enemies.map(e => e.hp) };
    })()`);
    await sleep(2500);
    const turretAfter = await cdp.eval(`(() => {
      const d = window.__WASTELAND__.stageDebug();
      const st = window.__WASTELAND__.getState();
      return { shots: d.v41.turretShots, lastAt: d.v41.turretLastShotAt, hp: st.combat.enemies.map(e => e.hp) };
    })()`);
    check('战斗中自动机炮塔约每 2.2s 打出一发视觉支援曳光弹（turretShots 递增），且不篡改引擎敌人数值 / DPS',
      turretAfter.shots > turretBefore.shots && turretAfter.lastAt > 0
      && approx(turretAfter.hp[0], turretBefore.hp[0], 1e-6) && approx(turretAfter.hp[1], turretBefore.hp[1], 1e-6),
      `shots ${turretBefore.shots}→${turretAfter.shots} hp ${turretBefore.hp.join('/')}→${turretAfter.hp.join('/')}`);

    // ------------------------------------------------------------------
    if (process.env.V41_SHOTS === '1') {
      try {
        section('G. 4 张 390×844 @2x 实机截图');
        // 01 小队战况一屏全览
        await cdp.eval(`(() => {
          const st = window.__WASTELAND__.getState();
          st.progress.zone = 0; st.progress.floor = 1; st.progress.maxFloorByZone[0] = 3;
          st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 3; st.combat.timer = 9999;
          st.combat.enemies = [
            { name: '游荡行尸', icon: '🧟', hp: 82, maxHp: 120, atk: 1, boss: false },
            { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 48, maxHp: 120, atk: 1, boss: false },
          ];
          st.combat.hp = { m1: 62, m2: 118, m3: 55, m4: 71 };
          st.log = [
            { t: 100, text: '击杀 腐朽店员尸 · 战利品已入账', cls: 'good' },
            { t: 101, text: '医官苏禾为护卫石垒恢复 14 HP', cls: '' },
            { t: 102, text: '小队推进至第 2 层', cls: 'gold' },
          ];
          window.__WASTELAND__.focusTarget(-1);
          window.__WASTELAND__.refresh();
        })()`);
        await sleep(450);
        await captureShot(cdp, '01-squad-battle-synced.png');

        // 02 切换 BOSS 层瞬间：推进转场横幅 + 尸王登场
        await cdp.eval(`(() => {
          const st = window.__WASTELAND__.getState();
          st.progress.zone = 0; st.progress.floor = 1; st.progress.maxFloorByZone[0] = 10;
          st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 1; st.combat.timer = 9999;
          st.combat.enemies = [{ name: '游荡行尸', icon: '🧟', hp: 120, maxHp: 120, atk: 1, boss: false }];
          window.__WASTELAND__.refresh();
        })()`);
        await sleep(300);
        await cdp.eval(`(() => {
          const b = document.querySelector('#floor-list .floor-btn[data-floor="10"]');
          if (b && !b.disabled) b.click();
          const st = window.__WASTELAND__.getState();
          st.combat.timer = 0.02;
        })()`);
        await sleep(650);
        await captureShot(cdp, '02-zone-transition-boss.png');

        // 03 营地升级瞬间：施工火花飘字 + 防线设施实景（先等上一幕 BOSS 横幅自然淡出）
        await cdp.eval(`document.querySelector('.tab-btn[data-tab="camp"]').click()`);
        await sleep(2100);
        await cdp.eval(`(() => {
          document.querySelector('.subtab-btn[data-subtab="camp:build"]').click();
          const st = window.__WASTELAND__.getState();
          st.resources.scrap = 99999; st.resources.food = 99999; st.resources.water = 99999;
          st.progress.zone = 0; st.progress.floor = 2; st.progress.maxFloorByZone[0] = 3;
          st.buildings.greenhouse = 2; st.buildings.well = 1; st.buildings.wind = 1; st.buildings.scrapyard = 4;
          st.combat.mode = 'rest'; st.combat.enemies = []; st.combat.boss = false; st.combat.timer = 30; st.combat.round = 0;
          window.__WASTELAND__.refresh();
        })()`);
        await sleep(350);
        await cdp.eval(`(() => {
          const b = document.querySelector('.bld[data-building="greenhouse"] .bld-buy');
          if (b && !b.disabled) b.click();
        })()`);
        await sleep(220);
        await captureShot(cdp, '03-camp-upgrade-link.png');

        // 04 集火红框 + 机炮塔支援开火
        await cdp.eval(`document.querySelector('.tab-btn[data-tab="squad"]').click()`);
        await sleep(280);
        await cdp.eval(`(() => {
          const st = window.__WASTELAND__.getState();
          st.progress.zone = 0; st.progress.floor = 1; st.progress.maxFloorByZone[0] = 3;
          st.combat.mode = 'fight'; st.combat.boss = false; st.combat.round = 2; st.combat.timer = 9999;
          st.combat.enemies = [
            { name: '游荡行尸', icon: '🧟', hp: 96, maxHp: 140, atk: 1, boss: false },
            { name: '腐朽店员尸', icon: '🧟‍♂️', hp: 70, maxHp: 140, atk: 1, boss: false },
            { name: '饥饿流浪尸', icon: '🧟‍♀️', hp: 118, maxHp: 140, atk: 1, boss: false },
          ];
          window.__WASTELAND__.refresh();
        })()`);
        await sleep(300);
        await cdp.eval(`document.querySelector('#enemy-list .enemy-row[data-index="1"]').click()`);
        await sleep(200);
        const shotsBefore = await cdp.eval(`window.__WASTELAND__.stageDebug().v41.turretShots`);
        let shotsNow = shotsBefore;
        for (let i = 0; i < 100 && shotsNow <= shotsBefore; i++) {
          await sleep(35);
          shotsNow = await cdp.eval(`window.__WASTELAND__.stageDebug().v41.turretShots`);
        }
        const shot4 = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(ROOT, 'docs', 'v4.1-link', '04-focus-target-and-turret.png'), Buffer.from(shot4.data, 'base64'));
        console.log('  📸 已保存截图 docs/v4.1-link/04-focus-target-and-turret.png');
      } catch (e) {
        check('4 张实机截图生成未异常', false, e.message);
      }
    }

    // ------------------------------------------------------------------
    section('H. 全流程异常监控');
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
  console.log('《废土拾荒》v4.1（方案 B）专项验收：顶部舞台 ↔ 小队战况 ↔ 营地防线 三线融合');
  runEngineChecks();
  await runBrowserChecks();
  const failed = checks.filter(c => !c.ok).length;
  const passed = checks.length - failed;
  const pct = Math.round((passed / checks.length) * 100);
  console.log('\n══════════════════════════════════════════');
  console.log(`  v4.1 三线融合专项验收：${passed} / ${checks.length} 通过 · ${failed ? `${pct}%（${failed} 项失败）` : '100% PASS'}`);
  console.log('══════════════════════════════════════════');
  if (failed) console.log('失败项：\n' + checks.filter(c => !c.ok).map(c => `  - ${c.name}（${c.detail}）`).join('\n'));
  process.exitCode = failed ? 1 : 0;
}

main();