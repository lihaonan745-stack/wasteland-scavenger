#!/usr/bin/env node
// 《废土拾荒》v4.4 视觉降噪锐化翻新 —— 4 张实机截图（桌面 1440×900 双栏 / 手机 390×844 @2x）
// 运行：node tests/shots-v44-visual.mjs
// 产出：docs/v4.4-visual/01-desktop-camp-wide.png
//       docs/v4.4-visual/02-mobile-camp-clean.png
//       docs/v4.4-visual/03-mobile-squad-stage.png
//       docs/v4.4-visual/04-desktop-wonders-or-tech.png
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'docs', 'v4.4-visual');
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
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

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

// 通用状态底座：全 Tab 解锁 / 奇观子标签解锁 / 清空收件箱与背包 / 定好目标条
const BASE = `
  st.unlockedTabs = ['camp', 'squad', 'gear', 'tech', 'prestige'];
  st.meta.wondersUnlocked = true;
  st.events.inbox = [];
  st.events.history = [];
  st.inventory = [];
  st.techs = [];
  st.buffs = [];
  st.campMode = 'normal';
  st.prestigeCount = 0;
  st.settings.buyAmount = 'x1';
  st.settings.autoAdvance = true;
  st.jobs = { farmer: 0, water: 0, scavenger: 0, technician: 0 };
  st.runStats.playSec = 11 * 86400 + 5 * 3600;
  st.goals = { current: 13, done: {} };
`;

// 01 桌面双栏营地页（Phase 3 · 8 项资源 · 8 座建筑卡）
const SHOT_01 = `(() => {
  const st = window.__WASTELAND__.getState();
  ${BASE}
  st.buildings = { greenhouse: 8, well: 7, scrapyard: 6, wind: 4, partsFactory: 3, research: 2, tactical: 1, ark: 0 };
  st.survivors = 16;
  st.jobs = { farmer: 5, water: 4, scavenger: 4, technician: 3 };
  st.resources = { food: 186000, water: 142000, scrap: 68400, power: 12400, parts: 8600, data: 4200, chips: 640, dust: 0 };
  st.wonders = { water_tower: 0, fusion_grid: 0, orbital_beacon: 0 };
  st.progress = { zone: 1, floor: 6, maxFloorByZone: [10, 6, 0, 0, 0, 0], unlockedZones: 2, bossCleared: [true, false, false, false, false, false], zonesCleared: 1, blocked: null };
  st.combat.mode = 'search'; st.combat.enemies = []; st.combat.timer = 4;
  window.__WASTELAND__.refresh();
})()`;

// 02 手机营地建筑页（Phase 3：含零件加工厂 / 科研观测站 / 战术整备室 / 方舟 + 缺料状态）
const SHOT_02 = `(() => {
  const st = window.__WASTELAND__.getState();
  ${BASE}
  st.buildings = { greenhouse: 6, well: 5, scrapyard: 6, wind: 2, partsFactory: 2, research: 1, tactical: 1, ark: 0 };
  st.survivors = 12;
  st.jobs = { farmer: 4, water: 3, scavenger: 3, technician: 2 };
  st.resources = { food: 42000, water: 36000, scrap: 26000, power: 180, parts: 420, data: 120, chips: 60, dust: 0 };
  st.wonders = { water_tower: 0, fusion_grid: 0, orbital_beacon: 0 };
  st.progress = { zone: 1, floor: 4, maxFloorByZone: [10, 4, 0, 0, 0, 0], unlockedZones: 2, bossCleared: [true, false, false, false, false, false], zonesCleared: 1, blocked: null };
  st.combat.mode = 'search'; st.combat.enemies = []; st.combat.timer = 4;
  window.__WASTELAND__.refresh();
})()`;

