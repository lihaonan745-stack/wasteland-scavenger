#!/usr/bin/env node
// 《废土拾荒》v3.3 营地扩充专项验收（零依赖：内置静态 HTTP 服务 + 本机 Chrome/Edge headless CDP）
// 运行：node tests/qa-v33-camp.mjs
// 覆盖：4/5/9 格资源卡 2 字中文名与语义色钩子；营地四子标签（建设/人力/协议/奇观）；
//       协议页广播招募/3 档运转策略/自动化总控/营地日志；奇观未解锁锁定态→Phase 2 解锁→
//       3 座 5 阶建造扣费与真实增益（粮水/工业/小队攻击/离线效率/数据与掉率/迁徙辐尘）→
//       大迁徙重置本轮阶数并保留里程碑；老档无 wonders/campMode 字段平滑兼容。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInitialState, SAVE_KEY } from '../js/engine/state.js';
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
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `（${detail}）` : ''}`);
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const approx = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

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

function makeOldSaveJson() {
  const s = createInitialState(Date.now() - 3600 * 1000, { seed: 9003 });
  const raw = JSON.parse(serializeState(s, Date.now() - 1000));
  delete raw.wonders;
  delete raw.campMode;
  if (raw.meta) { delete raw.meta.wondersBest; delete raw.meta.wondersUnlocked; }
  return JSON.stringify(raw);
}

async function main() {
  const chromePath = findChrome();
  if (!chromePath) { console.error('未找到 Chrome/Edge，可设置 CHROME_PATH 环境变量'); process.exit(2); }
  const { server, port } = await startServer();
  const debugPort = 9733 + Math.floor(Math.random() * 400);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wasteland-v33-'));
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
      await sleep(500);
      await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.identifier }).catch(() => {});
    };
    const resetFresh = async () => {
      await cdp.send('Page.navigate', { url }).catch(() => {});
      await sleep(450);
      await reloadWithSeed(`(() => { try { localStorage.clear(); } catch (e) {} })();`);
      await sleep(950);
      await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
      await sleep(120);
    };

    await cdp.send('Page.navigate', { url });
    await sleep(1300);
    await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
    await sleep(150);

    // =====================================================================
    console.log('\n── A. 顶部资源栏：4 / 5 / 9 格均常驻 2 字中文名 + 语义色钩子 ──');
    await resetFresh();
    const RES_SHORT = { food: '食物', water: '净水', scrap: '废料', survivors: '人口', power: '电力', parts: '零件', data: '数据', chips: '芯片', dust: '辐尘' };
    const readResBar = async () => cdp.eval(`(() => {
      const cells = [...document.querySelectorAll('#resource-bar .res:not([hidden])')];
      const cs = getComputedStyle(document.documentElement);
      return {
        count: cells.length,
        dataCount: document.getElementById('resource-bar').dataset.count,
        keys: cells.map(c => c.dataset.res),
        names: cells.map(c => c.querySelector('.res-name')?.textContent || ''),
        nameRendered: cells.map(c => {
          const n = c.querySelector('.res-name');
          if (!n) return false;
          const st = getComputedStyle(n);
          return n.getClientRects().length > 0 && st.display !== 'none' && st.visibility !== 'hidden';
        }),
        hooks: cells.map(c => c.classList.contains('res-color-' + c.dataset.res)),
        vars: Object.fromEntries(['food','water','scrap','survivors','chips','power','parts','data','dust'].map(k => [k, cs.getPropertyValue('--res-' + k).trim().toLowerCase()])),
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      };
    })()`);
    const res4 = await readResBar();
    check('4 格资源卡：食物/净水/废料/人口 2 字中文名全部渲染可见，且挂 data-res + res-color-* 钩子',
      res4.count === 4 && res4.dataCount === '4'
      && JSON.stringify(res4.keys) === JSON.stringify(['food', 'water', 'scrap', 'survivors'])
      && JSON.stringify(res4.names) === JSON.stringify(['食物', '净水', '废料', '人口'])
      && res4.nameRendered.every(Boolean) && res4.hooks.every(Boolean) && res4.overflowX <= 1,
      `${res4.keys.join(',')} | ${res4.names.join(',')} | overflowX=${res4.overflowX}`);

    await cdp.eval(`(() => { const st = window.__WASTELAND__.getState(); st.resources.parts = 5; window.__WASTELAND__.refresh(); })()`);
    const res5 = await readResBar();
    check('5 格资源卡（含提前露出的零件）：5 张卡均显示 2 字短名且无隐藏，语义色钩子完整',
      res5.count === 5 && res5.dataCount === '5'
      && JSON.stringify(res5.names) === JSON.stringify(['食物', '净水', '废料', '人口', '零件'])
      && res5.nameRendered.every(Boolean) && res5.hooks.every(Boolean) && res5.overflowX <= 1,
      `${res5.keys.join(',')} | ${res5.names.join(',')} | overflowX=${res5.overflowX}`);

    await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      Object.assign(st.buildings, { scrapyard: 4, wind: 1, partsFactory: 2, research: 1, tactical: 1, ark: 1 });
      st.resources.dust = 5;
      window.__WASTELAND__.refresh();
    })()`);
    const res9 = await readResBar();
    check('9 格资源卡全开：食物/净水/废料/人口/电力/零件/数据/芯片/辐尘 全部 2 字中文名可见',
      res9.count === 9 && res9.dataCount === '9'
      && JSON.stringify(res9.keys) === JSON.stringify(['food', 'water', 'scrap', 'survivors', 'power', 'parts', 'data', 'chips', 'dust'])
      && JSON.stringify(res9.names) === JSON.stringify(['食物', '净水', '废料', '人口', '电力', '零件', '数据', '芯片', '辐尘'])
      && res9.nameRendered.every(Boolean) && res9.hooks.every(Boolean) && res9.overflowX <= 1,
      `${res9.names.join(',')} | overflowX=${res9.overflowX}`);

    const palette = {
      food: '#eab354', water: '#4fc3f7', scrap: '#d98a4a', survivors: '#e8e0cc', chips: '#5ec8ff',
      power: '#f6d34a', parts: '#8fb4c9', data: '#a78bfa', dust: '#8de05a',
    };
    const varsOk = Object.keys(palette).every(k => res9.vars[k] === palette[k]);
    check('资源语义色变量预设完整（9 色与规格一致）', varsOk, Object.entries(palette).map(([k, v]) => `${k}=${res9.vars[k]}`).join(' '));

    const costHooks = await cdp.eval(`(() => {
      const icons = [...document.querySelectorAll('.bld-cost [data-res]')];
      return {
        total: icons.length,
        allHooked: icons.length > 0 && icons.every(el => el.classList.contains('res-color-' + el.dataset.res)),
        sample: icons.slice(0, 4).map(el => el.dataset.res + ':' + el.className),
      };
    })()`);
    check('建筑费用小图标统一携带 data-res 与 .res-color-* 语义类', costHooks.total >= 6 && costHooks.allHooked, `${costHooks.total} 个 · ${costHooks.sample.join(' | ')}`);

    // =====================================================================
    console.log('\n── B. 营地 4 子标签：建设 / 人力 / 协议 / 奇观 + 协议页功能 ──');
    await resetFresh();
    const sub = await cdp.eval(`(() => {
      const btns = [...document.querySelectorAll('#tab-camp .subtab-btn')];
      const logBuild = !!document.querySelector('[data-subpanel="camp:build"] #log-list');
      const logProto = !!document.querySelector('[data-subpanel="camp:protocol"] #log-list');
      const wLabel = document.getElementById('wonders-subtab-label')?.textContent || '';
      const wLocked = document.querySelector('.subtab-btn[data-subtab="camp:wonders"]').classList.contains('locked');
      const protoDot = !document.querySelector('[data-dot="protocol"]').hidden;
      document.querySelector('.subtab-btn[data-subtab="camp:protocol"]').click();
      const protoVisible = document.querySelector('[data-subpanel="camp:protocol"]').getClientRects().length > 0;
      const buildHidden = document.querySelector('[data-subpanel="camp:build"]').hidden;
      const logInProto = !!document.querySelector('[data-subpanel="camp:protocol"] #log-list');
      return {
        btns: btns.map(b => b.dataset.subtab),
        roles: btns.map(b => b.getAttribute('role')),
        logBuild, logProto, logInProto, wLabel, wLocked, protoDot, protoVisible, buildHidden,
      };
    })()`);
    check('营地子标签扩为 4 栏（建设/人力/协议/奇观）且保留原选择器与 role=tab；日志已移入协议页底部',
      JSON.stringify(sub.btns) === JSON.stringify(['camp:build', 'camp:workforce', 'camp:protocol', 'camp:wonders'])
      && sub.roles.every(r => r === 'tab') && !sub.logBuild && sub.logProto && sub.logInProto
      && sub.protoVisible && sub.buildHidden,
      sub.btns.join(','));
    check('奇观子标签默认带锁态 🔒 奇观；首屏协议红点因可负担广播招募而亮起',
      sub.wLabel.includes('🔒') && sub.wLabel.includes('奇观') && sub.wLocked && sub.protoDot,
      `label="${sub.wLabel}" dot=${sub.protoDot}`);

    const recruit = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const out = { before: { pop: st.survivors, food: st.resources.food } };
      const hint = document.getElementById('recruit-cost-hint').textContent;
      document.getElementById('toast-host').textContent = '';
      const btn = document.getElementById('btn-recruit');
      out.btnText = btn.textContent;
      out.disabledBefore = btn.disabled;
      btn.click();
      out.after = { pop: st.survivors, food: st.resources.food };
      out.toast = [...document.querySelectorAll('#toast-host .toast')].map(t => t.textContent).join('|');
      out.logText = document.getElementById('log-list').textContent;
      out.hint = hint;
      out.dotAfter = document.querySelector('[data-dot="protocol"]').hidden;
      // 边界 1：食物不足（下一名成本 47，仅给 46）
      st.resources.food = 46; window.__WASTELAND__.refresh();
      out.b46 = { disabled: document.getElementById('btn-recruit').disabled, pop: st.survivors, food: st.resources.food };
      document.getElementById('btn-recruit').click();
      out.b46.afterPop = st.survivors; out.b46.afterFood = st.resources.food;
      // 边界 2：食物为 0
      st.resources.food = 0; window.__WASTELAND__.refresh();
      out.b0 = { disabled: document.getElementById('btn-recruit').disabled, pop: st.survivors };
      document.getElementById('btn-recruit').click();
      out.b0.afterPop = st.survivors; out.b0.afterFood = st.resources.food;
      // 边界 3：人口满 10
      st.survivors = 10; st.resources.food = 99999; window.__WASTELAND__.refresh();
      out.bMax = { disabled: document.getElementById('btn-recruit').disabled, text: document.getElementById('btn-recruit').textContent, pop: st.survivors };
      document.getElementById('btn-recruit').click();
      out.bMax.afterPop = st.survivors; out.bMax.afterFood = st.resources.food;
      return out;
    })()`);
    check('广播招募成功：扣 30 食物立即 +1 人口（4→5），弹 toast 并写入营地日志',
      recruit.before.pop === 4 && recruit.after.pop === 5 && approx(recruit.before.food - recruit.after.food, 30, 1e-6)
      && recruit.toast.includes('广播招募') && recruit.toast.includes('幸存者') && recruit.logText.includes('广播招募')
      && recruit.hint.includes('30'),
      `${recruit.btnText} | food ${recruit.before.food.toFixed(2)}→${recruit.after.food.toFixed(2)} | pop ${recruit.before.pop}→${recruit.after.pop}`);
    check('广播招募边界拦截：食物 46/47 不足与 0 食物均按钮禁用且点击不扣费不加人；满 10 人显示人口已满',
      recruit.b46.disabled && recruit.b46.pop === 5 && recruit.b46.afterPop === 5 && recruit.b46.afterFood === 46
      && recruit.b0.disabled && recruit.b0.afterPop === 5 && recruit.b0.afterFood === 0
      && recruit.bMax.disabled && recruit.bMax.text.includes('人口已满') && recruit.bMax.afterPop === 10 && recruit.bMax.afterFood === 99999,
      JSON.stringify({ b46: recruit.b46, b0: recruit.b0, bMax: recruit.bMax }));

    // 3 档运转策略：真实改变 getRates / tickEconomy 产耗速率
    await resetFresh();
    const modes = await cdp.eval(`(async () => {
      const eco = await import('/js/engine/economy.js');
      const stMod = await import('/js/engine/state.js');
      const st = window.__WASTELAND__.getState();
      Object.assign(st.resources, { food: 1000, water: 1000, scrap: 1000 });
      Object.assign(st.buildings, { greenhouse: 1, well: 1, scrapyard: 1 });
      window.__WASTELAND__.refresh();
      document.querySelector('.subtab-btn[data-subtab="camp:protocol"]').click();
      const snap = (s) => {
        const r = eco.getRates(s);
        return { prodFood: r.base.prod.food, consFood: r.base.cons.food, prodScrap: r.base.prod.scrap, prodWater: r.base.prod.water, consWater: r.base.cons.water };
      };
      const out = {};
      out.normalState = st.campMode;
      out.normal = snap(st);
      const tickDelta = (mode) => {
        const c = stMod.cloneState(st);
        c.campMode = mode;
        const f0 = c.resources.food, w0 = c.resources.water;
        eco.tickEconomy(c, 10);
        return { food: c.resources.food - f0, water: c.resources.water - w0 };
      };
      out.tickNormal = tickDelta('normal');
      out.tickOver = tickDelta('overdrive');
      out.tickEco = tickDelta('eco');
      document.querySelector('[data-camp-mode="overdrive"]').click();
      out.overState = st.campMode;
      out.overUi = {
        on: document.querySelector('[data-camp-mode="overdrive"]').classList.contains('on'),
        aria: document.querySelector('[data-camp-mode="overdrive"]').getAttribute('aria-checked'),
        sub: document.getElementById('camp-mode-sub').textContent,
      };
      out.over = snap(st);
      out.overDot = !document.querySelector('[data-dot="protocol"]').hidden;
      document.querySelector('[data-camp-mode="eco"]').click();
      out.ecoState = st.campMode;
      out.ecoUi = {
        on: document.querySelector('[data-camp-mode="eco"]').classList.contains('on'),
        aria: document.querySelector('[data-camp-mode="eco"]').getAttribute('aria-checked'),
        sub: document.getElementById('camp-mode-sub').textContent,
      };
      out.eco = snap(st);
      // 电力消耗（Phase 2 零件加工厂耗电）也受模式影响
      const p = stMod.cloneState(st);
      Object.assign(p.buildings, { scrapyard: 4, wind: 1, partsFactory: 1 });
      Object.assign(p.resources, { food: 1000, water: 1000, power: 1000 });
      p.campMode = 'normal'; const pn = eco.getRates(p).base.cons.power;
      p.campMode = 'overdrive'; const po = eco.getRates(p).base.cons.power;
      p.campMode = 'eco'; const pe = eco.getRates(p).base.cons.power;
      out.powerCons = { normal: pn, overdrive: po, eco: pe };
      document.querySelector('[data-camp-mode="normal"]').click();
      out.backNormal = st.campMode;
      out.normalUiOn = document.querySelector('[data-camp-mode="normal"]').classList.contains('on');
      return out;
    })()`);
    const overProdOk = approx(modes.over.prodFood / modes.normal.prodFood, 1.35, 1e-6) && approx(modes.over.prodScrap / modes.normal.prodScrap, 1.35, 1e-6) && approx(modes.over.prodWater / modes.normal.prodWater, 1.35, 1e-6);
    const overConsOk = approx(modes.over.consFood / modes.normal.consFood, 1.25, 1e-6) && approx(modes.over.consWater / modes.normal.consWater, 1.25, 1e-6);
    const ecoProdOk = approx(modes.eco.prodFood / modes.normal.prodFood, 0.85, 1e-6) && approx(modes.eco.prodScrap / modes.normal.prodScrap, 0.85, 1e-6);
    const ecoConsOk = approx(modes.eco.consFood / modes.normal.consFood, 0.7, 1e-6) && approx(modes.eco.consWater / modes.normal.consWater, 0.7, 1e-6);
    check('3 档运转策略真实改变产耗：超频产出 ×1.35 / 消耗 ×1.25；节能产出 ×0.85 / 消耗 ×0.7（含 tickEconomy 实际结算）',
      modes.normalState === 'normal' && modes.overState === 'overdrive' && modes.ecoState === 'eco' && modes.backNormal === 'normal'
      && overProdOk && overConsOk && ecoProdOk && ecoConsOk
      && modes.overUi.on && modes.overUi.aria === 'true' && modes.ecoUi.on && modes.ecoUi.aria === 'true' && modes.normalUiOn
      && modes.overDot === true,
      `over: prod×${(modes.over.prodFood / modes.normal.prodFood).toFixed(2)} cons×${(modes.over.consFood / modes.normal.consFood).toFixed(2)}; eco: prod×${(modes.eco.prodFood / modes.normal.prodFood).toFixed(2)} cons×${(modes.eco.consFood / modes.normal.consFood).toFixed(2)}`);
    check('超频/节能实际 tick 10s 粮水净变化与速率公式一致；电力消耗同样按 ×1.25 / ×0.7 生效',
      approx(modes.tickNormal.food, (modes.normal.prodFood - modes.normal.consFood) * 10, 1e-4)
      && approx(modes.tickOver.food, (modes.over.prodFood - modes.over.consFood) * 10, 1e-4)
      && approx(modes.tickEco.food, (modes.eco.prodFood - modes.eco.consFood) * 10, 1e-4)
      && approx(modes.tickNormal.water, (modes.normal.prodWater - modes.normal.consWater) * 10, 1e-4)
      && approx(modes.tickOver.water, (modes.over.prodWater - modes.over.consWater) * 10, 1e-4)
      && approx(modes.tickEco.water, (modes.eco.prodWater - modes.eco.consWater) * 10, 1e-4)
      && approx(modes.powerCons.overdrive / modes.powerCons.normal, 1.25, 1e-6)
      && approx(modes.powerCons.eco / modes.powerCons.normal, 0.7, 1e-6),
      `power cons: ${modes.powerCons.normal} → ${modes.powerCons.overdrive} / ${modes.powerCons.eco}`);

    // 自动化总控面板
    await resetFresh();
    const autoLocked = await cdp.eval(`(() => {
      document.querySelector('.subtab-btn[data-subtab="camp:protocol"]').click();
      const rows = [...document.querySelectorAll('#auto-switch-list .auto-row')];
      return {
        count: rows.length,
        names: rows.map(r => r.querySelector('.auto-name')?.textContent || ''),
        status: rows.map(r => r.querySelector('.auto-status')?.textContent || ''),
        tags: rows.map(r => r.querySelector('.auto-tag')?.textContent || ''),
        sub: document.getElementById('auto-sub')?.textContent || '',
      };
    })()`);
    check('协议页自动化总控：5 项开关齐全，未解锁项显示对应科技短标签',
      autoLocked.count === 5
      && JSON.stringify(autoLocked.names) === JSON.stringify(['自动抢收', '自动均衡', '装备自动分解', '小队自动推进', '无线电 AI 协议'])
      && autoLocked.status.every(s => s === '未解锁')
      && ['温室自动耕种', '自动均衡人力', '自动分解协议', '自动推进', '无线电自动协议'].every(tag => autoLocked.tags.some(t => t.includes(tag)))
      && autoLocked.sub.includes('0/5'),
      autoLocked.tags.join(' | '));
    const autoUnlocked = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      for (const id of ['auto_farm', 'auto_balance', 'auto_dismantle', 'auto_advance', 'radio_ai']) if (!st.techs.includes(id)) st.techs.push(id);
      st.settings.radioProtocol = 'bold';
      window.__WASTELAND__.refresh();
      const rows = [...document.querySelectorAll('#auto-switch-list .auto-row')];
      return {
        status: rows.map(r => r.querySelector('.auto-status')?.textContent || ''),
        tags: rows.map(r => r.querySelector('.auto-tag')?.textContent || ''),
        classes: rows.map(r => r.className),
        sub: document.getElementById('auto-sub')?.textContent || '',
      };
    })()`);
    check('解锁全部自动化科技后 5 项状态实时点亮（含蓝装分解与无线电协议档位）',
      autoUnlocked.status.every(s => !s.includes('未解锁'))
      && autoUnlocked.status[2].includes('蓝装自动分解') && autoUnlocked.status[3].includes('自动推进') && autoUnlocked.status[4].includes('进取协议')
      && autoUnlocked.tags.every(t => t === '') && autoUnlocked.classes.every(c => c.includes('on')) && autoUnlocked.sub.includes('5/5'),
      autoUnlocked.status.join(' | '));

    // =====================================================================
    console.log('\n── C. 奇观页：锁定态 → Phase 2 解锁 → 3 座 5 阶真实增益 → 大迁徙重置 ──');
    await resetFresh();
    const lockedClick = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      document.getElementById('toast-host').textContent = '';
      const btn = document.querySelector('.subtab-btn[data-subtab="camp:wonders"]');
      const label = document.getElementById('wonders-subtab-label').textContent;
      const dotHidden = document.querySelector('[data-dot="wonders"]').hidden;
      btn.click();
      const active = [...document.querySelectorAll('.subpanel')].filter(p => p.getClientRects().length > 0).map(p => p.dataset.subpanel);
      return {
        label, locked: btn.classList.contains('locked'), ariaDisabled: btn.getAttribute('aria-disabled'),
        dotHidden, active,
        wonderHidden: document.querySelector('[data-subpanel="camp:wonders"]').hidden,
        toast: [...document.querySelectorAll('#toast-host .toast')].map(t => t.textContent).join('|'),
        unlockedMeta: !!st.meta.wondersUnlocked,
      };
    })()`);
    check('奇观未解锁：默认 🔒 奇观、无红点；点击不切页并弹轻提示「建成风能电站进入 Phase 2 后解锁大型奇观工程」',
      lockedClick.label.includes('🔒') && lockedClick.locked && lockedClick.ariaDisabled === 'true'
      && lockedClick.dotHidden && JSON.stringify(lockedClick.active) === JSON.stringify(['camp:build']) && lockedClick.wonderHidden
      && lockedClick.toast.includes('建成风能电站进入 Phase 2 后解锁大型奇观工程') && lockedClick.unlockedMeta === false,
      `toast="${lockedClick.toast}"`);

    const unlockAll = await cdp.eval(`(() => {
      const ret = window.__WASTELAND__.unlockAllTabs();
      const st = window.__WASTELAND__.getState();
      const label = document.getElementById('wonders-subtab-label').textContent;
      const btn = document.querySelector('.subtab-btn[data-subtab="camp:wonders"]');
      btn.click();
      const visible = document.querySelector('[data-subpanel="camp:wonders"]').getClientRects().length > 0;
      return { ret, label, locked: btn.classList.contains('locked'), meta: st.meta.wondersUnlocked, visible };
    })()`);
    check('unlockAllTabs() 同时解锁奇观子标签（保留 5 个主 Tab 返回值不变）',
      unlockAll.ret.length === 5 && unlockAll.label === '奇观' && !unlockAll.locked && unlockAll.meta === true && unlockAll.visible,
      `label=${unlockAll.label}`);

    await resetFresh();
    const phase2 = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      st.buildings.scrapyard = 4; // Phase 2
      document.getElementById('toast-host').textContent = '';
      window.__WASTELAND__.refresh();
      const btn = document.querySelector('.subtab-btn[data-subtab="camp:wonders"]');
      const label = document.getElementById('wonders-subtab-label').textContent;
      const toast = [...document.querySelectorAll('#toast-host .toast')].map(t => t.textContent).join('|');
      btn.click();
      const cards = [...document.querySelectorAll('.wonder-card')];
      const byId = Object.fromEntries(cards.map(c => [c.dataset.wonder, {
        name: c.querySelector('.wonder-name')?.textContent || '',
        lv: c.querySelector('.wonder-lv')?.textContent || '',
        cur: c.querySelector('.wonder-cur')?.textContent || '',
        next: c.querySelector('.wonder-next')?.textContent || '',
        cls: c.className,
        btn: c.querySelector('.wonder-buy')?.textContent || '',
        btnDisabled: c.querySelector('.wonder-buy')?.disabled,
      }]));
      return {
        label, locked: btn.classList.contains('locked'), toast,
        visible: document.querySelector('[data-subpanel="camp:wonders"]').getClientRects().length > 0,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        cardCount: cards.length, byId,
      };
    })()`);
    check('进入 Phase 2 自动解锁奇观子标签并弹 toast；奇观页渲染 3 张 5 阶卡片（无横向溢出）',
      phase2.label === '奇观' && !phase2.locked && phase2.toast.includes('新营地子标签解锁：奇观') && phase2.visible
      && phase2.cardCount === 3 && phase2.overflowX <= 1,
      `cards=${phase2.cardCount} overflowX=${phase2.overflowX}`);
    check('奇观卡片动态展示：名称 / 当前阶数 / 当前加成与下一阶增量；Phase 3/4 奇观保持锁定态',
      phase2.byId.water_tower.name === '巨型净水循环塔' && phase2.byId.water_tower.lv === '0 / 5 阶'
      && phase2.byId.water_tower.cur.includes('尚未建成') && phase2.byId.water_tower.next.includes('+25%') && phase2.byId.water_tower.next.includes('+2%')
      && !phase2.byId.water_tower.cls.includes('locked')
      && phase2.byId.fusion_grid.cls.includes('locked') && phase2.byId.fusion_grid.btn.includes('Phase 3')
      && phase2.byId.orbital_beacon.cls.includes('locked') && phase2.byId.orbital_beacon.btn.includes('Phase 4')
      && phase2.byId.orbital_beacon.next.includes('+25%') && phase2.byId.orbital_beacon.next.includes('+15%'),
      `${phase2.byId.water_tower.lv} | ${phase2.byId.water_tower.next}`);

    const waterBuild = await cdp.eval(`(async () => {
      const eco = await import('/js/engine/economy.js');
      const stMod = await import('/js/engine/state.js');
      const st = window.__WASTELAND__.getState();
      Object.assign(st.resources, { scrap: 1e9, parts: 1e9, data: 1e9, chips: 1e9, food: 1e9, water: 1e9, power: 1e9 });
      window.__WASTELAND__.refresh();
      const out = { dotBefore: !document.querySelector('[data-dot="wonders"]').hidden };
      const before = { scrap: st.resources.scrap, parts: st.resources.parts };
      const base = stMod.cloneState(st); base.wonders.water_tower = 0;
      const ratesBase = eco.getRates(base);
      document.getElementById('toast-host').textContent = '';
      document.querySelector('.wonder-card[data-wonder="water_tower"] .wonder-buy').click();
      const card = document.querySelector('.wonder-card[data-wonder="water_tower"]');
      const mods = eco.getMods(st);
      const rates = eco.getRates(st);
      out.level = st.wonders.water_tower;
      out.cost = { scrap: before.scrap - st.resources.scrap, parts: before.parts - st.resources.parts };
      out.lvText = card.querySelector('.wonder-lv').textContent;
      out.width = card.querySelector('.wonder-progress > i').style.width;
      out.cur = card.querySelector('.wonder-cur').textContent;
      out.next = card.querySelector('.wonder-next').textContent;
      out.toast = [...document.querySelectorAll('#toast-host .toast')].map(t => t.textContent).join('|');
      out.log = document.getElementById('log-list').textContent;
      out.mods = { food: mods.resMult.food, water: mods.resMult.water, offlineEff: mods.offlineEff };
      out.rateRatio = { food: rates.base.prod.food / ratesBase.base.prod.food, water: rates.base.prod.water / ratesBase.base.prod.water };
      // 升满 5 阶
      for (let i = 0; i < 4; i++) document.querySelector('.wonder-card[data-wonder="water_tower"] .wonder-buy').click();
      const card5 = document.querySelector('.wonder-card[data-wonder="water_tower"]');
      out.max = {
        level: st.wonders.water_tower,
        lvText: card5.querySelector('.wonder-lv').textContent,
        width: card5.querySelector('.wonder-progress > i').style.width,
        cur: card5.querySelector('.wonder-cur').textContent,
        next: card5.querySelector('.wonder-next').textContent,
        btn: card5.querySelector('.wonder-buy').textContent,
        disabled: card5.querySelector('.wonder-buy').disabled,
        resMultFood: eco.getMods(st).resMult.food,
        resMultWater: eco.getMods(st).resMult.water,
        offlineEff: eco.getMods(st).offlineEff,
        dotAfterMax: document.querySelector('[data-dot="wonders"]').hidden,
      };
      return out;
    })()`);
    check('建成水塔 1 阶：扣除 废料 6000 + 零件 450，弹 toast 写日志；粮水产出 ×1.25、离线效率 0.75→0.77',
      waterBuild.dotBefore && waterBuild.level === 1 && approx(waterBuild.cost.scrap, 6000, 1e-6) && approx(waterBuild.cost.parts, 450, 1e-6)
      && waterBuild.lvText === '1 / 5 阶' && waterBuild.width === '20%'
      && waterBuild.cur.includes('+25%') && waterBuild.cur.includes('+2%') && waterBuild.next.includes('+50%') && waterBuild.next.includes('+4%')
      && waterBuild.toast.includes('巨型净水循环塔') && waterBuild.log.includes('巨型净水循环塔')
      && approx(waterBuild.mods.food, 1.25, 1e-9) && approx(waterBuild.mods.water, 1.25, 1e-9) && approx(waterBuild.mods.offlineEff, 0.77, 1e-9)
      && approx(waterBuild.rateRatio.food, 1.25, 1e-6) && approx(waterBuild.rateRatio.water, 1.25, 1e-6),
      `cost=${JSON.stringify(waterBuild.cost)} eff=${waterBuild.mods.offlineEff}`);
    check('水塔升满 5 阶：进度 100%、文案动态为 +125%/+10%、按钮满阶禁用；粮水 ×2.25、离线效率 0.85 且红点熄灭',
      waterBuild.max.level === 5 && waterBuild.max.lvText === '5 / 5 阶' && waterBuild.max.width === '100%'
      && waterBuild.max.cur.includes('+125%') && waterBuild.max.cur.includes('+10%') && waterBuild.max.btn.includes('已满阶') && waterBuild.max.disabled
      && approx(waterBuild.max.resMultFood, 2.25, 1e-9) && approx(waterBuild.max.resMultWater, 2.25, 1e-9)
      && approx(waterBuild.max.offlineEff, 0.85, 1e-9) && waterBuild.max.dotAfterMax === true,
      `${waterBuild.max.lvText} | eff=${waterBuild.max.offlineEff}`);

    const fusion = await cdp.eval(`(async () => {
      const eco = await import('/js/engine/economy.js');
      const combat = await import('/js/engine/combat.js');
      const st = window.__WASTELAND__.getState();
      st.buildings.partsFactory = 2; // Phase 3
      window.__WASTELAND__.refresh();
      const cardBefore = document.querySelector('.wonder-card[data-wonder="fusion_grid"]');
      const out = { lockedBefore: cardBefore.classList.contains('locked'), btnBefore: cardBefore.querySelector('.wonder-buy').textContent };
      const mods0 = eco.getMods(st);
      const atk0 = combat.getMemberStats(st, st.squad.members[0], mods0).atk;
      const beforeRes = { parts: st.resources.parts, data: st.resources.data, scrap: st.resources.scrap };
      for (let i = 0; i < 5; i++) document.querySelector('.wonder-card[data-wonder="fusion_grid"] .wonder-buy').click();
      const card = document.querySelector('.wonder-card[data-wonder="fusion_grid"]');
      const mods = eco.getMods(st);
      const atk1 = combat.getMemberStats(st, st.squad.members[0], mods).atk;
      out.level = st.wonders.fusion_grid;
      out.lvText = card.querySelector('.wonder-lv').textContent;
      out.cur = card.querySelector('.wonder-cur').textContent;
      out.lockedAfter = card.classList.contains('locked');
      out.paid = beforeRes.parts - st.resources.parts > 0 && beforeRes.data - st.resources.data > 0 && beforeRes.scrap - st.resources.scrap > 0;
      out.mult = { power: mods.resMult.power / mods0.resMult.power, scrap: mods.resMult.scrap / mods0.resMult.scrap, parts: mods.resMult.parts / mods0.resMult.parts };
      out.atk = { before: atk0, after: atk1, ratio: atk1 / atk0 };
      return out;
    })()`);
    check('聚变矩阵 Phase 3 解锁并升满 5 阶：扣零件/数据/废料，电力/废料/零件产出 ×2.5、小队攻击真实 ×1.6',
      !fusion.lockedBefore && fusion.level === 5 && fusion.lvText === '5 / 5 阶' && fusion.cur.includes('+150%') && fusion.cur.includes('+60%') && !fusion.lockedAfter && fusion.paid
      && approx(fusion.mult.power, 2.5, 1e-9) && approx(fusion.mult.scrap, 2.5, 1e-9) && approx(fusion.mult.parts, 2.5, 1e-9)
      && fusion.atk.after > fusion.atk.before && approx(fusion.atk.ratio, 1.6, 0.01),
      `atk ${fusion.atk.before}→${fusion.atk.after}（×${fusion.atk.ratio.toFixed(3)}）`);

    const orbital = await cdp.eval(`(async () => {
      const eco = await import('/js/engine/economy.js');
      const combat = await import('/js/engine/combat.js');
      const game = await import('/js/engine/game.js');
      const stMod = await import('/js/engine/state.js');
      const st = window.__WASTELAND__.getState();
      st.buildings.ark = 1; // Phase 4
      window.__WASTELAND__.refresh();
      const cardBefore = document.querySelector('.wonder-card[data-wonder="orbital_beacon"]');
      const out = { lockedBefore: cardBefore.classList.contains('locked') };
      const mods0 = eco.getMods(st);
      const squad0 = combat.getSquadStats(st, mods0);
      const beforeRes = { parts: st.resources.parts, data: st.resources.data, chips: st.resources.chips };
      for (let i = 0; i < 5; i++) document.querySelector('.wonder-card[data-wonder="orbital_beacon"] .wonder-buy').click();
      const card = document.querySelector('.wonder-card[data-wonder="orbital_beacon"]');
      const mods = eco.getMods(st);
      const squad1 = combat.getSquadStats(st, mods);
      out.level = st.wonders.orbital_beacon;
      out.lvText = card.querySelector('.wonder-lv').textContent;
      out.cur = card.querySelector('.wonder-cur').textContent;
      out.paid = beforeRes.parts - st.resources.parts > 0 && beforeRes.data - st.resources.data > 0 && beforeRes.chips - st.resources.chips > 0;
      out.dataRatio = mods.resMult.data / mods0.resMult.data;
      out.dropRatio = mods.dropChanceMult / mods0.dropChanceMult;
      out.squadDropRatio = squad1.dropChanceMult / squad0.dropChanceMult;
      // 迁徙辐尘：方舟1 + 3 区 + 16 科技基线 14；轨道信标 5 阶 +75% → floor(13×1.15×1.75)=26
      const p = stMod.cloneState(st);
      p.progress.bossCleared = [true, true, true, false, false, false];
      p.progress.zonesCleared = 3; p.progress.unlockedZones = 4; p.progress.maxFloorByZone = [10, 10, 10, 1, 0, 0];
      p.runStats.scrapEarned = 40000; p.runStats.techsResearched = 16; p.buildings.ark = 1;
      for (const id of ['crop_rotation','water_filter','rationing','greenhouse_study','water_cycle','scrap_sorting','wind_grid','precision_machining','data_compression','squad_doctrine','ballistic_plates','weakpoint']) {
        if (!p.techs.includes(id)) p.techs.push(id);
      }
      p.wonders.orbital_beacon = 0; const dust0 = game.calcDustGain(p);
      p.wonders.orbital_beacon = 5; const dust5 = game.calcDustGain(p);
      out.dust = { base: dust0, withWonder: dust5 };
      // 大迁徙：重置本轮奇观阶数，记录历史最高阶里程碑
      const res = game.prestige(p, Date.now());
      out.prestige = {
        ok: res.ok, dust: res.dust,
        wonders: res.state?.wonders,
        campMode: res.state?.campMode,
        best: res.state?.meta?.wondersBest,
        dustEarned: res.state?.meta?.dustEarned,
      };
      return out;
    })()`);
    check('轨道信标 Phase 4 解锁并升满 5 阶：科研数据 ×2.25、装备掉率 ×2.25（含小队掉率统计）、迁徙辐尘 14→26',
      !orbital.lockedBefore && orbital.level === 5 && orbital.lvText === '5 / 5 阶' && orbital.cur.includes('+125%') && orbital.cur.includes('+75%') && orbital.paid
      && approx(orbital.dataRatio, 2.25, 1e-9) && approx(orbital.dropRatio, 2.25, 1e-9) && approx(orbital.squadDropRatio, 2.25, 1e-6)
      && orbital.dust.base === 14 && orbital.dust.withWonder === 26,
      `dust ${orbital.dust.base}→${orbital.dust.withWonder} | drop×${orbital.dropRatio}`);
    check('大迁徙重置本轮奇观阶数为 0、运转策略回到标准，同时把 5 阶里程碑写入 meta.wondersBest',
      orbital.prestige.ok && orbital.prestige.dust === 26
      && JSON.stringify(orbital.prestige.wonders) === JSON.stringify({ water_tower: 0, fusion_grid: 0, orbital_beacon: 0 })
      && orbital.prestige.campMode === 'normal'
      && orbital.prestige.best.water_tower === 5 && orbital.prestige.best.fusion_grid === 5 && orbital.prestige.best.orbital_beacon === 5
      && orbital.prestige.dustEarned >= 26,
      `best=${JSON.stringify(orbital.prestige.best)}`);

    // =====================================================================
    console.log('\n── D. 老存档兼容（无 wonders / campMode 字段） + 全流程无异常 ──');
    const oldJson = makeOldSaveJson();
    await reloadWithSeed(`(() => { try { localStorage.clear(); localStorage.setItem(${JSON.stringify(SAVE_KEY)}, ${JSON.stringify(oldJson)}); } catch (e) {} })();`);
    await sleep(1100);
    await cdp.eval(`(() => { const b = document.querySelector('.modal-box .modal-btns .btn'); if (b) b.click(); })()`);
    await sleep(100);
    const old = await cdp.eval(`(() => {
      const st = window.__WASTELAND__.getState();
      const wLabel = document.getElementById('wonders-subtab-label')?.textContent || '';
      document.querySelector('.subtab-btn[data-subtab="camp:protocol"]').click();
      const protoVisible = document.querySelector('[data-subpanel="camp:protocol"]').getClientRects().length > 0;
      const recruitBtn = document.getElementById('btn-recruit');
      return {
        wonders: st.wonders, campMode: st.campMode,
        best: st.meta.wondersBest, wLabel, protoVisible,
        btnText: recruitBtn?.textContent || '', btnDisabled: recruitBtn?.disabled,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
      };
    })()`);
    check('老存档缺少 wonders/campMode 字段：自动补齐全 0 阶与 normal，协议页正常可用，奇观仍为锁定态（Phase 1）',
      JSON.stringify(old.wonders) === JSON.stringify({ water_tower: 0, fusion_grid: 0, orbital_beacon: 0 })
      && old.campMode === 'normal' && old.best && old.best.water_tower === 0 && old.best.fusion_grid === 0 && old.best.orbital_beacon === 0
      && old.wLabel.includes('🔒') && old.protoVisible && old.btnText.includes('广播招募') && old.overflowX <= 1,
      `campMode=${old.campMode} label=${old.wLabel} overflowX=${old.overflowX}`);

    // 老档覆盖全部场景后再确认零 JS 异常 / 无 404
    await resetFresh();
    const zeroDrift = await cdp.eval(`(async () => {
      const eco = await import('/js/engine/economy.js');
      const stMod = await import('/js/engine/state.js');
      const fresh = stMod.createInitialState(1700000000000, { seed: 12345 });
      const wb = eco.getWonderBonuses(fresh);
      const m = eco.getMods(fresh);
      return {
        wonders: fresh.wonders, campMode: fresh.campMode,
        allOne: ['foodMult','waterMult','powerMult','scrapMult','partsMult','squadAtkMult','dataMult','dropChanceMult','dustMult'].every(k => wb[k] === 1) && wb.offlineEffAdd === 0,
        prodAll: m.prodAll, consMult: m.campConsumeMult,
      };
    })()`);
    check('零漂移守护：新建状态 wonders 全 0 / campMode normal 时奇观倍率严格恒等 1、消耗倍率严格为 1',
      JSON.stringify(zeroDrift.wonders) === JSON.stringify({ water_tower: 0, fusion_grid: 0, orbital_beacon: 0 })
      && zeroDrift.campMode === 'normal' && zeroDrift.allOne && zeroDrift.prodAll === 1 && zeroDrift.consMult === 1,
      `prodAll=${zeroDrift.prodAll} campConsumeMult=${zeroDrift.consMult}`);

    check('全流程无 JS 异常 / console error / 404/500', errors.length === 0, errors.slice(0, 3).join(' | '));

    const failed = checks.filter(c => !c.ok).length;
    const passed = checks.length - failed;
    const pct = Math.round((passed / checks.length) * 100);
    console.log('\n══════════════════════════════════════════');
    console.log(`  v3.3 营地扩充专项验收：${passed} / ${checks.length} 通过 · ${failed ? `${pct}%` : '100% PASS'}${failed ? `（${failed} 项失败）` : ''}`);
    console.log('══════════════════════════════════════════');
    if (errors.length) { console.log('错误采样：'); errors.slice(0, 10).forEach(e => console.log('  - ' + e)); }
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    console.error('v3.3 营地扩充专项验收异常终止：', e);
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
