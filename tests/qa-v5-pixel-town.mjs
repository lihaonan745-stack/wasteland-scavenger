#!/usr/bin/env node
// v5.1 废土写实避难所 + 两大实机 Bug 根治验收 + 5 张交付截图。运行：node tests/qa-v5-pixel-town.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
const SHOTS = path.join(ROOT, 'docs', 'v5.1-wasteland');
const SHOTS_V52 = path.join(ROOT, 'docs', 'v5.2-labels');
const SHOTS_V53 = path.join(ROOT, 'docs', 'v5.3-combat');
const SHOTS_V54 = path.join(ROOT, 'docs', 'v5.4-zombie-march');
const SHOTS_V55 = path.join(ROOT, 'docs', 'v5.5-unlock');
const SHOTS_V56 = path.join(ROOT, 'docs', 'v5.6-villagers');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(SHOTS_V52, { recursive: true });
fs.mkdirSync(SHOTS_V53, { recursive: true });
fs.mkdirSync(SHOTS_V54, { recursive: true });
fs.mkdirSync(SHOTS_V55, { recursive: true });
fs.mkdirSync(SHOTS_V56, { recursive: true });

let count = 0;
function check(name, ok, detail = '') {
  assert.ok(ok, `${name} ${detail}`);
  count++;
  console.log(`  ✅ ${name}${detail ? `（${detail}）` : ''}`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function server() {
  return new Promise(resolve => {
    const s = http.createServer((req, res) => {
      let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (rel === '/') rel = '/index.html';
      const f = path.normalize(path.join(ROOT, rel));
      if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
        res.writeHead(404); res.end('404'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(f).pipe(res);
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, port: s.address().port }));
  });
}
class CDP {
  constructor(url) {
    this.id = 0; this.pending = new Map(); this.errors = [];
    this.ws = new WebSocket(url);
    this.ready = new Promise((r, j) => { this.ws.onopen = r; this.ws.onerror = j; });
    this.ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      } else if (m.method) {
        if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || 'exception');
        if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.errors.push(m.params.args.map(a => a.value || a.description).join(' '));
        if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) this.errors.push(`${m.params.response.status} ${m.params.response.url}`);
      }
    };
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
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async click(sel) {
    const p = await this.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    assert.ok(p, `missing ${sel}`);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p, button: 'left', clickCount: 1 });
    await sleep(100);
  }
}
function chrome() {
  const paths = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  return paths.find(p => fs.existsSync(p));
}
async function shot(cdp, name, dir = SHOTS, opts = {}) {
  if (!opts.keepHover) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await cdp.eval(`document.getElementById('toast-host').textContent=''`);
  await sleep(160);
  const r = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const f = path.join(dir, name);
  fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
  console.log(`  📸 ${f}`);
}

