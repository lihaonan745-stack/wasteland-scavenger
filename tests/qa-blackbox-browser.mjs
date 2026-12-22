#!/usr/bin/env node
// 《废土拾荒》v3.0 Phase 2 独立黑盒 QA · 浏览器端（零依赖：内置静态 HTTP 服务 + 本机 Chrome/Edge headless CDP）
// 运行：node tests/qa-blackbox-browser.mjs
// 覆盖：移动端文案/职业简称/休整提示、购买模式/芯片强化/分解/大迁徙端到端交互、
//       59s vs 61s 离线战报阈值、dt>60s 前台冻结补产、收件箱满 5 条不弹窗、
//       旧版 v2.1 存档迁移与刷新不重发礼包、Base64 恶意导入不破坏存档、离线战报展示稀有装备。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInitialState, SAVE_KEY } from '../js/engine/state.js';
import { syncSquad, ensureHp } from '../js/engine/combat.js';
import { serializeState } from '../js/engine/save.js';
import { CLASS_ORDER } from '../js/config/gear.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8',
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
function check(name, ok, detail = '') { checks.push({ name, ok: !!ok, detail }); console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `（${detail}）` : ''}`); }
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
    this.id = 0; this.pending = new Map(); this.events = [];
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
        this.events.push(msg);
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

const V21_RAW = JSON.stringify({
  day: 12, run: 2, rad: 36, survivor: 5, food: 480, water: 310, scrap: 220,
  jobs: { farmer: 1, well: 1, scav: 1 }, lv: { farm: 2, well: 1, yard: 1, radio: 0 },
  plots: [{ progress: 0.2, ready: false, planted: true }], waterCd: 0, missions: [], squadSize: 2,
  stats: { harvest: 500, exped: 10, deaths: 0, recruited: 2 }, ach: {},
  shop: { plow: false, pump: false, dog: false, pack: false, fridge: false, radio2: false },
  tutorial: 1, sound: true, eventCd: 45, lastTick: Date.now() - 30000,
});

function makeStrongSaveJson(hoursAgo) {
  const s = createInitialState(Date.now() - 3600 * 1000, { seed: 777 });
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
  return serializeState(s, Date.now() - hoursAgo * 3600 * 1000);
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) { console.error('未找到 Chrome/Edge，可设置 CHROME_PATH 环境变量'); process.exit(2); }
  const { server, port } = await startServer();
  const debugPort = 9333 + Math.floor(Math.random() * 300);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-qa-'));
  console.log(`静态服务: http://127.0.0.1:${port}  | 浏览器: ${chromePath}`);
  const chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--window-size=390,844', 'about:blank',
  ], { stdio: 'ignore', detached: false });

  let cdp = null;
  const errors = [];
  const url = `http://127.0.0.1:${port}/index.html`;
  const reloadWithSeed = async (source) => {
    const s = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
    await cdp.send('Page.reload', { ignoreCache: true });
    // 等新文档创建并执行注入脚本后再移除，避免竞态
    await sleep(450);
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.identifier }).catch(() => {});
  };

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

    await cdp.send('Page.navigate', { url });
    await sleep(1400);
    // 关闭首屏欢迎弹窗
    await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
    await sleep(100);
    const booted = await cdp.eval(`!!(window.__WASTELAND__ && window.__WASTELAND__.getState())`);
    check('首屏加载且调试句柄就绪', booted);
    check('首屏无 JS 异常 / 404 / console error', errors.length === 0, errors.slice(0, 2).join(' | '));
    // v3.1：页签改为渐进解锁；本套回归先用公开调试接口解锁全部页签，确保后续真实切换页签成功（渐进解锁专项由 qa-v31-ux.mjs 覆盖）
    await cdp.eval(`window.__WASTELAND__.unlockAllTabs()`);
    await sleep(80);

    // =====================================================================
    console.log('\n── A. 移动端文案与数值一致性 ──');
    const copy = await cdp.eval(`(() => {
      const mains = [...document.querySelectorAll('#supply-cards .sc-main')].map(e => e.textContent);
      const subs = [...document.querySelectorAll('#supply-cards .sc-sub')].map(e => e.textContent);
      const classLabels = [...document.querySelectorAll('#squad-members .member .class-btn')]
        .filter(b => !b.closest('.member').hidden)
        .map(b => b.querySelector('span:last-child').textContent);
      const overflowX = document.documentElement.scrollWidth - window.innerWidth;
      return { mains, subs, classLabels, overflowX };
    })()`);
    check('补给卡片速率不再出现重复单位「/s /s」', copy.mains.length === 3 && copy.mains.every(t => !/\/s\s*\/s/.test(t)) && copy.mains.some(t => t.includes('/s')), copy.mains.join(' ｜ '));
    check('职业切换按钮简称显示为 游侠 / 护卫 / 医官 / 技师', JSON.stringify(copy.classLabels) === JSON.stringify(['游侠', '护卫', '医官', '技师']), copy.classLabels.join('/'));
    check('390px 移动端无横向溢出', copy.overflowX <= 1, `scrollWidth-innerWidth=${copy.overflowX}`);
    // 休整提示：研究「战地救援」(-20%) 后，充足提示应显示 8s 而非写死 10s
    const restNote = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      if (!st.techs.includes('field_medicine')) st.techs.push('field_medicine');
      st.resources.food = 1e5; st.resources.water = 1e5;
      window.__WASTELAND__.refresh();
      const note = document.querySelector('#supply-line .supply-note')?.textContent || '';
      st.techs = st.techs.filter(t => t !== 'field_medicine');
      window.__WASTELAND__.refresh();
      return note;
    })()`);
    check('补给充足提示中的休整时长由公式计算（战地救援 -20% → 8s）', restNote.includes('小队休整 8s') && !restNote.includes('10s'), restNote);

    // =====================================================================
    console.log('\n── B. 被遗漏的 UI 交互（购买模式 / 芯片强化 / 分解次品 / 大迁徙）──');
    const buyMode = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const lbl = () => document.querySelector('.bld[data-building="greenhouse"] button[data-action="buyBuilding"]').textContent;
      document.querySelector('#buy-switch button[data-buy="x10"]').click();
      const m10 = st.settings.buyAmount, l10 = lbl();
      document.querySelector('#buy-switch button[data-buy="max"]').click();
      const mmax = st.settings.buyAmount, lmax = lbl();
      document.querySelector('#buy-switch button[data-buy="x1"]').click();
      const m1 = st.settings.buyAmount, l1 = lbl();
      return { m10, l10, mmax, lmax, m1, l1 };
    })()`);
    check('购买数量切换 ×10 / MAX / ×1 真正生效并同步按钮文案', buyMode.m10 === 'x10' && buyMode.l10.includes('建造 ×10') && buyMode.mmax === 'max' && buyMode.lmax.includes('MAX') && buyMode.m1 === 'x1' && buyMode.l1.includes('建造 ×1'), JSON.stringify(buyMode));

    const enhance = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      document.querySelector('.tab-btn[data-tab="gear"]').click();
      st.resources.chips = 500;
      st.inventory.push({ id: 'qa_chip_inv', slot: 'chip', quality: 2, tier: 3, enh: 0, stats: { atk: 5, hp: 20, crit: 0, loot: 0, campProd: 0.05, offline: 0, power: 0 } });
      st.squad.members[0].gear.chip = { id: 'qa_chip_eq', slot: 'chip', quality: 2, tier: 2, enh: 0, stats: { atk: 4, hp: 16, crit: 0, loot: 0, campProd: 0.04, offline: 0, power: 0 } };
      window.__WASTELAND__.refresh();
      const invBtn = document.querySelector('#inventory-list button[data-action="enhance"][data-item-id="qa_chip_inv"]');
      const invBefore = { enh: st.inventory.find(i => i.id === 'qa_chip_inv').enh, chips: st.resources.chips };
      if (invBtn) invBtn.click();
      const invAfterItem = st.inventory.find(i => i.id === 'qa_chip_inv');
      const invAfter = { enh: invAfterItem ? invAfterItem.enh : -1, chips: st.resources.chips };
      const eqBtn = document.querySelector('#member-gear button[data-action="enhance"][data-item-id="qa_chip_eq"]');
      if (eqBtn) eqBtn.click();
      const eqAfter = st.squad.members[0].gear.chip.enh;
      return { invBefore, invAfter, eqAfter, invBtnFound: !!invBtn, eqBtnFound: !!eqBtn };
    })()`);
    check('背包芯片「强化」按钮生效（enh +1 并扣芯片）', enhance.invBtnFound && enhance.invAfter.enh === 1 && enhance.invAfter.chips < enhance.invBefore.chips, JSON.stringify(enhance));
    check('已装备芯片「强化」按钮生效（enh +1）', enhance.eqBtnFound && enhance.eqAfter === 1, `eq enh=${enhance.eqAfter}`);

    const junk = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.squad.members[0].gear.weapon = { id: 'qa_strong_w', slot: 'weapon', quality: 4, tier: 6, enh: 0, stats: { atk: 999, hp: 0, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 } };
      st.inventory.push({ id: 'qa_junk_w', slot: 'weapon', quality: 2, tier: 1, enh: 0, stats: { atk: 1, hp: 0, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 } });
      window.__WASTELAND__.refresh();
      const before = { len: st.inventory.length, chips: st.resources.chips, hasJunk: st.inventory.some(i => i.id === 'qa_junk_w') };
      const btn = document.getElementById('btn-dismantle-junk');
      if (btn) btn.click();
      const after = { len: st.inventory.length, chips: st.resources.chips, hasJunk: st.inventory.some(i => i.id === 'qa_junk_w') };
      const toast = [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|');
      return { before, after, toast, btnText: btn ? btn.textContent : '' };
    })()`);
    check('装备页「分解次品装备」按钮真正生效（移除次品 + 返还芯片）', junk.before.hasJunk && !junk.after.hasJunk && junk.after.len === junk.before.len - 1 && junk.after.chips > junk.before.chips, junk.toast.slice(0, 60));

    const prestigeFlow = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.buildings.ark = 1;
      st.progress = { zone: 3, floor: 2, maxFloorByZone: [10, 10, 10, 2, 0, 0], unlockedZones: 4, bossCleared: [true, true, true, false, false, false], zonesCleared: 3, blocked: null };
      for (const id of ['crop_rotation','water_filter','rationing','greenhouse_study','water_cycle','scrap_sorting','wind_grid','precision_machining','data_compression','squad_doctrine','ballistic_plates','weakpoint']) {
        if (!st.techs.includes(id)) st.techs.push(id);
      }
      st.runStats.techsResearched = 12;
      st.runStats.scrapEarned = 30000;
      st.meta.dustEarned = 0; st.resources.dust = 0; st.prestigeCount = 0;
      document.querySelector('.tab-btn[data-tab="prestige"]').click();
      window.__WASTELAND__.refresh();
      const btn = document.getElementById('btn-prestige');
      const before = { disabled: btn.disabled, text: btn.textContent, dustShown: document.getElementById('prestige-dust').textContent };
      btn.click();
      const modal = document.querySelector('.modal-box');
      const confirmTitle = modal ? modal.querySelector('.modal-title')?.textContent || '' : '';
      const confirmBtn = modal ? [...modal.querySelectorAll('.modal-btns .btn')].find(b => b.classList.contains('primary')) : null;
      const confirmText = confirmBtn ? confirmBtn.textContent : '';
      if (confirmBtn) confirmBtn.click();
      const st2 = window.__WASTELAND__.getState();
      const modalClosed = !document.querySelector('.modal-box');
      const sub = document.getElementById('prestige-sub')?.textContent || '';
      return {
        before, confirmTitle, confirmText, modalClosed,
        replaced: st2 !== st,
        prestigeCount: st2.prestigeCount,
        dustEarned: st2.meta.dustEarned,
        zonesCleared: st2.progress.zonesCleared,
        dustHeld: st2.resources.dust,
        sub,
        ark: st2.buildings.ark,
      };
    })()`);
    check('大迁徙按钮可打开二次确认弹窗', !prestigeFlow.before.disabled && prestigeFlow.confirmTitle.includes('大迁徙') && prestigeFlow.confirmText.includes('确认迁徙'), prestigeFlow.confirmTitle);
    check('确认后完成大迁徙：轮次+1 / 进度重置 / 获得辐尘 / UI 同步', prestigeFlow.replaced && prestigeFlow.prestigeCount === 1 && prestigeFlow.zonesCleared === 0 && prestigeFlow.dustEarned > 0 && prestigeFlow.dustHeld === prestigeFlow.dustEarned && prestigeFlow.ark === 0 && prestigeFlow.sub.includes('已迁徙 1 次') && prestigeFlow.modalClosed, `dust=${prestigeFlow.dustEarned}, sub=${prestigeFlow.sub}`);

    // 清理测试残留（避免影响后续流程）
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.inventory = st.inventory.filter(i => !String(i.id).startsWith('qa_'));
      if (st.squad.members[0] && st.squad.members[0].gear) {
        if (st.squad.members[0].gear.chip && st.squad.members[0].gear.chip.id === 'qa_chip_eq') st.squad.members[0].gear.chip = null;
        if (st.squad.members[0].gear.weapon && st.squad.members[0].gear.weapon.id === 'qa_strong_w') st.squad.members[0].gear.weapon = null;
      }
      window.__WASTELAND__.refresh();
    })()`);

    // =====================================================================
    console.log('\n── C. 离线战报阈值：59s 不弹 vs 61s 弹 ──');
    await cdp.eval(`window.__WASTELAND__.saveNow()`);
    const before59 = await cdp.eval(`window.__WASTELAND__.getState().runStats.playSec`);
    await reloadWithSeed(`(() => { try { const raw = JSON.parse(localStorage.getItem('wasteland_scavenger_v3_idle') || 'null'); if (raw) { const t = Date.now() - 59000; raw.lastTick = t; raw.savedAt = t; localStorage.setItem('wasteland_scavenger_v3_idle', JSON.stringify(raw)); } } catch (e) {} })();`);
    await sleep(1200);
    const r59 = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const modal = document.querySelector('.modal-box');
      return { modal: modal ? modal.querySelector('.modal-title')?.textContent || 'open' : null, playSec: st.runStats.playSec };
    })()`);
    const delta59 = r59.playSec - before59;
    check('离开 59s：不弹「离线战报」且按在线推进结算', r59.modal === null && delta59 >= 55 && delta59 < 70, `modal=${r59.modal}, playSec Δ=${delta59.toFixed(1)}s`);

    await cdp.eval(`window.__WASTELAND__.saveNow()`);
    const before61 = await cdp.eval(`window.__WASTELAND__.getState().runStats.playSec`);
    await reloadWithSeed(`(() => { try { const raw = JSON.parse(localStorage.getItem('wasteland_scavenger_v3_idle') || 'null'); if (raw) { const t = Date.now() - 61000; raw.lastTick = t; raw.savedAt = t; localStorage.setItem('wasteland_scavenger_v3_idle', JSON.stringify(raw)); } } catch (e) {} })();`);
    await sleep(1300);
    const r61 = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const modal = document.querySelector('.modal-box');
      const title = modal ? modal.querySelector('.modal-title')?.textContent || '' : '';
      const text = modal ? modal.textContent : '';
      const okBtn = modal ? modal.querySelector('.modal-btns .btn') : null;
      if (okBtn) okBtn.click();
      return {
        title, hasOffline: text.includes('离线'), hasEff: text.includes('效率 75%'), hasKills: text.includes('击杀'),
        modalClosed: !document.querySelector('.modal-box'), playSec: st.runStats.playSec,
      };
    })()`);
    const delta61 = r61.playSec - before61;
    check('离开 61s：弹出「离线战报」（75% 效率 / 字段完整）并可收下关闭', r61.title.includes('离线战报') && r61.hasEff && r61.hasKills && r61.modalClosed, r61.title);
    check('61s 离线只补算 61s，不发生跳帧异常', delta61 >= 58 && delta61 < 72, `playSec Δ=${delta61.toFixed(1)}s`);
    check('59s/61s 阈值切换过程无 JS 异常 / 404', errors.length === 0, errors.slice(0, 2).join(' | '));

    // =====================================================================
    console.log('\n── D. 前台冻结 dt > 60s：走离线补产而不是爆跳帧 ──');
    const freeze = await cdp.eval(`(async () => {
      if (!window.__qaOrigNow) window.__qaOrigNow = performance.now.bind(performance);
      window.__qaOff = (window.__qaOff || 0) + 120000;
      performance.now = () => window.__qaOrigNow() + window.__qaOff;
      const st = window.__WASTELAND__.getState();
      const before = { playSec: st.runStats.playSec };
      await new Promise(r => setTimeout(r, 700));
      const modal = document.querySelector('.modal-box');
      const title = modal ? modal.querySelector('.modal-title')?.textContent || '' : '';
      const text = modal ? modal.textContent : '';
      const okBtn = modal ? modal.querySelector('.modal-btns .btn') : null;
      if (okBtn) okBtn.click();
      const st2 = window.__WASTELAND__.getState();
      const finite = Object.values(st2.resources).every(v => Number.isFinite(v) && v >= 0);
      return { title, text, before: before.playSec, after: st2.runStats.playSec, finite, modalClosed: !document.querySelector('.modal-box') };
    })()`);
    const freezeDelta = freeze.after - freeze.before;
    check('dt > 60s 触发离线补产战报（离线 2 分钟）而非直接 tick 跳帧', freeze.title.includes('离线战报') && freeze.text.includes('2 分钟') && freeze.finite && freeze.modalClosed, freeze.title);
    check('dt > 60s 补产时长与跳过的 120s 匹配，资源全部有限非负', freezeDelta >= 115 && freezeDelta < 135, `playSec Δ=${freezeDelta.toFixed(1)}s`);

    // =====================================================================
    console.log('\n── E. 无线电收件箱满 5 条：不溢出、不强制弹窗 ──');
    const inbox = await cdp.eval(`(async () => {
      const st = window.__WASTELAND__.getState();
      st.events.inbox = [
        { uid: 9001, eventId: 'caravan', arrivedAt: 0 },
        { uid: 9002, eventId: 'supply_crate', arrivedAt: 0 },
        { uid: 9003, eventId: 'distress_signal', arrivedAt: 0 },
        { uid: 9004, eventId: 'dust_storm', arrivedAt: 0 },
        { uid: 9005, eventId: 'strange_well', arrivedAt: 0 },
      ];
      st.events.timer = 0.05;
      window.__WASTELAND__.refresh();
      await new Promise(r => setTimeout(r, 700));
      const st2 = window.__WASTELAND__.getState();
      const badge = document.getElementById('inbox-badge');
      const hasModal = !!document.querySelector('.modal-box');
      const result = { len: st2.events.inbox.length, badgeHidden: badge.hidden, badgeTxt: badge.textContent, hasModal };
      st2.events.inbox.length = 0; st2.events.timer = 75;
      window.__WASTELAND__.refresh();
      return result;
    })()`);
    check('收件箱满 5 条保持 5 条不新增、红点显示 5、不自动弹窗', inbox.len === 5 && inbox.badgeHidden === false && inbox.badgeTxt === '5' && inbox.hasModal === false, JSON.stringify(inbox));

    // =====================================================================
    console.log('\n── F. 旧版 v2.1 存档迁移：首次发放礼包、刷新不重复 ──');
    await reloadWithSeed(`(() => { try { localStorage.removeItem('wasteland_scavenger_v3_idle'); localStorage.removeItem('wasteland_scavenger_v3_backup'); localStorage.setItem('wasteland_scavenger_v3', ${JSON.stringify(V21_RAW)}); } catch (e) {} })();`);
    await sleep(1400);
    const mig1 = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const rawNew = localStorage.getItem('wasteland_scavenger_v3_idle');
      const rawOld = localStorage.getItem('wasteland_scavenger_v3');
      const rawBak = localStorage.getItem('wasteland_scavenger_v3_backup');
      const toasts = [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|');
      return {
        gift: st.meta.veteranGift, food: st.resources.food, water: st.resources.water, scrap: st.resources.scrap,
        chips: st.resources.chips, parts: st.resources.parts,
        hasNewKey: !!rawNew, oldRemoved: rawOld === null, hasBackup: !!rawBak, toasts,
        giftLogs: st.log.filter(l => l.text.includes('旧世界先驱礼包')).length,
      };
    })()`);
    check('注入旧版 wasteland_scavenger_v3：自动迁移并发放旧世界先驱礼包', mig1.gift === true && mig1.food >= 255 && mig1.food < 275 && mig1.water >= 255 && mig1.water < 275 && mig1.scrap >= 340 && mig1.scrap < 365 && mig1.chips === 20 && mig1.parts === 15, JSON.stringify({ food: +mig1.food.toFixed(1), water: +mig1.water.toFixed(1), scrap: +mig1.scrap.toFixed(1), chips: mig1.chips, parts: mig1.parts }));
    check('旧 key 已移入 _backup 并移除，提示 toast 出现', mig1.oldRemoved && mig1.hasBackup && mig1.toasts.includes('旧版存档'), `toast=${mig1.toasts.slice(0, 60)}`);

    const beforeReloadGift = await cdp.eval(`(() => { window.__WASTELAND__.saveNow(); const st = window.__WASTELAND__.getState(); return { food: st.resources.food, scrap: st.resources.scrap, gift: st.meta.veteranGift }; })()`);
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(1300);
    const mig2 = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      return {
        gift: st.meta.veteranGift, food: st.resources.food, water: st.resources.water, scrap: st.resources.scrap,
        hasNewKey: !!localStorage.getItem('wasteland_scavenger_v3_idle'),
        oldRemoved: localStorage.getItem('wasteland_scavenger_v3') === null,
        giftLogs: st.log.filter(l => l.text.includes('旧世界先驱礼包')).length,
      };
    })()`);
    check('刷新后从新 key 读档：礼包不重复发放、旧 key 保持移除', mig2.hasNewKey && mig2.oldRemoved && mig2.gift === true && mig2.giftLogs === 1 && mig2.food < 400 && mig2.scrap < 500 && mig2.food >= beforeReloadGift.food - 1, `food=${mig2.food.toFixed(1)}, giftLogs=${mig2.giftLogs}`);
    check('旧档迁移刷新过程无 JS 异常 / 404', errors.length === 0, errors.slice(0, 2).join(' | '));

    // =====================================================================
    console.log('\n── G. Base64 恶意导入：优雅拒绝且不破坏当前存档 ──');
    const badImport = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      window.__qaRef = st;
      const scrap0 = st.resources.scrap;
      const gift0 = st.meta.veteranGift;
      document.getElementById('btn-settings').click();
      const areas = [...document.querySelectorAll('.modal-box textarea')];
      const importArea = areas[1];
      const importBtn = [...document.querySelectorAll('.modal-box .settings-block .btn')].find(b => b.textContent.includes('导入存档'));
      const before = [...document.querySelectorAll('.toast')].length;
      const tryImport = (val) => { importArea.value = val; importBtn.click(); const ts = [...document.querySelectorAll('.toast')].map(t => t.textContent); return ts[ts.length - 1] || ''; };
      const tBad = tryImport('!!!not-base64!!!');
      const tArr = tryImport(btoa('{"resources":[]}'));
      const tMissing = tryImport(btoa('{"foo":1}'));
      const sameRef = window.__WASTELAND__.getState() === window.__qaRef;
      const settingsStillOpen = !!document.querySelector('.modal-box');
      const closeBtn = [...document.querySelectorAll('.modal-box .modal-btns button')].pop();
      if (closeBtn) closeBtn.click();
      const st2 = window.__WASTELAND__.getState();
      return { tBad, tArr, tMissing, sameRef, settingsStillOpen, scrapSame: st2.resources.scrap >= scrap0 - 1, gift: st2.meta.veteranGift === gift0, beforeToasts: before };
    })()`);
    check('非法 Base64 / resources 类型错误 / 缺字段导入均弹出错误提示且不替换当前状态', badImport.sameRef && badImport.settingsStillOpen && badImport.tBad.includes('编码无效') && badImport.tArr.includes('不是有效') && badImport.tMissing.includes('不是有效') && badImport.scrapSame && badImport.gift, `${badImport.tBad.slice(0, 28)} | ${badImport.tArr.slice(0, 28)}`);

    // =====================================================================
    console.log('\n── H. 离线 12h-24h 稀有装备入包并在离线战报中展示（浏览器端）──');
    const strongJson = makeStrongSaveJson(3); // 3 小时离线（强力小队），避免浏览器端长时间阻塞
    await reloadWithSeed(`(() => { try { localStorage.removeItem('wasteland_scavenger_v3'); localStorage.removeItem('wasteland_scavenger_v3_backup'); localStorage.setItem('wasteland_scavenger_v3_idle', ${JSON.stringify(strongJson)}); } catch (e) {} })();`);
    let rareModal = null;
    for (let i = 0; i < 40; i++) {
      await sleep(350);
      rareModal = await cdp.eval(`(() => {
        const modal = document.querySelector('.modal-box');
        if (!modal) return null;
        const st = window.__WASTELAND__.getState();
        const text = modal.textContent;
        const title = modal.querySelector('.modal-title')?.textContent || '';
        const inv = st.inventory || [];
        const invQualities = [...new Set(inv.map(it => it.quality))];
        const keptSection = (text.match(/保留的稀有装备（(\\d+) 件）/) || [])[1] || null;
        const hasPurpleGoldName = /史诗·|传说·/.test(text);
        const okBtn = modal.querySelector('.modal-btns .btn');
        if (okBtn) okBtn.click();
        return {
          title, hasOffline: text.includes('离线'), hasAutoDismantle: text.includes('自动分解'),
          hasKeptSection: !!keptSection, keptCount: keptSection ? Number(keptSection) : 0, hasPurpleGoldName,
          invLen: inv.length, invQualities, modalClosed: !document.querySelector('.modal-box'),
          finite: Object.values(st.resources).every(v => Number.isFinite(v) && v >= 0),
        };
      })()`);
      if (rareModal && rareModal.title.includes('离线战报')) break;
    }
    check('强力小队离线 3h：弹出离线战报并展示「保留的稀有装备」列表', !!rareModal && rareModal.hasOffline && rareModal.hasKeptSection && rareModal.keptCount > 0 && rareModal.hasPurpleGoldName && rareModal.hasAutoDismantle && rareModal.modalClosed, rareModal ? `kept=${rareModal.keptCount}` : '未出现战报');
    check('离线后背包不爆仓（≤60）并包含紫/金等稀有装备，资源有限非负', !!rareModal && rareModal.invLen <= 60 && rareModal.invQualities.some(q => q >= 3) && rareModal.finite, rareModal ? `inv=${rareModal.invLen} qualities=${rareModal.invQualities.join(',')}` : '');
    check('浏览器端离线大额结算无 JS 异常 / 404', errors.length === 0, errors.slice(0, 2).join(' | '));

    for (const c of checks) if (!c.ok) console.log(`  FAIL: ${c.name} — ${c.detail}`);
    const failed = checks.filter(c => !c.ok).length;
    console.log('\n══════════════════════════════════════════');
    console.log(`  独立黑盒 QA（浏览器端）：${checks.length - failed} / ${checks.length} 通过${failed ? `（${failed} 项失败）` : ''}`);
    console.log('══════════════════════════════════════════');
    if (errors.length) { console.log('错误采样：'); errors.slice(0, 10).forEach(e => console.log('  - ' + e)); }
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    console.error('黑盒浏览器 QA 异常终止：', e);
    process.exitCode = 1;
  } finally {
    try { if (cdp) cdp.close(); } catch (e) { /* ignore */ }
    try { chrome.kill(); } catch (e) { /* ignore */ }
    try { server.close(); } catch (e) { /* ignore */ }
    await sleep(200);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

main();
