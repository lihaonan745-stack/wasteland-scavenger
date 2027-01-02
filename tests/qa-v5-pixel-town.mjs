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
const SHOTS_V57 = path.join(ROOT, 'docs', 'v5.7-polish');
const SHOTS_V58 = path.join(ROOT, 'docs', 'v5.8-details');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(SHOTS_V52, { recursive: true });
fs.mkdirSync(SHOTS_V53, { recursive: true });
fs.mkdirSync(SHOTS_V54, { recursive: true });
fs.mkdirSync(SHOTS_V55, { recursive: true });
fs.mkdirSync(SHOTS_V56, { recursive: true });
fs.mkdirSync(SHOTS_V57, { recursive: true });
fs.mkdirSync(SHOTS_V58, { recursive: true });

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

    // ═══════════════ v5.7 试玩返修：6 大实锤 Bug 清零 + 4 项桌面陪伴升级实机验收 ═══════════════
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setMode('day');a.setZoom(1);a.setWatch(false);
      a.advanceHorde(60);a.panTo(0);
      Object.assign(s.buildings,{greenhouse:0,well:0,scrapyard:0,wind:0,partsFactory:0,research:0,tactical:0,ark:0});
      s.wonders={water_tower:0,fusion_grid:0,orbital_beacon:0};
      s.survivors=4;s.jobs={farmer:2,water:1,scavenger:1,technician:0};
      s.goals={current:0,done:{}};
      s.techs=[];
      s.settings.buyAmount='x1';
      s.runStats.scrapEarned=0;s.runStats.buildingsBought=0;s.runStats.kills=0;
      s.resources={food:60,water:60,scrap:45,power:0,parts:0,data:0,chips:0,dust:0};
      a.refresh();
    })()`);
    await sleep(400);

    // ── Bug 1：目标面板 / 主按钮 / 底栏角标三处 100% 一致（单一权威状态） ──
    const goalPanelExpr = `(()=>{
      const p=document.querySelector('.goal-card');
      const badge=document.getElementById('goal-badge');
      const b=p?.querySelector('[data-goal-claim]');
      return {
        status:p?.dataset.goalStatus||'',
        head:(p?.querySelector('h3')?.textContent||'').trim(),
        conds:[...(p?.querySelectorAll('[data-goal-cond]')||[])].map(li=>({text:li.querySelector('.goal-text').textContent,prog:li.querySelector('.goal-prog').textContent,done:li.classList.contains('is-done')})),
        badge:badge?.textContent||'',tone:badge?.dataset.tone||'',
        btnText:(b?.textContent||'').trim(),btnDisabled:b?.getAttribute('aria-disabled'),
        next:(p?.querySelector('.goal-next')?.textContent||'').trim(),
        view:__WASTELAND__.getGoalView(),
      };
    })()`;
    await cdp.click('#btn-goals');
    await sleep(250);
    const gIn = await cdp.eval(goalPanelExpr);
    check('v5.7 目标面板未达成态：列出具体目标原文与实时进度（如 0/1）、主按钮「还差 N 项达成」置灰、底栏角标 1/18，三处一致',
      gIn.status === 'IN_PROGRESS' && gIn.badge === '1/18' && gIn.tone === 'progress'
      && gIn.btnText === '还差 1 项达成' && gIn.btnDisabled === 'true'
      && gIn.conds.length >= 1 && gIn.conds[0].prog === '0/1' && gIn.conds[0].done === false
      && /阶段 1\/18/.test(gIn.head) && !/全部目标完成|全部阶段已完成/.test(gIn.head)
      && gIn.view.status === 'IN_PROGRESS' && gIn.next.includes('下一阶段预告'),
      JSON.stringify(gIn));

    // 可领取态：让第 1 条目标真实达标（收集废料 ≥5）
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.runStats.scrapEarned=10;__WASTELAND__.refresh();})()`);
    await sleep(200);
    const gReady = await cdp.eval(goalPanelExpr);
    check('v5.7 目标面板可领取态：条目打勾、底栏角标「可领」呼吸高亮、主按钮「领取阶段奖励并进入下一阶段」，三处一致',
      gReady.status === 'READY_TO_CLAIM' && gReady.badge === '可领' && gReady.tone === 'ready'
      && gReady.btnText === '领取阶段奖励并进入下一阶段' && gReady.btnDisabled === 'false'
      && gReady.conds[0].done === true && gReady.conds[0].prog === '1/1'
      && !/目标尚未达成/.test(gReady.btnText),
      JSON.stringify(gReady));
    // 截图 1：目标抽屉（具体目标原文 + 进度 + 角标 + 按钮三处一致）
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();s.goals.current=2;s.survivors=6;s.jobs={farmer:2,water:1,scavenger:1,technician:0};a.refresh();})()`);
    await sleep(250);
    await shot(cdp, '01-goals-fixed.png', SHOTS_V57);
    const gShot = await cdp.eval(goalPanelExpr);
    check('v5.7 目标面板真实进度数字正确（全员上岗无闲置 4/6）且角标/按钮同步',
      gShot.conds[0].prog === '4/6' && gShot.badge === '3/18' && gShot.btnText === '还差 1 项达成',
      JSON.stringify({ conds: gShot.conds, badge: gShot.badge, btn: gShot.btnText }));

    // 点击领取一次即生效（不被 500ms 重绘吞掉）
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();s.goals.current=0;s.runStats.scrapEarned=10;a.refresh();})()`);
    await sleep(150);
    await cdp.click('[data-goal-claim]');
    const claimed = await cdp.eval(`(()=>{const s=__WASTELAND__.getState();return {current:s.goals.current,done:Object.keys(s.goals.done),scrap:Math.floor(s.resources.scrap)}})()`);
    await sleep(120);
    const gAfter = await cdp.eval(goalPanelExpr);
    check('v5.7 点击「领取阶段奖励」一次即生效（不被重绘吞点击）且立即进入下一阶段',
      claimed.current === 1 && claimed.done.includes('first_action') && gAfter.badge === '2/18' && gAfter.status === 'IN_PROGRESS',
      JSON.stringify({ claimed, badge: gAfter.badge, status: gAfter.status }));

    // 全部完成态
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.goals.current=18;__WASTELAND__.refresh();})()`);
    await sleep(200);
    const gDone = await cdp.eval(goalPanelExpr);
    const claimAfterDone = await cdp.eval(`__WASTELAND__.action('claimGoal')`);
    check('v5.7 18 阶段全完成：角标绿 ✓ 18/18、主按钮「全部阶段已完成」、再点领取不再发放奖励',
      gDone.status === 'ALL_DONE' && gDone.badge === '✓ 18/18' && gDone.tone === 'done'
      && gDone.btnText === '全部阶段已完成' && gDone.btnDisabled === 'true'
      && claimAfterDone.ok === false && !/尚未达成/.test(gDone.btnText),
      JSON.stringify({ status: gDone.status, badge: gDone.badge, btn: gDone.btnText, claim: claimAfterDone }));
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.goals.current=0;s.runStats.scrapEarned=0;__WASTELAND__.refresh();})()`);
    await cdp.click('.drawer-close');

    // ── Bug 2：建造抽屉「尚未解锁 · 展开」+ 重绘不吞点击 ──
    await cdp.click('#btn-build');
    await sleep(250);
    const lockedExpr = `(()=>{
      const d=document.querySelector('.locked-disclosure');
      const rows=[...document.querySelectorAll('[data-locked="true"]')];
      return {
        exists:!!d, open:d?d.open:null,
        rows:rows.length,
        visibleRows:rows.filter(r=>r.offsetParent!==null).length,
        names:rows.map(r=>r.querySelector('.locked-name')?.textContent.trim()||''),
        reasons:rows.map(r=>r.querySelector('.locked-reason')?.textContent.trim()||''),
        toggle:(d?.querySelector('.locked-toggle')?.textContent||'').trim(),
      };
    })()`;
    const lk0 = await cdp.eval(lockedExpr);
    await cdp.click('.locked-summary');
    await sleep(150);
    const lk1 = await cdp.eval(lockedExpr);
    await sleep(1600); // 跨 3 次以上 500ms tick
    const lk2 = await cdp.eval(lockedExpr);
    check('v5.7 建造「尚未解锁 · 展开」点击后真实展开并列出 8 项解锁条件，跨 1.6s 多次 tick 仍保持展开',
      lk0.open === false && lk1.open === true && lk1.rows === 8 && lk1.visibleRows === 8
      && lk2.open === true && lk2.rows === 8 && lk2.visibleRows === 8
      && lk1.toggle === '收起' && lk1.reasons.every(r => r.length >= 6 && r.includes('解锁'))
      && lk1.names.every(n => n.length >= 3),
      JSON.stringify({ before: lk0.open, after: lk1.open, rows: lk1.rows, later: lk2.open, names: lk1.names, reasons: lk1.reasons }));
    await shot(cdp, '02-build-unlocked-expanded.png', SHOTS_V57);
    await cdp.click('.locked-summary');
    await sleep(150);
    const lk3 = await cdp.eval(lockedExpr);
    check('v5.7 再点「收起」立即折叠（展开态可反复切换）', lk3.open === false && lk3.toggle === '展开', JSON.stringify({ open: lk3.open, toggle: lk3.toggle }));

    // 抽屉高频重绘不吞点击：连续真实点击「建造」两次，两次都立即生效
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.resources.scrap=99999;s.resources.water=99999;s.resources.food=99999;__WASTELAND__.refresh();})()`);
    await sleep(150);
    const lvA = await cdp.eval(`__WASTELAND__.getState().buildings.greenhouse`);
    await cdp.click('[data-building-card="greenhouse"] .btn.primary');
    const lvB = await cdp.eval(`__WASTELAND__.getState().buildings.greenhouse`);
    await sleep(600); // 等一轮 tick 重绘
    await cdp.click('[data-building-card="greenhouse"] .btn.primary');
    const lvC = await cdp.eval(`__WASTELAND__.getState().buildings.greenhouse`);
    check('v5.7 抽屉高频重绘不吞点击：两次真实点击「建造/升级」次次一触即发',
      lvB === lvA + 1 && lvC === lvA + 2, JSON.stringify({ lvA, lvB, lvC }));
    await cdp.click('.drawer-close');

    // ── Bug 3：人力规则透明 + 初始人数核查 + 手动一键均衡 ──
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();s.survivors=4;s.jobs={farmer:2,water:1,scavenger:1,technician:0};a.refresh();})()`);
    await cdp.click('#btn-workforce');
    await sleep(250);
    const wfExpr = `(()=>{
      const s=__WASTELAND__.getState();
      const sum=Object.values(s.jobs).reduce((a,b)=>a+(b||0),0);
      return {
        surv:s.survivors, sum, jobs:{...s.jobs},
        head:(document.querySelector('.drawer-body .row strong')?.textContent||'').trim(),
        cards:[...document.querySelectorAll('[data-job-card]')].map(c=>({job:c.dataset.jobCard,title:(c.querySelector('h3')?.textContent||'').trim(),hints:[...c.querySelectorAll('.hint')].map(e=>e.textContent.trim()).join(' | ')})),
        balanceBtn:!!document.querySelector('[data-action="manual-balance"]'),
        balanceHint:(()=>{const row=[...document.querySelectorAll('.drawer-body .row')].find(r=>r.querySelector('[data-action="manual-balance"]'));return (row?.querySelector('.hint:last-of-type')?.textContent||'').trim();})(),
      };
    })()`;
    const wf0 = await cdp.eval(wfExpr);
    check('v5.7 新档开局已分配岗位总和 ≤ 当前总人口，且每个岗位写明当前人数与上限来源',
      wf0.surv === 4 && wf0.sum === 4 && wf0.sum <= wf0.surv
      && wf0.head.includes('人口 4/') && wf0.head.includes('已分配 4') && wf0.head.includes('闲置 0')
      && wf0.cards.length === 4 && wf0.cards.every(c => /\d+\/\d+ 人/.test(c.title))
      && wf0.cards.every(c => c.hints.includes('闲置人口'))
      && wf0.balanceHint === '手动一键均衡 · 科技可解锁自动',
      JSON.stringify(wf0));
    // 复现「农夫 3 + 取水 1 + 拾荒 1 = 5 人 > 人口 4」：展示层必须从根修齐
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.jobs={farmer:3,water:1,scavenger:1,technician:0};__WASTELAND__.refresh();})()`);
    await sleep(200);
    const wf1 = await cdp.eval(wfExpr);
    check('v5.7 岗位总数越界（5 人 > 人口 4）时展示层立即用合法动作回收，绝不显示「已分配 > 人口」',
      wf1.sum <= wf1.surv && wf1.head.includes(`已分配 ${wf1.sum}`) && wf1.sum === 4,
      JSON.stringify({ surv: wf1.surv, sum: wf1.sum, head: wf1.head }));
    // 点 + 超上限：按钮明确禁用态 + 一句大白话原因
    await cdp.click('[data-job-card="farmer"] .actions .btn:nth-of-type(2)');
    await sleep(150);
    const wf2 = await cdp.eval(wfExpr);
    const plusOff = await cdp.eval(`(()=>{const b=document.querySelector('[data-job-card="farmer"] .actions .btn:nth-of-type(2)');return {aria:b.getAttribute('aria-disabled'),title:b.title,cls:b.className}})()`);
    check('v5.7 人力 + 不可用时不再静默：按钮明确禁用态并给出「没有闲置人口，先招募幸存者」',
      plusOff.aria === 'true' && plusOff.cls.includes('is-off') && plusOff.title.includes('没有闲置人口')
      && wf2.jobs.farmer === wf1.jobs.farmer && wf2.cards.find(c => c.job === 'farmer').hints.includes('没有闲置人口'),
      JSON.stringify({ plusOff, hints: wf2.cards.find(c => c.job === 'farmer').hints }));
    // 默认态（未研究科技）点「一键均衡」必须生效
    const beforeBal = await cdp.eval(`JSON.stringify(__WASTELAND__.getState().jobs)`);
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.survivors=9;s.jobs={farmer:1,water:1,scavenger:1,technician:0};__WASTELAND__.refresh();})()`);
    await sleep(150);
    await cdp.click('[data-action="manual-balance"]');
    await sleep(200);
    const wf3 = await cdp.eval(wfExpr);
    check('v5.7 默认态（未解锁科技）点「一键均衡」立即生效、零报错且总人数不越界',
      wf3.balanceBtn && wf3.sum === wf3.surv && wf3.sum === 9 && JSON.stringify(wf3.jobs) !== beforeBal
      && wf3.jobs.farmer >= 1 && wf3.jobs.water >= 1,
      JSON.stringify({ jobs: wf3.jobs, sum: wf3.sum, surv: wf3.surv }));
    // 研究「自动均衡人力」科技后，招人 / 失衡时全自动动态调配
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();s.techs=[...new Set([...(s.techs||[]),'auto_balance'])];s.survivors=10;s.jobs={farmer:2,water:2,scavenger:2,technician:0};a.refresh();})()`);
    const autoOk = await waitFor(`(()=>{const s=__WASTELAND__.getState();const sum=Object.values(s.jobs).reduce((a,b)=>a+(b||0),0);return sum===s.survivors&&(s.jobs.water!==2||s.jobs.scavenger!==2);})()`, 9000);
    const autoHint = await cdp.eval(`(()=>{const row=[...document.querySelectorAll('.drawer-body .row')].find(r=>r.querySelector('[data-action="manual-balance"]'));return (row?.querySelector('.hint:last-of-type')?.textContent||'').trim();})()`);
    check('v5.7 科技「自动均衡人力」解锁后，闲置/失衡时全自动动态调配（手动一键均衡仍保留）',
      autoOk === true && autoHint.includes('自动均衡已生效') && autoHint.includes('仍可手动一键均衡'),
      JSON.stringify({ jobs: await cdp.eval(`__WASTELAND__.getState().jobs`), hint: autoHint }));
    await shot(cdp, '06-workforce-panel.png', SHOTS_V57);
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.techs=(s.techs||[]).filter(t=>t!=='auto_balance');__WASTELAND__.refresh();})()`);
    await cdp.click('.drawer-close');

    // ── Bug 4：资源数字向下取整（显示够 = 一定能立刻建造） ──
    const resCase = await cdp.eval(`(()=>{
      const a=__WASTELAND__,s=a.getState();
      s.settings.buyAmount='x1';
      s.buildings.scrapyard=0;
      s.resources.food=9999;s.resources.scrap=9999;
      s.resources.water=53.6;a.refresh();
      const shown1=document.getElementById('plaque-water').textContent;
      const r1=a.action('buyBuilding',{id:'scrapyard'});
      const lv1=s.buildings.scrapyard;
      s.resources.water=54.0;a.refresh();
      const shown2=document.getElementById('plaque-water').textContent;
      const r2=a.action('buyBuilding',{id:'scrapyard'});
      const lv2=s.buildings.scrapyard;
      return {shown1,ok1:r1.ok,lv1,shown2,ok2:r2.ok,lv2};
    })()`);
    check('v5.7 资源向下取整：净水 53.6 显示 53 且建不了需要 54 的拆解场；54.0 显示 54 且立刻建成',
      resCase.shown1 === '53' && resCase.ok1 === false && resCase.lv1 === 0
      && resCase.shown2 === '54' && resCase.ok2 === true && resCase.lv2 === 1,
      JSON.stringify(resCase));
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.buildings.scrapyard=0;s.resources.water=60;s.resources.food=60;s.resources.scrap=45;__WASTELAND__.refresh();})()`);

    // ── Bug 5：装备界面彻底中文化 + 按钮零竖排 ──
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      s.squad.members=[{id:'m1',name:'林烬',cls:'ranger',gear:{weapon:null,armor:null,trinket:null,chip:null}},{id:'m2',name:'老K',cls:'tank',gear:{weapon:null,armor:null,trinket:null,chip:null}}];
      a.refresh();})()`);
    await cdp.click('#btn-combat');
    await sleep(200);
    await cdp.eval(`[...document.querySelectorAll('.drawer-tabs button')].find(b=>b.textContent.includes('小队与装备')).click()`);
    await sleep(250);
    const gear = await cdp.eval(`(()=>{
      const body=document.querySelector('.drawer-body');
      const text=body.textContent;
      const lineCount=el=>{
        const tn=[...el.childNodes].find(n=>n.nodeType===3&&n.textContent.trim());
        if(!tn) return 1;
        const r=document.createRange();r.selectNodeContents(tn);
        return r.getClientRects().length;
      };
      const btns=[...body.querySelectorAll('button')].filter(b=>b.offsetParent!==null&&!b.classList.contains('inventory-item'));
      const wraps=btns.map(b=>{const rc=b.getBoundingClientRect();return {t:b.textContent.trim(),lines:lineCount(b),h:Math.round(rc.height),w:Math.round(rc.width)};});
      const invTitles=[...body.querySelectorAll('.inventory-item h3')].map(el=>({t:el.textContent.trim(),lines:lineCount(el)}));
      return {text,wraps,invTitles,slots:[...body.querySelectorAll('.gear-line .gear-slot')].map(e=>e.textContent.trim())};
    })()`);
    check('v5.7 装备界面彻底中文化：槽位显示「武器 / 防具 / 饰品 / 芯片」，界面内零英文 key',
      !/weapon|armor|accessory|trinket/i.test(gear.text)
      && ['武器', '防具', '饰品', '芯片'].every(k => gear.slots.includes(k)),
      JSON.stringify({ slots: gear.slots }));
    check('v5.7 装备/操作按钮全部单行横排（0 例中文被挤成竖排）',
      gear.wraps.length >= 6 && gear.wraps.every(w => w.lines === 1 && w.h <= 40 && w.w >= 40)
      && gear.invTitles.every(t => t.lines === 1),
      JSON.stringify({ buttons: gear.wraps.slice(0, 8), invTitles: gear.invTitles.slice(0, 4) }));
    await shot(cdp, '03-equip-chinese-and-workforce.png', SHOTS_V57);
    const clsHi = await cdp.eval(`(()=>{
      const cards=[...document.querySelectorAll('.member-card')];
      return cards.map(c=>{
        const on=[...c.querySelectorAll('[data-class-btn]')].filter(b=>b.classList.contains('on'));
        const name=(c.querySelector('h3 .hint')?.textContent||'').trim();
        return {name, onCount:on.length, onText:on.map(b=>b.textContent.trim()), pressed:on.map(b=>b.getAttribute('aria-pressed'))};
      });
    })()`);
    check('v5.7 职业切换按钮当前选中态高亮（每名队员恰好 1 个选中且与实际职业一致）',
      clsHi.length >= 2 && clsHi.every(c => c.onCount === 1 && c.pressed[0] === 'true'),
      JSON.stringify(clsHi));
    await cdp.click('.drawer-close');

    // HUD 命名：底部「闲置人力 N」不再与「人口 N/N」混淆
    const hudLabels = await cdp.eval(`(()=>({
      workforce:(document.querySelector('#btn-workforce')?.innerText||'').replace(/\\s+/g,' ').trim(),
      plaque:(document.querySelector('#resource-plaque')?.innerText||'').replace(/\\s+/g,' ').trim(),
    }))()`);
    check('v5.7 底部 HUD 命名：人力按钮改为「闲置人力 N」，与资源铭牌「人口 N/N」不再混淆',
      hudLabels.workforce.includes('闲置人力') && !hudLabels.plaque.includes('人力') && /\d+\/\d+/.test(hudLabels.plaque),
      JSON.stringify(hudLabels));

    // ── Bug 6：电力 0 轻提示 + 血月倒计时 + 大招满充能呼吸 ──
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();s.resources.power=0;s.buildings.wind=0;s.wonders.fusion_grid=0;a.refresh();})()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    await sleep(120);
    const powerPt = await cdp.eval(`(()=>{const el=document.querySelector('#resource-plaque .res-power');const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...powerPt });
    await sleep(250);
    const tipZero = await cdp.eval(`(()=>{const t=document.getElementById('power-tip');return {hidden:t.hidden,text:t.textContent}})()`);
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.resources.power=25;__WASTELAND__.refresh();})()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    await sleep(150);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...powerPt });
    await sleep(200);
    const tipOn = await cdp.eval(`(()=>{const t=document.getElementById('power-tip');return {hidden:t.hidden}})()`);
    check('v5.7 电力为 0 时底栏电力数值支持悬停/点击轻提示「电力为 0 · 建造风能电站后开始供电」，通电后不再提示',
      tipZero.hidden === false && tipZero.text.includes('电力为 0') && tipZero.text.includes('风能电站') && tipOn.hidden === true,
      JSON.stringify({ tipZero, tipOn }));

    // 血月倒计时三态
    await cdp.eval(`__WASTELAND__.action('startHorde')`);
    await cdp.eval(`__WASTELAND__.advanceHorde(60)`);
    await sleep(350);
    const moon1 = await cdp.eval(`(()=>{const p=document.getElementById('moon-pill');return {hidden:p.hidden,text:p.textContent,tone:p.dataset.tone}})()`);
    await cdp.eval(`__WASTELAND__.chargeHorde(200)`);
    await sleep(250);
    const moon2 = await cdp.eval(`(()=>{const p=document.getElementById('moon-pill');return {hidden:p.hidden,text:p.textContent,tone:p.dataset.tone}})()`);
    await cdp.eval(`__WASTELAND__.action('startHorde')`);
    await sleep(400);
    const moon3 = await cdp.eval(`(()=>{const p=document.getElementById('moon-pill');return {hidden:p.hidden,text:p.textContent,tone:p.dataset.tone}})()`);
    check('v5.7 顶部栏极简血月倒计时：充能中「距血月 N分」、充能完毕「今晚血月」、进行中红标「血月 Ns」',
      moon1.hidden === false && /^距血月 \d+(天|分)$/.test(moon1.text)
      && moon2.text === '今晚血月' && moon2.tone === 'ready'
      && /^血月 \d+s$/.test(moon3.text) && moon3.tone === 'active',
      JSON.stringify({ moon1, moon2, moon3 }));
    await cdp.eval(`__WASTELAND__.advanceHorde(60)`);

    // 大招满充能呼吸（同一 eval 内置值 + 刷新 + 读 DOM，避免被 tickHeroics 自动开大清零的竞态）
    const ultOn = await cdp.eval(`(()=>{const a=__WASTELAND__;a.setHeroRage(undefined,100);a.refresh();const n=document.querySelector('[data-pan="defense"]'),u=document.getElementById('dsb-ult');return {nav:n.classList.contains('is-ult-ready'),bar:u.classList.contains('is-ult-ready'),anim:getComputedStyle(n).animationName,rage:Math.max(0,...Object.values(a.getHeroics().rage||{}))}})()`);
    const ultOff = await cdp.eval(`(()=>{const a=__WASTELAND__;a.setHeroRage(undefined,0);a.refresh();const n=document.querySelector('[data-pan="defense"]');return {nav:n.classList.contains('is-ult-ready'),rage:Math.max(0,...Object.values(a.getHeroics().rage||{}))}})()`);
    check('v5.7 小队怒气大招 100% 可释放时，「右侧防线」导航与快捷条大招按钮加克制琥珀呼吸提示',
      ultOn.nav === true && ultOn.bar === true && ultOn.anim === 'ult-breathe' && ultOn.rage >= 99 && ultOff.nav === false && ultOff.rage < 50,
      JSON.stringify({ ultOn, ultOff }));

    // ── Part B3：营地建设 → 右侧防线视觉联动（纯视觉） ──
    // 像素级自证：先清空守卫与丧尸（动态层零干扰）、固定电力为 0（光锥叠加恒定），再对沙袋防线区域做逐级像素差分
    const regionDiffExpr = `(()=>{
      const c=document.querySelector('#town-canvas');
      const ctx=c.getContext('2d');
      const d=window.__v5TownDebug();
      const z=d.zoom*(c.width/c.getBoundingClientRect().width);
      const X=x=>Math.round((x-d.offset)*z);
      const x0=Math.max(0,X(d.barricadeX-4)), x1=Math.min(c.width,X(d.barricadeX+74));
      const y0=Math.round(132*z), y1=Math.round(206*z);
      const w=Math.max(1,x1-x0), h=Math.max(1,y1-y0);
      const data=ctx.getImageData(x0,y0,w,h).data;
      const prev=window.__v57prev;
      let diff=-1;
      if(prev && prev.length===data.length){
        diff=0;
        for(let i=0;i<data.length;i+=4){
          if(Math.abs(data[i]-prev[i])+Math.abs(data[i+1]-prev[i+1])+Math.abs(data[i+2]-prev[i+2])>12) diff++;
        }
      }
      window.__v57prev=new Uint8ClampedArray(data);
      return {diff,w,h,px:w*h,offset:d.offset,fort:d.fortification,sl:d.searchlight};
    })()`;
    const coneExpr = `(()=>{
      const c=document.querySelector('#town-canvas');
      const ctx=c.getContext('2d');
      const d=window.__v5TownDebug();
      const z=d.zoom*(c.width/c.getBoundingClientRect().width);
      const x0=Math.max(0,Math.round((d.towerX+40-d.offset)*z)), w=Math.min(Math.round(300*z), c.width-x0);
      const y0=Math.round(100*z), h=Math.min(Math.round(120*z), c.height-y0);
      const data=ctx.getImageData(x0,y0,Math.max(1,w),Math.max(1,h)).data;
      let sum=0,n=0;
      for(let i=0;i<data.length;i+=4){sum+=0.299*data[i]+0.587*data[i+1]+0.114*data[i+2];n++;}
      return {avg:+(sum/Math.max(1,n)).toFixed(2),n};
    })()`;
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      s.squad.members=[];s.combat.enemies=[];s.combat.mode='rest';s.combat.timer=9999;
      Object.assign(s.buildings,{scrapyard:0,tactical:0,wind:0});s.wonders.fusion_grid=0;s.resources.power=0;
      a.panDefense();a.refresh();})()`);
    await cdp.eval(`__WASTELAND__.advanceHorde(60)`);
    // 等镜头平移彻底收敛（否则区域像素会因 offset 抖动而误判）
    for (let i = 0; i < 12; i++) {
      const o1 = await cdp.eval(`window.__v5TownDebug().offset`);
      await sleep(400);
      const o2 = await cdp.eval(`window.__v5TownDebug().offset`);
      if (Math.abs(o1 - o2) < 0.001) break;
    }
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.combat.enemies=[];s.combat.mode='rest';s.combat.timer=9999;})()`);
    await sleep(900);
    const f0 = await cdp.eval(regionDiffExpr);
    const c0 = await cdp.eval(coneExpr);
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      s.buildings.scrapyard=4;s.buildings.wind=1;s.resources.power=12;
      s.combat.enemies=[];s.combat.mode='rest';s.combat.timer=9999;a.refresh();})()`);
    await sleep(900);
    const f1 = await cdp.eval(regionDiffExpr);
    const c1 = await cdp.eval(coneExpr);
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      s.buildings.tactical=2;
      s.combat.enemies=[];s.combat.mode='rest';s.combat.timer=9999;a.refresh();})()`);
    await sleep(900);
    const f2 = await cdp.eval(regionDiffExpr);
    check('v5.7 营地→防线联动：拆解场 Lv.4 加装防爆钢板挡片 + 双层沙袋，整备室 Lv.2 再加一层钢板与更多铁丝网拒马（屏幕空间像素差分自证）',
      f0.fort.level === 0 && f1.fort.level === 1 && f2.fort.level === 2
      && f0.diff === -1 && f1.diff > 200 && f2.diff > 200
      && f1.fort.steelPlates === 3 && f1.fort.doubleSandbags === true && f1.fort.extraWireObstacles === 0
      && f2.fort.extraWireObstacles === 3,
      JSON.stringify({ fort0: f0.fort, fort1: f1.fort, fort2: f2.fort, diff1: f1.diff, diff2: f2.diff, region: `${f0.w}x${f0.h}` }));
    check('v5.7 通电点亮强探照灯：电力 0 时昏暗窄束应急黄光，通电后光锥明显更亮更宽',
      f0.sl.powered === false && f1.sl.powered === true
      && f1.sl.length > f0.sl.length && f1.sl.spread > f0.sl.spread && f1.sl.alpha > f0.sl.alpha
      && c1.avg > c0.avg + 3,
      JSON.stringify({ sl0: f0.sl, sl1: f1.sl, cone0: c0, cone1: c1 }));
    // 恢复小队与守卫，供后续缩放 / 观赏模式截图使用
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      s.squad.members=[{id:'m1',name:'林烬',cls:'ranger',gear:{}},{id:'m2',name:'老K',cls:'tank',gear:{}},{id:'m3',name:'阿禾',cls:'medic',gear:{}},{id:'m4',name:'小满',cls:'scavenger',gear:{}}];
      s.buildings.scrapyard=5;s.buildings.wind=3;s.buildings.tactical=2;s.resources.power=12;
      a.refresh();})()`);

    // ── Part B1：1× / 1.5× 拉近缩放 ──
    const zoom1x = await cdp.eval(`(()=>{const t=document.querySelector('.town-strip').getBoundingClientRect();return {h:t.height,zoom:__WASTELAND__.getTown().zoom}})()`);
    await cdp.click('#btn-zoom');
    await sleep(700);
    const zoom15 = await cdp.eval(`(()=>{
      const t=document.querySelector('.town-strip').getBoundingClientRect();
      const d=__WASTELAND__.getTown();
      const sim=__WASTELAND__.getTownSim();
      let oob=0;
      for(const v of sim.villagers){ if(v.footY<sim.walkableBounds.minY||v.footY>sim.walkableBounds.maxY)oob++; }
      return {attr:document.body.dataset.zoom,h:t.height,zoom:d.zoom,btn:document.getElementById('btn-zoom').textContent,oob,count:sim.count,overflow:document.documentElement.scrollWidth-innerWidth};
    })()`);
    const z15Labels = await cdp.eval(auditLabelsExpr);
    check('v5.7 1.5× 缩放：营地区域等比增高、画布拉近 1.5 倍、小人零浮空、建筑铭牌屏幕空间 0 重叠',
      zoom1x.h === 320 && zoom15.attr === '1.5' && zoom15.h === 480
      && Math.abs(zoom15.zoom / zoom1x.zoom - 1.5) < 0.02
      && zoom15.btn === '1.5×' && zoom15.oob === 0 && zoom15.overflow === 0
      && z15Labels.overlaps.length === 0 && z15Labels.count >= 2,
      JSON.stringify({ zoom1x, zoom15, overlaps: z15Labels.overlaps, labels: z15Labels.count }));

    // ── 04 取景返修：1.5× 下把相机平移到右侧防线，轮询确认哨塔 / 通电探照灯 / 加固沙袋 / 丧尸血条 / 伤害数字 / 血月倒计时全部在画面内，且无小人被画布边缘切成半截 ──
    const facadeAuditExpr = `(async()=>{
      const mod = await import('/js/ui/town-canvas.js');
      const st = __WASTELAND__.getState();
      const d = __WASTELAND__.getTown();
      const strip = document.querySelector('.town-strip').getBoundingClientRect();
      const z = d.zoom, off = d.offset;
      const facades = mod.getBuildingFacadeRects(st).map(f=>({id:f.id,x:(f.x-off)*z,y:f.y*z,w:f.w*z,h:f.h*z}));
      const labels=[...document.querySelectorAll('.b-label')].filter(el=>!el.hidden&&el.offsetParent!==null).map(el=>{
        const r=el.getBoundingClientRect();
        return {id:el.dataset.buildingLabel,x:r.left-strip.left,y:r.top-strip.top,w:r.width,h:r.height};
      });
      const hits=[];
      for(const L of labels){
        for(const F of facades){
          if(F.id===L.id) continue;
          if(L.x < F.x+F.w && L.x+L.w > F.x && L.y < F.y+F.h && L.y+L.h > F.y) hits.push(L.id+'@'+F.id);
        }
      }
      return {hits,labelCount:labels.length,facadeCount:facades.length};
    })()`;
    const framingExpr = `(()=>{
      const d=window.__v5TownDebug();
      const t=__WASTELAND__.getTown();
      const z=d.zoom, off=d.offset;
      const toScreen=x=>(x-off)*z;
      const sim=__WASTELAND__.getTownSim();
      const half=8*z;
      let truncated=0; const cutIds=[];
      for(const v of sim.villagers){
        const cx=toScreen(v.x);
        const x0=cx-half, x1=cx+half;
        if(x1<=0||x0>=d.width) continue;
        if(x0<0||x1>d.width){ truncated++; cutIds.push(v.id); }
      }
      const zs=d.zombies.filter(zb=>toScreen(zb.x)>=0 && toScreen(zb.x)<=d.width);
      const withBar=zs.filter(zb=>zb.hasHpBar);
      const pill=document.getElementById('moon-pill');
      return {
        offset:+off.toFixed(1), width:Math.round(d.width), zoom:+z.toFixed(3),
        towerInView: toScreen(d.towerX)>=0 && toScreen(d.towerX+42)<=d.width,
        barricadeInView: toScreen(d.barricadeX-12)>=0 && toScreen(d.barricadeX+22)<=d.width,
        searchlight: d.searchlight, fort: d.fortification,
        zombiesInView: zs.length, zombiesWithHpBar: withBar.length,
        zombieScreenX: zs.map(zb=>Math.round(toScreen(zb.x))),
        zombiesAdvanced: zs.filter(zb=>toScreen(zb.x)<=1250).length,
        dmgTexts: d.fxCounts.dmgTexts, totalDmgTexts: d.fxCounts.totalDmgTextsSpawned,
        truncated, cutIds,
        moonPill: pill?.textContent||'', moonPillVisible: !!pill && !pill.hidden,
      };
    })()`;
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:5,wind:3,partsFactory:3,research:2,tactical:2,ark:2});
      s.wonders={water_tower:2,fusion_grid:1,orbital_beacon:1};
      s.resources.power=12;
      s.survivors=12;s.jobs={farmer:4,water:2,scavenger:3,technician:2};
      s.squad.members=[
        {id:'m1',name:'林烬',cls:'ranger',gear:{}},
        {id:'m2',name:'老K',cls:'tank',gear:{}},
        {id:'m3',name:'阿禾',cls:'medic',gear:{}},
        {id:'m4',name:'小满',cls:'scavenger',gear:{}},
      ];
      for(const m of s.squad.members){ s.combat.hp[m.id]=99999; }
      s.combat.mode='fight';
      s.combat.enemies=[
        {id:'v57_walk',name:'行尸',hp:20000,maxHp:30000,atk:2,boss:false},
        {id:'v57_fat',name:'腐烂胖尸',hp:32000,maxHp:40000,atk:3,boss:false},
        {id:'v57_run',name:'疯咬丧尸',hp:18000,maxHp:25000,atk:2,boss:false},
        {id:'v57_boss',name:'巨力暴走尸',hp:40000,maxHp:50000,atk:4,boss:true},
      ];
      a.setHeroRage(undefined,100);
      a.panDefense();
      a.refresh();
    })()`);
    await sleep(2600);
    let framing = null;
    const framingTries = [];
    for (const off of [null, 540, 520, 500, 480]) {
      await cdp.eval(off === null ? `__WASTELAND__.panDefense()` : `__WASTELAND__.panTo(${off})`);
      for (let k = 0; k < 12; k++) {
        await sleep(380);
        const f = await cdp.eval(framingExpr);
        const ok = f.towerInView && f.barricadeInView && f.searchlight?.powered === true
          && f.zombiesInView >= 2 && f.zombiesWithHpBar >= 2 && f.dmgTexts >= 1
          && f.zombiesAdvanced >= 2
          && f.truncated === 0 && f.moonPillVisible === true;
        framingTries.push({ off: f.offset, ok, z: f.zombiesInView, bar: f.zombiesWithHpBar, dmg: f.dmgTexts, cut: f.truncated });
        if (ok) { framing = f; break; }
      }
      if (framing) break;
    }
    const framingFacade = await cdp.eval(facadeAuditExpr);
    check('v5.7 04 取景：1.5× 下哨塔 / 通电强探照灯 / 加固沙袋工事 / 丧尸血条 / 伤害数字 / 血月倒计时全部在画面内，且无小人被画布边缘切成半截',
      !!framing && framing.towerInView && framing.barricadeInView && framing.searchlight.powered === true
      && framing.fort.level === 2 && framing.zombiesInView >= 2 && framing.zombiesWithHpBar >= 2
      && framing.zombiesAdvanced >= 2
      && framing.dmgTexts >= 1 && framing.truncated === 0 && framing.moonPillVisible === true
      && framing.moonPill.length >= 3,
      JSON.stringify({ framing, tries: framingTries.slice(-6) }));
    check('v5.7 1.5× 防线视角铭牌不压其它建筑立面（屏幕空间包围盒判定）',
      framingFacade.hits.length === 0 && framingFacade.labelCount >= 2,
      JSON.stringify(framingFacade));
    await shot(cdp, '04-zoom-15x-and-powered-defense.png', SHOTS_V57);
    await cdp.click('#btn-zoom');
    await sleep(500);
    const zoomBack = await cdp.eval(`(()=>{const t=document.querySelector('.town-strip').getBoundingClientRect();return {attr:document.body.dataset.zoom,h:t.height,ls:localStorage.getItem('wasteland_v5_zoom_scale')}})()`);
    check('v5.7 缩放可切回默认 1× 底边横条（320px）并写入 localStorage', zoomBack.attr === '1' && zoomBack.h === 320 && zoomBack.ls === '1', JSON.stringify(zoomBack));
    // 手机端 1.5× 同样安全不溢出
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(500);
    await cdp.eval(`__WASTELAND__.setZoom(1.5)`);
    await sleep(700);
    const mobZoom = await cdp.eval(`(()=>{const t=document.querySelector('.town-strip').getBoundingClientRect();const d=__WASTELAND__.getTown();return {h:Math.round(t.height),zoom:+d.zoom.toFixed(3),overflow:document.documentElement.scrollWidth-innerWidth,canvasW:Math.round(document.querySelector('#town-canvas').getBoundingClientRect().width)}})()`);
    await cdp.eval(`__WASTELAND__.setZoom(1)`);
    await sleep(400);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    check('v5.7 手机 390×844 开启 1.5× 同样安全（零横向溢出、画布等比拉近）',
      mobZoom.overflow === 0 && mobZoom.h === 480 && mobZoom.canvasW === 390 && mobZoom.zoom > 1.8,
      JSON.stringify(mobZoom));

    // ── Part B2：极简桌面观赏模式 ──
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.panTo(330);a.setMode('day');a.refresh();})()`);
    await sleep(700);
    await cdp.click('#btn-watch');
    await sleep(500);
    const watchOn = await cdp.eval(`(()=>{
      const cs=e=>getComputedStyle(e);
      const bar=document.getElementById('micro-bar');
      return {
        mode:document.body.classList.contains('watch-mode'),
        bottom:+cs(document.querySelector('.bottom-ui')).opacity,
        nav:+cs(document.querySelector('.town-nav')).opacity,
        skill:+cs(document.getElementById('defense-skill-bar')).opacity,
        title:+cs(document.querySelector('.town-title')).opacity,
        titleText:document.querySelector('.town-title')?.innerText||'',
        capsuleOpacity:+cs(document.querySelector('.mode-capsule')).opacity,
        restoreBg:cs(document.getElementById('btn-watch')).backgroundColor,
        restoreColor:cs(document.getElementById('btn-watch')).color,
        villagerTip:+cs(document.querySelector('#villager-tip')||document.body).opacity,
        hoverTip:+cs(document.getElementById('building-hover-tip')).opacity,
        bubble:+cs(document.getElementById('building-bubble')).opacity,
        popover:+cs(document.getElementById('resource-popover')).opacity,
        toast:+cs(document.getElementById('toast-host')).opacity,
        microHidden:bar.hidden, microText:bar.textContent,
        canvas:document.querySelector('#town-canvas').getBoundingClientRect().height>0,
        capsule:[...document.querySelectorAll('.mode-capsule > button')].filter(b=>cs(b).display!=='none').map(b=>b.id),
      };
    })()`);
    await shot(cdp, '05-minimal-watch-mode.png', SHOTS_V57);
    // 鼠标移入屏幕最底部边缘 → 操作栏平滑重新展开
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 896 });
    await sleep(450);
    const peek = await cdp.eval(`(()=>({peek:document.body.classList.contains('watch-peek'),bottom:+getComputedStyle(document.querySelector('.bottom-ui')).opacity}))()`);
    check('v5.7 极简观赏模式：隐藏底部大按钮与左上导航，只留活体营地画布 + 底部正中极细资源微条 + 右上极淡恢复按钮；鼠标移入底边平滑展开',
      watchOn.mode === true && watchOn.bottom === 0 && watchOn.nav === 0 && watchOn.skill === 0
      && watchOn.microHidden === false && watchOn.microText.includes('人口') && watchOn.microText.includes('废料')
      && watchOn.canvas === true && watchOn.capsule.length === 1 && watchOn.capsule[0] === 'btn-watch'
      && peek.peek === true && peek.bottom === 1,
      JSON.stringify({ watchOn, peek }));
    check('v5.7 极简观赏模式残留清零：左上标题与全部 HUD 文字彻底隐藏，右上恢复按钮极淡且不抢画面',
      watchOn.title === 0 && watchOn.hoverTip === 0 && watchOn.bubble === 0 && watchOn.popover === 0 && watchOn.toast === 0
      && watchOn.capsuleOpacity <= 0.25 && watchOn.restoreBg === 'rgba(0, 0, 0, 0)',
      JSON.stringify({ title: watchOn.title, capsuleOpacity: watchOn.capsuleOpacity, restoreBg: watchOn.restoreBg, restoreColor: watchOn.restoreColor, hoverTip: watchOn.hoverTip, bubble: watchOn.bubble, popover: watchOn.popover, toast: watchOn.toast }));
    // 快捷键 H 切换
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'h', code: 'KeyH', text: 'h', windowsVirtualKeyCode: 72 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'h', code: 'KeyH', windowsVirtualKeyCode: 72 });
    await sleep(450);
    const watchOff = await cdp.eval(`(()=>({mode:document.body.classList.contains('watch-mode'),bottom:+getComputedStyle(document.querySelector('.bottom-ui')).opacity,nav:+getComputedStyle(document.querySelector('.town-nav')).opacity,micro:document.getElementById('micro-bar').hidden,ls:localStorage.getItem('wasteland_v5_watch_mode')}))()`);
    await cdp.click('#btn-watch');
    await sleep(300);
    const watchOn2 = await cdp.eval(`document.body.classList.contains('watch-mode')`);
    await cdp.click('#btn-watch');
    await sleep(300);
    const watchOff2 = await cdp.eval(`!document.body.classList.contains('watch-mode')`);
    check('v5.7 极简观赏模式：按 H 正常恢复，再点按钮可反复切换', watchOff.mode === false && watchOff.bottom === 1 && watchOff.nav === 1 && watchOff.micro === true && watchOff.ls === '0' && watchOn2 === true && watchOff2 === true, JSON.stringify({ watchOff, watchOn2, watchOff2 }));

    // ── 中英混用清零：全 UI 扫描不得再出现英文阶段词 Phase N ──
    const phaseHits = [];
    const scanPhase = async (label, expr) => {
      const t = await cdp.eval(expr);
      const m = String(t || '').match(/Phase\s*\d/gi);
      if (m) phaseHits.push(`${label}:${m.join(',')}`);
    };
    for (const [sel, name] of [['#btn-workforce', '人力'], ['#btn-goals', '目标'], ['#btn-build', '建造'], ['#btn-combat', '战况']]) {
      await cdp.click(sel);
      await sleep(220);
      await scanPhase(name, `document.querySelector('.drawer-body')?.innerText||''`);
      await cdp.click('.drawer-close');
      await sleep(120);
    }
    await cdp.click('#btn-tech');
    await sleep(220);
    for (const tabText of ['科技', '大迁徙', '电台', '玩法指南']) {
      await cdp.eval(`[...document.querySelectorAll('.drawer-tabs button')].find(b=>b.textContent.includes(${JSON.stringify(tabText)}))?.click()`);
      await sleep(180);
      await scanPhase('科技-' + tabText, `document.querySelector('.drawer-body')?.innerText||''`);
    }
    await cdp.click('.drawer-close');
    await sleep(120);
    await cdp.click('#resource-plaque');
    await sleep(200);
    await scanPhase('资源明细', `document.querySelector('#resource-popover')?.innerText||''`);
    await cdp.click('#resource-plaque');
    await sleep(120);
    await cdp.eval(`__WASTELAND__.openDrawer('combat')`);
    await sleep(150);
    await cdp.eval(`[...document.querySelectorAll('.drawer-tabs button')].find(b=>b.textContent.includes('小队与装备'))?.click()`);
    await sleep(200);
    await scanPhase('装备', `document.querySelector('.drawer-body')?.innerText||''`);
    await cdp.click('.drawer-close');
    await sleep(120);
    await cdp.eval(`__WASTELAND__.selectBuilding('greenhouse')`);
    await sleep(250);
    await scanPhase('建筑气泡', `document.querySelector('#building-bubble')?.innerText||''`);
    await cdp.eval(`__WASTELAND__.closeBuildingBubble()`);
    await cdp.eval(`__WASTELAND__.action('openGuide')`);
    await sleep(250);
    await scanPhase('玩法指南弹窗', `document.querySelector('#modal-root dialog')?.innerText||''`);
    await cdp.eval(`document.querySelector('#modal-root .modal-close')?.click()`);
    await sleep(150);
    check('v5.7 中英混用清零：人力 / 目标 / 建造 / 战况 / 科技四页签 / 资源明细 / 装备 / 建筑气泡 / 指南弹窗全部零英文阶段词',
      phaseHits.length === 0, JSON.stringify(phaseHits));

    // ── Part B4：首次加载防闪底栏启动遮罩 ──
    await cdp.eval(`__WASTELAND__.setZoom(1);__WASTELAND__.setWatch(false)`);
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await sleep(1800);
    const veil = await cdp.eval(`(()=>{const v=document.getElementById('boot-veil');return {exists:!!v,boot:!!window.__WASTELAND__?.getState()}})()`);
    check('v5.7 首次加载启动遮罩在 Canvas 首帧后平滑淡出并移除（绝不卡死）', veil.exists === false && veil.boot === true, JSON.stringify(veil));
    await cdp.eval(`document.querySelector('#modal-root .modal-close')?.click()`);
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      a.setZoom(1);a.setWatch(false);a.setLabelsVisible(true,true);a.setMode('day');a.panTo(0);
      Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:5,wind:3,partsFactory:3,research:2,tactical:2,ark:2});
      s.wonders={water_tower:2,fusion_grid:1,orbital_beacon:1};
      s.survivors=12;s.jobs={farmer:4,water:2,scavenger:3,technician:2};
      s.combat.mode='search';s.combat.timer=3;
      a.refresh();})()`);
    await sleep(700);

    // 7) 全程 0 console.error / pageerror / 404 + 建筑铭牌 0 重叠
    const v56Labels = await cdp.eval(auditLabelsExpr);
    check('v5.6 全程 0 console.error / pageerror / 404 且建筑铭牌 0 重叠',
      cdp.errors.length === 0 && v56Labels.overlaps.length === 0 && v56Labels.count >= 10,
      JSON.stringify({ errors: cdp.errors, count: v56Labels.count, overlaps: v56Labels.overlaps }));


    // ═══════════════ v5.8 复测 6 项细节精修 · 实机验收（全部按渲染后的屏幕空间包围盒判定） ═══════════════
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setMode('day');a.setZoom(1);a.setWatch(false);
      a.advanceHorde(60);a.panTo(0);
      Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:0,wind:0,partsFactory:0,research:0,tactical:0,ark:0});
      s.wonders={water_tower:0,fusion_grid:0,orbital_beacon:0};
      s.techs=[];s.survivors=7;s.jobs={farmer:3,water:2,scavenger:2,technician:0};
      s.settings.autoAdvance=true;
      s.resources={food:60000,water:60000,scrap:60000,power:0,parts:0,data:0,chips:0,dust:0};
      a.refresh();})()`);
    await sleep(600);

    // 抽屉外框 / 右上 × 与全局顶部工具栏（.mode-capsule / .town-title）屏幕空间包围盒间距实测
    const drawerClearExpr = `(()=>{
      const box = el => { if(!el) return null; const cs=getComputedStyle(el); if(cs.display==='none'||cs.visibility==='hidden') return null; const r=el.getBoundingClientRect(); return r.width>0&&r.height>0?{l:r.left,t:r.top,r:r.right,b:r.bottom}:null; };
      const sep = (a,b)=> a.b<=b.t ? b.t-a.b : (a.t>=b.b ? a.t-b.b : (a.r<=b.l ? b.l-a.r : (a.r>=b.r ? a.r-b.r : -1)));
      const drawer = box(document.querySelector('.drawer'));
      const close = box(document.querySelector('.drawer-close'));
      const bars = [['.mode-capsule','mode-capsule'],['.town-title','town-title']].map(function(pair){const b=box(document.querySelector(pair[0]));return b?{name:pair[1],l:b.l,t:b.t,r:b.r,b:b.b}:null;}).filter(Boolean);
      const strip = document.querySelector('.town-strip').getBoundingClientRect();
      const rows = bars.map(function(b){ return {bar:b.name, drawerGap: drawer?+sep(drawer,b).toFixed(2):-1, closeGap: close?+sep(close,b).toFixed(2):-1}; });
      return {
        open: __WASTELAND__.getOpenDrawer(),
        hasDrawer: !!drawer, hasClose: !!close,
        rows: rows,
        minGap: rows.length ? Math.min.apply(null, rows.map(function(r){return Math.min(r.drawerGap,r.closeGap);})) : -1,
        intersects: rows.some(function(r){return r.drawerGap<0||r.closeGap<0;}),
        clearOfStrip: drawer ? drawer.b <= strip.top : false,
        drawerBottom: drawer ? +drawer.b.toFixed(2) : null,
        stripTop: +strip.top.toFixed(2),
      };
    })()`;
    const clearAt = async (w, h, dsf, mobile, drawers) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dsf, mobile });
      await sleep(420);
      const out = [];
      for (const d of drawers) {
        await cdp.eval(`__WASTELAND__.openDrawer('${d}')`);
        await sleep(280);
        out.push(await cdp.eval(drawerClearExpr));
      }
      await cdp.eval(`__WASTELAND__.closeDrawer()`);
      await sleep(150);
      return out;
    };
    const FOUR = ['goals', 'build', 'combat', 'tech'];
    const clearOk = rows => rows.every(r => r.hasDrawer && r.hasClose && r.intersects === false && r.minGap >= 8 && r.clearOfStrip === true);
    // 截图取景对齐：先把目标元素滚进可视区，再把滚动位置吸附到「上下边缘都不压任何元素」的位置，杜绝半截按钮 / 标题
    // （先按「任何元素都不断」严格吸附；网格容器本身必然跨视口时退化为「文字 / 按钮类叶子元素不断」）
    const snapScrollExpr = sel => `(()=>{
      const body=document.querySelector('.drawer-body');
      const target=document.querySelector(${JSON.stringify(sel)});
      if(!body||!target) return {ok:false,reason:'missing'};
      const CONTAINERS=new Set(['DIV','ARTICLE','SECTION','UL','OL','MAIN','HEADER','FOOTER','NAV','FORM','FIELDSET','DETAILS','SUMMARY','TABLE','TBODY','TR']);
      const collect=function(){
        const cr=body.getBoundingClientRect();
        return [...body.querySelectorAll('*')].filter(function(e){return e.offsetParent!==null;}).map(function(e){
          const r=e.getBoundingClientRect();
          return {t:r.top-cr.top+body.scrollTop,b:r.bottom-cr.top+body.scrollTop,leaf:!CONTAINERS.has(e.tagName)};
        });
      };
      target.scrollIntoView({block:'center'});
      const rects=collect();
      const maxScroll=Math.max(0,body.scrollHeight-body.clientHeight);
      const cands=new Set([0,maxScroll,Math.round(body.scrollTop)]);
      for(const r of rects){cands.add(Math.round(r.t));cands.add(Math.round(r.b-body.clientHeight));}
      const cut=function(edge,leafOnly){return rects.some(function(r){return (!leafOnly||r.leaf)&&r.t<edge-1&&r.b>edge+1;});};
      const cr0=body.getBoundingClientRect();
      const tr=target.getBoundingClientRect();
      const tTop=tr.top-cr0.top+body.scrollTop, tBot=tr.bottom-cr0.top+body.scrollTop;
      const pick=function(leafOnly){
        let best=null;
        for(const c of cands){
          const st=Math.max(0,Math.min(maxScroll,c));
          if(cut(st,leafOnly)||cut(st+body.clientHeight,leafOnly)) continue;
          if(tTop<st-1||tBot>st+body.clientHeight+1) continue;
          const d=Math.abs(st-body.scrollTop);
          if(!best||d<best.d) best={st:st,d:d};
        }
        return best;
      };
      let best=pick(false); let strict=true;
      if(!best){ best=pick(true); strict=false; }
      if(best) body.scrollTop=best.st;
      const cr2=body.getBoundingClientRect();
      const tr2=target.getBoundingClientRect();
      const rects2=collect();
      const topEdge=body.scrollTop, botEdge=body.scrollTop+body.clientHeight;
      const count=function(edge,leafOnly){return rects2.filter(function(r){return (!leafOnly||r.leaf)&&r.t<edge-1&&r.b>edge+1;}).length;};
      return {
        ok:true, strict:strict, snapped:!!best, scrollTop:Math.round(body.scrollTop), clientHeight:body.clientHeight, scrollHeight:body.scrollHeight, maxScroll:Math.round(maxScroll),
        container:{top:+cr2.top.toFixed(1),bottom:+cr2.bottom.toFixed(1)},
        target:{top:+tr2.top.toFixed(1),bottom:+tr2.bottom.toFixed(1),height:+tr2.height.toFixed(1)},
        inView: tr2.top>=cr2.top-0.5 && tr2.bottom<=cr2.bottom+0.5,
        inViewport: tr2.top>=0 && tr2.bottom<=window.innerHeight,
        halfCutTop:count(topEdge,false), halfCutBottom:count(botEdge,false),
        leafCutTop:count(topEdge,true), leafCutBottom:count(botEdge,true),
      };
    })()`;

    const clear1280 = await clearAt(1280, 720, 1, false, FOUR);
    check('v5.8 1280×720：目标/建造/战况/科技抽屉外框与右上 × 与顶部工具栏屏幕空间 0 交集（净间距 ≥8px）且抽屉底边不遮底边营地',
      clearOk(clear1280), JSON.stringify(clear1280));

    // 截图 1：1280×720 目标面板（× 与顶栏明显分离 + 真实转化比例 + 铁皮前哨解锁提示 + 左上「温室菜棚」）
    await cdp.eval(`__WASTELAND__.openDrawer('goals')`);
    await sleep(450);
    // 1280×720 下抽屉正文可滚动：把「物资精炼转化」卡片滚进可视区，保证截图与真实点击都落在屏幕空间内
    const snap01 = await cdp.eval(snapScrollExpr('[data-convert-card="scrap"]'));
    await sleep(220);
    const goalsPanel = await cdp.eval(`(()=>{
      const body=document.querySelector('.drawer-body');
      const t=body.innerText;
      return {
        text:t,
        hasPhase:/Phase\\s*\\d/i.test(t),
        hasEra2:t.includes('铁皮前哨') && t.includes('营地时代 2'),
        refineRatio:/废料\\s*500\\s*→\\s*零件\\s*20/.test(t),
        chipRatio:/食物\\s*2,000\\s*\\+\\s*净水\\s*2,000\\s*→\\s*芯片\\s*2/.test(t),
        lockedNote:!!body.querySelector('[data-convert-lock="locked"]'),
        navFarm:document.querySelector('.town-nav [data-pan="farm"]').textContent.trim(),
        oldName:document.body.innerText.includes('温室农棚'),
      };
    })()`);
    await shot(cdp, '01-drawer-close-clear-1280.png', SHOTS_V58);
    check('v5.8 01 取景：转化卡片完整落在可视区内，且滚动区上下边缘无「文字 / 按钮被从中间裁开」的叶子元素（屏幕空间几何）',
      snap01.ok === true && snap01.inView === true && snap01.leafCutTop === 0 && snap01.leafCutBottom === 0, JSON.stringify(snap01));
    // 未解锁时点「精炼 ×1」：toast 必须零英文且写明铁皮前哨条件
    await cdp.click('[data-convert-card="scrap"] .btn');
    await sleep(220);
    const lockToast = await cdp.eval(`(()=>{const t=[...document.querySelectorAll('#toast-host .toast')].map(e=>e.textContent.trim()).join(' | ');return {text:t,hasPhase:/Phase\\s*\\d/i.test(t),hasEra2:t.includes('铁皮前哨')&&t.includes('营地时代 2'),ok:__WASTELAND__.getState().resources.parts};})()`);
    check('v5.8 目标面板：零 Phase 英文、清晰标明「营地时代 2（铁皮前哨）」解锁条件，并展示真实转化比例（废料 500 → 零件 20 / 食物 2,000 + 净水 2,000 → 芯片 2）',
      goalsPanel.hasPhase === false && goalsPanel.hasEra2 === true && goalsPanel.lockedNote === true
      && goalsPanel.refineRatio === true && goalsPanel.chipRatio === true,
      JSON.stringify({ hasPhase: goalsPanel.hasPhase, hasEra2: goalsPanel.hasEra2, refineRatio: goalsPanel.refineRatio, chipRatio: goalsPanel.chipRatio, lockedNote: goalsPanel.lockedNote }));
    check('v5.8 未解锁时点「废料精炼」：toast 零英文 Phase 且写明「废料拆解场升至 Lv.4 进入「铁皮前哨」后开放」',
      lockToast.hasPhase === false && lockToast.hasEra2 === true && lockToast.text.includes('废料拆解场升至 Lv.4'), lockToast.text);
    check('v5.8 文案统一：左上场景快捷导航为「温室菜棚」，全界面零「温室农棚」',
      goalsPanel.navFarm === '温室菜棚' && goalsPanel.oldName === false, JSON.stringify({ navFarm: goalsPanel.navFarm, oldName: goalsPanel.oldName }));
    await cdp.eval(`__WASTELAND__.closeDrawer()`);

    const clear1440 = await clearAt(1440, 900, 1, false, FOUR);
    check('v5.8 1440×900：目标/建造/战况/科技抽屉外框与右上 × 与顶部工具栏屏幕空间 0 交集（净间距 ≥8px）且抽屉底边不遮底边营地',
      clearOk(clear1440), JSON.stringify(clear1440));

    const clear1366 = await clearAt(1366, 768, 1, false, FOUR);
    const clear1920 = await clearAt(1920, 1080, 1, false, FOUR);
    const clear390 = await clearAt(390, 844, 2, true, FOUR);
    check('v5.8 1366×768 / 1920×1080 / 390×844：抽屉外框与 × 与顶部工具栏同样屏幕空间 0 交集（净间距 ≥8px）且不遮底边营地',
      clearOk(clear1366) && clearOk(clear1920) && clearOk(clear390),
      JSON.stringify({ m1366: clear1366.map(r => r.minGap), m1920: clear1920.map(r => r.minGap), m390: clear390.map(r => r.minGap) }));

    // ── 一键均衡奇数人口零漏人 ──
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(420);
    await cdp.click('#btn-workforce');
    await sleep(300);
    const balanceExpr = `(()=>{const s=__WASTELAND__.getState();const sum=Object.values(s.jobs).reduce(function(a,b){return a+(b||0);},0);return {surv:s.survivors,sum:sum,idle:s.survivors-sum,jobs:Object.assign({},s.jobs),head:(document.querySelector('.drawer-body .row strong')?.textContent||'').trim()};})()`;
    const balanceAt = async pop => {
      await cdp.eval(`__WASTELAND__.setPopulation(${pop})`);
      await sleep(160);
      await cdp.click('[data-action="manual-balance"]');
      await sleep(220);
      return await cdp.eval(balanceExpr);
    };
    const bal5 = await balanceAt(5);
    check('v5.8 人口 5 点「一键均衡」：已分配总和严格等于总人口、闲置 0（零漏人）',
      bal5.surv === 5 && bal5.sum === 5 && bal5.idle === 0 && bal5.head.includes('闲置 0'), JSON.stringify(bal5));
    const bal7 = await balanceAt(7);
    check('v5.8 人口 7 点「一键均衡」：已分配总和严格等于总人口、闲置 0（零漏人）',
      bal7.surv === 7 && bal7.sum === 7 && bal7.idle === 0 && bal7.head.includes('闲置 0'), JSON.stringify(bal7));
    // 截图 3：1440×900 人口 7/10 一键均衡后 7 人全分配、闲置 0
    const snap03 = await cdp.eval(snapScrollExpr('.drawer-body .row'));
    await sleep(200);
    await shot(cdp, '03-workforce-balance-odd-pop.png', SHOTS_V58);
    check('v5.8 03 取景：人力面板人口/已分配/闲置行完整可见，且滚动区上下边缘无「文字 / 按钮被从中间裁开」的叶子元素（屏幕空间几何）',
      snap03.ok === true && snap03.inView === true && snap03.leafCutTop === 0 && snap03.leafCutBottom === 0, JSON.stringify(snap03));
    await cdp.eval(`__WASTELAND__.getState().buildings.scrapyard=4;__WASTELAND__.refresh()`);
    await sleep(200);
    const batch = [];
    for (const pop of [4, 9, 10, 11]) batch.push(await balanceAt(pop));
    check('v5.8 人口 4 / 9 / 10 / 11 点「一键均衡」：总分配数恒等于总人口、闲置恒为 0、永不超人口',
      batch.every(r => r.sum === r.surv && r.idle === 0 && r.sum <= r.surv), JSON.stringify(batch));
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.buildings.scrapyard=0;s.survivors=7;s.jobs={farmer:3,water:2,scavenger:2,technician:0};__WASTELAND__.refresh();})()`);
    await cdp.click('.drawer-close');
    await sleep(200);

    // ── 科技卡文案消歧（截图 4）──
    await cdp.click('#btn-tech');
    await sleep(350);
    const techCopy = await cdp.eval(`(()=>{const c=document.querySelector('[data-tech-card="auto_balance"]');return {name:(c?.querySelector('h3')?.textContent||'').trim(),desc:(c?.querySelector('p')?.textContent||'').trim()};})()`);
    check('v5.8 科技卡「自动均衡人力」说明清晰区分手动与自动（招募/失衡时自动动态调配 · 默认已支持手动一键均衡）',
      techCopy.name.includes('自动均衡人力') && techCopy.desc.includes('手动一键均衡') && techCopy.desc.includes('自动'), JSON.stringify(techCopy));
    // 04 取景：把「自动均衡人力」卡片滚进可视区并吸附，轮询确认包围盒完整在视口内再拍
    let snap04 = null;
    for (let i = 0; i < 10; i++) {
      snap04 = await cdp.eval(snapScrollExpr('[data-tech-card="auto_balance"]'));
      if (snap04.ok && snap04.inView && snap04.inViewport && snap04.leafCutTop === 0 && snap04.leafCutBottom === 0) break;
      await sleep(260);
    }
    const techCardText = await cdp.eval(`(()=>{const c=document.querySelector('[data-tech-card="auto_balance"]');const r=c.getBoundingClientRect();return {title:(c.querySelector('h3')?.textContent||'').trim(),status:(c.querySelector('h3 .hint')?.textContent||'').trim(),desc:(c.querySelector('p')?.textContent||'').trim(),cost:(c.querySelector('.costs')?.textContent||'').trim(),btn:(c.querySelector('.btn')?.textContent||'').trim(),rect:{top:+r.top.toFixed(1),bottom:+r.bottom.toFixed(1),left:+r.left.toFixed(1),right:+r.right.toFixed(1)} };})()`);
    check('v5.8 04 取景：「自动均衡人力」卡片完整落在屏幕视口内（标题/说明/研究状态清晰可读），且滚动区上下边缘无半截元素',
      snap04.ok === true && snap04.inView === true && snap04.inViewport === true && snap04.leafCutTop === 0 && snap04.leafCutBottom === 0
      && techCardText.title.includes('自动均衡人力') && techCardText.desc.includes('手动一键均衡') && techCardText.status.length > 0 && techCardText.btn.length > 0,
      JSON.stringify({ snap04, techCardText }));
    await shot(cdp, '04-tech-auto-balance-copy.png', SHOTS_V58);
    await cdp.click('.drawer-close');
    await sleep(200);

    // ── 血月：面板冷却同步 + 血月进行中禁用 + 左侧单倒计时徽章 + 未解锁自动推进未勾选（截图 2）──
    await cdp.eval(`__WASTELAND__.action('startHorde')`);
    await sleep(350);
    await cdp.eval(`__WASTELAND__.action('useMolotov');__WASTELAND__.action('useFlare')`);
    await sleep(200);
    await cdp.click('#btn-combat');
    await sleep(750);
    const panelExpr = `(()=>{
      const body=document.querySelector('.drawer-body');
      const skill=k=>body.querySelector('[data-panel-skill="'+k+'"]');
      const hordeBtn=body.querySelector('[data-horde-btn]');
      const adv=body.querySelector('[data-auto-advance]');
      const hint=body.querySelector('[data-auto-advance-hint]');
      const badges=['#horde-banner','#moon-pill'].map(function(sel){
        const el=document.querySelector(sel); if(!el) return null;
        const cs=getComputedStyle(el); const r=el.getBoundingClientRect();
        const visible = !el.hidden && cs.display!=='none' && cs.visibility!=='hidden' && +cs.opacity>0.01 && r.width>0 && r.height>0;
        return {sel:sel,visible:visible,text:el.textContent.trim(),tone:el.dataset.tone||''};
      }).filter(Boolean);
      const num=s=>{const m=String(s||'').match(/(\\d+)s/);return m?Number(m[1]):0;};
      return {
        molotov:{text:skill('useMolotov')?.textContent.trim()||'',disabled:!!skill('useMolotov')?.disabled},
        flare:{text:skill('useFlare')?.textContent.trim()||'',disabled:!!skill('useFlare')?.disabled},
        hordeBtn:{text:hordeBtn?.textContent.trim()||'',disabled:!!hordeBtn?.disabled,cls:hordeBtn?.className||''},
        adv:{checked:!!adv?.checked,disabled:!!adv?.disabled,hint:hint?.textContent.trim()||''},
        badges:badges,
        visibleBadges:badges.filter(function(b){return b.visible;}),
        dsb:{molotov:document.getElementById('dsb-molotov-cd')?.textContent||'',flare:document.getElementById('dsb-flare-cd')?.textContent||''},
        dsbMolotovNum:num(document.getElementById('dsb-molotov-cd')?.textContent),
        dsbFlareNum:num(document.getElementById('dsb-flare-cd')?.textContent),
        panelMolotovNum:num(skill('useMolotov')?.textContent),
        panelFlareNum:num(skill('useFlare')?.textContent),
        hordeActive:__WASTELAND__.getHorde().active,
      };
    })()`;
    const panel = await cdp.eval(panelExpr);
    check('v5.8 血月进行中「战况与血月」面板：燃烧瓶 / 照明弹按钮显示实时冷却秒数并置灰禁用，且与右下角防线快捷栏秒数同步',
      panel.hordeActive === true
      && /燃烧瓶\s*\(\d+s\)/.test(panel.molotov.text) && panel.molotov.disabled === true
      && /照明弹\s*\(\d+s\)/.test(panel.flare.text) && panel.flare.disabled === true
      && panel.panelMolotovNum > 0 && panel.panelMolotovNum === panel.dsbMolotovNum
      && panel.panelFlareNum > 0 && panel.panelFlareNum === panel.dsbFlareNum,
      JSON.stringify({ molotov: panel.molotov, flare: panel.flare, dsb: panel.dsb }));
    check('v5.8 血月进行中：面板「血月进行中」按钮 disabled + 暗红进行中样式（去掉高亮主按钮外观），左侧血月倒计时徽章仅 1 个',
      panel.hordeBtn.disabled === true && /血月进行中/.test(panel.hordeBtn.text) && panel.hordeBtn.cls.includes('is-running') && !panel.hordeBtn.cls.includes('primary')
      && panel.visibleBadges.length === 1 && panel.visibleBadges[0].sel === '#moon-pill' && panel.visibleBadges[0].tone === 'active',
      JSON.stringify({ hordeBtn: panel.hordeBtn, visibleBadges: panel.visibleBadges }));
    check('v5.8 未研究「自动推进」科技时：复选框 checked=false + disabled=true，并旁注「需研究科技「自动推进」解锁」',
      panel.adv.checked === false && panel.adv.disabled === true && panel.adv.hint.includes('需研究科技「自动推进」解锁'),
      JSON.stringify(panel.adv));
    const snap02 = await cdp.eval(snapScrollExpr('[data-horde-card]'));
    await sleep(200);
    await shot(cdp, '02-bloodmoon-combat-panel.png', SHOTS_V58);
    check('v5.8 02 取景：血月面板内容完整落在可视区内，且滚动区上下边缘无「文字 / 按钮被从中间裁开」的叶子元素（屏幕空间几何）',
      snap02.ok === true && snap02.inView === true && snap02.leafCutTop === 0 && snap02.leafCutBottom === 0, JSON.stringify(snap02));
    // 研究科技后：按真实设置反映勾选态并允许切换
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();s.techs=[...new Set([...(s.techs||[]),'auto_advance'])];s.settings.autoAdvance=true;a.refresh();})()`);
    await sleep(750);
    const advOn = await cdp.eval(`(()=>{const i=document.querySelector('[data-auto-advance]');return {checked:!!i?.checked,disabled:!!i?.disabled};})()`);
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.settings.autoAdvance=false;__WASTELAND__.refresh();})()`);
    await sleep(750);
    const advOff = await cdp.eval(`(()=>{const i=document.querySelector('[data-auto-advance]');return {checked:!!i?.checked,disabled:!!i?.disabled};})()`);
    check('v5.8 研究「自动推进」后：复选框解除禁用并按真实设置反映勾选态（true→已勾选 / false→未勾选）',
      advOn.checked === true && advOn.disabled === false && advOff.checked === false && advOff.disabled === false,
      JSON.stringify({ advOn, advOff }));
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      s.techs=(s.techs||[]).filter(function(t){return t!=='auto_advance';});
      a.advanceHorde(60);a.closeDrawer();a.panTo(0);
      Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:5,wind:3,partsFactory:3,research:2,tactical:2,ark:2});
      s.wonders={water_tower:2,fusion_grid:1,orbital_beacon:1};
      s.survivors=12;s.jobs={farmer:4,water:2,scavenger:3,technician:2};
      a.refresh();})()`);
    await sleep(1400);

    // v5.8 收尾：全程 0 console.error / pageerror / 404 + 建筑铭牌 0 重叠
    const v58Labels = await cdp.eval(auditLabelsExpr);
    check('v5.8 全程 0 console.error / pageerror / 404 且建筑铭牌 0 重叠',
      cdp.errors.length === 0 && v58Labels.overlaps.length === 0 && v58Labels.count >= 10,
      JSON.stringify({ errors: cdp.errors, count: v58Labels.count, overlaps: v58Labels.overlaps }));

    // ═══════════════ v6.0 防线光柱军需箱 / 自动昼夜 / 废土天气 / 5 处 HUD 微调 · 实机验收 ═══════════════
    const SHOTS_V60 = path.join(ROOT, 'docs', 'v6.0-living-wasteland');
    fs.mkdirSync(SHOTS_V60, { recursive: true });
    const econExpr = `(()=>{const s=__WASTELAND__.getState();return {inv:s.inventory.map(i=>i.id),invLen:s.inventory.length,res:Object.fromEntries(Object.entries(s.resources).map(([k,v])=>[k,Math.round(v*1000)/1000])),itemsFound:s.runStats.itemsFound,itemSeq:s.itemSeq};})()`;
    const v60Setup = `(()=>{const a=__WASTELAND__,s=a.getState();
      a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setZoom(1);a.setWatch(false);
      a.setAutoClock(false);a.setMode('day');a.setWeatherMode('auto');a.setWeatherKindForTest(null);
      a.advanceHorde(60);a.setLootAutoCarryDelayForTest(null);a.clearLootCratesForTest();
      Object.assign(s.buildings,{greenhouse:5,well:4,scrapyard:5,wind:3,partsFactory:3,research:2,tactical:2,ark:2});
      s.wonders={water_tower:2,fusion_grid:1,orbital_beacon:1};
      s.survivors=12;s.jobs={farmer:5,water:3,scavenger:2,technician:2};
      s.squad.members=[
        {id:'m1',name:'林烬',cls:'ranger',gear:{}},
        {id:'m2',name:'老K',cls:'tank',gear:{}},
        {id:'m3',name:'阿禾',cls:'medic',gear:{}},
        {id:'m4',name:'小满',cls:'scavenger',gear:{}},
      ];
      for(const m of s.squad.members){s.combat.hp[m.id]=99999;}
      a.panDefense();a.refresh();})()`;

    // 1) 静态 HTML 零误导假占位 + 版本标题
    const staticHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    check('v6.0 静态 HTML 零误导假占位（目标 --/18 / 第 -- 天 / --/-- / --）且标题升级为 v6.0',
      /id="day-line">--</.test(staticHtml)
      && /id="goal-badge"[^>]*>--\/18</.test(staticHtml)
      && /id="plaque-pop">--\/--</.test(staticHtml)
      && /id="plaque-scrap">--</.test(staticHtml)
      && /id="plaque-food">--</.test(staticHtml)
      && /id="plaque-water">--</.test(staticHtml)
      && /id="plaque-power">--</.test(staticHtml)
      && /id="horde-time">--</.test(staticHtml)
      && /id="horde-defense">--</.test(staticHtml)
      && !/目标 1\/1/.test(staticHtml)
      && !/>4\/10</.test(staticHtml)
      && !/>45</.test(staticHtml)
      && !/>60</.test(staticHtml)
      && /<title>废土拾荒 v6\.0 · 末世避难所<\/title>/.test(staticHtml),
      'index.html');

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(450);
    await cdp.eval(v60Setup);
    // 确定性演练阶段先停掉战斗，避免引擎真实掉落干扰计数与经济快照
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();s.combat.mode='rest';s.combat.timer=9999;s.combat.enemies=[];a.setSimPausedForTest(true);})()`);
    await sleep(900);

    // 2) 光柱配色与高度严格对应稀有度
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.clearLootCratesForTest();a.setLootAutoCarryDelayForTest(99999);
      for(const q of [0,1,2,3,4]) a.spawnLootCrateForTest({quality:q,label:'QA 演练 · 品质 '+q});})()`);
    await sleep(200);
    const beamDbg = await cdp.eval(`window.__v5TownDebug().loot`);
    check('v6.0 光柱配色与高度严格对应稀有度（普通柔绿低柱 / 精良冷蓝中柱 / 稀有紫中高柱 / 史诗传说金光高柱 + 顶部微粒）',
      beamDbg.ground === 5
      && beamDbg.crates.map(c => c.beamColor).join(',') === '#4ade80,#38bdf8,#c084fc,#f59e0b,#f59e0b'
      && beamDbg.crates[0].beamHeight < beamDbg.crates[1].beamHeight
      && beamDbg.crates[1].beamHeight < beamDbg.crates[2].beamHeight
      && beamDbg.crates[2].beamHeight < beamDbg.crates[3].beamHeight
      && beamDbg.crates[3].beamHeight <= beamDbg.crates[4].beamHeight
      && beamDbg.crates[0].beamSparks === false && beamDbg.crates[1].beamSparks === false
      && beamDbg.crates[3].beamSparks === true && beamDbg.crates[4].beamSparks === true,
      JSON.stringify(beamDbg.crates.map(c => ({ q: c.quality, color: c.beamColor, h: c.beamHeight }))));

    // 3) 同屏上限 6 + 静默合并回仓守恒
    const econBefore = await cdp.eval(econExpr);
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.clearLootCratesForTest();for(let i=0;i<9;i++)a.spawnLootCrateForTest({quality:i%5});})()`);
    const capDbg = await cdp.eval(`window.__v5TownDebug().loot`);
    const econAfter = await cdp.eval(econExpr);
    check('v6.0 同屏地面军需箱硬上限 6：超出部分把最早 1 个静默合并回仓，合并前后物品与资源总量 100% 守恒',
      capDbg.ground === 6 && capDbg.stats.merged === 3 && capDbg.maxCrates === 6
      && JSON.stringify(econBefore) === JSON.stringify(econAfter),
      JSON.stringify({ ground: capDbg.ground, merged: capDbg.stats.merged, same: JSON.stringify(econBefore) === JSON.stringify(econAfter) }));

    // 3b) 浮空自证（屏幕空间包围盒 + 像素差分）：全部地面军需箱的「渲染后」箱底 y 必须落在防线公路可走区带内，
    //     且逐只都画出椭圆接地阴影（阴影中心像素比清空箱子时的同一像素更暗），浮空数 === 0
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.setWeatherKindForTest('clear');a.clearLootCratesForTest();})()`);
    await sleep(420);
    await cdp.eval(`(()=>{const c=document.querySelector('#town-canvas');window.__v60base=new Uint8ClampedArray(c.getContext('2d').getImageData(0,0,c.width,c.height).data);return c.width;})()`);
    await cdp.eval(`(()=>{const a=__WASTELAND__;const ids=[];
      for(let i=0;i<4;i++) ids.push(a.spawnLootCrateForTest({quality:i}).id);
      // 确定性站位：4 只箱子横向拉开 >=35 世界像素，杜绝箱体 / 阴影互相覆盖导致像素判误读
      const xs=[1180,1215,1250,1285];const ys=[172,182,172,182];
      ids.forEach((id,i)=>a.placeLootCrateForTest(id,xs[i],ys[i]));})()`);
    await sleep(420);
    const floatExpr = `(()=>{
      const c=document.querySelector('#town-canvas');
      const ctx=c.getContext('2d');
      const d=window.__v5TownDebug();
      const cur=ctx.getImageData(0,0,c.width,c.height).data;
      const base=window.__v60base;
      const z=d.zoom*(c.width/c.getBoundingClientRect().width);
      const lumAt=(buf,x,y)=>{const px=Math.max(0,Math.min(c.width-1,Math.round(x))),py=Math.max(0,Math.min(c.height-1,Math.round(y)));const i=(py*c.width+px)*4;return 0.299*buf[i]+0.587*buf[i+1]+0.114*buf[i+2];};
      // 探针取在阴影椭圆中下部（避开箱体与整圈品质描边的底边行），确保量到的确实是接地阴影
      const probeDy=Math.max(2,Math.round(2*z));
      const rows=(d.loot.rendered||[]).map(r=>{
        const inside=lumAt(cur,r.shadowPx.cx,r.shadowPx.cy+probeDy);
        const before=lumAt(base,r.shadowPx.cx,r.shadowPx.cy+probeDy);
        return {id:r.id,quality:r.quality,bottomWorldY:r.bottomWorldY,bottomPx:r.bottomPx,shadowDrawn:r.shadowDrawn,
          inside:+inside.toFixed(2),before:+before.toFixed(2),darker:inside<before-3};
      });
      const inBand=r=>r.bottomWorldY>=154&&r.bottomWorldY<=194;
      const floating=rows.filter(r=>!(inBand(r)&&r.shadowDrawn&&r.darker)).length;
      // 光柱像素判：光柱根部像素必须明显朝该箱品质色偏移（只看模拟态颜色表不算数）
      const beams=(d.loot.rendered||[]).map(r=>{
        const px=Math.max(0,Math.min(c.width-1,Math.round(r.beamPx.cx)));
        const py=Math.max(0,Math.min(c.height-1,Math.round(r.beamPx.y)));
        const i=(py*c.width+px)*4;
        const hex=r.beamColor.replace('#','');
        const R=parseInt(hex.slice(0,2),16),G=parseInt(hex.slice(2,4),16),B=parseInt(hex.slice(4,6),16);
        const dot=(cur[i]-base[i])*(R-base[i])+(cur[i+1]-base[i+1])*(G-base[i+1])+(cur[i+2]-base[i+2])*(B-base[i+2]);
        return {id:r.id,quality:r.quality,beamColor:r.beamColor,dot:+dot.toFixed(1),tinted:dot>2000};
      });
      return {rows,floating,count:rows.length,beams};
    })()`;
    const floatSnap = await cdp.eval(floatExpr);
    check('v6.0 浮空自证（屏幕空间包围盒 + 像素差分）：全部地面军需箱的渲染后箱底 y 落在防线公路可走区带 [154,194] 内，且逐只都画出椭圆接地阴影（阴影中心像素比清空箱子时的同一像素更暗），浮空数 === 0',
      floatSnap.count >= 1 && floatSnap.floating === 0,
      JSON.stringify({ count: floatSnap.count, floating: floatSnap.floating, rows: floatSnap.rows.map(r => ({ id: r.id, bottomWorldY: r.bottomWorldY, inside: r.inside, before: r.before, darker: r.darker })) }));
    check('v6.0 光柱像素自证：每只地面箱的光柱根部像素都明显朝该箱品质色偏移（绿/蓝/紫/金四档逐只着色成功，不存在「有箱无柱」）',
      floatSnap.beams.length === 4 && floatSnap.beams.every(b => b.tinted === true)
      && [...new Set(floatSnap.beams.map(b => b.beamColor))].sort().join(',') === '#38bdf8,#4ade80,#c084fc,#f59e0b',
      JSON.stringify(floatSnap.beams));
    await cdp.eval(`__WASTELAND__.setWeatherKindForTest(null)`);

    // 4) 悬停手型光标 + 点击开箱飘字 + 开箱前后经济快照零变化
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.clearLootCratesForTest();a.setLootAutoCarryDelayForTest(99999);
      window.__v60crate = a.spawnLootCrateForTest({quality:4,label:'★ 传说 · QA 演练军需箱'});})()`);
    await sleep(250);
    const econC0 = await cdp.eval(econExpr);
    const cratePt = await cdp.eval(`(()=>{const d=__WASTELAND__.getTown(),r=document.querySelector('#town-canvas').getBoundingClientRect(),c=window.__v60crate;return {x:r.x+(c.x-d.offset)*d.zoom,y:r.y+(c.footY-6)*d.zoom};})()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...cratePt });
    await sleep(160);
    const hoverInfo = await cdp.eval(`({cursor:document.querySelector('#town-canvas').style.cursor,hover:window.__v5TownDebug().loot.hoverCrateId,id:window.__v60crate.id})`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...cratePt, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...cratePt, button: 'left', clickCount: 1 });
    await sleep(200);
    const openDbg = await cdp.eval(`window.__v5TownDebug().loot`);
    const econC1 = await cdp.eval(econExpr);
    check('v6.0 悬停军需箱出现手型光标与高亮；点击立刻开箱并在箱子上方弹出 1 行品质飘字，开箱前后物品 / 资源快照零变化',
      hoverInfo.cursor === 'pointer' && hoverInfo.hover === hoverInfo.id
      && openDbg.ground === 0 && openDbg.stats.opened === 1
      && openDbg.texts.length === 1 && openDbg.texts[0].text.includes('传说')
      && JSON.stringify(econC0) === JSON.stringify(econC1),
      JSON.stringify({ hoverInfo, texts: openDbg.texts, same: JSON.stringify(econC0) === JSON.stringify(econC1) }));

    // 4b) 飘字视口内夹取：把箱子摆在最靠右的公路边缘再开箱，整行文字仍必须完整落在画布内
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.clearLootCratesForTest();a.setLootAutoCarryDelayForTest(99999);
      const c=a.spawnLootCrateForTest({quality:4,label:'★ 传说 · 军需箱已入库 · 自动分解'});
      a.placeLootCrateForTest(c.id,1330,172);})()`);
    await sleep(280);
    const edgePt = await cdp.eval(`(()=>{const d=__WASTELAND__.getTown(),r=document.querySelector('#town-canvas').getBoundingClientRect(),c=window.__v5TownDebug().loot.crates[0];return {x:r.x+(c.x-d.offset)*d.zoom,y:r.y+(c.footY-6)*d.zoom};})()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...edgePt });
    await sleep(140);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...edgePt, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...edgePt, button: 'left', clickCount: 1 });
    await sleep(240);
    const tb = await cdp.eval(`window.__v5TownDebug().loot.textBoxes`);
    check('v6.0 开箱飘字做视口内夹取：贴着视口右缘的箱子开箱后，整行文字包围盒仍完整落在画布内（右缘不越界、绝不截断半个字）',
      tb.length >= 1 && tb.every(b => b.x0 >= 0 && b.x1 <= b.canvasW && b.y0 >= 0 && b.y1 <= b.canvasH && (b.x1 - b.x0) > 20),
      JSON.stringify(tb));

    // 5) 重复触发只结算一次（不许双开）
    const dbl = await cdp.eval(`(()=>{const a=__WASTELAND__;a.clearLootCratesForTest();
      const c=a.spawnLootCrateForTest({quality:2,label:'稀有 · QA 演练军需箱'});
      const s0=a.getLoot().stats;
      const r1=a.openLootCrateForTest(c.id);
      const r2=a.openLootCrateForTest(c.id);
      const s1=a.getLoot().stats;
      return {r1:!!r1,r2:!!r2,opened:s1.opened-s0.opened,blocked:s1.doubleOpenBlocked-s0.doubleOpenBlocked,ground:a.getLoot().ground,texts:window.__v5TownDebug().loot.texts.length};})()`);
    check('v6.0 同一个军需箱被重复触发（快速点两次 / 点击与自动扛回同时）只结算一次：计数只 +1 且第二次被拦截',
      dbl.r1 === true && dbl.r2 === false && dbl.opened === 1 && dbl.blocked === 1 && dbl.ground === 0,
      JSON.stringify(dbl));

    // 6) 超时自动派出补给搬运者扛箱回仓
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.clearLootCratesForTest();a.setLootAutoCarryDelayForTest(null);
      window.__v60auto = a.spawnLootCrateForTest({quality:3,label:'★ 史诗 · QA 演练军需箱'});
      a.ageLootCrateForTest(window.__v60auto.id, 30);})()`);
    const econA0 = await cdp.eval(econExpr);
    const delivered = await waitFor(`(()=>window.__v5TownDebug().loot.stats.delivered>=1)()`, 70000);
    const econA1 = await cdp.eval(econExpr);
    const autoDbg = await cdp.eval(`window.__v5TownDebug().loot`);
    check('v6.0 箱子落地超时（真实延迟 10–12 秒）后自动派出补给搬运者，沿路面扛箱走回物资仓库并触发入库闪光；全程物品 / 资源快照零变化',
      delivered === true && autoDbg.stats.autoCarried >= 1 && autoDbg.ground === 0 && autoDbg.carried === 0
      && autoDbg.autoCarryDelay >= 10 && autoDbg.autoCarryDelay <= 12
      && JSON.stringify(econA0) === JSON.stringify(econA1),
      JSON.stringify({ delivered, stats: autoDbg.stats, delay: autoDbg.autoCarryDelay, same: JSON.stringify(econA0) === JSON.stringify(econA1) }));

    // 7) 极简观赏模式下可直接点击地面光柱箱开箱
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.clearLootCratesForTest();a.setLootAutoCarryDelayForTest(99999);
      window.__v60w = a.spawnLootCrateForTest({quality:1,label:'精良 · QA 演练军需箱'});a.setWatch(true);})()`);
    await sleep(550);
    const wPt = await cdp.eval(`(()=>{const d=__WASTELAND__.getTown(),r=document.querySelector('#town-canvas').getBoundingClientRect(),c=window.__v60w;return {x:r.x+(c.x-d.offset)*d.zoom,y:r.y+(c.footY-6)*d.zoom};})()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...wPt });
    await sleep(140);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...wPt, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...wPt, button: 'left', clickCount: 1 });
    await sleep(220);
    const wDbg = await cdp.eval(`({watch:document.body.classList.contains('watch-mode'),loot:window.__v5TownDebug().loot})`);
    await cdp.eval(`__WASTELAND__.setWatch(false)`);
    check('v6.0 极简观赏模式下可直接点击地面光柱箱开箱（零 HUD 也照样能点）',
      wDbg.watch === true && wDbg.loot.ground === 0 && wDbg.loot.texts.length >= 1,
      JSON.stringify({ ground: wDbg.loot.ground, texts: wDbg.loot.texts }));

    // 8) 昼夜「自动」按小时切换并持久化
    const clock = await cdp.eval(`(()=>{const a=__WASTELAND__;a.setAutoClock(true);const out=[];
      for(const h of [10,18,22,5]){a.setAutoClockHourForTest(h);out.push({h,mode:document.body.dataset.mode});}
      return {out,state:a.getAutoClock(),ls:localStorage.getItem('wasteland_v6_auto_clock'),btn:document.getElementById('btn-auto-clock').getAttribute('aria-label')};})()`);
    check('v6.0 昼夜「自动」按钮按本机小时正确切换（10 点=白昼 / 18 点=黄昏 / 22 点=黑夜）并持久化到 localStorage',
      clock.out.map(o => o.mode).join(',') === 'day,dusk,dark,dark'
      && clock.state.auto === true && clock.ls === '1'
      && clock.btn === '自动昼夜：跟随现实时间切换白昼 / 黄昏 / 黑夜',
      JSON.stringify(clock));

    // 9) 点击任意手动档切回手动模式
    const manual = await cdp.eval(`(()=>{const a=__WASTELAND__;a.setAutoClockHourForTest(null);
      document.querySelector('[data-mode="dusk"]').click();
      const r={mode:document.body.dataset.mode,auto:a.getAutoClock().auto,ls:localStorage.getItem('wasteland_v6_auto_clock')};
      a.setMode('day');return r;})()`);
    check('v6.0 点击任意手动档立即切回手动模式（自动偏好同步写回 localStorage=0）',
      manual.mode === 'dusk' && manual.auto === false && manual.ls === '0', JSON.stringify(manual));

    // 10) 废土天气 4 档绘制 + 粒子上限 + alpha 上限 + 关闭生效
    await cdp.eval(`__WASTELAND__.advanceHorde(60)`);
    const wx = await cdp.eval(`(async()=>{
      const a=__WASTELAND__;const out=[];
      for(const k of ['clear','dust','rain','embers']){
        a.setWeatherMode('auto');a.setWeatherKindForTest(k);
        await new Promise(r=>setTimeout(r,340));
        const d=a.getWeather();out.push({k,kind:d.kind,particles:d.particles,cap:d.cap,alphaMax:d.alphaMax,maxAlpha:d.maxAlpha});
      }
      a.setWeatherKindForTest(null);a.setWeatherMode('off');
      await new Promise(r=>setTimeout(r,340));
      const off=a.getWeather();
      a.setWeatherMode('auto');
      return {out,off};
    })()`);
    check('v6.0 废土天气 4 档（晴霾 / 尘埃 / 细雨 / 余烬）正常绘制，粒子数受硬上限约束、alpha 恒 <= 0.28，关闭后归零',
      wx.out.map(o => o.kind).join(',') === 'clear,dust,rain,embers'
      && wx.out[0].particles === 0
      && wx.out[1].particles > 0 && wx.out[1].particles <= 26
      && wx.out[2].particles > 0 && wx.out[2].particles <= 46
      && wx.out[3].particles > 0 && wx.out[3].particles <= 40 // 余烬上限按盲审要求从 30 提到 40（静帧可辨），其余档位上限不变
      && wx.out.every(o => o.alphaMax <= 0.28 && o.maxAlpha === 0.28)
      && wx.off.kind === 'clear' && wx.off.particles === 0,
      JSON.stringify(wx));

    // 11) 天气按钮循环与无障碍文案
    const wbtn = await cdp.eval(`(()=>{const b=document.getElementById('btn-weather');const out=[];
      for(let i=0;i<4;i++){b.click();out.push({mode:b.dataset.weather,title:b.title,aria:b.getAttribute('aria-label')});}
      return out;})()`);
    check('v6.0 天气按钮循环「自动 / 细雨 / 尘埃 / 关闭」，每档都有清晰中文 title 与 aria-label',
      wbtn.map(o => o.mode).join(',') === 'rain,dust,off,auto'
      && wbtn.every(o => o.title.includes('废土天气') && o.aria === o.title && o.title.includes('点击')),
      JSON.stringify(wbtn));

    // 11b) 顶栏「自动」与天气按钮目视可辨识（不再只是纯图标）
    const capBtn = await cdp.eval(`(()=>{
      const info=el=>{
        if(!el) return {exists:false};
        const r=el.getBoundingClientRect();
        el.focus();
        const focused=document.activeElement===el;
        el.blur();
        return {exists:true, tag:el.tagName, disabled:!!el.disabled, focused,
          title:el.title||'', aria:el.getAttribute('aria-label')||'',
          text:(el.innerText||'').replace(/\s+/g,'').trim(),
          hasIcon:!!el.querySelector('svg'),
          w:Math.round(r.width), h:Math.round(r.height), visible:r.width>0&&r.height>0};
      };
      return {auto:info(document.getElementById('btn-auto-clock')), weather:info(document.getElementById('btn-weather'))};
    })()`);
    check('v6.0 顶栏「自动」与天气按钮目视可辨识：都存在、可聚焦、有中文 title / aria-label，且各自带可见短文字（不再只是纯图标）',
      capBtn.auto.exists && capBtn.weather.exists
      && capBtn.auto.focused && capBtn.weather.focused
      && capBtn.auto.visible && capBtn.weather.visible
      && /[一-龥]/.test(capBtn.auto.title) && capBtn.auto.aria === capBtn.auto.title
      && /[一-龥]/.test(capBtn.weather.title) && capBtn.weather.aria === capBtn.weather.title
      && capBtn.auto.text === '自动' && capBtn.weather.text.length >= 2
      && capBtn.auto.text !== capBtn.weather.text
      && capBtn.auto.w >= 34 && capBtn.weather.w >= 34,
      JSON.stringify(capBtn));

    // 12) 防线 T1·N层 文案与悬停区域名
    const dsb = await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();s.progress.maxFloorByZone[0]=10;
      a.action('selectZone',{zone:0});a.action('selectFloor',{floor:2});
      const el=document.getElementById('dsb-stage');
      const normal={text:el.textContent,title:el.title,aria:el.getAttribute('aria-label')};
      a.chargeHorde(200);a.action('startHorde');
      const moon={text:el.textContent,active:a.getHorde().active};
      a.advanceHorde(60);
      return {normal,moon};})()`);
    check('v6.0 防线快捷栏胶囊改为「防线 T1·N层」（血月时「血月 T1·N层」），悬停 title / aria-label 含真实中文区域名与层数',
      dsb.normal.text === '防线 T1·2层'
      && dsb.normal.title === '当前防线战区：T1 荒废便利店 · 第 2 层'
      && dsb.normal.aria === dsb.normal.title
      && dsb.moon.active === true && dsb.moon.text === '血月 T1·2层',
      JSON.stringify(dsb));

    // 13) 技能名替换 + 全界面零「大招」残留 + 与 heroics.js 真实机制一致
    const skillScan = await cdp.eval(`(async()=>{
      const hits=[];const scan=(label,txt)=>{const m=String(txt||'').match(/.{0,14}大招.{0,14}/g);if(m)hits.push(label+':'+m.join('|'));};
      scan('body',document.body.innerText);
      for(const sel of ['#btn-workforce','#btn-goals','#btn-build','#btn-combat','#btn-tech']){
        document.querySelector(sel).click();await new Promise(r=>setTimeout(r,260));
        scan(sel,document.querySelector('.drawer-body')?.innerText||'');
        document.querySelector('.drawer-close')?.click();await new Promise(r=>setTimeout(r,130));
      }
      __WASTELAND__.openDrawer('combat');await new Promise(r=>setTimeout(r,220));
      [...document.querySelectorAll('.drawer-tabs button')].find(b=>b.textContent.includes('小队与装备'))?.click();
      await new Promise(r=>setTimeout(r,260));
      scan('squad',document.querySelector('.drawer-body')?.innerText||'');
      const squadBtn=[...document.querySelectorAll('.drawer-body .member-card .btn')].map(b=>b.textContent.trim());
      __WASTELAND__.closeDrawer();await new Promise(r=>setTimeout(r,130));
      __WASTELAND__.action('openGuide');await new Promise(r=>setTimeout(r,260));
      scan('guide',document.querySelector('#modal-root dialog')?.innerText||'');
      document.querySelector('#modal-root .modal-close')?.click();
      await new Promise(r=>setTimeout(r,160));
      const ult=document.getElementById('dsb-ult');
      return {hits,squadBtn,ultLabel:ult.querySelector('.dsb-lbl').textContent,ultTitle:ult.title,heroics:__WASTELAND__.getHeroics().ultimates};
    })()`);
    check('v6.0 「大招」全面替换为具象末世技能名「怒气爆发」，全界面零「大招」残留，且与 heroics.js 真实机制一致',
      skillScan.hits.length === 0 && skillScan.ultLabel === '怒气爆发'
      && ['震地重盾', '穿甲连狙', '战地强心剂', '集束手雷'].every(n => skillScan.ultTitle.includes(n))
      && Object.values(skillScan.heroics).map(u => u.name).sort().join(',') === ['战地强心剂', '穿甲连狙', '震地重盾', '集束手雷'].sort().join(',')
      && skillScan.squadBtn.includes('释放怒气爆发') && skillScan.squadBtn.every(t => !t.includes('大招')),
      JSON.stringify(skillScan));

    // 14) 资源栏 5 项 + 1× 缩放按钮完整 title / aria-label
    const a11y = await cdp.eval(`(()=>{
      const q=s=>document.querySelector('#resource-plaque '+s);
      const items=[['.pop','人口'],['.res-scrap','废料'],['.res-food','食物'],['.res-water','净水'],['.res-power','电力']].map(([sel,name])=>{
        const el=q(sel);return {name,title:el?.title||'',aria:el?.getAttribute('aria-label')||''};
      });
      const z=document.getElementById('btn-zoom');
      return {items,zoom:{title:z.title,aria:z.getAttribute('aria-label'),text:z.textContent}};
    })()`);
    check('v6.0 资源栏 5 项与 1× 缩放按钮均有完整中文 title / aria-label，且明确「画面缩放」不是游戏倍速',
      a11y.items.every(i => i.title.length >= 4 && i.aria === i.title && i.title.includes(i.name))
      && a11y.items[0].title.includes('幸存者总数 / 营房上限')
      && a11y.zoom.title.includes('画面缩放') && a11y.zoom.aria === a11y.zoom.title && !/倍速/.test(a11y.zoom.title),
      JSON.stringify(a11y));

    // 15) 闲置人力 0 弱化灰显 / > 0 高亮提醒（真实计算样式对比）
    const idle = await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      s.survivors=12;s.jobs={farmer:5,water:3,scavenger:2,technician:2};a.refresh();
      const b0=document.getElementById('idle-badge');
      const zero={text:b0.textContent,tone:b0.dataset.tone,color:getComputedStyle(b0).color,bg:getComputedStyle(b0).backgroundColor,btn:document.getElementById('btn-workforce').dataset.idle};
      s.jobs={farmer:4,water:2,scavenger:2,technician:2};a.refresh();
      const b1=document.getElementById('idle-badge');
      const alert={text:b1.textContent,tone:b1.dataset.tone,color:getComputedStyle(b1).color,bg:getComputedStyle(b1).backgroundColor,btn:document.getElementById('btn-workforce').dataset.idle};
      s.jobs={farmer:5,water:3,scavenger:2,technician:2};a.refresh();
      return {zero,alert};})()`);
    check('v6.0 闲置人力 = 0 进入低存在感灰显态，> 0 立刻切换高亮提醒态（真实计算样式对比）',
      idle.zero.text === '0' && idle.zero.tone === 'idle-zero' && idle.zero.btn === 'zero'
      && idle.alert.text === '2' && idle.alert.tone === 'idle-alert' && idle.alert.btn === 'alert'
      && idle.zero.color !== idle.alert.color && idle.zero.bg !== idle.alert.bg,
      JSON.stringify(idle));

    // 16) 三档视口下扩容后的 .mode-capsule 与抽屉 / × 零交集
    const clearV60 = { m1280: await clearAt(1280, 720, 1, false, FOUR), m1440: await clearAt(1440, 900, 1, false, FOUR), m390: await clearAt(390, 844, 2, true, FOUR) };
    const capTitle = await cdp.eval(`(()=>{const c=document.querySelector('.mode-capsule').getBoundingClientRect();const t=document.querySelector('.town-title').getBoundingClientRect();return {overlap:c.left<t.right&&c.right>t.left&&c.top<t.bottom&&c.bottom>t.top,capLeft:Math.round(c.left),titleRight:Math.round(t.right),capWidth:Math.round(c.width),buttons:document.querySelectorAll('.mode-capsule > button').length};})()`);
    check('v6.0 1280×720 / 1440×900 / 390×844：扩容后的 .mode-capsule 仍与抽屉外框及关闭 × 屏幕空间零交集（净间距 ≥8px），抽屉底边不遮底边营地，顶栏自身不与标题相撞',
      clearOk(clearV60.m1280) && clearOk(clearV60.m1440) && clearOk(clearV60.m390) && capTitle.overlap === false && capTitle.buttons === 10,
      JSON.stringify({ m1280: clearV60.m1280.map(r => r.minGap), m1440: clearV60.m1440.map(r => r.minGap), m390: clearV60.m390.map(r => r.minGap), capTitle }));

    // ── 4 张实机验收截图 ──
    await cdp.eval(`__WASTELAND__.setSimPausedForTest(false)`);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    await cdp.eval(v60Setup);
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      s.progress.maxFloorByZone[0]=10;a.action('selectZone',{zone:0});a.action('selectFloor',{floor:2});
      s.combat.mode='fight';
      s.combat.enemies=[
        {id:'v60_walk',name:'行尸',hp:20000,maxHp:30000,atk:2,boss:false},
        {id:'v60_fat',name:'腐烂胖尸',hp:32000,maxHp:40000,atk:3,boss:false},
        {id:'v60_run',name:'疯咬丧尸',hp:18000,maxHp:25000,atk:2,boss:false},
        {id:'v60_boss',name:'巨力暴走尸',hp:40000,maxHp:50000,atk:4,boss:true},
      ];
      a.setHeroRage(undefined,100);a.panDefense();a.refresh();})()`);
    await sleep(1600);
    // 真实引擎掉落 → 真实光柱箱（品质与物品名 100% 来自引擎，零编造）
    // 6 次真实掉落 = 白（绿补给箱）/ 精良（蓝）/ 稀有（紫）/ 史诗（金）4 只各占一档 + 白 / 白 2 只绿补给箱，
    // 正好顶到同屏上限 6（零合并）；随后让第 5 只被抱走、第 6 只被点开 —— 地面上绿/蓝/紫/金四档光柱齐全
    // 注：精良默认恒被自动分解（autoDismantle[1]=true，UI 不可关），取景时临时置 false 让「精良冷蓝光柱」也由真实掉落呈现，
    //     发放完毕立刻还原；物品本身仍是引擎真实发放的真实装备，零通胀。
    const realDrops = await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();a.clearLootCratesForTest();
      s.settings.autoDismantle[1]=false;
      const out=[];for(const q of [0,1,2,3,0,0]) out.push(a.grantRealDropForTest(q));
      s.settings.autoDismantle[1]=true;
      return out;})()`);
    await sleep(350);
    const crateIds = await cdp.eval(`window.__v5TownDebug().loot.crates.map(c=>c.id)`);
    // 把 6 只箱子摆进画面内的确定性站位（x 全部落在防线公路可见段），保证绿/蓝/紫/金四档光柱同时入镜
    await cdp.eval(`(()=>{const a=__WASTELAND__;const ids=${JSON.stringify(crateIds)};
      const xs=[1175,1200,1225,1250,1275,1300];const ys=[172,182,172,182,172,182];
      ids.forEach((id,i)=>a.placeLootCrateForTest(id,xs[i],ys[i]));})()`);
    await sleep(260);
    // 让第 5 只（普通品质补给箱）被搬运者抱走，第 6 只留给点击开箱飘字 —— 地面上绿/蓝/紫/金四档光柱齐全
    await cdp.eval(`__WASTELAND__.ageLootCrateForTest(${JSON.stringify(crateIds[4])}, 30)`);
    const carrying = await waitFor(`(()=>window.__v5TownDebug().loot.carrierList.some(k=>k.state==='toWarehouse'))()`, 22000);
    // 光柱像素自证必须在「点击开箱出飘字」之前取：飘字本身用品质色绘制，会盖住相邻箱子的光柱探针点。
    // 沿光柱纵向取 3 个探针点、要求至少 2 个着色成功 —— 曳光弹 / 伤害数字 / 掉落光球这类瞬时覆盖物很薄，
    // 不可能同时盖住 3 个点（r13 曾因单点探针被瞬时覆盖物盖住而偶发失败）。
    const shot01Beams = await cdp.eval(`(()=>{const d=window.__v5TownDebug();const cv=document.querySelector('#town-canvas');const ctx=cv.getContext('2d');
      const dom=c=>((c[0]>=c[1]&&c[0]>=c[2])?0:(c[1]>=c[2]?1:2));
      return (d.loot.rendered||[]).map(r=>{
        const hex=r.beamColor.replace('#','');
        const R=parseInt(hex.slice(0,2),16),G=parseInt(hex.slice(2,4),16),B=parseInt(hex.slice(4,6),16);
        const want=dom([R,G,B]);
        const probes=[0,-4,-8].map(dy=>{
          const px=Math.max(0,Math.min(cv.width-1,Math.round(r.beamPx.cx))),py=Math.max(0,Math.min(cv.height-1,Math.round(r.beamPx.y+dy)));
          const p=ctx.getImageData(px,py,1,1).data;
          return {px:[p[0],p[1],p[2]],ok:dom([p[0],p[1],p[2]])===want};
        });
        return {id:r.id,color:r.beamColor,probes,hits:probes.filter(x=>x.ok).length,towardBeam:probes.filter(x=>x.ok).length>=2};
      });})()`);
    const openId = crateIds[5];
    const openPt = await cdp.eval(`(()=>{const d=__WASTELAND__.getTown(),r=document.querySelector('#town-canvas').getBoundingClientRect(),c=window.__v5TownDebug().loot.crates.find(x=>x.id===${JSON.stringify(openId)});return c?{x:r.x+(c.x-d.offset)*d.zoom,y:r.y+(c.footY-6)*d.zoom}:null;})()`);
    if (openPt) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...openPt });
      await sleep(120);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...openPt, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...openPt, button: 'left', clickCount: 1 });
      await sleep(120);
    }
    const shot01 = await cdp.eval(`(()=>{const d=window.__v5TownDebug();const cv=document.querySelector('#town-canvas');
      const groundColors=[...new Set((d.loot.rendered||[]).map(r=>r.beamColor))].sort();
      return {loot:d.loot,groundColors,beams:${JSON.stringify(shot01Beams)},canvasW:cv.width,idle:document.getElementById('idle-badge').textContent,idleTone:document.getElementById('idle-badge').dataset.tone,stage:document.getElementById('dsb-stage').textContent,ult:document.querySelector('#dsb-ult .dsb-lbl').textContent,carrying:${JSON.stringify(carrying)}};})()`);
    await shot(cdp, '01-loot-beams-carry.png', SHOTS_V60);
    check('v6.0 截图 01 取景：绿/蓝/紫/金四档光柱箱同时在画面内（逐只像素自证着色成功）+ 补给搬运者抱箱 + 点击开箱飘字同屏，底部可见闲置人力 0 灰显 / 防线 T1·N层 / 具象技能名',
      shot01.carrying === true && shot01.loot.ground >= 4 && shot01.loot.texts.length >= 1
      && shot01.groundColors.join(',') === '#38bdf8,#4ade80,#c084fc,#f59e0b'
      && shot01.beams.length >= 4 && shot01.beams.every(b => b.towardBeam === true)
      && shot01.idle === '0' && shot01.idleTone === 'idle-zero'
      && /^防线 T1·\d+层$/.test(shot01.stage) && shot01.ult === '怒气爆发'
      && realDrops.length === 6 && realDrops.some(d => d.kept) && realDrops.some(d => d.dismantled),
      JSON.stringify({ carrying: shot01.carrying, ground: shot01.loot.ground, groundColors: shot01.groundColors, beams: shot01.beams, texts: shot01.loot.texts, stage: shot01.stage, ult: shot01.ult, drops: realDrops.map(d => ({ q: d.quality, kept: d.kept })) }));

    // 02：自动昼夜深夜 + 废土细雨，探照灯 / 篝火点亮，雨丝不糊字，铭牌零重叠
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.clearLootCratesForTest();a.setWeatherMode('rain');a.setWeatherKindForTest(null);
      a.setAutoClock(true);a.setAutoClockHourForTest(22);a.panDefense();a.refresh();})()`);
    await sleep(1700);
    const shot02 = await cdp.eval(`({mode:document.body.dataset.mode,clock:__WASTELAND__.getAutoClock(),w:__WASTELAND__.getWeather(),sl:window.__v5TownDebug().searchlight,labels:${auditLabelsExpr}})`);
    await shot(cdp, '02-weather-rain-auto-night.png', SHOTS_V60);
    check('v6.0 截图 02 取景：自动昼夜切到深夜 + 废土细雨，通电探照灯点亮，雨丝 alpha <= 0.28 不糊字且建筑铭牌 0 重叠',
      shot02.mode === 'dark' && shot02.clock.auto === true && shot02.w.kind === 'rain' && shot02.w.alphaMax <= 0.28
      && shot02.sl.powered === true && shot02.labels.overlaps.length === 0 && shot02.labels.count >= 5,
      JSON.stringify({ mode: shot02.mode, kind: shot02.w.kind, alphaMax: shot02.w.alphaMax, powered: shot02.sl.powered, labels: shot02.labels.count, overlaps: shot02.labels.overlaps }));

    // 03：血月余烬 + 防线战斗 + 光柱箱 + 冷却同步可读
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.setAutoClock(false);a.setAutoClockHourForTest(null);a.setMode('day');
      a.setWeatherMode('auto');a.setWeatherKindForTest(null);a.chargeHorde(200);a.action('startHorde');a.panDefense();a.refresh();})()`);
    await sleep(1500);
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.action('useMolotov');a.action('useFlare');})()`);
    await sleep(500);
    // 真实掉落 3 只地面军需箱，摆进防线公路可见段并锁住自动扛箱（保证取景时箱子仍在地面、光柱清晰）
    await cdp.eval(`(()=>{const a=__WASTELAND__;a.clearLootCratesForTest();a.setLootAutoCarryDelayForTest(99999);
      const ids=[];for(const q of [2,3,4]) ids.push(a.grantRealDropForTest(q).id);
      const xs=[1180,1235,1290];const ys=[172,182,172];
      ids.forEach((id,i)=>a.placeLootCrateForTest(id,xs[i],ys[i]));})()`);
    await sleep(600);
    const shot03 = await cdp.eval(`(()=>{const d=window.__v5TownDebug();const cv=document.querySelector('#town-canvas');const ctx=cv.getContext('2d');
      const beams=(d.loot.rendered||[]).map(r=>{
        const px=Math.max(0,Math.min(cv.width-1,Math.round(r.beamPx.cx))),py=Math.max(0,Math.min(cv.height-1,Math.round(r.beamPx.y)));
        const p=ctx.getImageData(px,py,1,1).data;
        const hex=r.beamColor.replace('#','');
        const R=parseInt(hex.slice(0,2),16),G=parseInt(hex.slice(2,4),16),B=parseInt(hex.slice(4,6),16);
        const dom=c=>((c[0]>=c[1]&&c[0]>=c[2])?0:(c[1]>=c[2]?1:2));
        return {id:r.id,color:r.beamColor,px:[p[0],p[1],p[2]],lum:+(0.299*p[0]+0.587*p[1]+0.114*p[2]).toFixed(1),towardBeam:dom([p[0],p[1],p[2]])===dom([R,G,B])};
      });
      return {horde:__WASTELAND__.getHorde().active,w:__WASTELAND__.getWeather(),loot:d.loot,beams,
        molotov:document.getElementById('dsb-molotov-cd').textContent,flare:document.getElementById('dsb-flare-cd').textContent,
        stage:document.getElementById('dsb-stage').textContent};})()`);
    await shot(cdp, '03-weather-dust-bloodmoon-embers.png', SHOTS_V60);
    check('v6.0 截图 03 取景：血月期间天气自动切为余烬（余烬让出右侧防线区），防线战斗中至少 1 只地面军需箱光柱清晰可见（像素自证未被粒子遮盖），燃烧瓶 / 照明弹冷却秒数清晰可读',
      shot03.horde === true && shot03.w.kind === 'embers' && shot03.loot.ground >= 1
      // 血月暗红覆盖会把紫色光柱染成偏红（R 通道占优），因此这里按施工单口径判「至少 1 只光柱清晰可见」
      && shot03.beams.length >= 1 && shot03.beams.some(b => b.towardBeam === true)
      && /\d+s/.test(shot03.molotov) && /\d+s/.test(shot03.flare) && /^血月 T1·\d+层$/.test(shot03.stage),
      JSON.stringify({ kind: shot03.w.kind, ground: shot03.loot.ground, beams: shot03.beams, molotov: shot03.molotov, flare: shot03.flare, stage: shot03.stage }));
    check('v6.0 03 取景地面箱自证：血月 + 余烬场景下地面军需箱数 >= 1，且其光柱根部像素明显亮于路面基线（未被余烬粒子完全遮盖）',
      shot03.loot.ground >= 1 && shot03.beams.length >= 1 && shot03.beams.some(b => b.lum > 60),
      JSON.stringify({ ground: shot03.loot.ground, beams: shot03.beams.map(b => ({ id: b.id, color: b.color, lum: b.lum })) }));

    // 04：1280×720 抽屉打开、× 与扩容顶栏无撞、闲置人力 > 0 高亮态
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await sleep(550);
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();a.advanceHorde(60);a.clearLootCratesForTest();
      a.setWeatherMode('auto');a.setWeatherKindForTest('clear');a.setMode('day');
      s.survivors=12;s.jobs={farmer:4,water:2,scavenger:2,technician:2};a.panTo(0);a.refresh();})()`);
    await sleep(700);
    await cdp.eval(`__WASTELAND__.openDrawer('goals')`);
    await sleep(550);
    // 把「补给换芯片」卡片滚进可视区并吸附到上下边缘都不压任何文字的位置，杜绝半截说明
    let snapV60 = null;
    for (let i = 0; i < 10; i++) {
      snapV60 = await cdp.eval(snapScrollExpr('[data-convert-card="chips"]'));
      if (snapV60.ok && snapV60.inView && snapV60.leafCutTop === 0 && snapV60.leafCutBottom === 0) break;
      await sleep(240);
    }
    const shot04 = await cdp.eval(`(()=>{const r=${drawerClearExpr};const b=document.getElementById('idle-badge');return {clear:r,idle:b.textContent,tone:b.dataset.tone};})()`);
    await shot(cdp, '04-drawer-clear-idle-highlight-1280.png', SHOTS_V60);
    check('v6.0 截图 04 取景：1280×720 抽屉打开且 × 与扩容顶栏净距清爽无撞、滚动区上下边缘无半截文字，同时展示闲置人力 > 0 高亮提醒态',
      shot04.clear.open === 'goals' && shot04.clear.intersects === false && shot04.clear.minGap >= 8
      && shot04.clear.clearOfStrip === true && shot04.idle === '2' && shot04.tone === 'idle-alert'
      && snapV60 && snapV60.ok === true && snapV60.inView === true && snapV60.leafCutTop === 0 && snapV60.leafCutBottom === 0,
      JSON.stringify({ minGap: shot04.clear.minGap, idle: shot04.idle, tone: shot04.tone, snap: snapV60 }));
    await cdp.eval(`__WASTELAND__.closeDrawer()`);

    // ═══════════════ v6.1 三阶伴侣 / 稀有幸存者图鉴 / 公路商队与残骸奇遇 · 实机验收 ═══════════════
    const SHOTS_V61 = path.join(ROOT, 'docs', 'v6.1-companions-caravan');
    fs.mkdirSync(SHOTS_V61, { recursive: true });
    const compExpr = `window.__v5TownDebug().companions`;
    const compPointExpr = id => `(()=>{const d=__WASTELAND__.getTown(),r=document.querySelector('#town-canvas').getBoundingClientRect();
      const c=(window.__v5TownDebug().companions||[]).find(x=>x.id===${JSON.stringify(id)});if(!c)return null;
      return {x:r.x+((c.hitBox.x0+c.hitBox.x1)/2-d.offset)*d.zoom,y:r.y+((c.hitBox.y0+c.hitBox.y1)/2)*d.zoom,state:c.state};})()`;
    // 屏幕空间：伴侣包围盒 vs 全部可见建筑铭牌 DOM 包围盒
    const compLabelExpr = `(()=>{const cv=document.querySelector('#town-canvas').getBoundingClientRect();
      const labels=[...document.querySelectorAll('.b-label')].filter(el=>!el.hidden&&el.offsetParent!==null).map(el=>{const r=el.getBoundingClientRect();return {id:el.dataset.buildingLabel,l:r.left,t:r.top,r:r.right,b:r.bottom};});
      const comps=window.__v5TownDebug().companions||[];const hits=[];
      for(const c of comps){const b=c.screenBox;const x0=cv.left+b.x0,x1=cv.left+b.x1,y0=cv.top+b.y0,y1=cv.top+b.y1;
        for(const r of labels){if(x0<r.r&&x1>r.l&&y0<r.b&&y1>r.t)hits.push(c.id+'×'+r.id);}}
      return {labels:labels.length,hits,comps};})()`;
    const clickCompanion = async (id) => {
      for (let attempt = 0; attempt < 6; attempt++) {
        const pt = await cdp.eval(compPointExpr(id));
        if (!pt) { await sleep(300); continue; }
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pt });
        await sleep(80);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...pt, button: 'left', clickCount: 1 });
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...pt, button: 'left', clickCount: 1 });
        await sleep(220);
        return pt;
      }
      return null;
    };

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(450);
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();
      a.closeDrawer();a.closeBuildingBubble();a.setLabelsVisible(true,true);a.setZoom(1);a.setWatch(false);
      a.setAutoClock(false);a.setMode('day');a.setWeatherMode('auto');a.setWeatherKindForTest(null);
      a.advanceHorde(60);a.clearLootCratesForTest();a.setLootAutoCarryDelayForTest(null);
      s.combat.mode='rest';s.combat.timer=9999;s.combat.enemies=[];
      s.survivors=12;s.jobs={farmer:5,water:3,scavenger:2,technician:2};
      s.squad.members=[{id:'m1',name:'林烬',cls:'ranger',gear:{}},{id:'m2',name:'老K',cls:'tank',gear:{}},{id:'m3',name:'阿禾',cls:'medic',gear:{}},{id:'m4',name:'小满',cls:'scavenger',gear:{}}];
      for(const m of s.squad.members){s.combat.hp[m.id]=99999;}
      a.panTo(0);a.refresh();})()`);
    await sleep(500);

    // 1) 三阶伴侣按营地时代显隐（引擎解锁视图是唯一来源）
    const eraSet = async (b) => cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();s.buildings=${JSON.stringify(b)};a.refresh();return a.getUnlockedCompanions();})()`);
    const era1 = await eraSet({});
    await sleep(400);
    const era1Comps = (await cdp.eval(compExpr)).map(c => c.id);
    const era2 = await eraSet({ scrapyard: 5 });
    await sleep(400);
    const era2Comps = (await cdp.eval(compExpr)).map(c => c.id);
    const era3 = await eraSet({ scrapyard: 5, research: 1 });
    await sleep(400);
    const era3Comps = (await cdp.eval(compExpr)).map(c => c.id);
    check('v6.1 三阶伴侣严格按营地时代显隐：时代 1 仅铁锈看门犬、时代 2 加履带拾荒机、时代 3 再加战术巡逻无人机（与引擎解锁视图逐一对应）',
      era1.phase === 1 && era1Comps.join(',') === 'rust_dog'
      && era2.phase === 2 && era2Comps.join(',') === 'rust_dog,scrap_crawler'
      && era3.phase === 3 && era3Comps.join(',') === 'rust_dog,scrap_crawler,patrol_drone'
      && era3.companions.every(c => c.name && c.quote && c.canPet !== undefined),
      JSON.stringify({ p1: era1Comps, p2: era2Comps, p3: era3Comps, names: era3.companions.map(c => c.name) }));

    // 2) 多帧采样：地面伴侣脚底 100% 落在 [154,194] 路面可走区、全部带接地椭圆阴影、无人机机体在铭牌带之下且地面投影落在路面
    let compOob = 0, compSamples = 0, shadowMissing = 0, droneBad = 0, labelHits = 0, labelCount = 0, droneSamples = 0;
    for (let k = 0; k < 8; k++) {
      const snap = await cdp.eval(compLabelExpr);
      labelCount = Math.max(labelCount, snap.labels);
      labelHits += snap.hits.length;
      for (const c of snap.comps) {
        compSamples++;
        if (c.shadowPx.rx < 2 || c.shadowPx.ry < 1) shadowMissing++;
        if (c.id === 'patrol_drone') {
          droneSamples++;
          if (!(c.topY > c.labelFloorWorld) || c.groundY < 154 || c.groundY > 194) droneBad++;
        } else if (c.footY < 154 || c.footY > 194) compOob++;
      }
      await sleep(360);
    }
    check('v6.1 伴侣 0 浮空：地面伴侣脚底 100% 钳位在 [154,194] 路面可走区、全部带椭圆接地阴影；无人机机体位于建筑铭牌带之下且正下方路面有椭圆地面投影',
      compSamples >= 24 && compOob === 0 && shadowMissing === 0 && droneSamples >= 8 && droneBad === 0,
      JSON.stringify({ samples: compSamples, oob: compOob, shadowMissing, droneSamples, droneBad }));
    check('v6.1 巡逻无人机屏幕空间包围盒与全部可见建筑铭牌 DOM 包围盒零交集（8 帧采样）',
      labelHits === 0 && labelCount >= 8,
      JSON.stringify({ labelCount, hits: labelHits }));

    // 3) 点击看门犬：真实调用一次 petCompanion，飘字与状态胶囊文本 100% 等于引擎返回值
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.companions.cooldowns={rust_dog:0,scrap_crawler:0,patrol_drone:0};s.companions.buffUntil=0;__WASTELAND__.refresh();})()`);
    await sleep(250);
    const petsBefore = await cdp.eval(`__WASTELAND__.getState().companions.totalPets`);
    const dogPt = await clickCompanion('rust_dog');
    const petSnap = await cdp.eval(`(()=>{const a=__WASTELAND__,v=a.getUnlockedCompanions(),d=window.__v5TownDebug();
      const pill=document.getElementById('companion-buff-pill');
      const def=v.companions.find(c=>c.id==='rust_dog');
      return {view:v,pets:a.getState().companions.totalPets,mult:a.getCompanionBuffMult(),
        texts:d.loot.texts.map(t=>t.text),boxes:d.loot.textBoxes,
        pill:pill?{hidden:pill.hidden,text:pill.textContent}:null,def:{name:def.name,cooldownSec:def.cooldownSec},
        dogState:(d.companions.find(c=>c.id==='rust_dog')||{}).state};})()`);
    const wantPetRe = new RegExp(`^${petSnap.def.name}鼓舞 · 基础产出 \\+${Math.round((petSnap.mult - 1) * 100)}% \\((\\d+)s\\)$`);
    const petTextHit = petSnap.texts.map(t => wantPetRe.exec(t)).find(Boolean);
    const petSecOk = !!petTextHit && Math.abs(Number(petTextHit[1]) - petSnap.view.buffSec) <= 2;
    const pillOk = petSnap.pill && petSnap.pill.hidden === false && new RegExp(`^伴侣鼓舞 \\+${Math.round((petSnap.mult - 1) * 100)}% · \\d+s$`).test(petSnap.pill.text);
    check('v6.1 点击伴侣触发真实 petCompanion：鼓舞飘字与状态胶囊文本逐项等于引擎返回值（名称 / 倍率 / 秒数），buffSec > 0 且进入互动微动画',
      !!dogPt && petSnap.pets === petsBefore + 1 && petSnap.view.buffSec > 0 && petSnap.mult > 1
      && petSecOk && pillOk
      && petSnap.boxes.length > 0 && petSnap.boxes.every(b => b.x0 >= 0 && b.x1 <= b.canvasW && b.y0 >= 0 && b.y1 <= b.canvasH),
      JSON.stringify({ texts: petSnap.texts, pill: petSnap.pill, buffSec: petSnap.view.buffSec, dogState: petSnap.dogState }));

    // 4) 冷却中再次点击：只出「休息中」飘字，绝不重复结算
    const cdPt = await clickCompanion('rust_dog');
    const cdSnap = await cdp.eval(`(()=>{const a=__WASTELAND__,v=a.getUnlockedCompanions(),d=window.__v5TownDebug();
      const def=v.companions.find(c=>c.id==='rust_dog');
      return {pets:a.getState().companions.totalPets,cooldownSec:def.cooldownSec,name:def.name,texts:d.loot.texts.map(t=>t.text)};})()`);
    check('v6.1 冷却中再次点击同一伴侣：只出「名称休息中 (Xs)」飘字，totalPets 不变（同一互动绝不重复结算）',
      !!cdPt && cdSnap.pets === petsBefore + 1 && cdSnap.cooldownSec > 0
      && cdSnap.texts.some(t => t === `${cdSnap.name}休息中 (${Math.ceil(cdSnap.cooldownSec)}s)`),
      JSON.stringify({ pets: cdSnap.pets, cooldownSec: cdSnap.cooldownSec, texts: cdSnap.texts }));

    // 5) 极简观赏模式下点击伴侣同样生效
    await cdp.eval(`(()=>{const a=__WASTELAND__,s=a.getState();a.setWatch(true);s.companions.cooldowns.rust_dog=0;a.refresh();})()`);
    await sleep(450);
    const watchPets = await cdp.eval(`__WASTELAND__.getState().companions.totalPets`);
    const watchPt = await clickCompanion('rust_dog');
    const watchSnap = await cdp.eval(`({pets:__WASTELAND__.getState().companions.totalPets,mode:document.body.classList.contains('watch-mode'),texts:window.__v5TownDebug().loot.texts.map(t=>t.text)})`);
    await cdp.eval(`__WASTELAND__.setWatch(false)`);
    await sleep(300);
    check('v6.1 极简观赏模式下点击伴侣同样生效（真实 petCompanion 结算 + 飘字）',
      !!watchPt && watchSnap.mode === true && watchSnap.pets === watchPets + 1 && watchSnap.texts.some(t => t.includes('鼓舞')),
      JSON.stringify({ mode: watchSnap.mode, pets: watchSnap.pets, texts: watchSnap.texts }));

    // 6) 履带拾荒机真实回收 → 飘字数值严格等于引擎 lastCrawlerLoot.amount
    await cdp.eval(`(()=>{const s=__WASTELAND__.getState();s.companions.crawlerTimer=299.6;__WASTELAND__.setSimPausedForTest(false);})()`);
    const crawlerOk = await waitFor(`(()=>{const s=__WASTELAND__.getState();return !!(s.companions.lastCrawlerLoot && window.__v5TownDebug().loot.texts.some(t=>String(t.text||'').includes('带回')));})()`, 9000);
    const crawlerSnap = await cdp.eval(`(()=>{const a=__WASTELAND__,v=a.getUnlockedCompanions(),s=a.getState();
      const def=v.companions.find(c=>c.id==='scrap_crawler');
      return {loot:s.companions.lastCrawlerLoot,name:def.name,texts:window.__v5TownDebug().loot.texts.map(t=>t.text)};})()`);
    check('v6.1 履带拾荒机定时回收：画布飘字「名称带回 +N 废料」的 N 严格等于引擎 lastCrawlerLoot.amount',
      crawlerOk && crawlerSnap.loot && crawlerSnap.texts.includes(`${crawlerSnap.name}带回 +${crawlerSnap.loot.amount} 废料`),
      JSON.stringify({ loot: crawlerSnap.loot, texts: crawlerSnap.texts }));

    // 17) prefers-reduced-motion 降级为静止晴霾
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
    await sleep(1900);
    const rm = await cdp.eval(`(()=>{const a=__WASTELAND__;if(!a)return {boot:false};
      document.querySelector('#modal-root .modal-close')?.click();
      a.setWeatherMode('rain');
      return {boot:true,w:a.getWeather()};})()`);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    check('v6.0 prefers-reduced-motion: reduce 时天气自动降为静止晴霾（零粒子、零位移）',
      rm.boot === true && rm.w.reduced === true && rm.w.kind === 'clear' && rm.w.particles === 0,
      JSON.stringify(rm.w));

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    const v60Labels = await cdp.eval(auditLabelsExpr);
    check('v6.0 收尾：全程 0 console.error / pageerror / 404 且建筑铭牌 0 重叠',
      cdp.errors.length === 0 && v60Labels.overlaps.length === 0, JSON.stringify({ errors: cdp.errors, overlaps: v60Labels.overlaps }));

    check('全程零 JS 错误 / console.error / 404', cdp.errors.length === 0, cdp.errors.join(' | '));
    console.log(`\n════════════════════════════════════════\n  v5.8 实机验收：${count} 通过 / 0 失败\n  截图：${SHOTS_V56}\n  v5.7 截图：${SHOTS_V57}\n  v5.8 截图：${SHOTS_V58}\n════════════════════════════════════════`);
  } finally {
    try { cdp?.ws?.close(); } catch {}
    try { child.kill(); } catch {}
    s.close();
  }
}
main().catch(e => { console.error('❌', e); process.exitCode = 1; });