// 03 手机小队战况一屏全览（4 名队员 + 3 只丧尸 + 回合 3）
const SHOT_03 = `(() => {
  const st = window.__WASTELAND__.getState();
  ${BASE}
  st.buildings = { greenhouse: 6, well: 5, scrapyard: 6, wind: 2, partsFactory: 2, research: 1, tactical: 1, ark: 0 };
  st.survivors = 12;
  st.jobs = { farmer: 4, water: 3, scavenger: 3, technician: 2 };
  st.resources = { food: 42000, water: 36000, scrap: 26000, power: 1800, parts: 4200, data: 1200, chips: 360, dust: 0 };
  st.wonders = { water_tower: 0, fusion_grid: 0, orbital_beacon: 0 };
  const mk = (id, name, cls) => ({ id, name, cls, gear: { weapon: null, armor: null, trinket: null, chip: null } });
  st.squad.members = [mk('m1', '林脊', 'ranger'), mk('m2', '石垒', 'tank'), mk('m3', '苏禾', 'medic'), mk('m4', '老鸦', 'scavenger')];
  st.squad.nextId = 5;
  st.progress = { zone: 0, floor: 2, maxFloorByZone: [4, 2, 0, 0, 0, 0], unlockedZones: 2, bossCleared: [false, false, false, false, false, false], zonesCleared: 0, blocked: null };
  st.combat.mode = 'fight'; st.combat.round = 3; st.combat.timer = 9999; st.combat.boss = false;
  st.combat.enemies = [
    { name: '行尸', icon: '🧟', hp: 92, maxHp: 120, atk: 1, boss: false },
    { name: '疯咬丧尸', icon: '🧟‍♂️', hp: 54, maxHp: 120, atk: 1, boss: false },
    { name: '疾跑丧尸', icon: '🧟‍♀️', hp: 110, maxHp: 120, atk: 1, boss: false },
  ];
  st.combat.hp = { m1: 62, m2: 118, m3: 55, m4: 71 };
  st.log = [
    { t: 100, text: '击杀 疯咬丧尸 · 战利品已入账', cls: 'good' },
    { t: 101, text: '医官苏禾为护卫石垒恢复 14 HP', cls: '' },
    { t: 102, text: '小队推进至第 2 层', cls: 'gold' },
  ];
  window.__WASTELAND__.refresh();
})()`;

// 04 桌面双栏奇观页（Phase 4 · 3 座奇观：可建造 / 已建 / 缺料）
const SHOT_04 = `(() => {
  const st = window.__WASTELAND__.getState();
  ${BASE}
  st.buildings = { greenhouse: 8, well: 7, scrapyard: 6, wind: 4, partsFactory: 3, research: 2, tactical: 2, ark: 1 };
  st.survivors = 18;
  st.jobs = { farmer: 5, water: 5, scavenger: 4, technician: 4 };
  st.resources = { food: 186000, water: 142000, scrap: 68400, power: 12400, parts: 8600, data: 4200, chips: 300, dust: 12 };
  st.wonders = { water_tower: 3, fusion_grid: 1, orbital_beacon: 0 };
  st.progress = { zone: 2, floor: 8, maxFloorByZone: [10, 10, 8, 0, 0, 0], unlockedZones: 3, bossCleared: [true, true, false, false, false, false], zonesCleared: 2, blocked: null };
  st.combat.mode = 'search'; st.combat.enemies = []; st.combat.timer = 4;
  st.goals = { current: 15, done: {} };
  window.__WASTELAND__.refresh();
})()`;

const SHOTS = [
  {
    file: '01-desktop-camp-wide.png',
    vp: { width: 1440, height: 900, dsf: 1, mobile: false },
    state: SHOT_01,
    async after(cdp) {
      await cdp.eval(`document.querySelector('.tab-btn[data-tab="camp"]').click(); document.querySelector('.subtab-btn[data-subtab="camp:build"]').click(); document.getElementById('supply-details').open = false; window.scrollTo(0, 0);`);
    },
  },
  {
    file: '02-mobile-camp-clean.png',
    vp: { width: 390, height: 844, dsf: 2, mobile: true },
    state: SHOT_02,
    async after(cdp) {
      await cdp.eval(`document.querySelector('.tab-btn[data-tab="camp"]').click(); document.querySelector('.subtab-btn[data-subtab="camp:build"]').click(); document.getElementById('supply-details').open = false;`);
      await sleep(220);
      await cdp.eval(`(() => { const card = document.querySelector('.bld[data-building="wind"]'); if (card) window.scrollTo(0, Math.max(0, card.getBoundingClientRect().top + window.scrollY - 8)); })()`);
    },
  },
  {
    file: '03-mobile-squad-stage.png',
    vp: { width: 390, height: 844, dsf: 2, mobile: true },
    state: SHOT_03,
    async after(cdp) {
      await cdp.eval(`document.querySelector('.tab-btn[data-tab="squad"]').click(); document.querySelector('.subtab-btn[data-subtab="squad:battle"]').click(); document.getElementById('supply-details').open = false; window.scrollTo(0, 0);`);
    },
  },
  {
    file: '04-desktop-wonders-or-tech.png',
    vp: { width: 1440, height: 900, dsf: 1, mobile: false },
    state: SHOT_04,
    async after(cdp) {
      await cdp.eval(`document.querySelector('.tab-btn[data-tab="camp"]').click(); document.querySelector('.subtab-btn[data-subtab="camp:wonders"]').click(); document.getElementById('supply-details').open = false; window.scrollTo(0, 0);`);
    },
  },
];

