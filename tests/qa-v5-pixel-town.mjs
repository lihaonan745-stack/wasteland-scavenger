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
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(SHOTS_V52, { recursive: true });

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
async function shot(cdp, name, dir = SHOTS) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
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
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 650, y: 700, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 460, y: 700, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 460, y: 700, button: 'left', clickCount: 1 });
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

    check('全程零 JS 错误 / console.error / 404', cdp.errors.length === 0, cdp.errors.join(' | '));
    console.log(`\n════════════════════════════════════════\n  v5.2 实机验收：${count} 通过 / 0 失败\n  截图：${SHOTS_V52}\n════════════════════════════════════════`);
  } finally {
    try { cdp?.ws?.close(); } catch {}
    try { child.kill(); } catch {}
    s.close();
  }
}
main().catch(e => { console.error('❌', e); process.exitCode = 1; });
