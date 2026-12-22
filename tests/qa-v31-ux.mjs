#!/usr/bin/env node
// 《废土拾荒》v3.1「一眼懂 · 去文字大瘦身」专项验收（零依赖：内置静态 HTTP 服务 + 本机 Chrome/Edge headless CDP）
// 运行：node tests/qa-v31-ux.mjs
// 覆盖：目标引导条（去看看/脉冲/领奖推进/老存档快进）、渐进解锁页签（含 toast 与 unlockAllTabs）、
//       页内子标签（营地建设/人力，小队战况/队员）、行动红点 6 项条件、资源详情 details 折叠与状态色点、
//       文字瘦身核查，并拍摄 docs/v3.1-ux/ 4 张 390×844 实机截图。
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

function makeOldSaveJson() {
  const s = createInitialState(Date.now() - 3600 * 1000, { seed: 9001 });
  s.resources = { food: 5000, water: 5000, scrap: 5000, power: 2000, parts: 1000, data: 500, chips: 50, dust: 0 };
  s.survivors = 6;
  s.jobs = { farmer: 2, water: 1, scavenger: 2, technician: 1 };
  s.buildings = { greenhouse: 5, well: 3, scrapyard: 4, wind: 1, partsFactory: 2, research: 1, tactical: 1, ark: 0 };
  s.techs = ['crop_rotation', 'water_filter', 'squad_doctrine', 'squad_expand_2', 'auto_farm', 'auto_advance'];
  s.runStats.scrapEarned = 40000; s.runStats.techsResearched = 6; s.runStats.kills = 120; s.runStats.buildingsBought = 20;
  s.progress = {
    zone: 2, floor: 5, maxFloorByZone: [10, 10, 5, 0, 0, 0], unlockedZones: 3,
    bossCleared: [true, true, false, false, false, false], zonesCleared: 2, blocked: null,
  };
  syncSquad(s);
  ensureHp(s, true);
  s.squad.members[0].gear.weapon = { id: 'old_w', slot: 'weapon', quality: 3, tier: 3, enh: 0, stats: { atk: 40, hp: 0, crit: 0.08, loot: 0, campProd: 0, offline: 0, power: 0 } };
  s.inventory = [{ id: 'old_armor', slot: 'armor', quality: 2, tier: 2, enh: 0, stats: { atk: 0, hp: 60, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 } }];
  const raw = JSON.parse(serializeState(s, Date.now() - 1000));
  delete raw.goals;
  delete raw.unlockedTabs;
  return JSON.stringify(raw);
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) { console.error('未找到 Chrome/Edge，可设置 CHROME_PATH 环境变量'); process.exit(2); }
  const { server, port } = await startServer();
  const debugPort = 9333 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-v31-'));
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
        errors.push('loadingFailed: ' + msg.params.errorText);
      }
    };
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const url = `http://127.0.0.1:${port}/index.html`;

    const reloadWithSeed = async (source) => {
      const s = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
      await cdp.send('Page.reload', { ignoreCache: true });
      await sleep(450);
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.identifier }).catch(() => {});
    };
    const resetFresh = async () => {
      await cdp.send('Page.navigate', { url }).catch(() => {});
      await sleep(500);
      await reloadWithSeed(`(() => { try { localStorage.clear(); } catch (e) {} })();`);
      await sleep(1000);
      await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
      await sleep(120);
    };
    const capture = async (name) => {
      await sleep(320);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const dir = path.join(ROOT, 'docs', 'v3.1-ux');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, name), Buffer.from(shot.data, 'base64'));
      return shot.data.length;
    };

    await cdp.send('Page.navigate', { url });
    await sleep(1400);
    await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
    await sleep(150);

    // =====================================================================
    console.log('\n── A. 全新开局首屏：2 个底部 Tab + 目标引导条 + 极简文字 ──');
    const init = await cdp.eval(`(() => {
      const visTabs = [...document.querySelectorAll('#tabbar .tab-btn')].filter(b => !b.hidden).map(b => b.dataset.tab);
      const goal = document.getElementById('goal-bar');
      const gr = goal.getBoundingClientRect();
      const gbtn = document.getElementById('btn-goal');
      const det = document.getElementById('supply-details');
      const vis = (el) => !!(el && el.checkVisibility && el.checkVisibility());
      const supplyVisible = [...document.querySelectorAll('#supply-cards .supply-card')].some(vis);
      const supplyLineVisible = vis(document.getElementById('supply-line'));
      return {
        visTabs, totalTabs: document.querySelectorAll('#tabbar .tab-btn').length,
        goalExists: !!goal, goalHeight: gr.height, goalText: goal.querySelector('.goal-text')?.textContent || '',
        goalNums: goal.querySelector('.goal-nums')?.textContent || '', goalBtn: gbtn?.textContent || '',
        supplyOpen: det?.open === true, supplyVisible, supplyLineVisible,
        resDots: [...document.querySelectorAll('#resource-bar .res:not([hidden]) .res-dot')].map(d => d.className),
        bldDesc: document.querySelectorAll('.bld-desc').length,
        jobDesc: document.querySelectorAll('.job-desc').length,
        memberDesc: document.querySelectorAll('.member-desc').length,
        tbDesc: document.querySelectorAll('.tb-desc').length,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        subtabBtns: [...document.querySelectorAll('.subtab-btn')].map(b => b.dataset.subtab),
        activePanel: document.querySelector('.tab-panel:not([hidden])')?.dataset.tab,
        activeSub: [...document.querySelectorAll('.subpanel')].filter(p => p.getClientRects().length > 0).map(p => p.dataset.subpanel),
        buildDot: document.querySelector('[data-dot="build"]').hidden,
        campTabDot: document.querySelector('[data-dot="camp"]').hidden,
        workforceDot: document.querySelector('[data-dot="workforce"]').hidden,
      };
    })()`);
    check('全新开局底部仅显示 营地 / 小队 2 个 Tab（DOM 保留 5 个）', JSON.stringify(init.visTabs) === JSON.stringify(['camp', 'squad']) && init.totalTabs === 5, init.visTabs.join(','));
    check('顶部目标引导条存在且紧凑（高 ≤ 44px）', init.goalExists && init.goalHeight > 0 && init.goalHeight <= 44 && init.goalText === '收集废料或抢收一次' && init.goalNums === '0/1' && init.goalBtn.includes('去看看'), `h=${init.goalHeight.toFixed(1)}px, "${init.goalText}" ${init.goalNums} [${init.goalBtn}]`);
    check('补给详情默认折叠，主界面不再常驻 3 大长文卡与补给说明条', init.supplyOpen === false && init.supplyVisible === false && init.supplyLineVisible === false, JSON.stringify({ open: init.supplyOpen, cards: init.supplyVisible, line: init.supplyLineVisible }));
    check('常驻文字瘦身：bld-desc / job-desc / member-desc / tb-desc 全部移除', init.bldDesc === 0 && init.jobDesc === 0 && init.memberDesc === 0 && init.tbDesc === 0, JSON.stringify({ bld: init.bldDesc, job: init.jobDesc, member: init.memberDesc, tb: init.tbDesc }));
    check('资源卡微型状态色点（食/水/废料/幸存者；食水绿色充足）', init.resDots.length === 2 && init.resDots.every(c => c.includes('full')), init.resDots.join(' | '));
    check('子标签结构：营地(建设/人力/协议/奇观) + 小队(战况/队员)，默认 营地·建设', JSON.stringify(init.subtabBtns) === JSON.stringify(['camp:build', 'camp:workforce', 'camp:protocol', 'camp:wonders', 'squad:battle', 'squad:members']) && init.activePanel === 'camp' && JSON.stringify(init.activeSub) === JSON.stringify(['camp:build']), init.activeSub.join(','));
    check('初始行动红点：建设/营地亮起，人力与其它隐藏', init.buildDot === false && init.campTabDot === false && init.workforceDot === true, JSON.stringify({ build: !init.buildDot, camp: !init.campTabDot, workforce: !init.workforceDot }));
    check('首屏无横向溢出 & 无 JS 异常/404', init.overflowX <= 1 && errors.length === 0, `overflowX=${init.overflowX}, errors=${errors.length}`);
    await capture('01-newgame-first-screen.png');

    // =====================================================================
    console.log('\n── B. 资源详情折叠 + 状态色点 + 营地「人力」子标签 ──');
    const detail = await cdp.eval(`(() => {
      document.querySelector('.subtab-btn[data-subtab="camp:workforce"]').click();
      const workforceVisible = document.getElementById('jobs-list').getClientRects().length > 0;
      const buildHidden = document.querySelector('[data-subpanel="camp:build"]').hidden;
      const sel = document.querySelector('.subtab-btn[data-subtab="camp:workforce"]').getAttribute('aria-selected');
      // 点击顶部食物资源卡 → 展开 details
      document.querySelector('#resource-bar .res[data-res="food"]').click();
      const det = document.getElementById('supply-details');
      const opened = det.open;
      const cards = [...document.querySelectorAll('#supply-cards .sc-main')].map(e => e.textContent);
      const subs = [...document.querySelectorAll('#supply-cards .sc-sub')].map(e => e.textContent);
      const note = document.querySelector('#supply-line .supply-note')?.textContent || '';
      const visibleCards = [...document.querySelectorAll('#supply-cards .supply-card')].filter(c => c.getClientRects().length > 0).length;
      const overflowX = document.documentElement.scrollWidth - window.innerWidth;
      // 状态色点：断供 → dry（v4.3：首轮前 12h 有 75% 补给保底，此处切到非首轮验证原始干涸档位）
      const st = window.__WASTELAND__.getState();
      const saved = { food: st.resources.food, water: st.resources.water, prestigeCount: st.prestigeCount };
      st.prestigeCount = 1;
      st.resources.food = 0; st.resources.water = 0;
      window.__WASTELAND__.refresh();
      const dryDots = [...document.querySelectorAll('#resource-bar .res:not([hidden]) .res-dot')].map(d => d.className);
      st.prestigeCount = saved.prestigeCount;
      st.resources.food = saved.food; st.resources.water = saved.water;
      window.__WASTELAND__.refresh();
      return { workforceVisible, buildHidden, sel, opened, cards, subs, note, visibleCards, overflowX, dryDots };
    })()`);
    check('营地「人力」子标签切换生效（建设隐藏 / 岗位可见 / aria-selected）', detail.workforceVisible && detail.buildHidden && detail.sel === 'true', `sel=${detail.sel}`);
    check('点击顶部资源卡展开补给明细：3 张明细卡可见且动态值无重复单位', detail.opened && detail.visibleCards === 3 && detail.cards.length === 3 && detail.cards.every(t => !t.includes('/s /s')) && detail.subs.every(t => t.includes('产') && t.includes('耗') && t.includes('存')) && detail.note.includes('综合效率') && detail.note.includes('小队休整'), detail.note);
    check('断供时顶部资源色点切换为枯竭红（dry）', detail.dryDots.length === 2 && detail.dryDots.every(c => c.includes('dry')), detail.dryDots.join(' | '));
    check('展开补给明细 + 人力子标签时无横向溢出', detail.overflowX <= 1, `overflowX=${detail.overflowX}`);
    await capture('02-camp-workforce-subtab.png');
    const closed = await cdp.eval(`(() => { document.querySelector('#supply-details summary').click(); const open = document.getElementById('supply-details').open; document.querySelector('.subtab-btn[data-subtab="camp:build"]').click(); return { open, buildVisible: document.querySelector('[data-subpanel="camp:build"]').getClientRects().length > 0 }; })()`);
    check('再次点击补给明细 summary 可折叠收起，并切回建设子标签', closed.open === false && closed.buildVisible === true, JSON.stringify(closed));

    console.log('\n── C. 小队「战况 / 队员」子标签 + 战况首屏打怪与紧凑收益 ──');
    const squad = await cdp.eval(`(() => {
      document.querySelector('.tab-btn[data-tab="squad"]').click();
      const battleVisible = document.querySelector('[data-subpanel="squad:battle"]').getClientRects().length > 0;
      const membersHidden = document.querySelector('[data-subpanel="squad:members"]').hidden;
      const zones = document.getElementById('zone-list').children.length;
      const floors = document.getElementById('floor-list').children.length;
      const hourly = document.getElementById('hourly-estimate').children.length;
      // 加速进入首场遭遇，验证战况子标签直达战斗
      const st = window.__WASTELAND__.getState();
      st.combat.mode = 'search'; st.combat.timer = 0.05;
      window.__WASTELAND__.refresh();
      document.querySelector('.subtab-btn[data-subtab="squad:members"]').click();
      const memberVisible = document.getElementById('squad-members').getClientRects().length > 0;
      const classLabels = [...document.querySelectorAll('#squad-members .member .class-btn')].filter(b => b.closest('.member').getClientRects().length > 0).map(b => b.querySelector('span:last-child').textContent);
      document.querySelector('.subtab-btn[data-subtab="squad:battle"]').click();
      return { battleVisible, membersHidden, zones, floors, hourly, memberVisible, classLabels };
    })()`);
    check('小队默认「战况」子标签：区域 / 层数 / 6 格收益齐全，队员子标签隐藏', squad.battleVisible && squad.membersHidden && squad.zones === 6 && squad.floors === 10 && squad.hourly === 6, JSON.stringify({ zones: squad.zones, floors: squad.floors, hourly: squad.hourly }));
    check('小队「队员」子标签可切出，职业简称仍为 游侠 / 护卫 / 医官 / 技师', squad.memberVisible && JSON.stringify(squad.classLabels) === JSON.stringify(['游侠', '护卫', '医官', '技师']), squad.classLabels.join('/'));
    // 等待进入战斗后拍摄 03 截图
    let fighting = null;
    for (let i = 0; i < 25; i++) {
      await sleep(220);
      fighting = await cdp.eval(`(() => ({ status: document.getElementById('combat-status')?.textContent || '', enemyShown: [...document.querySelectorAll('#enemy-list .enemy-row')].some(r => !r.hidden), overflowX: document.documentElement.scrollWidth - window.innerWidth }))()`);
      if (fighting.enemyShown) break;
    }
    check('小队·战况子标签首屏直达打怪（战斗状态与敌人血条出现）且无横向溢出', !!fighting && fighting.enemyShown && fighting.overflowX <= 1, fighting ? fighting.status.slice(0, 28) : '');
    await capture('03-squad-battle-subtab.png');

    // =====================================================================
    console.log('\n── D. 目标引导链：去看看 → 脉冲高亮 → 领奖 → 推进下一条 ──');
    await resetFresh();
    const goalFlow = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const out = {};
      out.start = { idx: st.goals.current, title: document.querySelector('.goal-text').textContent, btn: document.getElementById('btn-goal').textContent };
      // 去看看 → 脉冲高亮温室菜棚
      document.getElementById('btn-goal').click();
      const pulseEl = document.querySelector('.goal-pulse');
      out.pulseMatch = !!pulseEl && pulseEl.matches('.bld[data-building="greenhouse"]');
      out.pulseVisible = pulseEl ? pulseEl.getClientRects().length > 0 : false;
      out.activeTabAfterGo = document.querySelector('.tab-panel:not([hidden])')?.dataset.tab;
      // 买温室菜棚 Lv1 → 目标 1/2 完成
      const scrap0 = st.resources.scrap;
      document.querySelector('.bld[data-building="greenhouse"] button[data-action="buyBuilding"]').click();
      out.bought = st.buildings.greenhouse;
      out.claimState1 = { cls: document.getElementById('btn-goal').className, text: document.getElementById('btn-goal').textContent };
      const scrapBeforeClaim = st.resources.scrap;
      document.getElementById('btn-goal').click();
      out.afterClaim1 = { idx: st.goals.current, scrapDelta: +(st.resources.scrap - scrapBeforeClaim).toFixed(2), done: { ...st.goals.done } };
      out.claimState2 = { text: document.getElementById('btn-goal').textContent, title: document.querySelector('.goal-text').textContent };
      document.getElementById('btn-goal').click(); // claim goal2
      out.afterClaim2 = { idx: st.goals.current, title: document.querySelector('.goal-text').textContent, btn: document.getElementById('btn-goal').textContent };
      document.getElementById('btn-goal').click(); // claim goal3 (all assigned 4/4)
      out.afterClaim3 = { idx: st.goals.current, title: document.querySelector('.goal-text').textContent, btn: document.getElementById('btn-goal').textContent };
      // 下一条未完成：去看看 → 切到小队·战况并高亮便利店
      document.getElementById('btn-goal').click();
      const pulse2 = document.querySelector('.goal-pulse');
      out.go2 = {
        activeTab: document.querySelector('.tab-panel:not([hidden])')?.dataset.tab,
        activeSub: [...document.querySelectorAll('.subpanel')].filter(p => p.getClientRects().length > 0).map(p => p.dataset.subpanel)[0],
        pulseZone: !!document.querySelector('.zone-btn[data-zone="0"].goal-pulse'),
        pulseCount: document.querySelectorAll('.goal-pulse').length,
      };
      return out;
    })()`);
    check('目标条初始显示第 1 条；「去看看」切到对应页并给目标元素 1.5s 脉冲高亮', goalFlow.start.idx === 0 && goalFlow.start.title === '收集废料或抢收一次' && goalFlow.pulseMatch && goalFlow.pulseVisible && goalFlow.activeTabAfterGo === 'camp', JSON.stringify(goalFlow.start));
    check('达成目标后按钮变亮琥珀领奖态（领 +20 废料）', goalFlow.claimState1.cls.includes('claim') && goalFlow.claimState1.text.includes('领 +20') && goalFlow.claimState1.text.includes('废料'), goalFlow.claimState1.text);
    check('点击领奖发放奖励并无缝推进下一条（+20 废料 → 升级温室菜棚）', goalFlow.afterClaim1.idx === 1 && Math.abs(goalFlow.afterClaim1.scrapDelta - 20) < 0.01 && goalFlow.afterClaim1.done.first_action === true && goalFlow.claimState2.title === '升级温室菜棚 Lv.1', `Δscrap=${goalFlow.afterClaim1.scrapDelta}`);
    check('连续领奖推进（温室 Lv.1 已达标 → 全员上岗 4/4 已达标 → 下一条赢下便利店首战）', goalFlow.afterClaim2.idx === 2 && goalFlow.afterClaim3.idx === 3 && goalFlow.afterClaim3.title === '赢下便利店首战' && goalFlow.afterClaim3.btn.includes('去看看'), `${goalFlow.afterClaim2.title} → ${goalFlow.afterClaim3.title}`);
    check('未完成目标点「去看看」自动切小队·战况子标签并高亮便利店', goalFlow.go2.activeTab === 'squad' && goalFlow.go2.activeSub === 'squad:battle' && goalFlow.go2.pulseZone, JSON.stringify(goalFlow.go2));

    // =====================================================================
    console.log('\n── E. 页签渐进解锁（条件 / toast / 永久保存 / unlockAllTabs） + 行动红点 6 项 ──');
    await resetFresh();
    const unlock = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const vis = () => [...document.querySelectorAll('#tabbar .tab-btn')].filter(b => !b.hidden).map(b => b.dataset.tab);
      const out = { start: vis() };
      const toasts = () => [...document.querySelectorAll('.toast')].map(t => t.textContent).join('|');
      // 1) 装备：芯片 ≥ 10
      st.resources.chips = 10; window.__WASTELAND__.refresh();
      out.gearByChips = { tabs: vis(), unlocked: st.unlockedTabs.slice(), toast: toasts() };
      // 2) 科技：累计废料 ≥ 60
      st.unlockedTabs = ['camp', 'squad']; st.resources.chips = 0; st.inventory = [];
      st.runStats.scrapEarned = 60; window.__WASTELAND__.refresh();
      out.techByScrap = { tabs: vis(), toast: toasts() };
      // 3) 科技：建筑总等级 ≥ 3
      st.unlockedTabs = ['camp', 'squad']; st.runStats.scrapEarned = 0;
      st.buildings.greenhouse = 1; st.buildings.well = 1; st.buildings.scrapyard = 1; window.__WASTELAND__.refresh();
      out.techByLevels = { tabs: vis(), toast: toasts() };
      // 4) 迁徙：通关 T1
      st.unlockedTabs = ['camp', 'squad']; st.progress.bossCleared[0] = true; window.__WASTELAND__.refresh();
      out.prestigeByBoss = { tabs: vis(), toast: toasts() };
      // 5) 迁徙：历史辐尘 > 0
      st.unlockedTabs = ['camp', 'squad']; st.progress.bossCleared[0] = false; st.meta.dustEarned = 5; window.__WASTELAND__.refresh();
      out.prestigeByDust = { tabs: vis(), toast: toasts() };
      // unlockAllTabs 调试接口
      st.unlockedTabs = ['camp', 'squad']; window.__WASTELAND__.refresh();
      const ret = window.__WASTELAND__.unlockAllTabs();
      out.unlockAll = { ret, tabs: vis(), unlocked: st.unlockedTabs.slice() };
      return out;
    })()`);
    check('渐进解锁：开局仅 营地/小队，条件满足自动解锁并弹清爽 toast', JSON.stringify(unlock.start) === JSON.stringify(['camp', 'squad']) && unlock.gearByChips.tabs.includes('gear') && unlock.gearByChips.toast.includes('新页签解锁：装备') && unlock.techByScrap.tabs.includes('tech') && unlock.techByScrap.toast.includes('新页签解锁：科技'), JSON.stringify(unlock.gearByChips.tabs));
    check('科技可用「建筑总等级 ≥ 3」解锁；迁徙可用「通关 T1」或「历史辐尘 > 0」解锁', unlock.techByLevels.tabs.includes('tech') && unlock.prestigeByBoss.tabs.includes('prestige') && unlock.prestigeByBoss.toast.includes('新页签解锁：迁徙') && unlock.prestigeByDust.tabs.includes('prestige'), `techByLevels=${unlock.techByLevels.tabs.join(',')}`);
    check('unlockAllTabs() 调试接口返回并显示全部 5 个页签', unlock.unlockAll.ret.length === 5 && unlock.unlockAll.tabs.length === 5 && unlock.unlockAll.unlocked.length === 5, unlock.unlockAll.tabs.join(','));
    // 解锁持久化：saveNow + 刷新
    await cdp.eval(`window.__WASTELAND__.saveNow()`);
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(1200);
    const persisted = await cdp.eval(`(() => ({ tabs: [...document.querySelectorAll('#tabbar .tab-btn')].filter(b => !b.hidden).map(b => b.dataset.tab), unlocked: window.__WASTELAND__.getState().unlockedTabs.slice() }))()`);
    check('已解锁页签写入存档，刷新后仍保留', persisted.tabs.length === 5 && persisted.unlocked.length === 5, persisted.tabs.join(','));

    // 行动红点 6 项条件（新开一局干净状态）
    await resetFresh();
    const dots1 = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const d = (k) => !document.querySelector('[data-dot="' + k + '"]').hidden;
      const out = {};
      out.init = { build: d('build'), camp: d('camp'), workforce: d('workforce'), battle: d('battle'), gear: d('gear'), tech: d('tech'), prestige: d('prestige') };
      // 资源清零 → 买不起任何建筑 → build/camp 红点熄灭
      const saved = { ...st.resources };
      Object.assign(st.resources, { food: 0, water: 0, scrap: 0, power: 0, parts: 0, data: 0, chips: 0, dust: 0 });
      window.__WASTELAND__.refresh();
      out.noBuild = { build: d('build'), camp: d('camp') };
      Object.assign(st.resources, saved);
      // 闲置人口 → 人力/营地红点
      st.jobs.farmer = 1; window.__WASTELAND__.refresh();
      out.idle = { workforce: d('workforce'), camp: d('camp') };
      st.jobs.farmer = 2;
      // 小队/战况：T1 第 10 层待挑战 BOSS / 新解锁区域
      st.progress.maxFloorByZone[0] = 10; window.__WASTELAND__.refresh();
      out.bossReady = { battle: d('battle'), squad: d('squad') };
      st.progress.bossCleared[0] = true; st.progress.maxFloorByZone[1] = 1; st.progress.unlockedZones = 2; window.__WASTELAND__.refresh();
      out.newZone = { battle: d('battle'), squad: d('squad') };
      st.progress.bossCleared[0] = false; st.progress.maxFloorByZone = [1, 0, 0, 0, 0, 0]; st.progress.unlockedZones = 1;
      // 装备：背包里有比已穿戴更优装备（且满足解锁）
      st.squad.members[0].gear.weapon = { id: 'd_weak', slot: 'weapon', quality: 0, tier: 1, enh: 0, stats: { atk: 1, hp: 0, crit: 0, loot: 0, campProd: 0, offline: 0, power: 0 } };
      window.__WASTELAND__.refresh();
      const beforeEquip = { gearTab: d('gear'), gearDot: d('gear') ? (!document.querySelector('[data-dot="gear"]').hidden) : null };
      out.beforeBetter = { gearDot: !document.querySelector('[data-dot="gear"]').hidden };
      st.inventory.push({ id: 'd_better', slot: 'weapon', quality: 3, tier: 4, enh: 0, stats: { atk: 50, hp: 0, crit: 0.1, loot: 0, campProd: 0, offline: 0, power: 0 } });
      window.__WASTELAND__.refresh();
      out.betterGear = { gearTabVisible: !document.querySelector('.tab-btn[data-tab="gear"]').hidden, gearDot: !document.querySelector('[data-dot="gear"]').hidden };
      // 科技：可研究科技时点亮；资源不足时熄灭
      st.unlockedTabs = Array.from(new Set([...st.unlockedTabs, 'tech'])); st.techs = ['crop_rotation']; // 先满足解锁条件
      Object.assign(st.resources, { scrap: 0, food: 0, water: 0, power: 0, parts: 0, data: 0 });
      window.__WASTELAND__.refresh();
      out.techNoAfford = !document.querySelector('[data-dot="tech"]').hidden;
      Object.assign(st.resources, { scrap: 1000 });
      window.__WASTELAND__.refresh();
      out.techAfford = !document.querySelector('[data-dot="tech"]').hidden;
      // 迁徙：买得起车队天赋时点亮
      st.meta.dustEarned = 10; st.resources.dust = 10;
      window.__WASTELAND__.refresh();
      out.prestigeTalent = !document.querySelector('[data-dot="prestige"]').hidden;
      st.resources.dust = 0; st.meta.dustEarned = 0; window.__WASTELAND__.refresh();
      out.prestigeNone = !document.querySelector('[data-dot="prestige"]').hidden;
      return out;
    })()`);
    check('红点：初始建设/营地亮起；资源清零后买不起建筑即熄灭', dots1.init.build === true && dots1.init.camp === true && dots1.noBuild.build === false && dots1.noBuild.camp === false, JSON.stringify(dots1.init));
    check('红点：有闲置人口 → 人力与营地亮起', dots1.idle.workforce === true && dots1.idle.camp === true);
    check('红点：待挑战 BOSS 或新解锁区域 → 战况与小队亮起', dots1.bossReady.battle === true && dots1.bossReady.squad === true && dots1.newZone.battle === true && dots1.newZone.squad === true);
    check('红点：背包装备优于已穿戴 → 装备亮起', dots1.betterGear.gearTabVisible === true && dots1.betterGear.gearDot === true);
    check('红点：有可研究科技 → 科技亮起，资源不足熄灭', dots1.techNoAfford === false && dots1.techAfford === true);
    check('红点：买得起车队天赋 → 迁徙亮起，无资源且不满足门槛时熄灭', dots1.prestigeTalent === true && dots1.prestigeNone === false);

    // =====================================================================
    console.log('\n── F. 老存档兼容（v3.0 无 goals/unlockedTabs）与中期截图 ──');
    const oldJson = makeOldSaveJson();
    await reloadWithSeed(`(() => { try { localStorage.clear(); localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(oldJson)}); } catch (e) {} })();`);
    await sleep(1200);
    // 关闭可能出现的欢迎/离线弹窗（旧档无离线）
    await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
    const old = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const visTabs = [...document.querySelectorAll('#tabbar .tab-btn')].filter(b => !b.hidden).map(b => b.dataset.tab);
      return {
        goalsCurrent: st.goals?.current, doneFirst: !!st.goals?.done?.first_action, donePhase2: !!st.goals?.done?.phase2,
        title: document.querySelector('.goal-text')?.textContent || '', nums: document.querySelector('.goal-nums')?.textContent || '',
        visTabs, unlocked: st.unlockedTabs.slice(), prestigeDone: !!st.goals?.done?.first_prestige,
      };
    })()`);
    check('v3.0 老存档自动快进已完成历史目标（停在「强化芯片或解锁分解」）', old.goalsCurrent === 11 && old.doneFirst === true && old.donePhase2 === true && old.title === '强化芯片或解锁分解' && old.prestigeDone === false, `current=${old.goalsCurrent}, title=${old.title} ${old.nums}`);
    check('v3.0 老存档按当前进度自动补齐全部 5 个页签', JSON.stringify(old.visTabs) === JSON.stringify(['camp', 'squad', 'gear', 'tech', 'prestige']), old.visTabs.join(','));

    // 中期状态：全 5 Tab + 行动红点 + 新目标（04-midgame-all-tabs.png）
    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.jobs.scavenger = 1; // 制造 1 名闲置 → 人力红点
      st.resources.dust = 10; st.meta.dustEarned = 12; // 车队天赋可买 → 迁徙红点
      Object.assign(st.resources, { scrap: Math.max(st.resources.scrap, 5000), food: Math.max(st.resources.food, 3000), water: Math.max(st.resources.water, 3000), parts: Math.max(st.resources.parts, 1000), data: Math.max(st.resources.data, 500) });
      window.__WASTELAND__.refresh();
      document.querySelector('.tab-btn[data-tab="camp"]').click();
      document.querySelector('.subtab-btn[data-subtab="camp:build"]').click();
      window.__WASTELAND__.refresh();
    })()`);
    await sleep(300);
    const mid = await cdp.eval(`(() => {
      const visTabs = [...document.querySelectorAll('#tabbar .tab-btn')].filter(b => !b.hidden).map(b => b.dataset.tab);
      const dots = ['camp', 'squad', 'gear', 'tech', 'prestige', 'build', 'workforce', 'battle'].map(k => [k, !document.querySelector('[data-dot="' + k + '"]').hidden]);
      return { visTabs, dots, title: document.querySelector('.goal-text')?.textContent || '', overflowX: document.documentElement.scrollWidth - window.innerWidth };
    })()`);
    check('中期截图状态：5 Tab 全开 + 目标条新目标 + 行动红点（营地/小队/科技/迁徙等）', mid.visTabs.length === 5 && mid.title === '强化芯片或解锁分解' && mid.overflowX <= 1 && mid.dots.filter(d => d[1]).length >= 4, JSON.stringify(Object.fromEntries(mid.dots)));
    await capture('04-midgame-all-tabs.png');

    check('全流程无 JS 异常 / console error / 404', errors.length === 0, errors.slice(0, 3).join(' | '));
    const failed = checks.filter(c => !c.ok).length;
    console.log('\n══════════════════════════════════════════');
    console.log(`  v3.1 UX 专项验收：${checks.length - failed} / ${checks.length} 通过${failed ? `（${failed} 项失败）` : ''}`);
    console.log('══════════════════════════════════════════');
    if (errors.length) { console.log('错误采样：'); errors.slice(0, 10).forEach(e => console.log('  - ' + e)); }
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    console.error('v3.1 UX 专项验收异常终止：', e);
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
