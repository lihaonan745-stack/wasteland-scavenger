#!/usr/bin/env node
// 《废土拾荒》v3.0 上线前多尺寸真实浏览器交互终测（零依赖：内置静态 HTTP 服务 + 本机 Chrome/Edge headless CDP）
// 运行：node tests/qa-launch-multisize.mjs
// 覆盖：375×667 / 390×844 / 430×932 三尺寸：
//   零横向溢出、零 JS 异常/404；营地 ×1/×10/MAX 升级 → 分配人力 → 小队切职业/选区挂机 →
//   装备页穿戴/强化/一键分解 → 科技解锁 → 无线电电报处理 → 大迁徙页 ☢️ 图标与确认弹窗 →
//   存档 Base64 导出导入 → 离线战报弹窗打开/关闭与底部主按钮可达性（含 04 截图重拍）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInitialState, SAVE_KEY } from '../js/engine/state.js';
import { syncSquad, ensureHp } from '../js/engine/combat.js';
import { serializeState } from '../js/engine/save.js';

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
const VIEWPORTS = [
  { width: 375, height: 667, name: '375×667' },
  { width: 390, height: 844, name: '390×844' },
  { width: 430, height: 932, name: '430×932' },
];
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

async function runViewport(cdp, vp, errors) {
  const errStart = errors.length;
  const url = `http://127.0.0.1:${cdp.port}/index.html`;
  const reloadWithSeed = async (source) => {
    const s = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(450);
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.identifier }).catch(() => {});
  };

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.navigate', { url });
  await sleep(500);
  await reloadWithSeed(`(() => { try { localStorage.clear(); } catch (e) {} })();`);
  await sleep(1200);
  // 关闭欢迎弹窗
  await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
  await sleep(120);

  console.log(`\n══════ 视口 ${vp.name} ══════`);
  const boot = await cdp.eval(`(() => ({
    innerW: window.innerWidth, innerH: window.innerHeight,
    hasHandle: !!(window.__WASTELAND__ && window.__WASTELAND__.getState()),
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
  }))()`);
  check(`[${vp.name}] 视口生效且首屏无横向溢出`, boot.innerW === vp.width && boot.innerH === vp.height && boot.hasHandle && boot.overflowX <= 1, `inner=${boot.innerW}×${boot.innerH}, overflowX=${boot.overflowX}`);

  // ── 1. 营地：×1 / ×10 / MAX 升级 + 分配人力 ──
  const camp = await cdp.eval(`(() => {
    window.__WASTELAND__.unlockAllTabs();
    const st = window.__WASTELAND__.getState();
    Object.assign(st.resources, { scrap: 500000, food: 500000, water: 500000, power: 500000, parts: 200000, data: 200000, chips: 5000 });
    window.__WASTELAND__.refresh();
    const buyBtn = () => document.querySelector('.bld[data-building="greenhouse"] button[data-action="buyBuilding"]');
    const lv0 = st.buildings.greenhouse;
    buyBtn().click();
    const lv1 = st.buildings.greenhouse;
    document.querySelector('#buy-switch button[data-buy="x10"]').click();
    buyBtn().click();
    const lv10 = st.buildings.greenhouse;
    document.querySelector('#buy-switch button[data-buy="max"]').click();
    buyBtn().click();
    const lvMax = st.buildings.greenhouse;
    document.querySelector('#buy-switch button[data-buy="x1"]').click();
    // 分配人力：切到营地「人力」子标签，农夫 -1 → 闲置 1；拾荒工 +1
    document.querySelector('.subtab-btn[data-subtab="camp:workforce"]').click();
    const rows = [...document.getElementById('jobs-list').children];
    rows[0].querySelectorAll('button')[0].click();
    rows[2].querySelectorAll('button')[1].click();
    const jobs = { ...st.jobs };
    document.querySelector('.subtab-btn[data-subtab="camp:build"]').click();
    const overflowX = document.documentElement.scrollWidth - window.innerWidth;
    return { lv0, lv1, lv10, lvMax, jobs, overflowX };
  })()`);
  check(`[${vp.name}] 营地 ×1 / ×10 / MAX 升级畅通`, camp.lv1 === camp.lv0 + 1 && camp.lv10 === camp.lv1 + 10 && camp.lvMax > camp.lv10, `Lv${camp.lv0}→${camp.lv1}→${camp.lv10}→${camp.lvMax}`);
  check(`[${vp.name}] 人力岗位分配 +/- 生效`, camp.jobs.farmer === 1 && camp.jobs.scavenger === 2, JSON.stringify(camp.jobs));

  // ── 2. 小队页：切职业 / 选区挂机 ──
  const squad = await cdp.eval(`(async () => {
    const st = window.__WASTELAND__.getState();
    // 装一把强力武器保证 1 回合击杀；顺便为装备页准备“更强武器”对比
    st.squad.members[0].gear.weapon = { id: 'qa_strong_w', slot: 'weapon', quality: 4, tier: 6, enh: 0, stats: { atk: 500, hp: 0, crit: 0.3, loot: 0.2, campProd: 0, offline: 0, power: 0 } };
    document.querySelector('.tab-btn[data-tab="squad"]').click();
    window.__WASTELAND__.refresh();
    document.querySelector('.subtab-btn[data-subtab="squad:members"]').click();
    const card = document.getElementById('squad-members').children[0];
    [...card.querySelectorAll('.class-btn')].find(b => b.dataset.cls === 'tank').click();
    const cls = st.squad.members[0].cls;
    document.querySelector('.subtab-btn[data-subtab="squad:battle"]').click();
    st.progress.maxFloorByZone[1] = 3; st.progress.unlockedZones = 2;
    window.__WASTELAND__.refresh();
    document.querySelector('#zone-list button[data-action="selectZone"][data-zone="1"]').click();
    document.querySelector('#floor-list button[data-action="selectFloor"][data-floor="2"]').click();
    const zone = st.progress.zone, floor = st.progress.floor;
    const killsBefore = st.runStats.kills;
    st.combat.timer = 0.05; // 加速进入首场遭遇，验证自动战斗仍在挂机
    window.__WASTELAND__.refresh();
    await new Promise(r => setTimeout(r, 2800));
    const killsAfter = st.runStats.kills;
    const overflowX = document.documentElement.scrollWidth - window.innerWidth;
    return { cls, zone, floor, killsBefore, killsAfter, overflowX, combatMode: st.combat.mode };
  })()`);
  check(`[${vp.name}] 小队切换职业与选区/层生效`, squad.cls === 'tank' && squad.zone === 1 && squad.floor === 2, `cls=${squad.cls}, zone=${squad.zone}, floor=${squad.floor}`);
  check(`[${vp.name}] 选区后自动挂机战斗持续击杀`, squad.killsAfter > squad.killsBefore, `kills ${squad.killsBefore}→${squad.killsAfter}, mode=${squad.combatMode}`);
  check(`[${vp.name}] 小队页无横向溢出`, squad.overflowX <= 1, `overflowX=${squad.overflowX}`);

  // ── 3. 装备页：一键穿戴最强 / 芯片强化 / 一键分解次品 ──
  const gear = await cdp.eval(`(() => {
    document.querySelector('.tab-btn[data-tab="gear"]').click();
    const st = window.__WASTELAND__.getState();
    st.resources.chips = 500;
    st.inventory.push({ id: 'qa_better_w', slot: 'weapon', quality: 4, tier: 6, enh: 0, stats: { atk: 800, hp: 0, crit: 0.3, loot: 0.2, campProd: 0, offline: 0, power: 0 } });
    st.inventory.push({ id: 'qa_chip', slot: 'chip', quality: 2, tier: 2, enh: 0, stats: { atk: 5, hp: 20, crit: 0, loot: 0, campProd: 0.03, offline: 0, power: 0 } });
    st.inventory.push({ id: 'qa_junk', slot: 'weapon', quality: 2, tier: 1, enh: 0, stats: { atk: 1, hp: 0, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 } });
    window.__WASTELAND__.refresh();
    document.getElementById('btn-equip-best').click();
    const m = st.squad.members[0];
    const equippedWeapon = m.gear.weapon && m.gear.weapon.id;
    const equippedChip = m.gear.chip && m.gear.chip.id;
    const enhBtn = document.querySelector('#member-gear button[data-action="enhance"]');
    if (enhBtn) enhBtn.click();
    const chipEnh = m.gear.chip ? m.gear.chip.enh : -1;
    const chipsAfterEnh = st.resources.chips;
    document.getElementById('btn-dismantle-junk').click();
    const junkGone = !st.inventory.some(i => i.id === 'qa_junk');
    const strongGone = !st.inventory.some(i => i.id === 'qa_strong_w');
    const chipsAfterDis = st.resources.chips;
    const overflowX = document.documentElement.scrollWidth - window.innerWidth;
    return { equippedWeapon, equippedChip, chipEnh, chipsAfterEnh, chipsAfterDis, junkGone, strongGone, overflowX, invLen: st.inventory.length };
  })()`);
  check(`[${vp.name}] 装备一键穿戴最强（武器/芯片）生效`, gear.equippedWeapon === 'qa_better_w' && gear.equippedChip === 'qa_chip', `weapon=${gear.equippedWeapon}, chip=${gear.equippedChip}`);
  check(`[${vp.name}] 已装备芯片强化与分解次品按钮生效`, gear.chipEnh === 1 && gear.junkGone && gear.chipsAfterDis > gear.chipsAfterEnh, `enh=${gear.chipEnh}, chips ${gear.chipsAfterEnh}→${gear.chipsAfterDis}`);
  check(`[${vp.name}] 装备页无横向溢出`, gear.overflowX <= 1, `overflowX=${gear.overflowX}`);

  // ── 4. 科技页解锁 ──
  const tech = await cdp.eval(`(() => {
    document.querySelector('.tab-btn[data-tab="tech"]').click();
    const st = window.__WASTELAND__.getState();
    Object.assign(st.resources, { scrap: 100000, food: 100000, water: 100000, power: 100000, parts: 50000, data: 50000 });
    window.__WASTELAND__.refresh();
    const btn = document.querySelector('button[data-action="researchTech"][data-tech-id="crop_rotation"]');
    const before = { disabled: btn.disabled, txt: btn.textContent };
    btn.click();
    const after = document.querySelector('button[data-action="researchTech"][data-tech-id="crop_rotation"]');
    const overflowX = document.documentElement.scrollWidth - window.innerWidth;
    return { before, researched: st.techs.includes('crop_rotation'), afterTxt: after.textContent, afterDisabled: after.disabled, overflowX };
  })()`);
  check(`[${vp.name}] 科技页研究解锁并切换为「已研究」`, !tech.before.disabled && tech.researched && tech.afterDisabled && tech.afterTxt.includes('已研究'), tech.afterTxt);
  check(`[${vp.name}] 科技页无横向溢出`, tech.overflowX <= 1, `overflowX=${tech.overflowX}`);

  // ── 5. 无线电电报处理 ──
  const radio = await cdp.eval(`(() => {
    const st = window.__WASTELAND__.getState();
    st.events.inbox = [{ uid: 9850, eventId: 'caravan', arrivedAt: 0 }];
    st.events.timer = 9999;
    window.__WASTELAND__.refresh();
    document.getElementById('btn-inbox').click();
    const inboxCards = document.querySelectorAll('.inbox-card').length;
    document.querySelector('.inbox-card').click();
    const choices = document.querySelectorAll('.choice-btn').length;
    const firstEnabled = [...document.querySelectorAll('.choice-btn')].find(b => !b.disabled);
    const before = st.runStats.eventsResolved;
    if (firstEnabled) firstEnabled.click();
    const overflowX = document.documentElement.scrollWidth - window.innerWidth;
    return { inboxCards, choices, resolved: st.runStats.eventsResolved - before, inboxLen: st.events.inbox.length, modalClosed: !document.querySelector('.modal-box'), overflowX };
  })()`);
  check(`[${vp.name}] 无线电收件箱打开 → 选电报 → 结算并关闭`, radio.inboxCards === 1 && radio.choices === 3 && radio.resolved === 1 && radio.inboxLen === 0 && radio.modalClosed, JSON.stringify(radio));
  check(`[${vp.name}] 无线电弹窗打开时无横向溢出`, radio.overflowX <= 1, `overflowX=${radio.overflowX}`);

  // ── 6. 大迁徙页：☢️ 图标核验 + 确认弹窗（取消） ──
  const prestige = await cdp.eval(`(() => {
    document.querySelector('.tab-btn[data-tab="prestige"]').click();
    const st = window.__WASTELAND__.getState();
    const talents = [...document.querySelectorAll('#talents-list .talent .btn')].map(b => b.textContent);
    const allDust = talents.length === 10 && talents.every(t => t.includes('☢️') && !t.includes('💠'));
    st.buildings.ark = 1; st.runStats.techsResearched = 12; st.runStats.scrapEarned = 30000;
    for (const id of ['crop_rotation','water_filter','rationing','greenhouse_study','water_cycle','scrap_sorting','wind_grid','precision_machining','data_compression','squad_doctrine','ballistic_plates','weakpoint']) {
      if (!st.techs.includes(id)) st.techs.push(id);
    }
    st.progress.bossCleared = [true, true, true, false, false, false]; st.progress.zonesCleared = 3;
    st.progress.unlockedZones = 4; st.progress.maxFloorByZone = [10, 10, 10, 1, 0, 0];
    window.__WASTELAND__.refresh();
    const pbtn = document.getElementById('btn-prestige');
    const before = { disabled: pbtn.disabled, text: pbtn.textContent };
    pbtn.click();
    const modal = document.querySelector('.modal-box');
    const btns = modal ? [...modal.querySelectorAll('.modal-btns .btn')] : [];
    const cancel = btns.find(b => b.textContent.includes('取消')) || btns[0];
    let cancelVisible = false;
    if (cancel) {
      const r = cancel.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      cancelVisible = r.top >= 0 && r.bottom <= window.innerHeight && !!(hit && (hit === cancel || cancel.contains(hit)));
      cancel.click();
    }
    const overflowX = document.documentElement.scrollWidth - window.innerWidth;
    return { talents, allDust, before, modalOpened: !!modal, cancelVisible, prestigeCount: st.prestigeCount, modalClosed: !document.querySelector('.modal-box'), overflowX };
  })()`);
  check(`[${vp.name}] 大迁徙页 10 项天赋价格均为 ☢️ 且无 💠`, prestige.allDust, `${prestige.talents.length} 项`);
  check(`[${vp.name}] 大迁徙按钮可打开确认弹窗且「取消」按钮固定可见可点`, !prestige.before.disabled && prestige.modalOpened && prestige.cancelVisible && prestige.modalClosed && prestige.prestigeCount === 0, `cancelVisible=${prestige.cancelVisible}`);
  check(`[${vp.name}] 大迁徙页无横向溢出`, prestige.overflowX <= 1, `overflowX=${prestige.overflowX}`);

  // ── 7. 存档 Base64 导出 / 导入 ──
  const save = await cdp.eval(`(() => {
    document.getElementById('btn-settings').click();
    const modal = document.querySelector('.modal-box');
    const areas = [...modal.querySelectorAll('textarea')];
    const exportCode = areas[0] ? areas[0].value : '';
    const isB64 = /^[A-Za-z0-9+/=]+$/.test(exportCode);
    const importBtn = [...modal.querySelectorAll('.settings-block .btn')].find(b => b.textContent.includes('导入存档'));
    if (importBtn) importBtn.scrollIntoView({ block: 'center' });
    const ir = importBtn ? importBtn.getBoundingClientRect() : null;
    const ihit = importBtn ? document.elementFromPoint(ir.left + ir.width / 2, ir.top + ir.height / 2) : null;
    const importVisible = !!(importBtn && ihit && (ihit === importBtn || importBtn.contains(ihit)));
    const footerBtn = modal.querySelector('.modal-btns .btn');
    const fr = footerBtn ? footerBtn.getBoundingClientRect() : null;
    const footerVisible = !!(footerBtn && fr.top >= 0 && fr.bottom <= window.innerHeight);
    const overflowX = document.documentElement.scrollWidth - window.innerWidth;
    if (areas[1]) areas[1].value = exportCode;
    if (importBtn) importBtn.click();
    const st = window.__WASTELAND__.getState();
    return { exportLen: exportCode.length, isB64, importVisible, footerVisible, overflowX, modalClosed: !document.querySelector('.modal-box'), keptTech: st.techs.includes('crop_rotation'), greenhouse: st.buildings.greenhouse };
  })()`);
  check(`[${vp.name}] 设置弹窗底部按钮固定可见，导出码生成并成功导入还原`, save.exportLen > 100 && save.isB64 && save.footerVisible && save.importVisible && save.modalClosed && save.keptTech && save.greenhouse >= 1, `len=${save.exportLen}, footer=${save.footerVisible}, import=${save.importVisible}`);
  check(`[${vp.name}] 设置弹窗打开时无横向溢出`, save.overflowX <= 1, `overflowX=${save.overflowX}`);

  // ── 8. 离线战报弹窗：长内容滚动 + 底部主按钮固定可达（重载注入 3h 强力离线存档） ──
  const strongJson = makeStrongSaveJson(3);
  await reloadWithSeed(`(() => { try { localStorage.removeItem('wasteland_scavenger_v3'); localStorage.removeItem('wasteland_scavenger_v3_backup'); localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(strongJson)}); } catch (e) {} })();`);
  let report = null;
  for (let i = 0; i < 70; i++) {
    await sleep(300);
    report = await cdp.eval(`(() => {
      const modal = document.querySelector('.modal-box');
      if (!modal || !(modal.querySelector('.modal-title')?.textContent || '').includes('离线战报')) return null;
      const titleEl = modal.querySelector('.modal-title');
      const body = modal.querySelector('.modal-body');
      const btn = modal.querySelector('.modal-btns .btn');
      const r = modal.getBoundingClientRect();
      const tr = titleEl ? titleEl.getBoundingClientRect() : null;
      const br = btn ? btn.getBoundingClientRect() : null;
      const bdy = body ? body.getBoundingClientRect() : null;
      const hit = br ? document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) : null;
      const info = {
        title: titleEl ? titleEl.textContent : '',
        boxInViewport: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth,
        titleVisible: !!tr && tr.top >= 0 && tr.bottom <= window.innerHeight,
        bodyScrolls: !!body && body.scrollHeight > body.clientHeight + 1,
        bodyOverflowY: body ? getComputedStyle(body).overflowY : null,
        bodyInViewport: !!bdy && bdy.top >= 0 && bdy.bottom <= window.innerHeight,
        btnVisible: !!br && br.top >= 0 && br.bottom <= window.innerHeight && br.left >= 0 && br.right <= window.innerWidth,
        btnHit: !!(hit && btn && (hit === btn || btn.contains(hit))),
        btnText: btn ? btn.textContent : '',
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        keptCount: (Number((modal.textContent.split('保留的稀有装备（')[1] || '').split(' 件）')[0]) || null),
      };
      return info;
    })()`);
    if (report) break;
  }
  if (report) {
    // 390×844 重拍 04-offline-briefing.png（弹窗打开时）
    if (vp.width === 390) {
      try {
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        const out = path.join(ROOT, 'docs', 'v3-polish', '04-offline-briefing.png');
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
      } catch (e) { /* 截图失败不影响断言 */ }
    }
    report.closed = await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); return !document.querySelector('.modal-box'); })()`);
  }
  check(`[${vp.name}] 长离线战报：弹窗/标题/底部主按钮全部固定可见可点（无需滚动即可点「收下」）`, !!report && report.boxInViewport && report.titleVisible && report.btnVisible && report.btnHit && report.closed && report.btnText.includes('收下'), report ? JSON.stringify({ box: report.boxInViewport, title: report.titleVisible, btn: report.btnVisible, hit: report.btnHit, scrolls: report.bodyScrolls, kept: report.keptCount }) : '未出现离线战报弹窗');
  check(`[${vp.name}] 离线战报内容区独立滚动（overflow-y:auto）且弹窗无横向溢出`, !!report && report.bodyOverflowY === 'auto' && report.overflowX <= 1 && !!report.keptCount, report ? `kept=${report.keptCount}, scrolls=${report.bodyScrolls}, overflowY=${report.bodyOverflowY}, overflowX=${report.overflowX}` : '');
  check(`[${vp.name}] 全程零 JS 异常 / console error / 404`, errors.length === errStart, errors.slice(errStart, errStart + 2).join(' | '));
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) { console.error('未找到 Chrome/Edge，可设置 CHROME_PATH 环境变量'); process.exit(2); }
  const { server, port } = await startServer();
  const debugPort = 9333 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-multi-'));
  console.log(`静态服务: http://127.0.0.1:${port}  | 浏览器: ${chromePath}`);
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
    cdp.port = port;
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

    for (const vp of VIEWPORTS) await runViewport(cdp, vp, errors);

    const failed = checks.filter(c => !c.ok).length;
    console.log('\n══════════════════════════════════════════');
    console.log(`  上线前多尺寸终测：${checks.length - failed} / ${checks.length} 通过${failed ? `（${failed} 项失败）` : ''}`);
    console.log('══════════════════════════════════════════');
    if (errors.length) { console.log('错误采样：'); errors.slice(0, 10).forEach(e => console.log('  - ' + e)); }
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    console.error('多尺寸终测异常终止：', e);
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
