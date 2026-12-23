#!/usr/bin/env node
// 《废土拾荒》v4.3.1 建筑与奇观消耗中文语义色胶囊 + 升级扣料联动反馈专项验收
// 运行：node tests/qa-v431-cost-clarity.mjs
//       V431_SHOTS=1 node tests/qa-v431-cost-clarity.mjs  （生成 docs/v4.3.1-cost/ 3 张 390×844 @2x 实机截图）
// 覆盖：
//   ① 营地建筑卡独立「消耗」行：每材料 .cost-chip.res-<key> = SVG 图标 + 中文名 + 数量，
//      颜色与顶部资源栏严格同色；资源不足加 .insufficient（红框红字）+「· 缺 N」；旧右上角迷你图标串已移除；
//      ×1 / ×10 / MAX 切换实时增量更新（不重建节点）
//   ② 奇观卡片复用同一套中文语义色消耗胶囊（Phase 2/3/4 解锁态 + 不足缺口语义 + 满阶「—」）
//   ③ 每座建筑 / 奇观主产出主题色：data-theme + theme-<key>，左侧图标框 / 左饰边 / 产出标签与 --res-<key> 一致
//   ④ 点击升级 / 奇观建造成功：卡片 .upgrade-flash（~0.45s）+ 独立全局层 .upgrade-float（▲ Lv.X + -N 材料，~1.1s）
//      + 顶部对应 .res-card 资源格 .cost-pulse（~0.45s），自动清理、连点不泄漏、不拦截点击
//   ⑤ 375 / 390 / 430px 零横向溢出、消耗胶囊彼此零重叠且不溢出卡片、最小字号 ≥10.5px
//   ⑥ 空闲 tick 6s+ / 切换报价 / 升级反馈期间 MutationObserver：核心容器直接 childList=0
//   ⑦ 零 JS 报错 / console error / 404，3 张 390×844 @2x 实机截图落盘

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { BUILDINGS, BUILDING_MAP } from '../js/config/buildings.js';
import { WONDERS, WONDER_MAP, wonderCost } from '../js/config/wonders.js';
import { RESOURCES } from '../js/config/resources.js';
import { createInitialState } from '../js/engine/state.js';
import { quoteBuilding, quoteWonder } from '../js/engine/economy.js';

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

const BUILDING_THEMES = {
  greenhouse: 'food', well: 'water', scrapyard: 'scrap', wind: 'power',
  partsFactory: 'parts', research: 'data', tactical: 'chips', ark: 'dust',
};
const WONDER_THEMES = { water_tower: 'water', fusion_grid: 'power', orbital_beacon: 'data' };
const SHORT_NAME = { food: '食物', water: '净水', scrap: '废料', power: '电力', parts: '零件', data: '数据', chips: '芯片', dust: '辐尘' };

// =========================================================================
// A. 纯配置 / 静态映射校验（数值公式不改，仅展示层 mainTheme 映射）
// =========================================================================
function runStaticChecks() {
  section('A. 静态：建筑 / 奇观主产出主题色映射与资源中文名');
  const bOk = BUILDINGS.every(b => b.mainTheme === BUILDING_THEMES[b.id] && RESOURCES[b.mainTheme]);
  check('8 座建筑均声明展示层 mainTheme，且与主产出资源一一对应（温室→food … 方舟→dust）',
    bOk && BUILDINGS.length === 8,
    BUILDINGS.map(b => `${b.id}=${b.mainTheme}`).join(' '));
  const wOk = WONDERS.every(w => w.mainTheme === WONDER_THEMES[w.id] && RESOURCES[w.mainTheme]);
  check('3 座奇观均声明展示层 mainTheme（水塔→water / 聚变→power / 轨道→data）',
    wOk && WONDERS.length === 3,
    WONDERS.map(w => `${w.id}=${w.mainTheme}`).join(' '));
  const namesOk = Object.keys(SHORT_NAME).every(k => RESOURCES[k] && (RESOURCES[k].short || RESOURCES[k].name) === SHORT_NAME[k]);
  check('中文材料短名与资源元数据一致（食物/净水/废料/电力/零件/数据/芯片/辐尘）', namesOk,
    Object.keys(SHORT_NAME).map(k => `${k}:${RESOURCES[k]?.short}`).join(' '));

  // 纯引擎报价不变（仅确认展示层未触碰费用逻辑，费用仍由 quoteBuilding / quoteWonder 给出）
  const s = createInitialState(1700000000000, { seed: 431 });
  s.buildings = { greenhouse: 2, well: 3, scrapyard: 4, wind: 1, partsFactory: 0, research: 0, tactical: 0, ark: 0 };
  s.resources = { food: 5000, water: 100, scrap: 100, power: 0, parts: 0, data: 0, chips: 0, dust: 0 };
  const qg = quoteBuilding(s, 'greenhouse', 'x1');
  const qs = quoteBuilding(s, 'scrapyard', 'x1');
  const qw = quoteBuilding(s, 'wind', 'x1');
  check('引擎报价保持原样：温室 Lv2 = 废料 51 / 净水 26，拆解场 Lv4 = 食物 109 / 净水 109，风能 Lv1 = 废料 432 / 净水 260',
    qg.total.scrap === 51 && qg.total.water === 26 && qs.total.food === 109 && qs.total.water === 109
    && qw.total.scrap === 432 && qw.total.water === 260,
    `gh=${JSON.stringify(qg.total)} sc=${JSON.stringify(qs.total)} wind=${JSON.stringify(qw.total)}`);
  assert.ok(BUILDING_MAP.greenhouse && WONDER_MAP.water_tower && wonderCost(WONDER_MAP.water_tower, 0).scrap === 6000);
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

const SHOT_DIR = path.join(ROOT, 'docs', 'v4.3.1-cost');
const SHOT_FILES = [
  '01-buildings-cost-chips.png',
  '02-upgrade-feedback-and-wonder.png',
  '03-wonders-cost-chips.png',
];

async function captureShot(cdp, name, { afterMoveDelay = 60 } = {}) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await cdp.eval(`(() => { const th = document.getElementById('toast-host'); if (th) th.textContent = ''; })()`);
  await sleep(afterMoveDelay);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const file = path.join(SHOT_DIR, name);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log(`  📸 已保存截图 ${path.relative(ROOT, file).replace(/\\/g, '/')}`);
  return file;
}

// 页面内工具：整体替换 state 内容（不重建 DOM 节点）；装核心容器 MutationObserver
const PAGE_HELPERS = `(() => {
  window.__v431Replace = async (src) => {
    const st = window.__WASTELAND__.getState();
    const m = await import('/js/engine/state.js');
    const fn = new Function('m', 'createInitialState', 'return (' + src + ')');
    const ns = fn(m, m.createInitialState);
    for (const k of Object.keys(st)) delete st[k];
    Object.assign(st, ns);
    window.__WASTELAND__.refresh();
    return true;
  };
  window.__v431MinFont = (rootSel) => {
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
  window.__v431Obs = { scene: 0, sceneSub: 0, buildings: 0, wonders: 0, resource: 0, panelDirect: 0 };
  window.__v431ObsInsts = [];
  window.__v431InstallObs = () => {
    for (const mo of window.__v431ObsInsts) mo.disconnect();
    window.__v431ObsInsts = [];
    for (const k of Object.keys(window.__v431Obs)) window.__v431Obs[k] = 0;
    const add = (sel, key, opts) => {
      const el = document.querySelector(sel);
      if (!el) return;
      const mo = new MutationObserver((muts) => {
        for (const m of muts) if (m.type === 'childList') window.__v431Obs[key]++;
      });
      mo.observe(el, opts);
      window.__v431ObsInsts.push(mo);
    };
    add('#scene', 'scene', { childList: true });
    add('#scene', 'sceneSub', { childList: true, subtree: true });
    add('#buildings-list', 'buildings', { childList: true });
    add('#wonders-list', 'wonders', { childList: true });
    add('#resource-bar', 'resource', { childList: true });
    add('#panel-host', 'panelDirect', { childList: true });
    return true;
  };
  window.__v431InstallObs();
  return true;
})()`;