async function capture(cdp, name) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await cdp.eval(`(() => { const th = document.getElementById('toast-host'); if (th) th.textContent = ''; })()`);
  await sleep(320);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, name);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  const dims = { w: Buffer.from(shot.data, 'base64').readUInt32BE(16), h: Buffer.from(shot.data, 'base64').readUInt32BE(20) };
  console.log(`  📸 ${path.relative(ROOT, file).replace(/\\/g, '/')}  ${dims.w}×${dims.h}`);
  return file;
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) { console.error('未找到本机 Chrome/Edge（可设置 CHROME_PATH）'); process.exit(1); }
  const { server, port } = await startServer();
  const debugPort = 12900 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-v44-'));
  const chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling',
    '--hide-scrollbars', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--window-size=1440,900', 'about:blank',
  ], { stdio: 'ignore' });
  let cdp = null;
  try {
    await waitForChrome(debugPort);
    const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' })).json();
    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');

    for (const shot of SHOTS) {
      const { width, height, dsf, mobile } = shot.vp;
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dsf, mobile });
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
      await sleep(1700);
      // 关闭首次欢迎弹窗（若出现）
      await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); return !!b; })()`);
      await sleep(260);
      await cdp.eval(shot.state);
      await sleep(140);
      await shot.after(cdp);
      await sleep(360);
      const audit = await cdp.eval(`(() => {
        const de = document.documentElement;
        const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right) }; };
        return {
          vw: innerWidth, vh: innerHeight, ox: de.scrollWidth - innerWidth,
          tabbar: rect('#tabbar'), scene: rect('#scene'), goal: rect('#goal-bar'), res: rect('#resource-bar'),
          panel: rect('#panel-host .tab-panel:not([hidden])'), blds: [...document.querySelectorAll('#buildings-list .bld')].filter(c => c.getClientRects().length).map(c => {
            const r = c.getBoundingClientRect(); const ol = c.querySelector('.bld-out-line'); const mt = c.querySelector('.bld-mile-txt'); const buy = c.querySelector('.bld-buy'); const main = c.querySelector('.bld-main');
            return { id: c.dataset.building, t: Math.round(r.top), b: Math.round(r.bottom), mainW: Math.round(main.getBoundingClientRect().width), outClip: ol ? ol.scrollWidth - ol.clientWidth : 0, mileClip: mt ? mt.scrollWidth - mt.clientWidth : 0, buy: buy ? buy.textContent : '', buyW: buy ? Math.round(buy.getBoundingClientRect().width) : 0 };
          }),
          app: rect('#app'), panelHost: (() => { const el = document.getElementById('panel-host'); if (!el) return null; const r = el.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right), sh: el.scrollHeight, ch: el.clientHeight, st: Math.round(el.scrollTop) }; })(),
          combatPanel: rect('#combat-panel'), zoneBtns: [...document.querySelectorAll('#zone-list .zone-btn')].filter(x => x.getClientRects().length).map(b => { const r = b.getBoundingClientRect(); const nm = b.querySelector('.zb-name'); const nr = nm ? nm.getBoundingClientRect() : null; return { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right), nmR: nr ? Math.round(nr.right) : 0, nmSW: nm ? nm.scrollWidth : 0, nmCW: nm ? nm.clientWidth : 0, sw: b.scrollWidth, cw: b.clientWidth }; }),
          party: rect('#party-hp'), enemies: rect('#enemy-list'), log: rect('#battle-log'),
          wonders: [...document.querySelectorAll('#wonders-list .wonder-card')].map(c => { const r = c.getBoundingClientRect(); return { id: c.dataset.wonder, t: Math.round(r.top), b: Math.round(r.bottom) }; }),
          modals: document.querySelectorAll('dialog[open]').length,
          toasts: document.querySelectorAll('#toast-host .toast').length,
          scrollY: Math.round(scrollY),
        };
      })()`);
      console.log(`\n── ${shot.file} ──` + JSON.stringify(audit));
      await capture(cdp, shot.file);
    }
  } finally {
    try { if (cdp) cdp.close(); } catch (e) { /* ignore */ }
    try { chrome.kill(); } catch (e) { /* ignore */ }
    try { server.close(); } catch (e) { /* ignore */ }
    await sleep(200);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
