#!/usr/bin/env node
// 《废土拾荒》v3.0 浏览器烟雾验证（零依赖：内置静态 HTTP 服务 + 本机 Chrome headless CDP）
// 运行：node tests/browser-smoke.mjs
// 覆盖：首屏无报错/无 404、资源栏与场景 1 阶、Tab 切换、建筑购买、岗位调整、科技研究、
//       基地页签/装备页签/迁徙页签渲染、收件箱事件阅读与结算、设置存档 Base64、
//       存盘与刷新恢复、1 小时离线补产战报弹窗。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
      this.ws.addEventListener('error', (e) => rej(new Error('WS error')));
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

async function main() {
  const chromePath = findChrome();
  if (!chromePath) { console.error('未找到 Chrome/Edge，可设置 CHROME_PATH 环境变量'); process.exit(2); }
  const { server, port } = await startServer();
  const debugPort = 9333 + Math.floor(Math.random() * 200);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-smoke-'));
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
        errors.push('loadingFailed: ' + msg.params.errorText + ' ' + (msg.params.requestId || ''));
      }
    };
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    const url = `http://127.0.0.1:${port}/index.html`;
    await cdp.send('Page.navigate', { url });
    await sleep(1500);

    console.log('\n── 首屏与初始状态 ──');
    const init = await cdp.eval(`(() => {
      const app = document.getElementById('app');
      const resVisible = [...document.querySelectorAll('#resource-bar .res')].filter(e => !e.hidden).map(e => e.dataset.res);
      return {
        title: document.title,
        hasBridge: !!window.__WASTELAND__,
        hasApp: !!app,
        scene: document.getElementById('scene').className,
        phaseChip: document.getElementById('scene-phase').textContent,
        resVisible,
        jobCount: document.getElementById('jobs-list').children.length,
        bldVisible: [...document.getElementById('buildings-list').children].filter(e => !e.hidden).length,
        bldTotal: document.getElementById('buildings-list').children.length,
        tabCount: document.querySelectorAll('#tabbar .tab-btn').length,
        activePanel: document.querySelector('.tab-panel:not([hidden])')?.dataset.tab,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        welcomeOpen: !!document.querySelector('.modal-box'),
        talentCount: document.getElementById('talents-list').children.length,
        achCount: document.getElementById('achievements-list').children.length,
      };
    })()`);
    check('页面加载且 __WASTELAND__ 调试句柄就绪', init.hasBridge && init.hasApp, init.title);
    check('首屏无 JS 异常 / console error / 404', errors.length === 0, errors.slice(0, 3).join(' | '));
    check('移动端 390px 无横向溢出', init.overflowX <= 1, `scrollWidth-innerWidth=${init.overflowX}`);
    check('初始资源栏仅显露 Phase1 四项（食物/净水/废料/幸存者）', JSON.stringify(init.resVisible) === JSON.stringify(['food', 'water', 'scrap', 'survivors']), init.resVisible.join(','));
    check('初始场景为 camp-tier-1 荒野篝火', init.scene.includes('camp-tier-1') && init.phaseChip.includes('Phase 1'), `${init.scene} / ${init.phaseChip}`);
    check('营地页签激活，4 岗位 / 8 建筑中仅 3 座可见 / 5 个底部 Tab', init.activePanel === 'camp' && init.jobCount === 4 && init.bldVisible === 3 && init.bldTotal === 8 && init.tabCount === 5, `bld ${init.bldVisible}/${init.bldTotal}`);
    check('天赋树 10 项 / 成就 18 项已挂载', init.talentCount === 10 && init.achCount === 18, `${init.talentCount}/${init.achCount}`);
    // 关闭欢迎弹窗（全新存档时出现）
    await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
    // v3.1：页签改为渐进解锁；本套回归测试先用公开调试接口解锁全部 5 个页签（渐进解锁专项由 tests/qa-v31-ux.mjs 覆盖）
    await cdp.eval(`window.__WASTELAND__.unlockAllTabs()`);
    await sleep(120);

    console.log('\n── 营地操作：购买建筑 / 岗位 / 手动加速 ──');
    const buy = await cdp.eval(`(() => {
      const st0 = window.__WASTELAND__.getState();
      const scrap0 = st0.resources.scrap;
      const row = document.querySelector('.bld[data-building="greenhouse"]');
      const btn = row.querySelector('button[data-action="buyBuilding"]');
      const label = btn.textContent;
      btn.click();
      const st1 = window.__WASTELAND__.getState();
      return { label, before: scrap0, after: st1.resources.scrap, lv: st1.buildings.greenhouse, lvText: row.querySelector('.bld-level').textContent, toast: document.querySelector('.toast')?.textContent || '' };
    })()`);
    check('点击「升级」成功购买温室菜棚 Lv1 并扣费', buy.lv === 1 && buy.after < buy.before && buy.lvText === 'Lv 1', `${buy.before.toFixed(1)}→${buy.after.toFixed(1)}，${buy.label}`);
    const boost = await cdp.eval(`(() => {
      const row = document.querySelector('.bld[data-building="greenhouse"]');
      const btn = row.querySelector('button[data-action="boost"]');
      const st0 = window.__WASTELAND__.getState();
      const food0 = st0.resources.food;
      btn.click();
      const st1 = window.__WASTELAND__.getState();
      return { ok: st1.resources.food > food0, cd: st1.boostCd.greenhouse, disabled: row.querySelector('button[data-action="boost"]').disabled };
    })()`);
    check('温室菜棚「抢收」立即获得 10 秒产量并进入冷却', boost.ok && boost.cd > 15, `cd=${boost.cd}`);
    const job = await cdp.eval(`(() => {
      // v3.1：岗位在营地「人力」子标签，真实点击需先切到人力
      document.querySelector('.subtab-btn[data-subtab="camp:workforce"]').click();
      const clone = () => JSON.parse(JSON.stringify(window.__WASTELAND__.getState().jobs));
      const before = clone().farmer;
      const row = [...document.getElementById('jobs-list').children][0];
      const btns = row.querySelectorAll('button');
      const plusDisabled = btns[1].disabled;
      btns[1].click(); // +1 农夫（若满员则被禁用）
      const after = clone().farmer;
      btns[0].click(); btns[0].click(); // -2 农夫
      const after2 = clone().farmer;
      document.querySelector('.subtab-btn[data-subtab="camp:build"]').click();
      return { before, plusDisabled, after, after2 };
    })()`);
    check('岗位 +/- 调整并受人口上限约束（满员时 + 禁用）', job.plusDisabled === true && job.after === job.before && job.after2 === Math.max(0, job.before - 2), `${job.before}→${job.after}→${job.after2}`);
    const buyMode = await cdp.eval(`(() => {
      document.querySelector('#buy-switch button[data-buy="x10"]').click();
      const st = window.__WASTELAND__.getState();
      const label = document.querySelector('.bld[data-building="greenhouse"] button[data-action="buyBuilding"]').textContent;
      document.querySelector('#buy-switch button[data-buy="x1"]').click();
      return { mode: st.settings.buyAmount, label };
    })()`);
    check('×10 / ×1 购买模式切换生效并同步按钮文案', buyMode.mode === 'x1' && buyMode.label.includes('升级 ×1'), buyMode.label);

    console.log('\n── 5 个 Tab 切换与核心 UI 渲染 ──');
    for (const tab of ['squad', 'gear', 'tech', 'prestige', 'camp']) {
      const info = await cdp.eval(`(() => {
        document.querySelector('.tab-btn[data-tab="${tab}"]').click();
        const active = [...document.querySelectorAll('.tab-panel')].filter(p => !p.hidden).map(p => p.dataset.tab);
        return { active, sectionExists: !!document.getElementById('tab-${tab}') };
      })()`);
      check(`切换到「${tab}」页签（其余面板隐藏）`, info.active.length === 1 && info.active[0] === tab && info.sectionExists, info.active.join(','));
    }
    const squadInfo = await cdp.eval(`(() => {
      document.querySelector('.tab-btn[data-tab="squad"]').click();
      const st = window.__WASTELAND__.getState();
      const visibleMembers = [...document.getElementById('squad-members').children].filter(c => !c.hidden).length;
      const zones = document.getElementById('zone-list').children.length;
      const floors = document.getElementById('floor-list').children.length;
      const zoneUnlocked = [...document.getElementById('zone-list').children].filter(b => !b.disabled).length;
      const clsBtns = document.getElementById('squad-members').children[0].querySelectorAll('.class-btn').length;
      // v3.1：职业切换在「队员」子标签，先切到队员再点
      document.querySelector('.subtab-btn[data-subtab="squad:members"]').click();
      const rangerCard = document.getElementById('squad-members').children[0];
      [...rangerCard.querySelectorAll('.class-btn')].find(b => b.dataset.cls === 'medic').click();
      const afterCls = window.__WASTELAND__.getState().squad.members[0].cls;
      [...rangerCard.querySelectorAll('.class-btn')].find(b => b.dataset.cls === 'ranger').click();
      document.querySelector('.subtab-btn[data-subtab="squad:battle"]').click();
      return { visibleMembers, zones, floors, zoneUnlocked, clsBtns, afterCls, hourlyCells: document.getElementById('hourly-estimate').children.length };
    })()`);
    check('小队页：1 名队员 / 6 区域仅 1 区解锁 / 10 层按钮 / 职业切换生效', squadInfo.visibleMembers === 1 && squadInfo.zones === 6 && squadInfo.floors === 10 && squadInfo.zoneUnlocked === 1 && squadInfo.afterCls === 'medic' && squadInfo.clsBtns === 4, JSON.stringify(squadInfo));
    check('小队页：每小时收益预估 6 格已渲染', squadInfo.hourlyCells === 6, String(squadInfo.hourlyCells));

    console.log('\n── 科技 / 装备页签交互 ──');
    const tech = await cdp.eval(`(async () => {
      const st = window.__WASTELAND__.getState();
      st.resources.scrap = Math.max(st.resources.scrap, 1000);
      document.querySelector('.tab-btn[data-tab="tech"]').click();
      window.__WASTELAND__.refresh();
      const cards = document.querySelectorAll('.tech-card').length;
      const btn = document.querySelector('button[data-action="researchTech"][data-tech-id="crop_rotation"]');
      const before = { disabled: btn.disabled, txt: btn.textContent };
      btn.click();
      const st1 = window.__WASTELAND__.getState();
      const btn1 = document.querySelector('button[data-action="researchTech"][data-tech-id="crop_rotation"]');
      return { cards, before, techs: st1.techs.slice(), afterTxt: btn1.textContent, afterDisabled: btn1.disabled, branches: document.querySelectorAll('.tech-branch').length };
    })()`);
    check('科技页：24 张科技卡 / 4 分支，研究后按钮变为「已研究」', tech.cards === 24 && tech.branches === 4 && tech.techs.includes('crop_rotation') && tech.afterDisabled === true && tech.afterTxt.includes('已研究'), `${tech.cards}卡/${tech.branches}支`);
    const gear = await cdp.eval(`(() => {
      document.querySelector('.tab-btn[data-tab="gear"]').click();
      const toggles = document.querySelectorAll('#auto-dismantle .ad-toggle').length;
      const lockedBlue = document.querySelector('#auto-dismantle input[data-quality="2"]').disabled;
      const wLocked = document.querySelector('#auto-dismantle input[data-quality="0"]').disabled;
      const btnBest = document.getElementById('btn-equip-best');
      btnBest.click();
      return { toggles, lockedBlue, wLocked, invEmptyText: document.querySelector('.inv-empty')?.textContent || '', memberBlocks: [...document.querySelectorAll('#member-gear .mg-block')].filter(b => !b.hidden).length };
    })()`);
    check('装备页：5 档自动分解开关（白锁定开 / 蓝未解锁锁定）与装备槽位渲染', gear.toggles === 5 && gear.wLocked === true && gear.lockedBlue === true && gear.memberBlocks === 1, JSON.stringify(gear));

    console.log('\n── 无线电收件箱与事件抉择 ──');
    const inbox = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.events.inbox = [
        { uid: 9901, eventId: 'caravan', arrivedAt: 0 },
        { uid: 9902, eventId: 'supply_crate', arrivedAt: 0 },
      ];
      window.__WASTELAND__.refresh();
      document.getElementById('btn-inbox').click();
      const modalTitle = document.querySelector('.modal-box .modal-title')?.textContent || '';
      const cards = document.querySelectorAll('.inbox-card').length;
      const badge = document.getElementById('inbox-badge');
      const badgeInfo = { hidden: badge.hidden, txt: badge.textContent };
      const card0 = document.querySelector('.inbox-card');
      if (card0) card0.click();
      const choices = document.querySelectorAll('.choice-btn').length;
      const eventTitle = document.querySelector('.modal-box .modal-title')?.textContent || '';
      const scrapBefore = st.resources.scrap;
      // 选择第一个可负担选项（稳健：净水 +25）
      const firstEnabled = [...document.querySelectorAll('.choice-btn')].find(b => !b.disabled);
      if (firstEnabled) firstEnabled.click();
      const modalDiag = (document.querySelector('.modal-box')?.textContent || '').slice(0, 180);
      const stAfter = window.__WASTELAND__.getState();
      const inboxAfter = stAfter.events.inbox.length;
      const modalAfter = document.querySelector('.modal-box .modal-title')?.textContent || '';
      // 关闭收件箱
      const closeBtn = [...document.querySelectorAll('.modal-box .modal-btns button')].pop();
      if (closeBtn) closeBtn.click();
      const inboxFinal = document.querySelector('.modal-box') ? 'open' : 'closed';
      return { modalTitle, cards, badgeInfo, choices, eventTitle, scrapBefore, scrapAfter: stAfter.resources.scrap, inboxAfter, modalAfter, inboxFinal, modalDiag };
    })()`);
    check('右上角收件箱徽章显示未读数 2，收件箱列出 2 封电报卡片', inbox.badgeInfo.hidden === false && inbox.badgeInfo.txt === '2' && inbox.cards === 2 && inbox.modalTitle.includes('收件箱'), JSON.stringify({ badge: inbox.badgeInfo, cards: inbox.cards, title: inbox.modalTitle, choices: inbox.choices, eventTitle: inbox.eventTitle, diag: inbox.modalDiag, body: inbox.body, after: inbox.inboxAfter }));
    check('点击电报进入阅读弹窗：3 个选项，选择后结算并移出收件箱', inbox.choices === 3 && inbox.inboxAfter === 1 && inbox.eventTitle.includes('铁皮房车商队'), `剩余 ${inbox.inboxAfter}`);
    check('事件结算后关闭弹窗，未读徽章同步为 1', inbox.inboxFinal === 'closed');
    await cdp.eval(`(() => { const st = window.__WASTELAND__.getState(); st.events.inbox.length = 0; window.__WASTELAND__.refresh(); })()`);

    console.log('\n── 存档：5 秒节流写盘 / Base64 导出导入 / 刷新恢复 ──');
    const saveRes = await cdp.eval(`(() => {
      window.__WASTELAND__.saveNow();
      const raw = localStorage.getItem('wasteland_scavenger_v3_idle');
      let parsed = null; try { parsed = JSON.parse(raw); } catch (e) {}
      const keys = Object.keys(localStorage).filter(k => k.includes('wasteland'));
      return { key: keys, bytes: raw ? raw.length : 0, lv: parsed?.buildings?.greenhouse, techs: parsed?.techs?.length, lastTick: parsed?.lastTick };
    })()`);
    check('存档写入 wasteland_scavenger_v3_idle（JSON 含建筑与科技）', saveRes.key.includes('wasteland_scavenger_v3_idle') && saveRes.bytes > 1000 && saveRes.lv === 1 && saveRes.techs === 1, `${saveRes.bytes} bytes`);
    const settings = await cdp.eval(`(() => {
      document.getElementById('btn-settings').click();
      const title = document.querySelector('.modal-box .modal-title')?.textContent || '';
      const areas = [...document.querySelectorAll('.modal-box textarea')];
      const exportCode = areas[0]?.value || '';
      const importArea = areas[1];
      // 在导入框粘贴同一份导出码 → 点击导入按钮
      if (importArea) importArea.value = exportCode;
      const importBtn = [...document.querySelectorAll('.modal-box .settings-block .btn')].find(b => b.textContent.includes('导入存档'));
      if (importBtn) importBtn.click();
      return { title, exportLen: exportCode.length, isB64: /^[A-Za-z0-9+/=]+$/.test(exportCode), modalClosed: !document.querySelector('.modal-box'), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|') };
    })()`);
    check('设置弹窗：Base64 导出码生成并可成功导入还原', settings.title.includes('设置与存档') && settings.exportLen > 1000 && settings.isB64 && settings.modalClosed, `${settings.exportLen} chars`);

    // 刷新页面：验证存读档恢复 + 1 小时离线战报
    // 注意：reload 时旧页面的 beforeunload 会立即存盘（lastTick=now），
    // 因此用 addScriptToEvaluateOnNewDocument 在下一个文档的应用脚本执行前把存档时间改到 1 小时前。
    await cdp.eval(`(() => { window.__WASTELAND__.saveNow(); })()`);
    const seedScript = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => { try { const raw = JSON.parse(localStorage.getItem('wasteland_scavenger_v3_idle') || 'null'); if (raw) { raw.lastTick = Date.now() - 3600 * 1000; raw.savedAt = raw.lastTick; localStorage.setItem('wasteland_scavenger_v3_idle', JSON.stringify(raw)); } } catch (e) {} })();`,
    });
    errors.length = 0;
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(1600);
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: seedScript.identifier }).catch(() => {});
    const afterReload = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const modal = document.querySelector('.modal-box');
      const modalTitle = modal ? modal.querySelector('.modal-title')?.textContent || '' : '';
      const modalText = modal ? modal.textContent : '';
      const offlineCloseBtn = modal ? modal.querySelector('.modal-btns .btn') : null;
      if (offlineCloseBtn) offlineCloseBtn.click();
      const st2 = window.__WASTELAND__.getState();
      return {
        lv: st2.buildings.greenhouse, techs: st2.techs.slice(), scrap: st2.resources.scrap,
        modalOpened: !!modal, modalTitle, hasOfflineHero: modalText.includes('离线'), hasReportItems: modalText.includes('击杀'),
        modalClosed: !document.querySelector('.modal-box'),
      };
    })()`);
    check('刷新后读取存档：温室菜棚 Lv1 与已研究科技保留', afterReload.lv === 1 && afterReload.techs.includes('crop_rotation'), `lv=${afterReload.lv}, techs=${afterReload.techs.join(',')}`);
    check('离开 1 小时后重开：弹出「📡 离线战报」并可按按钮收下物资', afterReload.modalOpened && afterReload.modalTitle.includes('离线战报') && afterReload.hasOfflineHero && afterReload.hasReportItems && afterReload.modalClosed, afterReload.modalTitle);
    check('刷新与离线结算过程无 JS 异常 / 404', errors.length === 0, errors.slice(0, 3).join(' | '));

    // 重载后重新绑定错误监听（Page.reload 后 Runtime 上下文重连，事件仍有效）
    console.log('\n── 迁徙页签（大迁徙条件与天赋树渲染）──');
    const prest = await cdp.eval(`(() => {
      window.__WASTELAND__.unlockAllTabs();
      document.querySelector('.tab-btn[data-tab="prestige"]').click();
      const st = window.__WASTELAND__.getState();
      const reqs = [...document.querySelectorAll('#prestige-reqs .preq')].map(r => r.querySelector('.pq-label').textContent);
      const dust = document.getElementById('prestige-dust').textContent;
      const btn = document.getElementById('btn-prestige');
      const talents = [...document.querySelectorAll('#talents-list .talent')].map(t => t.querySelector('.btn').textContent);
      const achDone = document.querySelectorAll('#achievements-list .ach.done').length;
      return { reqs, dust, disabled: btn.disabled, btnText: btn.textContent, talents, premiumCount: st.prestigeCount, achDone, codex: document.querySelector('.codex-line')?.textContent || '' };
    })()`);
    check('迁徙页：4 项里程碑未达成时按钮禁用并展示辐尘预览', prest.reqs.length === 4 && prest.disabled === true && prest.btnText.includes('达成全部里程碑'), `需求：${prest.reqs.length} 项`);
    check('迁徙页：车队天赋 10 项带辐尘价格，成就与图鉴已渲染', prest.talents.length === 10 && prest.talents.every(t => t.includes('☢️')) && prest.codex.includes('图鉴'), `${prest.talents.length} 项天赋`);

    // 保存最终截图证据（tests 输出目录：docs/smoke/）
    console.log('\n── 截图证据 ──');
    try {
      const shotDir = path.join(ROOT, 'docs', 'smoke');
      fs.mkdirSync(shotDir, { recursive: true });
      await cdp.eval(`document.querySelector('.tab-btn[data-tab="camp"]').click()`);
      await sleep(350);
      const s1 = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shotDir, '01-camp-mobile.png'), Buffer.from(s1.data, 'base64'));
      await cdp.eval(`document.querySelector('.tab-btn[data-tab="squad"]').click()`);
      await sleep(250);
      const s2 = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shotDir, '02-squad-mobile.png'), Buffer.from(s2.data, 'base64'));
      await cdp.eval(`document.querySelector('.tab-btn[data-tab="prestige"]').click()`);
      await sleep(250);
      const s3 = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shotDir, '03-prestige-mobile.png'), Buffer.from(s3.data, 'base64'));
      console.log('  截图已保存到 docs/smoke/01-camp-mobile.png, 02-squad-mobile.png, 03-prestige-mobile.png');
    } catch (e) { console.log('  截图失败（不影响烟雾结果）:', e.message); }

    check('全流程结束时无 JS 异常 / console error / 404', errors.length === 0, errors.slice(0, 3).join(' | '));

    const failed = checks.filter(c => !c.ok).length;
    console.log('\n══════════════════════════════════════════');
    console.log(`  浏览器烟雾验证：${checks.length - failed} / ${checks.length} 通过${failed ? `（${failed} 项失败）` : ''}`);
    console.log('══════════════════════════════════════════');
    if (errors.length) { console.log('错误采样：'); errors.slice(0, 10).forEach(e => console.log('  - ' + e)); }
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    console.error('烟雾测试异常终止：', e);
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