const NORMALIZE = `(s) => {
  s.unlockedTabs = ['camp', 'squad', 'gear', 'tech', 'prestige'];
  s.meta.wondersUnlocked = true;
  s.settings.sound = false;
  s.runStats.playSec = 0;
  return s;
}`;

const STATE_BUILDERS = {
  // 4 座建筑（Phase 2），部分充足 + 多处不足缺口：拆解场 Lv4 缺净水 9、风能 Lv1 缺废料 332 / 净水 160
  buildClarity: `(() => {
    const s = createInitialState(1700000000000, { seed: 431 });
    s.buildings = { greenhouse: 2, well: 3, scrapyard: 4, wind: 1, partsFactory: 0, research: 0, tactical: 0, ark: 0 };
    s.survivors = 6; s.jobs = { farmer: 2, water: 1, scavenger: 2, technician: 1 };
    s.resources = { food: 5000, water: 100, scrap: 100, power: 0, parts: 0, data: 0, chips: 0, dust: 0 };
    (${NORMALIZE})(s);
    return s;
  })()`,
  // 全建筑（含 Phase 3 科研/整备/方舟）用于逐一校验 8 座建筑主题色
  allBuildings: `(() => {
    const s = createInitialState(1700000000000, { seed: 431 });
    s.buildings = { greenhouse: 6, well: 6, scrapyard: 4, wind: 2, partsFactory: 2, research: 1, tactical: 1, ark: 0 };
    s.survivors = 12; s.jobs = { farmer: 4, water: 3, scavenger: 3, technician: 2 };
    s.resources = { food: 20000, water: 20000, scrap: 20000, power: 5000, parts: 3000, data: 3000, chips: 500, dust: 12 };
    (${NORMALIZE})(s);
    return s;
  })()`,
  // 奇观页：Phase 4 全 3 座解锁，水塔可建造（充足），聚变 / 轨道不足标红
  wondersClarity: `(() => {
    const s = createInitialState(1700000000000, { seed: 431 });
    s.buildings = { greenhouse: 6, well: 6, scrapyard: 4, wind: 2, partsFactory: 2, research: 1, tactical: 1, ark: 1 };
    s.survivors = 14; s.jobs = { farmer: 5, water: 4, scavenger: 3, technician: 2 };
    s.resources = { food: 12000, water: 12000, scrap: 8000, power: 2000, parts: 1000, data: 500, chips: 100, dust: 10 };
    s.wonders = { water_tower: 0, fusion_grid: 0, orbital_beacon: 0 };
    (${NORMALIZE})(s);
    return s;
  })()`,
  // 截图 01：Phase 1 三座建筑（4 格资源栏单行），温室/深井充足，拆解场 Lv3 缺净水
  shotBuildings: `(() => {
    const s = createInitialState(1700000000000, { seed: 431 });
    s.buildings = { greenhouse: 2, well: 3, scrapyard: 3, wind: 0, partsFactory: 0, research: 0, tactical: 0, ark: 0 };
    s.survivors = 6; s.jobs = { farmer: 2, water: 1, scavenger: 2, technician: 1 };
    s.resources = { food: 5000, water: 80, scrap: 100, power: 0, parts: 0, data: 0, chips: 0, dust: 0 };
    (${NORMALIZE})(s);
    return s;
  })()`,
  // 截图 02：拆解场 Lv10 点击升级（卡片位于第 3 张，与顶部资源栏同屏），资源充足
  shotFeedback: `(() => {
    const s = createInitialState(1700000000000, { seed: 431 });
    s.buildings = { greenhouse: 2, well: 3, scrapyard: 10, wind: 1, partsFactory: 0, research: 0, tactical: 0, ark: 0 };
    s.survivors = 8; s.jobs = { farmer: 3, water: 2, scavenger: 2, technician: 1 };
    s.resources = { food: 5000, water: 5000, scrap: 5000, power: 100, parts: 0, data: 0, chips: 0, dust: 0 };
    (${NORMALIZE})(s);
    return s;
  })()`,
  // 升级反馈：风能电站 Lv5，资源充足（升级 Lv6 = -896 废料 -538 净水）
  upgradeFeedback: `(() => {
    const s = createInitialState(1700000000000, { seed: 431 });
    s.buildings = { greenhouse: 2, well: 3, scrapyard: 4, wind: 5, partsFactory: 0, research: 0, tactical: 0, ark: 0 };
    s.survivors = 8; s.jobs = { farmer: 3, water: 2, scavenger: 2, technician: 1 };
    s.resources = { food: 5000, water: 5000, scrap: 5000, power: 100, parts: 0, data: 0, chips: 0, dust: 0 };
    (${NORMALIZE})(s);
    return s;
  })()`,
  // 奇观购买反馈：Phase 2 水塔可建造，资源充足
  wonderFeedback: `(() => {
    const s = createInitialState(1700000000000, { seed: 431 });
    s.buildings = { greenhouse: 4, well: 4, scrapyard: 4, wind: 2, partsFactory: 2, research: 1, tactical: 1, ark: 1 };
    s.survivors = 10; s.jobs = { farmer: 4, water: 3, scavenger: 2, technician: 1 };
    s.resources = { food: 10000, water: 10000, scrap: 9000, power: 3000, parts: 3000, data: 3000, chips: 300, dust: 0 };
    s.wonders = { water_tower: 0, fusion_grid: 0, orbital_beacon: 0 };
    (${NORMALIZE})(s);
    return s;
  })()`,
};