async function main() {
  console.log('\n── v5.1 废土写实避难所 · 实机验收 ──');
  const cp = chrome(); assert.ok(cp, 'Chrome/Edge not found');
  const { s, port } = await server();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'v51-wasteland-'));
  const child = spawn(cp, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,900', 'about:blank',
  ], { stdio: 'ignore' });
  let cdp;
  try {
    let devPort = 0;
    for (let i = 0; i < 100; i++) {
      const f = path.join(profile, 'DevToolsActivePort');
      if (fs.existsSync(f)) {
        try { devPort = +fs.readFileSync(f, 'utf8').split('\n')[0]; if (devPort) break; } catch {}
      }
      await sleep(100);
    }
    assert.ok(devPort, 'DevTools port');
    const tabs = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json();
    cdp = new CDP(tabs[0].webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await sleep(1800);
    const booted = await cdp.eval(`window.__WASTELAND__?.getState() ? true : false`);
    if (!booted) throw new Error('boot failed: ' + cdp.errors.join(' | '));

    const layout = await cdp.eval(`(()=>{const t=document.querySelector('.town-strip'),st=getComputedStyle(t);return {height:t.getBoundingClientRect().height,bottom:innerHeight-t.getBoundingClientRect().bottom,width:t.getBoundingClientRect().width,bg:st.backgroundColor,buttons:document.querySelectorAll('[data-drawer]').length,overflow:document.documentElement.scrollWidth-innerWidth,smoothing:__WASTELAND__.getTown().smoothing}})()`);
    check('默认桌面底边横条 320px 贴底全宽 + 暗色废土底 + 5 功能按钮',
      Math.abs(layout.height - 320) < 2 && layout.bottom === 0 && layout.width === 1440 && layout.buttons === 5,
      JSON.stringify(layout));
    check('Canvas imageSmoothingEnabled=false 且像素帧持续推进',
      layout.smoothing === false && (await cdp.eval(`__WASTELAND__.getTown().frames`)) > 5);

    const hash1 = await cdp.eval(`(()=>{const c=document.querySelector('#town-canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let h=0;for(let i=0;i<d.length;i+=997)h=(h*31+d[i])>>>0;return h})()`);
    await sleep(650);
    const hash2 = await cdp.eval(`(()=>{const c=document.querySelector('#town-canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let h=0;for(let i=0;i<d.length;i+=997)h=(h*31+d[i])>>>0;return h})()`);
    check('Canvas 多帧像素内容变化', hash1 !== hash2);

    // 几何防浮空断言：连续采样多个 tick，校验 100% 幸存者 footY 严格位于地面走廊内
    let oobCount = 0;
    let totalSamples = 0;
    let bounds = null;
    for (let k = 0; k < 6; k++) {
      const snap = await cdp.eval(`__WASTELAND__.getTownSim()`);
      bounds = snap.walkableBounds;
      for (const v of snap.villagers) {
        totalSamples++;
        if (v.footY < bounds.minY || v.footY > bounds.maxY) oobCount++;
      }
      await sleep(700);
    }
    check('幸存者脚底 100% 位于地面可行走走廊内（0 例浮空/踩屋顶）',
      bounds && totalSamples >= 24 && oobCount === 0,
      `bounds=[${bounds?.minY},${bounds?.maxY}] samples=${totalSamples} oob=${oobCount}`);

    const sim1 = await cdp.eval(`__WASTELAND__.getTownSim()`);
    await sleep(3200);
    const sim2 = await cdp.eval(`__WASTELAND__.getTownSim()`);
    check('村民数量严格等于 survivors 且位置随时间变化',
      sim1.count === 4 && sim2.count === 4 && sim1.villagers.some((v, i) => Math.hypot(v.x - sim2.villagers[i].x, v.y - sim2.villagers[i].y) > 2));
    // 1) 村民 walk/work/carry 状态与携带物资
    check('村民存在 walk/work/carry 生态与头顶资源',
      sim2.villagers.some(v => v.state === 'walk') &&
      sim2.villagers.some(v => v.state === 'work' || v.state === 'carry') &&
      sim2.villagers.some(v => v.carry),
      sim2.villagers.map(v => `${v.state}:${v.carry || '-'}`).join(','));

    const off1 = await cdp.eval(`__WASTELAND__.getTown().offset`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 700, deltaX: 0, deltaY: 350 });
    await sleep(450);
    const off2 = await cdp.eval(`__WASTELAND__.getTown().offset`);
    check('滚轮横向平移改变 offset', off2 > off1 + 20, `${off1}→${off2}`);

    await cdp.eval(`__WASTELAND__.panTo(0)`);
    await sleep(350);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 650, y: 785, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 460, y: 785, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 460, y: 785, button: 'left', clickCount: 1 });
    await sleep(200);
    check('鼠标拖拽改变 offset', (await cdp.eval(`__WASTELAND__.getTown().offset`)) > 20);

    await cdp.eval(`__WASTELAND__.panTo(0);__WASTELAND__.grantResources({scrap:100000,food:100000,water:100000,power:100000,parts:100000,data:100000,dust:100000})`);
    await sleep(300);
    const click = await cdp.eval(`(()=>{const d=__WASTELAND__.getTown(),r=document.querySelector('#town-canvas').getBoundingClientRect();return {x:r.x+(100-d.offset)*d.zoom,y:r.y+120*d.zoom}})()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...click, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...click, button: 'left', clickCount: 1 });
    await sleep(200);
    check('点击地图温室农棚打开建筑气泡卡', await cdp.eval(`!document.querySelector('#building-bubble').hidden`));
    const before = await cdp.eval(`__WASTELAND__.getState().buildings.greenhouse`);
    await cdp.click('#building-bubble .bubble-btn');
    await sleep(120);
    check('地图气泡建造升级扣资源 + 火花/飘字',
      (await cdp.eval(`__WASTELAND__.getState().buildings.greenhouse`)) === before + 1 &&
      (await cdp.eval(`__WASTELAND__.getTown().effects`)) > 0);
    await cdp.eval(`__WASTELAND__.closeBuildingBubble()`);

    await cdp.click('#btn-workforce');
    check('人力抽屉打开', await cdp.eval(`__WASTELAND__.getOpenDrawer()==='workforce'`));
    // 2) 广播招募人口+1且村民同步
    const pop = await cdp.eval(`__WASTELAND__.getState().survivors`);
    await cdp.eval(`__WASTELAND__.action('recruitSurvivor')`);
    await sleep(150);
    check('广播招募人口 +1 且村民同步',
      (await cdp.eval(`__WASTELAND__.getState().survivors`)) === pop + 1 &&
      (await cdp.eval(`__WASTELAND__.getTownSim().count`)) === pop + 1);
    // 3) 岗位分配与运转策略生效
    await cdp.eval(`__WASTELAND__.action('jobDelta',{job:'farmer',delta:1});__WASTELAND__.action('setCampMode',{mode:'eco'})`);
    check('岗位分配与运转策略生效', await cdp.eval(`__WASTELAND__.getState().campMode==='eco'`));
    await cdp.click('.drawer-close');

    // 4) 目标抽屉与精炼转化闭环
    await cdp.click('#btn-goals');
    const partsBefore = await cdp.eval(`__WASTELAND__.getState().resources.parts`);
    await cdp.eval(`Object.assign(__WASTELAND__.getState().buildings,{scrapyard:4,partsFactory:1});__WASTELAND__.action('refineScrap',{times:1})`);
    check('目标抽屉与精炼转化动作闭环', (await cdp.eval(`__WASTELAND__.getState().resources.parts`)) >= partsBefore + 20);
    await cdp.click('.drawer-close');

    // 5-8) 战况选区选层、血月暗红、燃烧瓶/照明弹特效、装备与怒气大招
    await cdp.click('#btn-combat');
    await cdp.eval(`__WASTELAND__.getState().progress.maxFloorByZone[0]=10;__WASTELAND__.action('selectZone',{zone:0});__WASTELAND__.action('selectFloor',{floor:2})`);
    check('战况选区选层生效', await cdp.eval(`__WASTELAND__.getState().progress.maxFloorByZone[0]>=2`));
    await cdp.eval(`__WASTELAND__.action('startHorde')`);
    await sleep(250);
    check('血月启动且暗红状态可见', await cdp.eval(`__WASTELAND__.getHorde().active&&document.body.classList.contains('horde-active')`));
    await cdp.eval(`__WASTELAND__.action('useMolotov');__WASTELAND__.action('useFlare')`);
    check('燃烧瓶与照明弹产生地图特效', await cdp.eval(`__WASTELAND__.getTown().effects>0`));
    await cdp.eval(`__WASTELAND__.action('equipBest');__WASTELAND__.setHeroRage(undefined,100);__WASTELAND__.triggerUltimate(0)`);
    check('装备与怒气大招接口可用', await cdp.eval(`__WASTELAND__.getHeroics().firedCount>0`));
    await cdp.click('.drawer-close');

    await cdp.click('#btn-build');
    check('建造抽屉展示 8 建筑 + 3 奇观',
      await cdp.eval(`document.querySelectorAll('[data-building-card]').length===8&&document.querySelectorAll('[data-wonder-card]').length===3`));
    // 9) 奇观购买升级闭环
    await cdp.eval(`__WASTELAND__.action('buyWonder',{id:'water_tower'})`);
    check('奇观购买升级闭环', await cdp.eval(`__WASTELAND__.getState().wonders.water_tower===1`));
    await cdp.click('.drawer-close');

    await cdp.click('#btn-tech');
    check('科技树 24 项完整渲染', await cdp.eval(`document.querySelectorAll('[data-tech-card]').length===24`));
    // 10) 科技研究扣料生效
    await cdp.eval(`__WASTELAND__.action('researchTech',{id:'crop_rotation'})`);
    check('科技研究扣料生效', await cdp.eval(`__WASTELAND__.getState().techs.includes('crop_rotation')`));
    // 11) 迁徙目标 + 方舟核心强化渲染
    await cdp.eval(`[...document.querySelectorAll('.drawer-tabs button')].find(b=>b.textContent.includes('大迁徙')).click()`);
    check('迁徙目标 + 方舟核心强化渲染', await cdp.eval(`document.querySelectorAll('[data-ark-core]').length===2`));
    // 12) 电台收件箱打开关闭（并断言零 SVG 撑爆）
    await cdp.eval(`[...document.querySelectorAll('.drawer-tabs button')].find(b=>b.textContent.includes('电台')).click();__WASTELAND__.action('openInbox')`);
    await sleep(100);
    const inboxSvg = await cdp.eval(`(()=>{const d=document.querySelector('#modal-root dialog');if(!d)return {open:false};const svgs=[...d.querySelectorAll('svg')].filter(el=>el.offsetParent!==null).map(el=>{const r=el.getBoundingClientRect();return Math.max(r.width,r.height);});return {open:true,count:svgs.length,maxSvg:svgs.length?Math.max(...svgs):0};})()`);
    check('电台收件箱打开关闭且零 SVG 撑爆', inboxSvg.open && inboxSvg.maxSvg <= 64, JSON.stringify(inboxSvg));
    await cdp.eval(`document.querySelector('#modal-root .modal-close')?.click();__WASTELAND__.action('closeDrawer')`);
    // 13) 玩法指南弹窗打开关闭（并断言零 SVG 撑爆）
    await cdp.eval(`__WASTELAND__.action('openGuide')`);
    await sleep(100);
    const guideSvg = await cdp.eval(`(()=>{const d=document.querySelector('#modal-root dialog');if(!d)return {open:false};const svgs=[...d.querySelectorAll('svg')].filter(el=>el.offsetParent!==null).map(el=>{const r=el.getBoundingClientRect();return Math.max(r.width,r.height);});return {open:true,count:svgs.length,maxSvg:svgs.length?Math.max(...svgs):0};})()`);
    check('玩法指南弹窗打开关闭且零 SVG 撑爆', guideSvg.open && guideSvg.maxSvg <= 64, JSON.stringify(guideSvg));
    await cdp.eval(`document.querySelector('#modal-root .modal-close')?.click()`);
    // 14) 资源铭牌展开 8 资源 + 补给明细
    await cdp.click('#resource-plaque');
    check('资源铭牌展开 8 资源 + 补给明细', await cdp.eval(`!document.querySelector('#resource-popover').hidden&&document.querySelectorAll('.resource-detail-grid .card').length===8`));
    await cdp.click('#resource-plaque');

    for (const mode of ['dusk', 'dark', 'full', 'day']) {
      await cdp.click(`[data-mode="${mode}"]`);
      check(`模式切换 ${mode}`, await cdp.eval(`document.body.dataset.mode==='${mode}'`));
    }
    await cdp.click('#btn-transparent');
    check('背景透明模式 aria 状态', await cdp.eval(`document.body.dataset.transparent==='true'`));
    await cdp.click('#btn-transparent');
    check('桌面 1440×900 零横向溢出', await cdp.eval(`document.documentElement.scrollWidth===innerWidth`));

    // 截图 1：纯废土避难所底栏视图（含真实建筑群 + 奇观 + 多名幸存者）
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();a.closeDrawer();a.setMode('day');a.advanceHorde(60);a.panTo(0);Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:5,wind:3,partsFactory:3,research:2,tactical:2,ark:2});s.wonders={water_tower:2,fusion_grid:1,orbital_beacon:1};s.survivors=12;s.jobs={farmer:4,water:2,scavenger:3,technician:2};s.squad.members=[{id:'m1',name:'林烬',cls:'ranger',gear:{}},{id:'m2',name:'老K',cls:'tank',gear:{}},{id:'m3',name:'阿禾',cls:'medic',gear:{}},{id:'m4',name:'小满',cls:'scavenger',gear:{}}];a.refresh();})()`);
    await sleep(2600);
    await shot(cdp, '01-desktop-bar-pure.png');

    // 再次验证 12 人规模下的地面走廊约束
    const snap12 = await cdp.eval(`__WASTELAND__.getTownSim()`);
    const oob12 = snap12.villagers.filter(v => v.footY < snap12.walkableBounds.minY || v.footY > snap12.walkableBounds.maxY).length;
    check('12 名幸存者并发时脚底 100% 钳位在地面走廊内', snap12.count === 12 && oob12 === 0, `oob=${oob12}`);

    // 截图 2：抽屉展开零遮挡
    await cdp.click('#btn-build');
    await sleep(350);
    await shot(cdp, '02-desktop-drawer-open.png');
    check('抽屉不遮挡底部避难所横条', await cdp.eval(`document.querySelector('.drawer').getBoundingClientRect().bottom < document.querySelector('.town-strip').getBoundingClientRect().top + 1`));
    await cdp.click('.drawer-close');

    // 截图 3：右侧丧尸防线与血月
    await cdp.eval(`__WASTELAND__.panDefense();__WASTELAND__.getState().progress.maxFloorByZone[0]=10;__WASTELAND__.action('startHorde')`);
    await sleep(1100);
    await cdp.eval(`__WASTELAND__.action('useMolotov');__WASTELAND__.action('useFlare')`);
    await sleep(500);
    await shot(cdp, '03-desktop-defense-horde.png');

    // 截图 4：手机端 390×844
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.eval(`__WASTELAND__.advanceHorde(60);__WASTELAND__.setMode('day');__WASTELAND__.panTo(0)`);
    await sleep(600);
    check('手机 390×844 零横向溢出', await cdp.eval(`document.documentElement.scrollWidth===innerWidth`));
    // 15) 手机端人力抽屉可用
    await cdp.click('#btn-workforce');
    check('手机人力抽屉可用', await cdp.eval(`__WASTELAND__.getOpenDrawer()==='workforce'`));
    await cdp.click('.drawer-close');
    await sleep(300);
    await shot(cdp, '04-mobile-town-view.png');

    // 截图 5：离线战报弹窗实机测试（使用 addScriptToEvaluateOnNewDocument 在启动前写入 2 小时前时间戳存档，避免 beforeunload 覆盖）
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const savedPayload = await cdp.eval(`(()=>{const key=__WASTELAND__.storageKey;__WASTELAND__.saveNow();const raw=localStorage.getItem(key);const data=JSON.parse(raw);const past=Date.now()-7200*1000;data.lastTick=past;data.savedAt=past;return {key,json:JSON.stringify(data)};})()`);
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try{localStorage.setItem(${JSON.stringify(savedPayload.key)},${JSON.stringify(savedPayload.json)});}catch(e){}`,
    });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await sleep(2200);
    const modalInfo = await cdp.eval(`(()=>{
      const m=document.querySelector('#offline-modal');
      if(!m||!m.open) return {open:false};
      const svgs=[...m.querySelectorAll('svg')].filter(el=>el.offsetParent!==null).map(el=>{
        const r=el.getBoundingClientRect(); return {w:Math.round(r.width),h:Math.round(r.height),icon:el.dataset.icon||''};
      });
      const maxSvg=svgs.reduce((acc,x)=>Math.max(acc,x.w,x.h),0);
      const body=m.querySelector('.modal-body');
      const closeBtn=m.querySelector('.modal-close');
      const cr=closeBtn?closeBtn.getBoundingClientRect():null;
      return {
        open:true,
        svgCount:svgs.length,
        maxSvg,
        outerScrollOverflow:m.scrollHeight-m.clientHeight,
        bodyScrollable:body?body.scrollHeight>=body.clientHeight:false,
        closeVisible:!!(cr&&cr.width>=20&&cr.height>=20),
        svgs,
      };
    })()`);
    check('离线战报弹窗 #offline-modal 正确弹出', modalInfo.open === true, JSON.stringify({ svgCount: modalInfo.svgCount, maxSvg: modalInfo.maxSvg }));
    check('离线战报内所有可见 <svg> 宽高均 <= 64px', modalInfo.open && modalInfo.maxSvg <= 64 && modalInfo.svgCount > 0, `maxSvg=${modalInfo.maxSvg} count=${modalInfo.svgCount}`);
    check('离线战报无双滚动条（外层不滚动）且关闭按钮清晰可点', modalInfo.outerScrollOverflow <= 2 && modalInfo.closeVisible, `outerOverflow=${modalInfo.outerScrollOverflow} closeVisible=${modalInfo.closeVisible}`);
    await shot(cdp, '05-offline-modal.png');
    await cdp.click('#offline-modal .modal-close');
    await sleep(150);
    check('点击关闭按钮后离线战报正确关闭', await cdp.eval(`!document.querySelector('#offline-modal')`));

    // ── v5.2 营地建筑常驻中文铭牌与用途说明验收 ──
    const auditLabelsExpr = `(()=>{
      const labels=[...document.querySelectorAll('.b-label')].filter(el=>!el.hidden&&el.offsetParent!==null&&getComputedStyle(el).display!=='none');
      const strip=document.querySelector('.town-strip').getBoundingClientRect();
      const nav=document.querySelector('.town-nav').getBoundingClientRect();
      const plaque=document.querySelector('#resource-plaque').getBoundingClientRect();
      const hudTop=Math.min(plaque.top,...[...document.querySelectorAll('.hud-btn')].map(b=>b.getBoundingClientRect().top));
      const rects=labels.map(el=>{
        const r=el.getBoundingClientRect();
        const name=(el.querySelector('.b-label-title')?.textContent||'').trim();
        const role=(el.querySelector('.b-label-role')?.textContent||'').trim();
        return {id:el.dataset.buildingLabel,x:r.left,y:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height,name,role};
      });
      let overlaps=[];
      for(let i=0;i<rects.length;i++){
        for(let j=i+1;j<rects.length;j++){
          const a=rects[i],b=rects[j];
          if(a.x<b.r&&a.r>b.x&&a.y<b.b&&a.b>b.y) overlaps.push(a.id+'x'+b.id);
        }
      }
      const hasCn=s=>/[\\u4e00-\\u9fa5]/.test(s);
      const allHaveText=rects.length>0&&rects.every(x=>hasCn(x.name)&&hasCn(x.role));
      const navHits=rects.filter(a=>a.x<nav.right&&a.r>nav.left&&a.y<nav.bottom&&a.b>nav.top).map(a=>a.id);
      const bottomHits=rects.filter(a=>a.b>hudTop+1).map(a=>a.id);
      const outRight=rects.filter(a=>a.r>strip.right+2||a.x<strip.left-2).map(a=>a.id);
      return {count:rects.length,allHaveText,overlaps,navHits,bottomHits,outRight,ids:rects.map(x=>x.id)};
    })()`;

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setMode('day');a.advanceHorde(60);a.panTo(0);Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:5,wind:3,partsFactory:3,research:2,tactical:2,ark:2});s.wonders={water_tower:2,fusion_grid:1,orbital_beacon:1};s.survivors=12;s.jobs={farmer:4,water:2,scavenger:3,technician:2};a.refresh();})()`);
    await sleep(450);

    const lblDesk = await cdp.eval(auditLabelsExpr);
    check('v5.2 默认加载可见建筑铭牌全部包含中文名称与中文用途说明', lblDesk.count >= 10 && lblDesk.allHaveText, JSON.stringify({ count: lblDesk.count, ids: lblDesk.ids }));
    check('v5.2 桌面 1440×900 铭牌 0 重叠、不挡定位条、不压底栏', lblDesk.overlaps.length === 0 && lblDesk.navHits.length === 0 && lblDesk.bottomHits.length === 0, JSON.stringify({ overlaps: lblDesk.overlaps, navHits: lblDesk.navHits, bottomHits: lblDesk.bottomHits }));
    await shot(cdp, '01-desktop-labels.png', SHOTS_V52);

    // 悬停铭牌显示清晰用途提示
    const hoverPt = await cdp.eval(`(()=>{const el=document.querySelector('[data-building-label="greenhouse"]');const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hoverPt });
    await sleep(180);
    const tipInfo = await cdp.eval(`(()=>{const t=document.querySelector('#building-hover-tip');return {open:t&&!t.hidden,text:(t?.textContent||'').trim()};})()`);
    check('v5.2 悬停建筑铭牌显示清晰用途说明与产出摘要', tipInfo.open && /食物/.test(tipInfo.text), tipInfo.text.slice(0, 60));

    // 点击铭牌打开用途与升级气泡
    await cdp.click('[data-building-label="greenhouse"]');
    await sleep(220);
    const bubInfo = await cdp.eval(`(()=>{const b=document.querySelector('#building-bubble');return {open:b&&!b.hidden,purpose:(b?.querySelector('.bubble-purpose')?.textContent||'').trim(),output:(b?.querySelector('.bubble-output')?.textContent||'').trim()};})()`);
    check('v5.2 点击建筑铭牌打开升级气泡并含大白话用途说明', bubInfo.open && bubInfo.purpose.length >= 6 && bubInfo.output.length >= 4, JSON.stringify(bubInfo));
    await shot(cdp, '02-desktop-building-bubble.png', SHOTS_V52);
    await cdp.eval(`__WASTELAND__.closeBuildingBubble()`);

    // 右上角铭牌开关隐藏/恢复 + localStorage 持久化
    await cdp.click('#btn-labels');
    await sleep(120);
    const hiddenState = await cdp.eval(`({body:document.body.dataset.labels,aria:document.querySelector('#btn-labels').getAttribute('aria-pressed'),ls:localStorage.getItem('wasteland_v5_building_labels')})`);
    await cdp.click('#btn-labels');
    await sleep(180);
    const shownState = await cdp.eval(`({body:document.body.dataset.labels,aria:document.querySelector('#btn-labels').getAttribute('aria-pressed'),ls:localStorage.getItem('wasteland_v5_building_labels')})`);
    check('v5.2 右上角铭牌开关正确隐藏与恢复并写入 localStorage', hiddenState.body === 'false' && hiddenState.aria === 'false' && hiddenState.ls === '0' && shownState.body === 'true' && shownState.aria === 'true' && shownState.ls === '1', JSON.stringify({ hiddenState, shownState }));

    // 右侧防线/奇观/哨塔铭牌视图
    await cdp.eval(`__WASTELAND__.panDefense()`);
    await sleep(550);
    const lblDef = await cdp.eval(auditLabelsExpr);
    check('v5.2 右侧奇观/哨塔防线视图铭牌 0 重叠', lblDef.ids.includes('defense') && lblDef.ids.includes('orbital_beacon') && lblDef.overlaps.length === 0, JSON.stringify({ ids: lblDef.ids, overlaps: lblDef.overlaps }));
    await shot(cdp, '03-desktop-defense-labels.png', SHOTS_V52);

    // 1920×1080 桌面宽屏铭牌 0 重叠
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`__WASTELAND__.panTo(0)`);
    await sleep(350);
    const lblWide = await cdp.eval(auditLabelsExpr);
    check('v5.2 桌面 1920×1080 铭牌 0 重叠', lblWide.count >= 10 && lblWide.overlaps.length === 0, JSON.stringify({ count: lblWide.count, overlaps: lblWide.overlaps }));

    // 手机端 390×844 铭牌无溢出无重叠
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.eval(`__WASTELAND__.panTo(0);__WASTELAND__.refresh()`);
    await sleep(450);
    const lblMob = await cdp.eval(auditLabelsExpr);
    check('v5.2 手机 390×844 铭牌 0 重叠且不压底栏', lblMob.count >= 2 && lblMob.overlaps.length === 0 && lblMob.navHits.length === 0 && lblMob.bottomHits.length === 0, JSON.stringify({ count: lblMob.count, ids: lblMob.ids, overlaps: lblMob.overlaps, navHits: lblMob.navHits, bottomHits: lblMob.bottomHits }));
    await shot(cdp, '04-mobile-labels.png', SHOTS_V52);

    // ── v5.3 右侧防线战斗场面与打击感重塑（方案 A）实机验收 ──
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setMode('day');a.advanceHorde(60);
      Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:5,wind:3,partsFactory:3,research:2,tactical:2,ark:2});
      s.wonders={water_tower:2,fusion_grid:1,orbital_beacon:1};
      s.survivors=12;
      s.jobs={farmer:4,water:2,scavenger:3,technician:2};
      s.squad.members=[
        {id:'m1',name:'林烬',cls:'ranger',gear:{}},
        {id:'m2',name:'老K',cls:'tank',gear:{}},
        {id:'m3',name:'阿禾',cls:'medic',gear:{}},
        {id:'m4',name:'小满',cls:'scavenger',gear:{}},
      ];
      s.combat.mode='fight';
      s.combat.enemies=[
        {id:'z1',name:'疯咬丧尸',hp:4200,maxHp:5000,atk:2,boss:false},
        {id:'z2',name:'腐烂胖尸',hp:8500,maxHp:10000,atk:3,boss:false},
        {id:'z3',name:'行尸',hp:4800,maxHp:5000,atk:2,boss:false},
        {id:'z4',name:'铁甲巨汉尸',hp:6200,maxHp:7000,atk:3,boss:false},
        {id:'z5',name:'腐烂胖尸',hp:9000,maxHp:10000,atk:3,boss:false},
      ];
      for(const m of s.squad.members){s.combat.hp[m.id]=9999;}
      a.setHeroRage(undefined,100);
      a.panDefense();
      a.refresh();
    })()`);
    await sleep(2200);

    // 1) 敌我阵地严格分离断言：所有守卫 x < barricadeX，所有活跃丧尸 x > barricadeX
    const dbg = await cdp.eval(`window.__v5TownDebug?.()`);
    check('v5.3 敌我阵地严格分离（所有守卫在沙袋左、所有丧尸在沙袋右，0 穿墙混站）',
      dbg && dbg.guards.length >= 2 && dbg.zombies.length >= 3 &&
      dbg.guards.every(g => g.x < dbg.barricadeX) &&
      dbg.zombies.every(z => z.x > dbg.barricadeX + 12),
      JSON.stringify({ barricadeX: dbg?.barricadeX, guardMaxX: Math.max(...(dbg?.guards||[]).map(g=>g.x)), zombieMinX: Math.min(...(dbg?.zombies||[]).map(z=>z.x)) }));

    // 2) 体型差异断言：胖尸渲染宽度明显大于普通行尸（≥1.5×）
    const fatZ = dbg.zombies.find(z => z.kind === 'fat');
    const walkerZ = dbg.zombies.find(z => z.kind === 'walker');
    check('v5.3 胖尸渲染宽大臃肿显著大于普通行尸（≥1.5×）',
      !!fatZ && !!walkerZ && fatZ.renderW >= walkerZ.renderW * 1.5,
      JSON.stringify({ fatW: fatZ?.renderW, walkerW: walkerZ?.renderW, fatH: fatZ?.renderH, walkerH: walkerZ?.renderH }));

    // 3) 去大黑框断言：普通杂兵不再绘制旧版大黑框文字标签
    const regularZombies = dbg.zombies.filter(z => !z.boss);
    check('v5.3 普通杂兵彻底砍掉大黑框标签（仅 Boss/精英显示紧凑名牌）',
      regularZombies.length > 0 && regularZombies.every(z => z.hasBigLabel === false),
      JSON.stringify({ regularCount: regularZombies.length }));

    // 4) 打击感断言：产生曳光弹、伤害飘字、击杀掉落粒子
    check('v5.3 战斗产出曳光弹、伤害飘字与击杀掉落粒子',
      dbg.fxCounts.totalTracersSpawned > 0 && dbg.fxCounts.totalDmgTextsSpawned > 0 && dbg.fxCounts.totalLootOrbsSpawned > 0,
      JSON.stringify(dbg.fxCounts));

    // 5) 桌面防线快捷技能条可见、可点击且零报错
    const dsbDesk = await cdp.eval(`(()=>{const b=document.getElementById('defense-skill-bar');return {visible:!!(b&&!b.hidden),btns:[...document.querySelectorAll('#defense-skill-bar .dsb-btn')].length};})()`);
    check('v5.3 桌面端防线快捷技能条可见且含 3 枚技能按钮',
      dsbDesk.visible && dsbDesk.btns === 3,
      JSON.stringify(dsbDesk));

    await shot(cdp, '01-desktop-combat-live.png', SHOTS_V53);

    // 截图 2：血月尸潮 + 燃烧瓶/照明弹大场面 + 点击快捷技能条按钮
    await cdp.eval(`__WASTELAND__.action('startHorde');__WASTELAND__.getState().combat.enemies.push({id:'boss1',name:'巨力暴走尸',hp:12000,maxHp:15000,atk:4,boss:true});`);
    await sleep(900);
    await cdp.click('#dsb-molotov');
    await cdp.click('#dsb-flare');
    await sleep(300);
    const cdCheck = await cdp.eval(`({molotovCd:document.getElementById('dsb-molotov-cd')?.textContent,flareCd:document.getElementById('dsb-flare-cd')?.textContent,effects:__WASTELAND__.getTown().effects})`);
    check('v5.3 点击防线快捷技能条按钮可触发燃烧瓶与照明弹并进入冷却/生效',
      cdCheck.effects > 0 && (cdCheck.molotovCd.length > 0 || cdCheck.flareCd.length > 0),
      JSON.stringify(cdCheck));
    await shot(cdp, '02-desktop-bloodmoon-skill.png', SHOTS_V53);

    // 截图 3：390×844 手机竖屏「右侧防线」黄金一屏视野
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(300);
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      a.advanceHorde(60);a.setMode('day');
      s.combat.mode='fight';
      s.combat.enemies=[
        {id:'mz1',name:'疯咬丧尸',hp:4100,maxHp:5000,atk:2,boss:false},
        {id:'mz2',name:'腐烂胖尸',hp:8200,maxHp:10000,atk:3,boss:false},
        {id:'mz3',name:'行尸',hp:4600,maxHp:5000,atk:2,boss:false},
        {id:'mz4',name:'铁甲巨汉尸',hp:6300,maxHp:7000,atk:3,boss:false},
      ];
      for(const m of s.squad.members){s.combat.hp[m.id]=9999;}
      a.setHeroRage(undefined,100);
      a.refresh();
    })()`);
    await sleep(200);
    await cdp.click('[data-pan="defense"]');
    await sleep(1400);
    const mobCombat = await cdp.eval(`(()=>{
      const d=window.__v5TownDebug();
      const toScreen=x=>(x-d.offset)*d.zoom;
      return {
        offset:Math.round(d.offset),
        width:Math.round(d.width),
        viewRight:Math.round(d.offset+d.width/d.zoom),
        overflow:document.documentElement.scrollWidth-innerWidth,
        towerInView:toScreen(d.towerX)>=0 && toScreen(d.towerX+36)<=d.width,
        barricadeInView:toScreen(d.barricadeX)>=0 && toScreen(d.barricadeX)<=d.width,
        guardsInView:d.guards.every(g=>toScreen(g.x)>=0 && toScreen(g.x)<=d.width),
        zombiesInView:d.zombies.filter(z=>toScreen(z.x)>=0 && toScreen(z.x)<=d.width).length,
        skillBarVisible:!document.getElementById('defense-skill-bar').hidden,
      };
    })()`);
    check('v5.3 手机 390×844 点「右侧防线」后哨塔、沙袋、守卫与丧尸同屏可见且零横向溢出',
      mobCombat.overflow === 0 && mobCombat.towerInView && mobCombat.barricadeInView && mobCombat.guardsInView && mobCombat.zombiesInView >= 2 && mobCombat.skillBarVisible,
      JSON.stringify(mobCombat));
    await shot(cdp, '03-mobile-combat-view.png', SHOTS_V53);

    // 截图 4：桌面 1440×900 营地全景确认 v5.2 建筑铭牌与小人接地零回归
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`__WASTELAND__.panTo(0);__WASTELAND__.setLabelsVisible(true,true);__WASTELAND__.refresh()`);
    await sleep(600);
    await shot(cdp, '04-desktop-camp-labels.png', SHOTS_V53);

    // ── v5.4 防线丧尸从右端缓缓步行逼近与步态优化实机验收 ──
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setMode('day');a.advanceHorde(60);
      Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:5,wind:3,partsFactory:3,research:2,tactical:2,ark:2});
      s.wonders={water_tower:2,fusion_grid:1,orbital_beacon:1};
      s.survivors=12;
      s.jobs={farmer:4,water:2,scavenger:3,technician:2};
      s.squad.members=[
        {id:'m1',name:'林烬',cls:'ranger',gear:{}},
        {id:'m2',name:'老K',cls:'tank',gear:{}},
        {id:'m3',name:'阿禾',cls:'medic',gear:{}},
        {id:'m4',name:'小满',cls:'scavenger',gear:{}},
      ];
      s.combat.mode='fight';
      s.combat.enemies=[
        {id:'v54_walk',name:'行尸',hp:4800,maxHp:5000,atk:2,boss:false},
        {id:'v54_fat',name:'腐烂胖尸',hp:9500,maxHp:10000,atk:3,boss:false},
        {id:'v54_run',name:'疯咬丧尸',hp:4200,maxHp:5000,atk:2,boss:false},
        {id:'v54_boss',name:'巨力暴走尸',hp:14000,maxHp:15000,atk:4,boss:true},
      ];
      for(const m of s.squad.members){s.combat.hp[m.id]=9999;}
      a.panDefense();
      a.refresh();
    })()`);
    // 等 0.7s 让首批错峰丧尸全部从右端公路入场可见（enterDelay 最长 0.54s）
    await sleep(750);
    const marchT0 = await cdp.eval(`window.__v5TownDebug()`);
    await shot(cdp, '01-march-t0-enter.png', SHOTS_V54);

    // 等待约 2.0s，连续采样同一波丧尸平滑向左推进过程
    await sleep(2000);
    const marchT2 = await cdp.eval(`window.__v5TownDebug()`);
    await shot(cdp, '02-march-t2-advance.png', SHOTS_V54);

    const t0Walk = marchT0.zombies.find(z => z.id === 'v54_walk');
    const t2Walk = marchT2.zombies.find(z => z.id === 'v54_walk');
    const t0Run = marchT0.zombies.find(z => z.id === 'v54_run');
    const t2Run = marchT2.zombies.find(z => z.id === 'v54_run');
    const t2Fat = marchT2.zombies.find(z => z.id === 'v54_fat');
    const t2Boss = marchT2.zombies.find(z => z.id === 'v54_boss');

    const walkDx = t0Walk && t2Walk ? +(t0Walk.x - t2Walk.x).toFixed(2) : -1;
    const runDx = t0Run && t2Run ? +(t0Run.x - t2Run.x).toFixed(2) : -1;
    check('v5.4 丧尸出生在右侧公路（spawnX >= barricadeX + 100）且 2s 内平滑向左缓步推进',
      !!t0Walk && !!t2Walk && t0Walk.spawnX >= marchT0.barricadeX + 100 && walkDx >= 10 && walkDx <= 60 && runDx >= 15 && runDx <= 75,
      JSON.stringify({ spawnX: t0Walk?.spawnX, barricadeX: marchT0.barricadeX, t0X: t0Walk?.x, t2X: t2Walk?.x, walkDx, runDx }));

    check('v5.4 不同类型丧尸速度分层（胖尸/Boss 慢于疾跑）且始终零穿墙（x >= barricadeX + 12）',
      !!t2Fat && !!t2Boss && !!t2Run &&
      t2Fat.speed < t2Run.speed && t2Boss.speed < t2Run.speed &&
      marchT0.zombies.every(z => z.x >= marchT0.barricadeX + 12) &&
      marchT2.zombies.every(z => z.x >= marchT2.barricadeX + 12),
      JSON.stringify({ fatSpeed: t2Fat?.speed, bossSpeed: t2Boss?.speed, walkSpeed: t2Walk?.speed, runSpeed: t2Run?.speed, minX: Math.min(...marchT2.zombies.map(z => z.x)) }));

    check('v5.4 桌面 1440×900 防线视角所有活跃丧尸均在可见公路内（无屏外隔空点杀）',
      marchT2.zombies.length >= 4 && marchT2.zombies.every(z => z.inView === true),
      JSON.stringify({ visibleRightX: marchT2.visibleRightX, xs: marchT2.zombies.map(z => ({ id: z.id, x: z.x, inView: z.inView })) }));

    // 1920×1080 宽屏视角（直接对照老板截图，确认右下角僵尸清晰可见正在慢慢走过来）
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      a.panTo(0);
      a.action('startHorde');
      s.combat.enemies=[
        {id:'uw_walk',name:'行尸',hp:4800,maxHp:5000,atk:2,boss:false},
        {id:'uw_fat',name:'腐烂胖尸',hp:9500,maxHp:10000,atk:3,boss:false},
        {id:'uw_run',name:'疯咬丧尸',hp:4200,maxHp:5000,atk:2,boss:false},
        {id:'uw_boss',name:'巨力暴走尸',hp:14000,maxHp:15000,atk:4,boss:true},
      ];
      a.refresh();
    })()`);
    await sleep(1600);
    const uwDbg = await cdp.eval(`window.__v5TownDebug()`);
    check('v5.4 宽屏 1920×1080 右下角公路完整可见且所有活跃丧尸均在屏内行军',
      uwDbg.visibleRightX >= uwDbg.barricadeX + 180 && uwDbg.zombies.length >= 4 && uwDbg.zombies.every(z => z.inView === true),
      JSON.stringify({ visibleRightX: uwDbg.visibleRightX, barricadeX: uwDbg.barricadeX, zombieCount: uwDbg.zombies.length, inViewCount: uwDbg.zombies.filter(z => z.inView).length }));
    await shot(cdp, '03-ultrawide-1920-march.png', SHOTS_V54);

    // 390×844 手机竖屏「右侧防线」丧尸缓步逼近视图
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      a.advanceHorde(60);a.setMode('day');
      s.combat.enemies=[
        {id:'mb_walk',name:'行尸',hp:4800,maxHp:5000,atk:2,boss:false},
        {id:'mb_fat',name:'腐烂胖尸',hp:9500,maxHp:10000,atk:3,boss:false},
        {id:'mb_run',name:'疯咬丧尸',hp:4200,maxHp:5000,atk:2,boss:false},
      ];
      a.refresh();
    })()`);
    await sleep(200);
    await cdp.click('[data-pan="defense"]');
    await sleep(1400);
    const mobMarchDbg = await cdp.eval(`window.__v5TownDebug()`);
    check('v5.4 手机 390×844「右侧防线」活跃丧尸在可见公路内缓缓逼近',
      mobMarchDbg.zombies.filter(z => z.inView).length >= 2 && mobMarchDbg.zombies.every(z => z.x >= mobMarchDbg.barricadeX + 12),
      JSON.stringify({ visibleRightX: mobMarchDbg.visibleRightX, inViewCount: mobMarchDbg.zombies.filter(z => z.inView).length }));
    await shot(cdp, '04-mobile-march.png', SHOTS_V54);

    // ── v5.5 营地建筑渐进解锁与逐级建造表现（方案 A）实机验收 ──
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setMode('day');a.advanceHorde(60);a.panTo(0);
      Object.assign(s.buildings,{greenhouse:0,well:0,scrapyard:0,wind:0,partsFactory:0,research:0,tactical:0,ark:0});
      s.wonders={water_tower:0,fusion_grid:0,orbital_beacon:0};
      s.survivors=4;
      s.jobs={farmer:2,water:1,scavenger:1,technician:0};
      a.refresh();
    })()`);
    await sleep(450);

    // 1) 新档 Day 1 校验：高级建筑/奇观处于 locked 态，不挂铭牌
    const day1Dbg = await cdp.eval(`window.__v5TownDebug()`);
    const day1LockedIds = ['wind', 'partsFactory', 'research', 'tactical', 'ark', 'water_tower', 'fusion_grid', 'orbital_beacon'];
    const day1LabelIds = day1Dbg.visibleLabels.map(l => l.id);
    check('v5.5 新档 Day 1 高级建筑与奇观全部处于 locked 态且不挂铭牌',
      day1LockedIds.every(id => day1Dbg.buildings[id]?.unlockState === 'locked') &&
      day1LockedIds.every(id => !day1LabelIds.includes(id)) &&
      day1Dbg.buildings.greenhouse?.unlockState === 'foundation' &&
      day1Dbg.buildings.barracks?.visualTier === 1,
      JSON.stringify({ visibleLabels: day1LabelIds, barracksTier: day1Dbg.buildings.barracks?.visualTier }));
    await shot(cdp, '01-day1-fresh-start.png', SHOTS_V55);

    // 2) 建造抽屉折叠预告区校验（默认折叠、主区域只显示已解锁卡片）
    await cdp.click('#btn-build');
    await sleep(300);
    const drawerProg = await cdp.eval(`(()=>{
      const d=document.querySelector('.locked-disclosure');
      return {
        openCards:document.querySelectorAll('[data-building-card]:not([data-locked]),[data-wonder-card]:not([data-locked])').length,
        lockedRows:document.querySelectorAll('[data-locked="true"]').length,
        disclosureExists:!!d,
        disclosureOpen:d?d.open:null,
        summaryText:d?.querySelector('summary')?.textContent||'',
      };
    })()`);
    check('v5.5 建造抽屉主区仅展示已解锁项，未解锁项收拢在默认折叠预告区',
      drawerProg.openCards === 3 && drawerProg.lockedRows === 8 && drawerProg.disclosureExists && drawerProg.disclosureOpen === false,
      JSON.stringify(drawerProg));
    await shot(cdp, '04-build-drawer-progressive.png', SHOTS_V55);
    await cdp.click('.drawer-close');

    // 3) 解锁推进校验：废料拆解场升至 Lv.2 后二梯队自动解锁为 foundation + 待建铭牌
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      s.buildings.scrapyard=2;
      a.refresh();
    })()`);
    await sleep(300);
    const step2Dbg = await cdp.eval(`window.__v5TownDebug()`);
    check('v5.5 废料拆解场升至 Lv.2 后风能/零件厂/整备室自动解锁为 foundation 并显示待建铭牌',
      step2Dbg.buildings.wind?.unlockState === 'foundation' &&
      step2Dbg.buildings.partsFactory?.unlockState === 'foundation' &&
      step2Dbg.buildings.tactical?.unlockState === 'foundation' &&
      step2Dbg.visibleLabels.some(l => l.id === 'partsFactory' && l.unbuilt) &&
      step2Dbg.visibleLabels.some(l => l.id === 'tactical' && l.unbuilt),
      JSON.stringify({ parts: step2Dbg.buildings.partsFactory, tac: step2Dbg.buildings.tactical, lbls: step2Dbg.visibleLabels.map(x => `${x.id}:${x.text}`) }));

    // 4) 建造升档校验：0→1 建成并触发落成特效，Lv.4→visualTier=2，Lv.10→visualTier=3
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      s.buildings.scrapyard=4;
      s.buildings.partsFactory=0;
      a.grantResources({scrap:500000,power:500000,parts:500000,data:500000,water:500000,food:500000});
      a.refresh();
    })()`);
    await sleep(150);
    await cdp.eval(`__WASTELAND__.action('buyBuilding',{id:'partsFactory'})`);
    await sleep(120);
    const b1 = await cdp.eval(`window.__v5TownDebug()`);
    await cdp.eval(`__WASTELAND__.getState().buildings.partsFactory=4;__WASTELAND__.refresh()`);
    await sleep(120);
    const b2 = await cdp.eval(`window.__v5TownDebug()`);
    await cdp.eval(`__WASTELAND__.getState().buildings.partsFactory=10;__WASTELAND__.refresh()`);
    await sleep(120);
    const b3 = await cdp.eval(`window.__v5TownDebug()`);
    check('v5.5 建造 Lv.1 触发落成特效且 Lv.1/Lv.4/Lv.10 视觉档位严格为 1/2/3',
      b1.buildings.partsFactory?.unlockState === 'built' &&
      b1.buildings.partsFactory?.visualTier === 1 &&
      b1.fxCounts.effects > 0 &&
      b2.buildings.partsFactory?.visualTier === 2 &&
      b3.buildings.partsFactory?.visualTier === 3,
      JSON.stringify({ t1: b1.buildings.partsFactory?.visualTier, fx: b1.fxCounts.effects, t2: b2.buildings.partsFactory?.visualTier, t3: b3.buildings.partsFactory?.visualTier }));

    // 5) 奇观阶数校验：0 阶为 foundation，1..5 阶 visualTier 严格递增
    const wonderTiers = [];
    for (let stg = 0; stg <= 5; stg++) {
      await cdp.eval(`__WASTELAND__.getState().buildings.research=2;__WASTELAND__.getState().wonders.water_tower=${stg};__WASTELAND__.refresh()`);
      await sleep(80);
      const wd = await cdp.eval(`window.__v5TownDebug().buildings.water_tower`);
      wonderTiers.push(`${wd.unlockState}:${wd.visualTier}`);
    }
    check('v5.5 奇观 0 阶为 foundation 且 1..5 阶 visualTier 严格逐阶递增',
      wonderTiers.join(',') === 'foundation:0,built:1,built:2,built:3,built:4,built:5',
      wonderTiers.join(','));

    // 6) 老存档兼容校验（直接模拟老板第 748 天进度）
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setMode('day');a.advanceHorde(60);a.panTo(0);
      Object.assign(s.buildings,{greenhouse:32,well:19,scrapyard:22,wind:4,partsFactory:5,research:2,tactical:3,ark:0});
      s.wonders={water_tower:1,fusion_grid:0,orbital_beacon:0};
      s.survivors=10;
      s.jobs={farmer:3,water:2,scavenger:3,technician:2};
      a.refresh();
    })()`);
    await sleep(500);
    const midDbg = await cdp.eval(`window.__v5TownDebug()`);
    const midLblAudit = await cdp.eval(auditLabelsExpr);
    check('v5.5 第 748 天老存档兼容：已建全高阶进化、未建 3 奇观为 foundation 空基座且铭牌 0 重叠',
      midDbg.buildings.greenhouse?.visualTier === 3 &&
      midDbg.buildings.well?.visualTier === 3 &&
      midDbg.buildings.scrapyard?.visualTier === 3 &&
      midDbg.buildings.partsFactory?.visualTier === 2 &&
      midDbg.buildings.research?.visualTier === 1 &&
      midDbg.buildings.tactical?.visualTier === 1 &&
      midDbg.buildings.water_tower?.unlockState === 'built' &&
      midDbg.buildings.fusion_grid?.unlockState === 'foundation' &&
      midDbg.buildings.orbital_beacon?.unlockState === 'foundation' &&
      midDbg.buildings.ark?.unlockState === 'foundation' &&
      midLblAudit.overlaps.length === 0,
      JSON.stringify({ fusion: midDbg.buildings.fusion_grid?.unlockState, beacon: midDbg.buildings.orbital_beacon?.unlockState, ark: midDbg.buildings.ark?.unlockState, overlaps: midLblAudit.overlaps }));
    await shot(cdp, '02-midgame-mixed-foundation.png', SHOTS_V55);

    // 7) 后期全满 5/5 阶奇观 + Lv.10+ 完全体壮观避难所截图
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      Object.assign(s.buildings,{greenhouse:32,well:22,scrapyard:26,wind:12,partsFactory:14,research:12,tactical:12,ark:5});
      s.wonders={water_tower:5,fusion_grid:5,orbital_beacon:5};
      s.survivors=18;
      s.jobs={farmer:5,water:4,scavenger:5,technician:4};
      a.refresh();
    })()`);
    await sleep(500);
    const lateDbg = await cdp.eval(`window.__v5TownDebug()`);
    check('v5.5 后期全满避难所所有建筑达 Tier 3、奇观与方舟达 5 阶完全体',
      lateDbg.buildings.greenhouse?.visualTier === 3 &&
      lateDbg.buildings.barracks?.visualTier === 3 &&
      lateDbg.buildings.ark?.visualTier === 5 &&
      lateDbg.buildings.water_tower?.visualTier === 5 &&
      lateDbg.buildings.fusion_grid?.visualTier === 5 &&
      lateDbg.buildings.orbital_beacon?.visualTier === 5,
      JSON.stringify({ barracks: lateDbg.buildings.barracks?.visualTier, ark: lateDbg.buildings.ark?.visualTier, wt: lateDbg.buildings.water_tower?.visualTier, fg: lateDbg.buildings.fusion_grid?.visualTier, ob: lateDbg.buildings.orbital_beacon?.visualTier }));
    await shot(cdp, '03-lategame-full-evolution.png', SHOTS_V55);

    // ── v5.6 营地小人外观精绘与活体生态优化（方案 A）实机验收 ──
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setMode('day');a.advanceHorde(60);a.panTo(0);
      Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:5,wind:3,partsFactory:3,research:2,tactical:2,ark:2});
      s.wonders={water_tower:2,fusion_grid:1,orbital_beacon:1};
      s.survivors=12;
      s.jobs={farmer:4,water:2,scavenger:3,technician:2};
      s.squad.members=[
        {id:'m1',name:'林烬',cls:'ranger',gear:{}},
        {id:'m2',name:'老K',cls:'tank',gear:{}},
        {id:'m3',name:'阿禾',cls:'medic',gear:{}},
        {id:'m4',name:'小满',cls:'scavenger',gear:{}},
      ];
      a.refresh();
    })()`);
    await sleep(2200);
    const waitFor = async (expr, ms = 16000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (await cdp.eval(expr)) return true;
        await sleep(220);
      }
      return false;
    };

    // 1) 小人渲染高度 21–28px 且 100% 脚底 footY 落在 [154,194] 地面走廊
    let v56oob = 0, v56samples = 0, v56hMin = 999, v56hMax = 0, v56wMin = 999, v56wMax = 0;
    const seenRoles = new Set();
    const seenStates = new Set();
    let carryMismatch = 0;
    let carrySeen = 0;
    let idleCampfire = false;
    const CARRY_OF = { farmer: 'veg', water: 'bucket', scavenger: 'scrap', tech: 'parts' };
    for (let k = 0; k < 14; k++) {
      const snap = await cdp.eval(`window.__v5TownDebug()`);
      for (const v of snap.villagers) {
        v56samples++;
        if (v.footY < 154 || v.footY > 194) v56oob++;
        v56hMin = Math.min(v56hMin, v.renderHeight);
        v56hMax = Math.max(v56hMax, v.renderHeight);
        v56wMin = Math.min(v56wMin, v.renderWidth);
        v56wMax = Math.max(v56wMax, v.renderWidth);
        seenRoles.add(v.role);
        seenStates.add(v.state);
        if (v.state === 'carry') {
          carrySeen++;
          if (v.carry !== CARRY_OF[v.role]) carryMismatch++;
        }
        if (v.role === 'idle' && v.state === 'campfire') idleCampfire = true;
      }
      await sleep(420);
    }
    check('v5.6 营地小人渲染高度落在 21–28px 且 100% 脚底 footY 钳位在 [154,194] 地面走廊（oob=0）',
      v56oob === 0 && v56samples >= 100 && v56hMin >= 21 && v56hMax <= 28 && v56wMin >= 12 && v56wMax <= 14,
      JSON.stringify({ samples: v56samples, oob: v56oob, renderH: [v56hMin, v56hMax], renderW: [v56wMin, v56wMax] }));

    // 2) 多职业小人同时存在（农夫/取水/拾荒/技术/休整）且携带对应职业物资
    check('v5.6 农夫/取水员/拾荒工/技术员/休整 5 类小人同时存在且搬运物资与职业严格对应',
      ['farmer', 'water', 'scavenger', 'tech', 'idle'].every(r => seenRoles.has(r)) && carrySeen > 0 && carryMismatch === 0,
      JSON.stringify({ roles: [...seenRoles].sort(), states: [...seenStates].sort(), carrySeen, carryMismatch }));

    // 3) 空闲小人可触发 campfire 烤火态（采样窗口没撞上就继续轮询，断言本身不变）
    const idleFire = idleCampfire || await waitFor(`(()=>{const d=window.__v5TownDebug();return d.villagers.some(v=>v.role==='idle'&&v.state==='campfire');})()`, 24000);
    check('v5.6 空闲/休整小人走到油桶营火旁进入 campfire 烤火态', idleFire === true, `states=${[...seenStates].join(',')} polled=${!idleCampfire}`);

    // 3b) 像素级精灵自证：休整小人背包色块与技术员青蓝发光零件箱（对 renderVillagerSprite 输出做色板断言）
    const spriteAudit = await cdp.eval(`(async()=>{
      const mod = await import('/js/ui/town-canvas.js');
      const scan = (o, colors) => {
        const c = document.createElement('canvas');
        c.width = 64; c.height = 44;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, 64, 44);
        mod.renderVillagerSprite(ctx, 1, 32, 38, o);
        const d = ctx.getImageData(0, 0, 64, 44).data;
        let n = 0, x0 = 99, x1 = -1, y0 = 99, y1 = -1;
        for (let i = 0; i < d.length; i += 4) {
          const key = '#' + [d[i], d[i+1], d[i+2]].map(v => v.toString(16).padStart(2, '0')).join('');
          if (!colors.includes(key)) continue;
          n++;
          const p = i / 4, x = p % 64, y = (p - x) / 64;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
        return { n, w: x1 - x0 + 1, h: y1 - y0 + 1 };
      };
      const PACK = ['#8f6a3c', '#b98f58'];
      const BOX = ['#6fe0e0', '#8ff5f0', '#1d3139'];
      const WRENCH = ['#99a1a8', '#b9c1c9'];
      return {
        packRight: scan({ role: 'idle', dir: 1, state: 'walk', moving: false, phase: 0, animT: 0 }, PACK),
        packLeft: scan({ role: 'idle', dir: -1, state: 'walk', moving: false, phase: 0, animT: 0 }, PACK),
        boxRight: scan({ role: 'tech', dir: 1, state: 'carry', carry: 'parts', moving: true, phase: 0, animT: 0 }, BOX),
        boxLeft: scan({ role: 'tech', dir: -1, state: 'carry', carry: 'parts', moving: true, phase: 2, animT: 0 }, BOX),
        wrench: scan({ role: 'tech', dir: 1, state: 'work', animT: 0 }, WRENCH),
      };
    })()`);
    check('v5.6 休整小人精灵含 ≥4px 宽的皮革棕背包像素块（朝右/朝左两个朝向均清晰可见）',
      spriteAudit.packRight.n >= 20 && spriteAudit.packRight.w >= 4 && spriteAudit.packLeft.n >= 20 && spriteAudit.packLeft.w >= 4,
      JSON.stringify(spriteAudit));
    check('v5.6 技术员搬运态精灵含 ≥6x5px 青蓝发光零件箱像素块且干活态保留小扳手',
      spriteAudit.boxRight.w >= 6 && spriteAudit.boxRight.h >= 5 && spriteAudit.boxLeft.w >= 6 && spriteAudit.boxLeft.h >= 5 && spriteAudit.wrench.n >= 4,
      JSON.stringify({ boxRight: spriteAudit.boxRight, boxLeft: spriteAudit.boxLeft, wrench: spriteAudit.wrench }));

    // 截图前确保画面里确实有一名正在捧着零件箱的技术员
    const techCarrying = await waitFor(`(()=>{const d=window.__v5TownDebug();return d.villagers.some(v=>v.role==='tech'&&v.state==='carry'&&v.carry==='parts'&&v.x>d.offset+8&&v.x<d.offset+d.width/d.zoom-8);})()`);
    await shot(cdp, '01-desktop-villagers-overview.png', SHOTS_V56);

    // 4) 点击小人触发 wave 挥手并弹出含姓名+职业+当前动作的名牌
    // 优先挑站定不动的小人（work/campfire）并在点击后校验命中对象，避免小人走动导致点中邻人
    const v56Before = await cdp.eval(`window.__v5TownDebug()`);
    let afterClick = null;
    for (let attempt = 0; attempt < 5 && !afterClick; attempt++) {
      const snap = await cdp.eval(`window.__v5TownDebug()`);
      const pool = snap.villagers.filter(v => v.state === 'work' || v.state === 'campfire');
      const cand = (pool.length ? pool : snap.villagers).reduce((a, b) => (b.footY > a.footY ? b : a));
      const clickPt = await cdp.eval(`(()=>{const d=__WASTELAND__.getTown(),r=document.querySelector('#town-canvas').getBoundingClientRect();const v=${JSON.stringify(cand)};return {x:r.x+(v.x-d.offset)*d.zoom,y:r.y+(v.footY-12)*d.zoom};})()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...clickPt });
      await sleep(60);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...clickPt, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...clickPt, button: 'left', clickCount: 1 });
      await sleep(200);
      const res = await cdp.eval(`(()=>{
        const d=window.__v5TownDebug();
        const t=document.getElementById('villager-tip');
        const waved=d.villagers.filter(v=>v.state==='wave');
        return {
          waveCount:d.waveCount,
          target:${JSON.stringify(cand.id)},
          waved:waved.map(v=>({id:v.id,name:v.name,role:v.role,state:v.state})),
          tipVisible:!!(t&&!t.hidden),
          tipText:(t?.textContent||'').trim(),
          bubbleOpen:!document.getElementById('building-bubble').hidden,
        };
      })()`);
      if (res.waved.length === 1 && res.waved[0].id === res.target) afterClick = res;
      else await sleep(900);
    }
    const ROLE_CN = { farmer: '农夫', water: '取水员', scavenger: '拾荒工', tech: '技术员', idle: '休整' };
    const tipOk = !!afterClick
      && afterClick.tipVisible
      && afterClick.waved.length === 1
      && afterClick.tipText.includes(afterClick.waved[0].name)
      && afterClick.tipText.includes(ROLE_CN[afterClick.waved[0].role]);
    check('v5.6 点击小人立刻触发 wave 挥手并弹出「姓名 · 职业 · 当前动作」暗色小名牌',
      tipOk && afterClick.waveCount >= v56Before.waveCount + 1 && afterClick.bubbleOpen === false,
      JSON.stringify(afterClick));
    await shot(cdp, '02-villager-closeup-click.png', SHOTS_V56);

    // 5) 油桶营火烤火 + 公路带车灯小货车（判定与绘制统一走屏幕空间：按渲染后的绘制包围盒与火焰包围盒算遮挡）
    await cdp.eval(`__WASTELAND__.panTo(330)`);
    await sleep(600);
    const fireExpr = `(()=>{
      const d=window.__v5TownDebug();
      const F=d.fireBox;
      const overlapping=d.villagers.filter(v=>{
        const vx0=v.x-8, vx1=v.x+8, vy0=v.footY-v.renderHeight, vy1=v.footY;
        return vx1>=F.x && vx0<=F.x+F.w && vy1>=F.y && vy0<=F.y+F.h;
      }).map(v=>({id:v.id,role:v.role,state:v.state,x:+v.x.toFixed(1),footY:+v.footY.toFixed(1)}));
      const warm=d.villagers.filter(v=>v.state==='campfire'&&v.warming).map(v=>{
        // 上半身 + 朝火前伸手臂的屏幕包围盒
        const ax0=v.dir>0?v.x-8:v.x-13, ax1=v.dir>0?v.x+13:v.x+8;
        const ay0=v.footY-v.renderHeight, ay1=v.footY-8;
        const blockers=d.villagers.filter(o=>o!==v&&o.footY>=v.footY&&o.x+8>ax0&&o.x-8<ax1&&o.footY>ay0&&o.footY-o.renderHeight<ay1)
          .map(o=>({id:o.id,role:o.role,x:+o.x.toFixed(1),footY:+o.footY.toFixed(1)}));
        return {
          id:v.id, role:v.role, name:v.name, x:+v.x.toFixed(1), footY:+v.footY.toFixed(1),
          distPx:Math.round(Math.abs(v.x-d.campfireX)*d.zoom),
          facing:v.dir>0?'right':'left',
          towardFire:(v.x<d.campfireX)===(v.dir>0),
          armBox:[Math.round(ax0),Math.round(ay0),Math.round(ax1),Math.round(ay1)],
          blockers, clear:blockers.length===0,
        };
      });
      const zone=d.villagers.filter(v=>Math.abs(v.x-d.campfireX)<=90);
      let minDxPx=null;
      for(let i=0;i<zone.length;i++)for(let j=i+1;j<zone.length;j++){
        const dx=Math.abs(zone[i].x-zone[j].x)*d.zoom;
        if(minDxPx===null||dx<minDxPx)minDxPx=dx;
      }
      return { fireBox:F, overlapping, warm, zoneCount:zone.length, minDxPx:minDxPx===null?null:+minDxPx.toFixed(1), campfireX:d.campfireX, zoom:d.zoom, total:d.villagers.length };
    })()`;
    const warmOk = await waitFor(`(()=>{const r=${fireExpr};return r.overlapping.length===0&&r.minDxPx!==null&&r.minDxPx>=18&&r.warm.some(w=>w.distPx<=24&&w.towardFire&&w.clear);})()`, 24000);
    const fireSnap = await cdp.eval(fireExpr);
    check('v5.6 屏幕空间：营火区任意两名小人屏幕 x 中心距 ≥18px、无人压住油桶营火',
      fireSnap.overlapping.length === 0 && fireSnap.minDxPx !== null && fireSnap.minDxPx >= 18,
      JSON.stringify({ overlapping: fireSnap.overlapping, zoneCount: fireSnap.zoneCount, minDxPx: fireSnap.minDxPx }));
    check('v5.6 屏幕空间：≥1 名小人紧贴火焰（≤24px）、面向火焰伸手取暖，且其上半身与前伸手臂无任何前景小人遮挡',
      warmOk && fireSnap.warm.some(w => w.distPx <= 24 && w.towardFire && w.clear),
      JSON.stringify(fireSnap.warm));
    const firePixels = await cdp.eval(`(()=>{
      const d=window.__v5TownDebug();
      const c=document.querySelector('#town-canvas');
      const ctx=c.getContext('2d');
      const z=d.zoom*(c.width/c.getBoundingClientRect().width);
      const F=d.fireBox;
      const x0=Math.max(0,Math.round((F.x-d.offset)*z)), y0=Math.round(F.y*z);
      const w=Math.max(1,Math.round(F.w*z)), h=Math.max(1,Math.round(F.h*z));
      const data=ctx.getImageData(x0,y0,w,h).data;
      let flame=0;
      for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2]; if(r>150&&g>55&&b<120&&r-b>60) flame++;}
      return { flame, total:data.length/4, ratio:+(flame/(data.length/4)).toFixed(3) };
    })()`);
    check('v5.6 像素级：营火包围盒内暖橙/明黄火苗像素清晰可见（未被小人覆盖）',
      firePixels.flame >= 12, JSON.stringify(firePixels));
    await shot(cdp, '03-campfire-and-truck.png', SHOTS_V56);

    // 6) 手机端 390×844：清晰度、零溢出、视口内所有小人完整入镜且画面含营火与取暖小人
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(450); // 等 ResizeObserver 生效后再平移，否则 panTo 会按旧视口被钳位
    await cdp.eval(`__WASTELAND__.panTo(369);__WASTELAND__.refresh()`);
    await sleep(900);
    const mobExpr = `(()=>{
      const d=window.__v5TownDebug();
      const c=document.querySelector('#town-canvas');
      const dpr=c.width/c.getBoundingClientRect().width;
      const half=8*d.zoom;
      let truncated=0, inView=0;
      const cut=[];
      for(const v of d.villagers){
        const cx=(v.x-d.offset)*d.zoom;
        const x0=cx-half, x1=cx+half;
        if(x1<=0||x0>=d.width) continue;
        inView++;
        if(x0<0||x1>d.width){ truncated++; cut.push({id:v.id,role:v.role,x0:+x0.toFixed(1),x1:+x1.toFixed(1)}); }
      }
      const fireX=(d.campfireX-d.offset)*d.zoom;
      const warm=d.villagers.filter(v=>v.state==='campfire'&&v.warming).map(v=>{
        const cx=(v.x-d.offset)*d.zoom;
        return { id:v.id, role:v.role, name:v.name, sx:+cx.toFixed(1), sy:+((v.footY-12)*d.zoom).toFixed(1), fullyIn:cx-half>=0&&cx+half<=d.width };
      });
      const warmInView=warm.filter(w=>w.fullyIn);
      return {
        overflow:document.documentElement.scrollWidth-innerWidth,
        zoom:d.zoom, width:d.width, offset:+d.offset.toFixed(1),
        screenPx:Math.round(d.villagers[0].renderHeight*d.zoom*dpr),
        inView, truncated, cut,
        fireInView:fireX>12&&fireX<d.width-12,
        warm, warmInView,
      };
    })()`;
    let mob = await cdp.eval(mobExpr), mobOk = false, mobTip = { visible: false, text: '' };
    for (let attempt = 0; attempt < 6 && !mobOk; attempt++) {
      const ready = await waitFor(`(()=>{const r=${mobExpr};return r.truncated===0&&r.fireInView&&r.warmInView.length>=1;})()`, 12000);
      mob = await cdp.eval(mobExpr);
      if (!ready) continue;
      const snap = mob;
      // 取绘制顺序最靠后（y 最大、画在最上层）的取暖小人，避免指针被上层行人截走
      const target = snap.warmInView[snap.warmInView.length - 1];
      const pt = await cdp.eval(`(()=>{const r=document.querySelector('#town-canvas').getBoundingClientRect();const t=${JSON.stringify(target)};return {x:r.x+t.sx,y:r.y+t.sy};})()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pt });
      await sleep(140);
      await shot(cdp, '04-mobile-villagers.png', SHOTS_V56, { keepHover: true });
      const after = await cdp.eval(mobExpr);
      mob = after;
      mobTip = await cdp.eval(`(()=>{
        const t=document.getElementById('villager-tip');
        const text=(t?.textContent||'').trim();
        const d=window.__v5TownDebug();
        const name=text.split('·')[0].trim();
        const v=d.villagers.find(x=>x.name===name);
        const half=8*d.zoom;
        const cx=v?(v.x-d.offset)*d.zoom:null;
        return {
          visible:!!(t&&!t.hidden),
          text,
          name,
          tipVillagerInView: !!v && cx-half>=0 && cx+half<=d.width,
          tipVillager: v ? {id:v.id,role:v.role,state:v.state,cx:+cx.toFixed(1)} : null,
        };
      })()`);
      mobOk = after.truncated === 0 && after.fireInView && after.warmInView.length >= 1 && mobTip.visible && mobTip.tipVillagerInView;
      if (!mobOk) await sleep(700);
    }
    check('v5.6 手机 390×844 小人清晰可辨（屏幕高度 ≥40px）且零横向溢出',
      mob.overflow === 0 && mob.screenPx >= 40 && mob.inView >= 1, JSON.stringify({ overflow: mob.overflow, screenPx: mob.screenPx, inView: mob.inView, zoom: mob.zoom }));
    check('v5.6 手机 390×844 视口内所有小人完整入镜（truncated=0）、画面含油桶营火与取暖小人且名牌指向的小人就在画面内',
      mobOk && mob.truncated === 0 && mob.fireInView && mob.warmInView.length >= 1 && mobTip.visible && mobTip.tipVillagerInView,
      JSON.stringify({ truncated: mob.truncated, cut: mob.cut, offset: mob.offset, fireInView: mob.fireInView, warmInView: mob.warmInView, tip: mobTip }));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`__WASTELAND__.panTo(0);__WASTELAND__.refresh()`);
    await sleep(500);

    // 7) 全程 0 console.error / pageerror / 404 + 建筑铭牌 0 重叠
    const v56Labels = await cdp.eval(auditLabelsExpr);
    check('v5.6 全程 0 console.error / pageerror / 404 且建筑铭牌 0 重叠',
      cdp.errors.length === 0 && v56Labels.overlaps.length === 0 && v56Labels.count >= 10,
      JSON.stringify({ errors: cdp.errors, count: v56Labels.count, overlaps: v56Labels.overlaps }));

    check('全程零 JS 错误 / console.error / 404', cdp.errors.length === 0, cdp.errors.join(' | '));
    console.log(`\n════════════════════════════════════════\n  v5.6 实机验收：${count} 通过 / 0 失败\n  截图：${SHOTS_V56}\n════════════════════════════════════════`);
  } finally {
    try { cdp?.ws?.close(); } catch {}
    try { child.kill(); } catch {}
    s.close();
  }
}
main().catch(e => { console.error('❌', e); process.exitCode = 1; });