async function runBrowserChecks() {
  const chromePath = findChrome();
  if (!chromePath) { check('找到本机 Chrome/Edge', false, '可设置 CHROME_PATH'); return; }
  const { server, port } = await startServer();
  const debugPort = 12500 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-v431-'));
  console.log(`\n静态服务: http://127.0.0.1:${port}  |  浏览器: ${chromePath}`);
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
      await cdp.eval(`window.__v431Replace(${JSON.stringify(STATE_BUILDERS[name])})`);
      await sleep(170);
    };
    const gotoTab = async (tab, sub) => {
      await cdp.eval(`(() => {
        const t = document.querySelector('.tab-btn[data-tab="${tab}"]'); if (t) t.click();
        const s = document.querySelector('.subtab-btn[data-subtab="${sub}"]'); if (s) s.click();
        document.getElementById('supply-details').open = false;
        window.scrollTo(0, 0);
      })()`);
      await sleep(160);
    };

    // ==================================================================
    section('B. 建筑卡：中文语义色「消耗」胶囊行 + 同色校验 + 不足标红与缺口 + 移除旧迷你图标');
    await setState('buildClarity');
    await gotoTab('camp', 'camp:build');
    const bldRead = await cdp.eval(`(async () => {
      const eco = await import('/js/engine/economy.js');
      const st = window.__WASTELAND__.getState();
      const cs = getComputedStyle(document.documentElement);
      const resColor = {};
      for (const k of ['food','water','scrap','power','parts','data','chips','dust']) {
        const cell = document.querySelector('#resource-bar .res-card[data-res="' + k + '"]');
        const nm = cell ? cell.querySelector('.res-name') : null;
        resColor[k] = { varVal: cs.getPropertyValue('--res-' + k).trim().toLowerCase(),
          cellColor: nm ? getComputedStyle(nm).color : '', visible: !!(cell && !cell.hidden) };
      }
      const cards = [...document.querySelectorAll('#buildings-list > .bld')].filter(r => !r.hidden);
      const out = [];
      for (const card of cards) {
        const id = card.dataset.building;
        const q = eco.quoteBuilding(st, id, st.settings.buyAmount || 'x1');
        const row = card.querySelector('.cost-row.bld-cost');
        const chips = [...card.querySelectorAll('.cost-chip')].map(ch => ({
          key: ch.dataset.res,
          cls: ch.className,
          text: ch.textContent,
          name: ch.querySelector('.cost-name')?.textContent || '',
          num: ch.querySelector('.cost-num')?.textContent || '',
          hasIco: !!ch.querySelector('svg.ico'),
          color: getComputedStyle(ch).color,
          border: getComputedStyle(ch).borderColor,
          insufficient: ch.classList.contains('insufficient'),
          rect: (() => { const r = ch.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; })(),
          nameColor: ch.querySelector('.cost-name') ? getComputedStyle(ch.querySelector('.cost-name')).color : '',
          icoColor: ch.querySelector('svg.ico') ? getComputedStyle(ch.querySelector('svg.ico')).color : '',
        }));
        const side = card.querySelector('.bld-side');
        const sideCostRes = side ? side.querySelectorAll('[data-res]').length : -1;
        const sideCostRow = side ? side.querySelectorAll('.bld-cost').length : -1;
        const rowRect = row ? (() => { const r = row.getBoundingClientRect(); return { l: r.left, r: r.right }; })() : null;
        const cardRect = (() => { const r = card.getBoundingClientRect(); return { l: r.left, r: r.right }; })();
        out.push({
          id, theme: card.dataset.theme, themeCls: card.classList.contains('theme-' + card.dataset.theme),
          prefix: row?.querySelector('.cost-prefix')?.textContent || '',
          rowChildCount: row ? row.children.length : -1,
          chips, need: q.total, have: Object.fromEntries(Object.keys(q.total).map(k => [k, st.resources[k] || 0])),
          sideCostRes, sideCostRow, rowRect, cardRect,
          iconColor: getComputedStyle(card.querySelector('.building-icon')).color,
          tagText: card.querySelector('.bld-tag')?.textContent || '',
          tagColor: card.querySelector('.bld-tag') ? getComputedStyle(card.querySelector('.bld-tag')).color : '',
          borderLeft: getComputedStyle(card).borderLeftColor,
          hasBuildingIconClass: !!card.querySelector('.building-icon'),
        });
      }
      return {
        count: cards.length, cards: out, resColor,
        totalChips: document.querySelectorAll('#buildings-list .bld-cost .cost-chip').length,
        insufficientChips: document.querySelectorAll('#buildings-list .bld-cost .cost-chip.insufficient').length,
        sufficientChips: document.querySelectorAll('#buildings-list .bld-cost .cost-chip.sufficient').length,
        oldCostRowInSide: document.querySelectorAll('.bld-side .bld-cost').length,
        oldMiniResInSide: document.querySelectorAll('.bld-side [data-res]').length,
        oldPlainIconText: [...document.querySelectorAll('.bld-side')].map(s => s.textContent).join('|'),
        ox: document.documentElement.scrollWidth - window.innerWidth,
      };
    })()`);

    check('营地建设页（Phase 2）渲染 5 座建筑卡，旧右上角拥挤的无中文迷你费用图标串已彻底移除',
      bldRead.count === 5 && bldRead.oldCostRowInSide === 0 && bldRead.oldMiniResInSide === 0
      && bldRead.cards.every(c => c.sideCostRes === 0 && c.sideCostRow === 0),
      `cards=${bldRead.count} sideRes=${bldRead.oldMiniResInSide} sideCost=${bldRead.oldCostRowInSide}`);

    const allRowsOk = bldRead.cards.every(c => c.prefix === '消耗' && c.chips.length > 0 && c.rowChildCount === c.chips.length + 1
      && c.chips.every(ch => ch.key && ch.cls.includes('cost-chip') && ch.cls.includes('res-' + ch.key)
        && ch.cls.includes('res-color-' + ch.key) && ch.hasIco && ch.name === SHORT_NAME[ch.key] && ch.num.length > 0));
    check('每座建筑均有独立「消耗」行：.cost-chip.res-<key> 含 SVG 图标 + 中文材料名 + 数量',
      allRowsOk, bldRead.cards.map(c => `${c.id}:${c.prefix}=>${c.chips.map(ch => `${ch.name} ${ch.num}`).join(' / ')}`).join(' | '));

    const gapOk = bldRead.cards.every(c => c.chips.every(ch => {
      const need = c.need[ch.key] || 0;
      const have = c.have[ch.key] || 0;
      const gap = Math.ceil(need - have);
      const expectLack = gap > 0;
      if (ch.insufficient !== expectLack) return false;
      if (expectLack) {
        if (!ch.text.includes('· 缺 ' + gap)) return false;
        if (!ch.cls.includes('insufficient') || !ch.cls.includes('lack')) return false;
      } else {
        if (ch.text.includes('缺')) return false;
        if (ch.insufficient) return false;
      }
      return true;
    }));
    check('不足胶囊加 .insufficient（红框红字）并准确显示「· 缺 N（ceil(cost-have)）」；充足胶囊无缺口后缀',
      gapOk && bldRead.insufficientChips >= 3 && bldRead.sufficientChips >= 4,
      `insufficient=${bldRead.insufficientChips} sufficient=${bldRead.sufficientChips} | ` + bldRead.cards.map(c => c.id + ':' + c.chips.map(ch => `${ch.name}${ch.insufficient ? '缺' : '足'}`).join(',')).join(' '));

    const dangerRgb = 'rgb(240, 106, 93)';
    const colorOk = bldRead.cards.every(c => c.chips.every(ch => {
      if (ch.insufficient) {
        return ch.color === dangerRgb && ch.nameColor === dangerRgb && ch.icoColor === dangerRgb
          && ch.border.includes('240, 106, 93') && ch.border !== '';
      }
      const top = bldRead.resColor[ch.key];
      return top && top.visible && ch.color === top.cellColor && ch.nameColor === top.cellColor && ch.icoColor === top.cellColor;
    }));
    check('充足胶囊文字 / 图标颜色与顶部资源栏严格同色；不足胶囊文字 / 图标 / 边框统一警示红 (#f06a5d)',
      colorOk,
      bldRead.cards.flatMap(c => c.chips.map(ch => `${ch.key}:${ch.color}${ch.insufficient ? '!' : ''}`)).slice(0, 6).join(' | '));

    const themeOk = bldRead.cards.every(c => {
      const theme = c.theme;
      const top = bldRead.resColor[theme];
      return theme === BUILDING_THEMES[c.id] && c.themeCls && c.hasBuildingIconClass && c.tagText === SHORT_NAME[theme]
        && top && c.iconColor === top.cellColor && c.tagColor === top.cellColor && c.borderLeft === top.cellColor;
    });
    check('建筑主产出主题色：data-theme/.theme-<key>、左侧图标框、左饰边、产出标签均与顶部对应资源同色',
      themeOk, bldRead.cards.map(c => `${c.id}:${c.theme}/${c.iconColor}`).join(' | '));

    check('390px 建筑消耗胶囊零横向溢出（文档与卡片均无溢出）', bldRead.ox <= 1, `ox=${bldRead.ox}`);

    // ×1 / ×10 / MAX 实时增量更新（不重建节点）
    const modeSwitch = await cdp.eval(`(() => {
      window.__v431InstallObs();
      const wind = document.querySelector('.bld[data-building="wind"]');
      const chipsBefore = [...wind.querySelectorAll('.cost-chip')];
      const rowBefore = wind.querySelector('.cost-row');
      const read = () => ({
        scrap: wind.querySelector('.cost-chip[data-res="scrap"] .cost-num')?.textContent || '',
        water: wind.querySelector('.cost-chip[data-res="water"] .cost-num')?.textContent || '',
        scrapLack: wind.querySelector('.cost-chip[data-res="scrap"]')?.classList.contains('insufficient'),
        waterLack: wind.querySelector('.cost-chip[data-res="water"]')?.classList.contains('insufficient'),
        children: document.getElementById('buildings-list').children.length,
        obs: { ...window.__v431Obs },
      });
      const x1 = read();
      document.querySelector('#buy-switch button[data-buy="x10"]').click();
      const x10 = read();
      document.querySelector('#buy-switch button[data-buy="max"]').click();
      const max = read();
      document.querySelector('#buy-switch button[data-buy="x1"]').click();
      const back = read();
      const chipsAfter = [...wind.querySelectorAll('.cost-chip')];
      return {
        x1, x10, max, back,
        sameNodes: chipsBefore.length === chipsAfter.length && chipsBefore.every((el, i) => el === chipsAfter[i]) && rowBefore === wind.querySelector('.cost-row'),
        children: document.getElementById('buildings-list').children.length,
      };
    })()`);
    const parseNum = (s) => { const m = /([\d.]+)\s*(k|M|B)?/.exec(s || ''); if (!m) return NaN; const mul = { k: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1; return Number(m[1]) * mul; };
    check('×1 / ×10 / MAX 切换：风能消耗行实时更新（数量放大 / MAX 买不起回落），胶囊节点不重建且核心容器 childList=0',
      parseNum(modeSwitch.x10.scrap) > parseNum(modeSwitch.x1.scrap)
      && parseNum(modeSwitch.x10.water) > parseNum(modeSwitch.x1.water)
      && modeSwitch.x10.scrapLack === true && modeSwitch.x10.waterLack === true
      && modeSwitch.back.scrap === modeSwitch.x1.scrap && modeSwitch.back.water === modeSwitch.x1.water
      && modeSwitch.sameNodes
      && Object.values(modeSwitch.x10.obs).every(v => v === 0)
      && modeSwitch.children === 8,
      `x1=${modeSwitch.x1.scrap}/${modeSwitch.x1.water} x10=${modeSwitch.x10.scrap}/${modeSwitch.x10.water} max=${modeSwitch.max.scrap}/${modeSwitch.max.water} back=${modeSwitch.back.scrap}/${modeSwitch.back.water} sameNodes=${modeSwitch.sameNodes} children=${modeSwitch.children} obs=${JSON.stringify(modeSwitch.x10.obs)}/${JSON.stringify(modeSwitch.back.obs)} lack=${modeSwitch.x10.scrapLack}/${modeSwitch.x10.waterLack}`);

    // 8 座建筑全部主题色逐一校验
    await setState('allBuildings');
    await gotoTab('camp', 'camp:build');
    const allThemes = await cdp.eval(`(async () => {
      const cs = getComputedStyle(document.documentElement);
      const cards = [...document.querySelectorAll('#buildings-list > .bld')].filter(r => !r.hidden);
      const visibleRes = {};
      for (const k of ['food','water','scrap','power','parts','data','chips','dust']) {
        const cell = document.querySelector('#resource-bar .res-card[data-res="' + k + '"]');
        const nm = cell ? cell.querySelector('.res-name') : null;
        visibleRes[k] = { visible: !!(cell && !cell.hidden) && !!nm, color: nm ? getComputedStyle(nm).color : '', varVal: cs.getPropertyValue('--res-' + k).trim() };
      }
      const list = cards.map(card => ({
        id: card.dataset.building, theme: card.dataset.theme,
        hasThemeCls: card.classList.contains('theme-' + card.dataset.theme),
        iconColor: getComputedStyle(card.querySelector('.building-icon')).color,
        tagColor: card.querySelector('.bld-tag') ? getComputedStyle(card.querySelector('.bld-tag')).color : '',
        tagText: card.querySelector('.bld-tag')?.textContent || '',
        borderLeft: getComputedStyle(card).borderLeftColor,
        iconSvgColor: card.querySelector('.building-icon svg.ico') ? getComputedStyle(card.querySelector('.building-icon svg.ico')).color : '',
      }));
      return { list, visibleRes, ox: document.documentElement.scrollWidth - window.innerWidth };
    })()`);
    const allThemesOk = allThemes.list.length === 8 && allThemes.list.every(c => {
      const r = allThemes.visibleRes[c.theme];
      return c.theme === BUILDING_THEMES[c.id] && c.hasThemeCls && c.tagText === SHORT_NAME[c.theme]
        && r && r.visible && c.iconColor === r.color && c.tagColor === r.color && c.borderLeft === r.color;
    });
    check('全 8 座建筑（含科研 data / 整备 chips / 方舟 dust）主题色与顶部资源栏同色，含产出标签',
      allThemesOk && allThemes.ox <= 1,
      allThemes.list.map(c => `${c.id}:${c.theme}=${c.iconColor}`).join(' | '));

    // ==================================================================
    section('C. 奇观卡：同套中文语义色消耗胶囊 + 主题色 + 不足缺口 + 满阶态');
    await setState('wondersClarity');
    await gotoTab('camp', 'camp:wonders');
    const wonderRead = await cdp.eval(`(async () => {
      const eco = await import('/js/engine/economy.js');
      const st = window.__WASTELAND__.getState();
      const cards = [...document.querySelectorAll('#wonders-list > .wonder-card')];
      const out = [];
      for (const card of cards) {
        const id = card.dataset.wonder;
        const q = eco.quoteWonder(st, id);
        const row = card.querySelector('.cost-row.wonder-cost');
        const side = card.querySelector('.wonder-foot');
        const chips = [...card.querySelectorAll('.cost-chip')].map(ch => ({
          key: ch.dataset.res, cls: ch.className, text: ch.textContent,
          name: ch.querySelector('.cost-name')?.textContent || '',
          num: ch.querySelector('.cost-num')?.textContent || '',
          hasIco: !!ch.querySelector('svg.ico'),
          color: getComputedStyle(ch).color,
          border: getComputedStyle(ch).borderColor,
          icoColor: ch.querySelector('svg.ico') ? getComputedStyle(ch.querySelector('svg.ico')).color : '',
          insufficient: ch.classList.contains('insufficient'),
          rect: (() => { const r = ch.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; })(),
        }));
        const cardRect = (() => { const r = card.getBoundingClientRect(); return { l: r.left, r: r.right }; })();
        out.push({
          id, theme: card.dataset.theme, hasThemeCls: card.classList.contains('theme-' + card.dataset.theme),
          prefix: row?.querySelector('.cost-prefix')?.textContent || '',
          rowInFoot: !!(side && side.querySelector('.cost-row.wonder-cost')),
          chips, cost: q.cost, maxed: q.maxed, available: q.available,
          btn: card.querySelector('.wonder-buy')?.textContent || '',
          iconColor: getComputedStyle(card.querySelector('.wonder-ico')).color,
          tagColor: card.querySelector('.wonder-tag') ? getComputedStyle(card.querySelector('.wonder-tag')).color : '',
          tagText: card.querySelector('.wonder-tag')?.textContent || '',
          borderLeft: getComputedStyle(card).borderLeftColor,
          cardRect,
        });
      }
      const cs = getComputedStyle(document.documentElement);
      const resColor = {};
      for (const k of ['food','water','scrap','power','parts','data','chips','dust']) {
        const cell = document.querySelector('#resource-bar .res-card[data-res="' + k + '"]');
        const nm = cell ? cell.querySelector('.res-name') : null;
        resColor[k] = { visible: !!(cell && !cell.hidden) && !!nm, color: nm ? getComputedStyle(nm).color : '', varVal: cs.getPropertyValue('--res-' + k).trim().toLowerCase() };
      }
      return { count: cards.length, cards: out, resColor, ox: document.documentElement.scrollWidth - window.innerWidth };
    })()`);
    const wonderGapOk = wonderRead.cards.every(c => c.chips.length > 0 && c.chips.every(ch => {
      const need = c.maxed ? 0 : (c.cost[ch.key] || 0);
      const have = 0; // 下面仅用 insufficient 与文本组合校验：need 来自 price，have 通过缺口文本存在性校验
      if (c.maxed) return ch.num === '—' && !ch.insufficient;
      return ch.text.includes(ch.num.split(' · ')[0]) && (ch.insufficient ? ch.text.includes('· 缺 ') : !ch.text.includes('缺'));
    }));
    check('奇观页 3 张卡片均复用「消耗」行 + .cost-chip.res-<key> 中文材料名/数量/图标，充足与不足红标缺口清楚可辨',
      wonderRead.count === 3 && wonderRead.cards.every(c => c.prefix === '消耗' && c.chips.length > 0
        && c.rowInFoot && c.chips.every(ch => ch.hasIco && ch.name === SHORT_NAME[ch.key] && ch.cls.includes('res-' + ch.key)))
      && wonderGapOk
      && wonderRead.cards.some(c => c.chips.some(ch => ch.insufficient))
      && wonderRead.cards.some(c => c.chips.some(ch => !ch.insufficient)),
      wonderRead.cards.map(c => `${c.id}[${c.chips.map(ch => `${ch.name}${ch.num}${ch.insufficient ? '(缺)' : ''}`).join(' ')}]`).join(' | '));

    // 用真实缺口数值核对水塔充足、聚变与轨道缺口准确
    const expectedGaps = await cdp.eval(`(async () => {
      const eco = await import('/js/engine/economy.js');
      const st = window.__WASTELAND__.getState();
      const out = [];
      for (const card of document.querySelectorAll('#wonders-list > .wonder-card')) {
        const id = card.dataset.wonder;
        const q = eco.quoteWonder(st, id);
        for (const ch of card.querySelectorAll('.cost-chip')) {
          const k = ch.dataset.res;
          const need = q.cost[k] || 0;
          const have = st.resources[k] || 0;
          const gap = Math.ceil(need - have);
          out.push({ id, k, need, have, gap, text: ch.querySelector('.cost-num')?.textContent || '', insuff: ch.classList.contains('insufficient') });
        }
      }
      return out;
    })()`);
    const fmtPlain = (n) => {
      n = Number(n) || 0;
      if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
      if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
      if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
      return String(Math.ceil(n));
    };
    const gapsExact = expectedGaps.every(g => g.gap > 0
      ? g.insuff && g.text.includes('· 缺 ' + fmtPlain(g.gap))
      : !g.insuff && !g.text.includes('缺'));
    check('奇观不足胶囊缺口 N=ceil(cost-have) 数值准确（水塔全充足可建；聚变/轨道按缺料标红）',
      gapsExact
      && expectedGaps.some(g => g.id === 'water_tower' && !g.insuff)
      && expectedGaps.some(g => g.id === 'fusion_grid' && g.insuff)
      && expectedGaps.some(g => g.id === 'orbital_beacon' && g.insuff),
      expectedGaps.filter(g => g.insuff).slice(0, 5).map(g => `${g.id}.${g.k}:缺${g.gap}`).join(' '));

    const wonderColorOk = wonderRead.cards.every(c => c.chips.every(ch => {
      if (ch.insufficient) return ch.color === dangerRgb && ch.icoColor === dangerRgb && ch.border.includes('240, 106, 93');
      const top = wonderRead.resColor[ch.key];
      return top && top.visible && ch.color === top.color && ch.icoColor === top.color;
    }));
    const wonderThemeOk = wonderRead.cards.every(c => {
      const top = wonderRead.resColor[c.theme];
      return c.theme === WONDER_THEMES[c.id] && c.hasThemeCls && c.tagText === SHORT_NAME[c.theme]
        && top && c.iconColor === top.color && c.tagColor === top.color && c.borderLeft === top.color;
    });
    const wonderColorWhy = `ox=${wonderRead.ox} colorOk=${wonderColorOk} themeOk=${wonderThemeOk} | ` + wonderRead.cards.map(c => {
      const badChips = c.chips.filter(ch => {
        if (ch.insufficient) return !(ch.color === dangerRgb && ch.icoColor === dangerRgb && ch.border.includes('240, 106, 93'));
        const top = wonderRead.resColor[ch.key];
        return !(top && top.visible && ch.color === top.color && ch.icoColor === top.color);
      }).map(ch => `${ch.key}:${ch.color}/${ch.icoColor}${ch.insufficient ? '!' : ''}b=${ch.border}`);
      const top = wonderRead.resColor[c.theme];
      return `${c.id}:${c.theme} themeOk=${c.theme === WONDER_THEMES[c.id] && c.hasThemeCls && c.tagText === SHORT_NAME[c.theme]} icon=${c.iconColor}/${top?.color} tag=${c.tagColor}/${top?.cellColor || top?.color} border=${c.borderLeft}/${top?.color} bad=${badChips.join(',') || '-'}`;
    }).join(' | ');
    check('奇观胶囊语义色与顶部资源栏同色；不足红字红框；奇观主题色（图标框/左饰边/标签）与对应资源同色',
      wonderColorOk && wonderThemeOk && wonderRead.ox <= 1,
      wonderColorWhy);

    // 满阶奇观：消耗显示 — 且不再标红
    const maxedWonder = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.wonders.water_tower = 5;
      window.__WASTELAND__.refresh();
      const card = document.querySelector('.wonder-card[data-wonder="water_tower"]');
      return {
        btn: card.querySelector('.wonder-buy')?.textContent || '',
        disabled: card.querySelector('.wonder-buy')?.disabled,
        chips: [...card.querySelectorAll('.cost-chip')].map(ch => ({ text: ch.querySelector('.cost-num')?.textContent || '', insuff: ch.classList.contains('insufficient') })),
      };
    })()`);
    check('奇观满 5 阶：消耗胶囊显示「—」且不标红，按钮「已满阶」禁用',
      maxedWonder.btn === '已满阶' && maxedWonder.disabled && maxedWonder.chips.length === 2
      && maxedWonder.chips.every(c => c.text === '—' && !c.insuff),
      JSON.stringify(maxedWonder));

    // ==================================================================
    section('D. 升级 / 奇观建造成功反馈：卡片高光 + 飘字扣料 + 顶部资源脉冲（自动清理 / 连点不泄漏）');
    await setState('upgradeFeedback');
    await gotoTab('camp', 'camp:build');
    // 滚动让顶部资源栏与第 4 张风能电站卡同屏可见
    await cdp.eval(`(() => {
      const g = document.getElementById('goal-bar');
      const y = g ? g.getBoundingClientRect().top + window.scrollY - 8 : 0;
      window.scrollTo(0, Math.max(0, y));
    })()`);
    await sleep(180);
    const upgradeSnap = await cdp.eval(`(async () => {
      const eco = await import('/js/engine/economy.js');
      const st = window.__WASTELAND__.getState();
      const q = eco.quoteBuilding(st, 'wind', 'x1');
      const card = document.querySelector('.bld[data-building="wind"]');
      const btn = card.querySelector('.bld-buy');
      const before = { lv: st.buildings.wind, scrap: st.resources.scrap, water: st.resources.water };
      btn.click();
      const floats = [...document.querySelectorAll('#upgrade-fx-layer .upgrade-float')];
      const fl = floats.find(f => f.dataset.id === 'wind');
      const fr = fl ? fl.getBoundingClientRect() : null;
      const scrapCell = document.querySelector('#resource-bar .res-card[data-res="scrap"]');
      const waterCell = document.querySelector('#resource-bar .res-card[data-res="water"]');
      const foodCell = document.querySelector('#resource-bar .res-card[data-res="food"]');
      const powerCell = document.querySelector('#resource-bar .res-card[data-res="power"]');
      return {
        q: q.total,
        before,
        after: { lv: st.buildings.wind, scrap: st.resources.scrap, water: st.resources.water },
        cardFlash: card.classList.contains('upgrade-flash'),
        cardFlashAnim: getComputedStyle(card).animationName,
        floatCount: floats.length,
        floatInList: !!document.querySelector('#buildings-list .upgrade-float'),
        floatText: fl ? fl.textContent : '',
        floatLevel: fl?.querySelector('.uf-level')?.textContent || '',
        floatCost: fl?.querySelector('.uf-cost')?.textContent || '',
        floatPointer: fl ? getComputedStyle(fl).pointerEvents : '',
        layerPointer: getComputedStyle(document.getElementById('upgrade-fx-layer')).pointerEvents,
        floatRect: fr ? { l: fr.left, r: fr.right, t: fr.top, b: fr.bottom } : null,
        vw: innerWidth, vh: innerHeight,
        pulsingScrap: scrapCell?.classList.contains('cost-pulse'),
        pulsingWater: waterCell?.classList.contains('cost-pulse'),
        pulsingFood: foodCell?.classList.contains('cost-pulse'),
        pulsingPower: powerCell?.classList.contains('cost-pulse'),
        pulseAnim: scrapCell ? getComputedStyle(scrapCell).animationName : '',
        pulseColor: scrapCell ? getComputedStyle(scrapCell).borderColor : '',
        scrapColorVar: getComputedStyle(scrapCell).getPropertyValue('--res-color').trim() || getComputedStyle(scrapCell).getPropertyValue('--res-scrap').trim(),
        ox: document.documentElement.scrollWidth - window.innerWidth,
        obs: { ...window.__v431Obs },
      };
    })()`);
    const costExpect = `-${upgradeSnap.q.scrap} 废料 -${upgradeSnap.q.water} 净水`;
    check('点击升级成功瞬间：卡片挂 .upgrade-flash，独立全局层浮出 pointer-events:none 飘字「▲ Lv.6」+ 扣料明细',
      upgradeSnap.after.lv === 6 && upgradeSnap.cardFlash && upgradeSnap.cardFlashAnim === 'upgradeCardFlash'
      && upgradeSnap.floatCount >= 1 && upgradeSnap.floatLevel === '▲ Lv.6'
      && upgradeSnap.floatCost === costExpect
      && upgradeSnap.floatText.includes('▲ Lv.6') && upgradeSnap.floatText.includes(`-${upgradeSnap.q.scrap} 废料`)
      && upgradeSnap.floatPointer === 'none' && upgradeSnap.layerPointer === 'none'
      && !upgradeSnap.floatInList
      && upgradeSnap.floatRect && upgradeSnap.floatRect.l >= 0 && upgradeSnap.floatRect.r <= upgradeSnap.vw + 1
      && upgradeSnap.floatRect.t >= 0 && upgradeSnap.ox <= 1,
      `lv=${upgradeSnap.after.lv} float="${upgradeSnap.floatText}" rect=${JSON.stringify(upgradeSnap.floatRect)}`);

    check('顶部资源栏：本次消耗的废料 / 净水资源格同时挂 .cost-pulse（约 0.45s），未消耗资源格不脉冲',
      upgradeSnap.pulsingScrap === true && upgradeSnap.pulsingWater === true
      && upgradeSnap.pulsingFood === false && upgradeSnap.pulsingPower === false
      && upgradeSnap.pulseAnim === 'resCostPulse'
      && upgradeSnap.obs.buildings === 0 && upgradeSnap.obs.resource === 0 && upgradeSnap.obs.wonders === 0,
      `pulse=${upgradeSnap.pulsingScrap}/${upgradeSnap.pulsingWater} anim=${upgradeSnap.pulseAnim} obs=${JSON.stringify(upgradeSnap.obs)}`);

    // 450ms 后高光/脉冲自动清除，1100ms 后飘字自动清理
    await sleep(520);
    const after450 = await cdp.eval(`(() => ({
      flash: document.querySelector('.bld[data-building="wind"]').classList.contains('upgrade-flash'),
      scrapPulse: document.querySelector('#resource-bar .res-card[data-res="scrap"]').classList.contains('cost-pulse'),
      waterPulse: document.querySelector('#resource-bar .res-card[data-res="water"]').classList.contains('cost-pulse'),
      floatStill: document.querySelectorAll('#upgrade-fx-layer .upgrade-float[data-id="wind"]').length,
    }))()`);
    check('约 0.45s 后卡片高光与顶部资源脉冲自动移除；飘字层在 1.1s 生命周期内仍短暂停留',
      !after450.flash && !after450.scrapPulse && !after450.waterPulse && after450.floatStill === 1,
      JSON.stringify(after450));
    await sleep(720);
    const afterFloat = await cdp.eval(`(() => ({
      floats: document.querySelectorAll('#upgrade-fx-layer .upgrade-float').length,
      layerChildren: document.getElementById('upgrade-fx-layer').childElementCount,
      obs: { ...window.__v431Obs },
    }))()`);
    check('约 1.1s 后飘字自动清理，全局反馈层不留残留节点，且核心容器 childList 始终为 0',
      afterFloat.floats === 0 && afterFloat.layerChildren === 0
      && Object.values(afterFloat.obs).every(v => v === 0),
      JSON.stringify(afterFloat));

    // 连点重置计时不泄漏（给足资源连升两级）
    const rapid = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.resources.scrap = 99999; st.resources.water = 99999;
      window.__WASTELAND__.refresh();
      const card = document.querySelector('.bld[data-building="wind"]');
      const btn = card.querySelector('.bld-buy');
      btn.click();
      const lv1 = st.buildings.wind;
      btn.click();
      const lv2 = st.buildings.wind;
      const floats = document.querySelectorAll('#upgrade-fx-layer .upgrade-float[data-id="wind"]').length;
      const text = document.querySelector('#upgrade-fx-layer .upgrade-float[data-id="wind"] .uf-level')?.textContent || '';
      return { lv1, lv2, floats, text, flash: card.classList.contains('upgrade-flash') };
    })()`);
    await sleep(520);
    const rapidMid = await cdp.eval(`(() => ({
      flash: document.querySelector('.bld[data-building="wind"]').classList.contains('upgrade-flash'),
      floats: document.querySelectorAll('#upgrade-fx-layer .upgrade-float[data-id="wind"]').length,
    }))()`);
    await sleep(720);
    const rapidEnd = await cdp.eval(`(() => ({ floats: document.querySelectorAll('#upgrade-fx-layer .upgrade-float').length }))()`);
    check('快速连点两次升级：飘字/高光重置计时且同卡仅 1 条不泄漏，最终清空并显示最新等级',
      rapid.lv1 === 7 && rapid.lv2 === 8 && rapid.floats === 1 && rapid.text === '▲ Lv.8' && rapid.flash
      && !rapidMid.flash && rapidMid.floats === 1 && rapidEnd.floats === 0,
      JSON.stringify({ rapid, rapidMid, rapidEnd }));

    // 奇观建造成功反馈
    await setState('wonderFeedback');
    await gotoTab('camp', 'camp:wonders');
    const wonderFb = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const card = document.querySelector('.wonder-card[data-wonder="water_tower"]');
      card.querySelector('.wonder-buy').click();
      const fl = document.querySelector('#upgrade-fx-layer .upgrade-float[data-id="water_tower"]');
      return {
        lv: st.wonders.water_tower,
        flash: card.classList.contains('upgrade-flash'),
        floatText: fl ? fl.textContent : '',
        level: fl?.querySelector('.uf-level')?.textContent || '',
        cost: fl?.querySelector('.uf-cost')?.textContent || '',
        scrapPulse: document.querySelector('#resource-bar .res-card[data-res="scrap"]').classList.contains('cost-pulse'),
        partsPulse: document.querySelector('#resource-bar .res-card[data-res="parts"]').classList.contains('cost-pulse'),
        dataPulse: document.querySelector('#resource-bar .res-card[data-res="data"]').classList.contains('cost-pulse'),
        floatInList: !!document.querySelector('#wonders-list .upgrade-float'),
        obs: { ...window.__v431Obs },
      };
    })()`);
    check('奇观建造成功同类反馈：卡片高光 + 飘字「▲ 1/5 阶 / -6000 废料 -450 零件」+ 顶部废料/零件双资源脉冲',
      wonderFb.lv === 1 && wonderFb.flash && wonderFb.level === '▲ 1/5 阶'
      && wonderFb.cost === '-6000 废料 -450 零件' && wonderFb.scrapPulse && wonderFb.partsPulse && !wonderFb.dataPulse
      && !wonderFb.floatInList && wonderFb.obs.wonders === 0 && wonderFb.obs.resource === 0,
      JSON.stringify(wonderFb));
    await sleep(1300);

    // ==================================================================
    section('E. 375 / 390 / 430px 零溢出、零重叠与最小字号 ≥10.5px（建筑 + 奇观）');
    const measureLayout = async (kind) => {
      const sizes = [];
      for (const [w, h] of [[375, 812], [390, 844], [430, 932]]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
        await sleep(180);
        const m = await cdp.eval(`(() => {
          const isBld = ${JSON.stringify(kind)} === 'build';
          const cards = [...document.querySelectorAll(isBld ? '#buildings-list > .bld' : '#wonders-list > .wonder-card')].filter(c => c.getClientRects().length > 0);
          const eps = 0.8;
          let overlap = 0, outside = 0, minFont = Infinity, chips = 0, rows = 0;
          for (const card of cards) {
            const cr = card.getBoundingClientRect();
            const row = card.querySelector('.cost-row');
            const rr = row.getBoundingClientRect();
            if (rr.left < cr.left - eps || rr.right > cr.right + eps) outside++;
            const list = [...row.querySelectorAll('.cost-chip')];
            chips += list.length; rows++;
            for (const ch of list) {
              const r = ch.getBoundingClientRect();
              if (r.left < cr.left - eps || r.right > cr.right + eps || r.top < cr.top - eps || r.bottom > cr.bottom + eps) outside++;
              const fs = parseFloat(getComputedStyle(ch).fontSize || '0');
              const pfs = parseFloat(getComputedStyle(row.querySelector('.cost-prefix')).fontSize || '0');
              minFont = Math.min(minFont, fs, pfs);
            }
            for (let i = 0; i < list.length; i++) {
              for (let j = i + 1; j < list.length; j++) {
                const a = list[i].getBoundingClientRect(), b = list[j].getBoundingClientRect();
                const vOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                const hOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                if (vOverlap > eps && hOverlap > eps) overlap++;
              }
            }
          }
          return {
            ox: document.documentElement.scrollWidth - window.innerWidth,
            cards: cards.length, rows, chips, overlap, outside, minFont,
            chipFont: minFont,
          };
        })()`);
        sizes.push({ w, ...m });
      }
      return sizes;
    };
    await setState('buildClarity');
    await gotoTab('camp', 'camp:build');
    const bldSizes = await measureLayout('build');
    check('建筑页 375 / 390 / 430px：零横向溢出、消耗行与胶囊不溢出卡片、胶囊彼此零重叠、字号 ≥10.5px',
      bldSizes.every(s => s.ox <= 1 && s.cards === 5 && s.overlap === 0 && s.outside === 0 && s.chips >= 10 && s.minFont >= 10.5),
      bldSizes.map(s => `${s.w}:ox=${s.ox}/cards=${s.cards}/chips=${s.chips}/overlap=${s.overlap}/out=${s.outside}/font=${s.minFont}`).join(' | '));

    await setState('wondersClarity');
    await gotoTab('camp', 'camp:wonders');
    const wonderSizes = await measureLayout('wonder');
    check('奇观页 375 / 390 / 430px：零横向溢出、消耗胶囊换行零重叠零溢出、字号 ≥10.5px',
      wonderSizes.every(s => s.ox <= 1 && s.cards === 3 && s.overlap === 0 && s.outside === 0 && s.chips >= 6 && s.minFont >= 10.5),
      wonderSizes.map(s => `${s.w}:ox=${s.ox}/cards=${s.cards}/chips=${s.chips}/overlap=${s.overlap}/out=${s.outside}/font=${s.minFont}`).join(' | '));

    // ==================================================================
    section('F. 实机截图 390×844 @2x（鼠标归位 0,0，无 toast / 遮罩 / 横向溢出）');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(200);

    // 01：营地建设页（顶部资源栏 + 3 座建筑；充足 + 不足缺口红标 + 同色主题）
      await setState('shotBuildings');
      await gotoTab('camp', 'camp:build');
      await cdp.eval(`(() => {
        const rb = document.getElementById('resource-bar');
        const y = rb.getBoundingClientRect().top + window.scrollY - 8;
        window.scrollTo(0, Math.max(0, y));
      })()`);
      await sleep(220);
      const layout01 = await cdp.eval(`(() => {
        const rb = document.getElementById('resource-bar').getBoundingClientRect();
        const cards = [...document.querySelectorAll('#buildings-list > .bld')].filter(r => !r.hidden).map(c => {
          const r = c.getBoundingClientRect(); return { id: c.dataset.building, top: r.top, bottom: r.bottom };
        });
        const tab = document.getElementById('tabbar').getBoundingClientRect();
        return { rbTop: rb.top, rbBottom: rb.bottom, cards, tabTop: tab.top, vh: innerHeight, ox: document.documentElement.scrollWidth - innerWidth };
      })()`);
      check('截图 01 取景：顶部资源栏 + 3 座建筑同屏可见（未被底部 Tab 遮挡、零横向溢出）',
        layout01.rbTop >= 0 && layout01.rbBottom <= 844 && layout01.cards.length === 3
        && layout01.cards[0].top >= layout01.rbTop && layout01.cards[2].bottom <= layout01.tabTop + 1 && layout01.ox <= 1,
        `res=${Math.round(layout01.rbTop)}..${Math.round(layout01.rbBottom)} cards=${layout01.cards.map(c => `${c.id}:${Math.round(c.top)}..${Math.round(c.bottom)}`).join(',')} tabTop=${Math.round(layout01.tabTop)}`);
      if (process.env.V431_SHOTS === '1') await captureShot(cdp, '01-buildings-cost-chips.png');

      // 02：升级瞬间（拆解场 Lv10→11）：暖金高光 + 飘字 + 顶部食物/净水脉冲
      await setState('shotFeedback');
      await gotoTab('camp', 'camp:build');
      await cdp.eval(`(() => {
        const rb = document.getElementById('resource-bar');
        const y = rb.getBoundingClientRect().top + window.scrollY - 8;
        window.scrollTo(0, Math.max(0, y));
      })()`);
      await sleep(220);
      const layout02 = await cdp.eval(`(() => {
        const rb = document.getElementById('resource-bar').getBoundingClientRect();
        const card = document.querySelector('.bld[data-building="scrapyard"]').getBoundingClientRect();
        const tab = document.getElementById('tabbar').getBoundingClientRect();
        return { rbTop: rb.top, rbBottom: rb.bottom, cardTop: card.top, cardBottom: card.bottom, tabTop: tab.top, vh: innerHeight, ox: document.documentElement.scrollWidth - innerWidth };
      })()`);
      check('截图 02 取景：顶部资源栏与拆解场卡同屏可见且未被底部 Tab 遮挡',
        layout02.rbTop >= 0 && layout02.rbBottom <= 844 && layout02.cardTop >= 0 && layout02.cardBottom <= layout02.tabTop + 1 && layout02.ox <= 1,
        `res=${Math.round(layout02.rbTop)}..${Math.round(layout02.rbBottom)} card=${Math.round(layout02.cardTop)}..${Math.round(layout02.cardBottom)} tabTop=${Math.round(layout02.tabTop)}`);
      // 点击后 180ms 抓拍：卡片高光 / 资源脉冲（450ms）与飘字（1100ms）均清晰存续
      await cdp.eval(`document.querySelector('.bld[data-building="scrapyard"] .bld-buy').click()`);
      await sleep(180);
      const snap02 = await cdp.eval(`(() => ({
        flash: document.querySelector('.bld[data-building="scrapyard"]').classList.contains('upgrade-flash'),
        float: !!document.querySelector('#upgrade-fx-layer .upgrade-float[data-id="scrapyard"]'),
        foodPulse: document.querySelector('#resource-bar .res-card[data-res="food"]').classList.contains('cost-pulse'),
        waterPulse: document.querySelector('#resource-bar .res-card[data-res="water"]').classList.contains('cost-pulse'),
        toastCount: document.querySelectorAll('#toast-host .toast').length,
        modalOpen: !!document.querySelector('dialog[open]'),
      }))()`);
      check('截图 02 抓拍时机：卡片高光 / 扣料飘字 / 顶部双资源脉冲同时存续（随后由 captureShot 清 toast）',
        snap02.flash && snap02.float && snap02.foodPulse && snap02.waterPulse && snap02.toastCount >= 0 && !snap02.modalOpen,
        JSON.stringify(snap02));
      if (process.env.V431_SHOTS === '1') await captureShot(cdp, '02-upgrade-feedback-and-wonder.png', { afterMoveDelay: 20 });
      // 等 1.1s 飘字/高光生命周期结束，避免带入下一张取景
      await sleep(1100);

      // 03：奇观页（同套中文语义色消耗胶囊 + 主题色 + 缺口红标）
      await setState('wondersClarity');
      await gotoTab('camp', 'camp:wonders');
      await cdp.eval(`(() => {
        const list = document.getElementById('wonders-list');
        const y = list.getBoundingClientRect().top + window.scrollY - 62;
        window.scrollTo(0, Math.max(0, y));
      })()`);
      await sleep(240);
      const layout03 = await cdp.eval(`(() => {
        const cards = [...document.querySelectorAll('#wonders-list > .wonder-card')].map(c => {
          const r = c.getBoundingClientRect(); return { id: c.dataset.wonder, top: r.top, bottom: r.bottom };
        });
        const tab = document.getElementById('tabbar').getBoundingClientRect();
        return { cards, tabTop: tab.top, ox: document.documentElement.scrollWidth - innerWidth };
      })()`);
      check('截图 03 取景：奇观页 3 张卡片（消耗胶囊充足 / 缺口红标）清晰入画且未被底部 Tab 遮挡',
        layout03.cards.length === 3 && layout03.cards[0].top >= 0
        && layout03.cards[2].bottom <= layout03.tabTop + 1 && layout03.ox <= 1,
        `cards=${layout03.cards.map(c => `${c.id}:${Math.round(c.top)}..${Math.round(c.bottom)}`).join(',')} tabTop=${Math.round(layout03.tabTop)}`);
      if (process.env.V431_SHOTS === '1') await captureShot(cdp, '03-wonders-cost-chips.png');

    // ==================================================================
    section('G. 空闲 tick 6s+ / 切换报价 / 升级反馈：核心容器 childList 零重建 + 零报错');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await setState('buildClarity');
    await gotoTab('camp', 'camp:build');
    const beforeIdle = await cdp.eval(`(() => {
      window.__v431InstallObs();
      return {
        scene: document.getElementById('scene').children.length,
        buildings: document.getElementById('buildings-list').children.length,
        wonders: document.getElementById('wonders-list').children.length,
        resource: document.getElementById('resource-bar').children.length,
      };
    })()`);
    // 切报价 + 升级一次（模拟真实操作）后空闲 6.2s
    await cdp.eval(`(() => {
      document.querySelector('#buy-switch button[data-buy="x10"]').click();
      document.querySelector('#buy-switch button[data-buy="x1"]').click();
    })()`);
    await sleep(200);
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.resources.food = 99999; st.resources.water = 99999; st.resources.scrap = 99999;
      window.__WASTELAND__.refresh();
      document.querySelector('.bld[data-building="greenhouse"] .bld-buy').click();
    })()`);
    await sleep(1600); // 等反馈漂浮节点清理完毕，再开始纯空闲窗口
    await cdp.eval(`(() => { window.__v431InstallObs(); })()`);
    await sleep(6200);
    const idle = await cdp.eval(`(() => ({
      obs: { ...window.__v431Obs },
      after: {
        scene: document.getElementById('scene').children.length,
        buildings: document.getElementById('buildings-list').children.length,
        wonders: document.getElementById('wonders-list').children.length,
        resource: document.getElementById('resource-bar').children.length,
      },
      floatChildren: document.getElementById('upgrade-fx-layer').childElementCount,
    }))()`);
    check('空闲 tick 6.2s + 切换 ×1/×10 + 升级反馈后：核心容器直接子节点数不变，MutationObserver childList 重建为 0',
      idle.obs.scene === 0 && idle.obs.sceneSub === 0 && idle.obs.buildings === 0 && idle.obs.wonders === 0
      && idle.obs.resource === 0 && idle.obs.panelDirect === 0
      && idle.after.scene === beforeIdle.scene && idle.after.buildings === beforeIdle.buildings
      && idle.after.wonders === beforeIdle.wonders && idle.after.resource === beforeIdle.resource
      && idle.floatChildren === 0,
      `obs=${JSON.stringify(idle.obs)} before=${JSON.stringify(beforeIdle)} after=${JSON.stringify(idle.after)}`);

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
  console.log('《废土拾荒》v4.3.1 建筑与奇观消耗中文语义色胶囊 + 升级扣料联动反馈专项验收');
  runStaticChecks();
  await runBrowserChecks();
  {
    const missing = SHOT_FILES.filter(f => !fs.existsSync(path.join(SHOT_DIR, f)));
    check('3 张 390×844 @2x 实机截图已全部落盘 docs/v4.3.1-cost/（01 建筑 / 02 升级反馈 / 03 奇观）',
      missing.length === 0, missing.join(',') || '3/3');
    // 截图尺寸校验（PNG IHDR 宽高）
    if (missing.length === 0) {
      const dims = SHOT_FILES.map(f => {
        const buf = fs.readFileSync(path.join(SHOT_DIR, f));
        return { f, w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
      });
      check('3 张截图均为 780×1688（390×844 @2x）PNG',
        dims.every(d => d.w === 780 && d.h === 1688), dims.map(d => `${d.f}:${d.w}x${d.h}`).join(' | '));
    }
  }
  const failed = checks.filter(c => !c.ok).length;
  const passed = checks.length - failed;
  const pct = Math.round((passed / checks.length) * 100);
  console.log('\n══════════════════════════════════════════');
  console.log(`  v4.3.1 消耗语义色与升级反馈专项验收：${passed} / ${checks.length} 通过 · ${failed ? `${pct}%（${failed} 项失败）` : '100% PASS'}`);
  console.log('══════════════════════════════════════════');
  if (failed) console.log('失败项：\n' + checks.filter(c => !c.ok).map(c => `  - ${c.name}（${c.detail}）`).join('\n'));
  process.exitCode = failed ? 1 : 0;
}

main();
