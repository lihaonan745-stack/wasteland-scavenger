// v5.0 桌面像素长卷。所有坐标、精灵与粒子均为逻辑像素；DPR 只提升采样密度。
import { TOWN_WIDTH, TOWN_HEIGHT, TOWN_TILE, tickTownSim, getTownSimDebug } from '../engine/town-sim.js';
export const BUILDING_SITES = {
  greenhouse: { id: 'greenhouse', name: '温室菜棚', x: 72, y: 88, w: 108, h: 66 },
  well: { id: 'well', name: '深井水站', x: 232, y: 86, w: 72, h: 68 },
  scrapyard: { id: 'scrapyard', name: '废料拆解场', x: 352, y: 86, w: 96, h: 66 },
  partsFactory: { id: 'partsFactory', name: '零件加工厂', x: 604, y: 78, w: 82, h: 76 },
  research: { id: 'research', name: '科研观测站', x: 704, y: 82, w: 80, h: 72 },
  tactical: { id: 'tactical', name: '战术整备室', x: 804, y: 86, w: 80, h: 68 },
  ark: { id: 'ark', name: '方舟奇观工程', x: 904, y: 68, w: 84, h: 88 },
  warehouse: { id: 'warehouse', name: '物资仓库', x: 480, y: 38, w: 84, h: 56 },
  water_tower: { id: 'water_tower', name: '巨型净水循环塔', x: 190, y: 42, w: 42, h: 44 },
  fusion_grid: { id: 'fusion_grid', name: '聚变能源矩阵', x: 552, y: 42, w: 48, h: 42 },
  orbital_beacon: { id: 'orbital_beacon', name: '轨道信标', x: 1000, y: 42, w: 44, h: 48 },
};
const C = { grass: '#77ad4b', grass2: '#82b755', dark: '#244d36', road: '#c9a565', road2: '#dcbb78', bark: '#795134', cream: '#fff3d1', gold: '#f8c94a', water: '#57bfe2', red: '#cf5148', roof: '#4a87b8', orange: '#d97b3f' };
const ZOMBIE_SHORT = { 游荡者: '行尸', 疾行者: '疾行', 腐化者: '腐化', 铁头: '铁头', 尖啸者: '尖啸', 爆裂者: '爆裂', 巨人: '巨人', 腐烂军官: '军官', 缝合者: '缝合', 幼体: '幼体' };
let api = null;
function rect(ctx, x, y, w, h, color) { ctx.fillStyle = color; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); }
function tree(ctx, x, y, t = 0, dark = false) {
  rect(ctx, x + 7, y + 13, 4, 10, C.bark);
  const g = dark ? '#315f3c' : (t % 2 ? '#3f8547' : '#4b9850');
  rect(ctx, x + 2, y + 4, 16, 13, g); rect(ctx, x + 5, y, 10, 17, g);
  rect(ctx, x + 4, y + 3, 5, 5, dark ? '#4a7b48' : '#70b65d');
  rect(ctx, x + 11, y + 10, 5, 4, '#2f7040');
}
function house(ctx, x, y, lv = 1, orange = false) {
  rect(ctx, x, y + 10, 32, 22, '#dcc59a'); rect(ctx, x + 3, y + 13, 26, 19, '#ead8ad');
  rect(ctx, x - 3, y + 8, 38, 6, orange ? C.orange : C.roof); rect(ctx, x + 2, y + 3, 28, 7, orange ? '#eb9452' : '#629fd0');
  rect(ctx, x + 13, y + 19, 7, 13, '#76543c'); rect(ctx, x + 4, y + 16, 6, 6, C.gold); rect(ctx, x + 23, y + 16, 6, 6, C.gold);
  rect(ctx, x + 27, y - 4, 4, 8, '#8b6b54');
  if (lv > 2) rect(ctx, x + 29, y - 8, 3, 4, '#d8d4c3');
}
function fence(ctx, x, y, n = 5) { for (let i = 0; i < n; i++) { rect(ctx, x + i * 9, y, 3, 10, '#e7d7ad'); rect(ctx, x + i * 9, y + 2, 9, 2, '#d4bd8d'); } }
function crops(ctx, x, y, lv, t) {
  rect(ctx, x, y, 100, 46, '#9d7340'); rect(ctx, x + 3, y + 3, 94, 40, '#b6854a');
  const density = Math.min(4, 1 + Math.floor(lv / 3));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 9; c++) {
    if ((r + c) % density === 0) continue;
    const stage = (Math.floor(t * .3) + r + c) % 4;
    const px = x + 7 + c * 10, py = y + 7 + r * 9;
    rect(ctx, px, py + 3, 2, 5, '#618c39'); rect(ctx, px - 2, py + 1, 6, 3, stage < 2 ? '#82ad42' : '#eac451');
    if (stage === 3) { rect(ctx, px, py, 2, 5, '#f8d85c'); rect(ctx, px + 2, py + 1, 2, 2, '#efb93f'); }
    if (c % 4 === 1 && stage > 1) { rect(ctx, px - 1, py + 4, 5, 3, '#e8843e'); }
  }
  fence(ctx, x - 5, y + 47, 13);
}
function well(ctx, x, y, lv) {
  rect(ctx, x, y + 28, 54, 16, '#88a29a'); rect(ctx, x + 4, y + 31, 46, 10, C.water);
  rect(ctx, x + 12, y + 19, 30, 16, '#b8b4a2'); rect(ctx, x + 17, y + 22, 20, 8, '#4c9bc1');
  rect(ctx, x + 10, y + 9, 4, 16, C.bark); rect(ctx, x + 40, y + 9, 4, 16, C.bark); rect(ctx, x + 7, y + 5, 40, 7, C.red);
  if (lv > 1) { rect(ctx, x + 52, y - 4, 14, 40, '#75a8aa'); rect(ctx, x + 54, y - 9, 10, 6, '#c6d4c1'); }
}
function workshop(ctx, x, y, roof, lv, t, lab = false) {
  rect(ctx, x, y + 16, 70, 40, '#c8b087'); rect(ctx, x + 5, y + 20, 60, 31, '#d9c29a');
  rect(ctx, x - 4, y + 11, 78, 10, roof); rect(ctx, x + 3, y + 5, 64, 8, roof);
  rect(ctx, x + 25, y + 29, 18, 27, '#655343'); rect(ctx, x + 8, y + 25, 10, 11, C.gold); rect(ctx, x + 51, y + 25, 10, 11, '#8cc7d5');
  rect(ctx, x + 59, y - 7, 9, 18, '#8a6e59');
  for (let i = 0; i < 3; i++) { const p = (t * 5 + i * 8) % 28; rect(ctx, x + 62 + Math.sin(t + i) * 5, y - 10 - p, 7, 6, `rgba(231,226,207,${.65 - p / 55})`); }
  if (lab) { rect(ctx, x + 22, y - 6, 22, 10, '#e5e1ce'); rect(ctx, x + 30, y - 8, 3, 20, '#7c7467'); rect(ctx, x + 20, y - 2, 4, 12, C.water); }
  if (lv > 3) rect(ctx, x - 4, y + 50, 78, 3, C.gold);
}
function windmill(ctx, x, y, t, lv) {
  rect(ctx, x + 17, y + 6, 7, 39, '#ded5b8'); rect(ctx, x + 10, y + 42, 22, 5, '#a3916f');
  ctx.save(); ctx.translate(x + 20, y + 12); ctx.rotate(t * .8);
  for (let i = 0; i < 4; i++) { ctx.rotate(Math.PI / 2); rect(ctx, 0, -3, 23, 5, '#f4eac9'); rect(ctx, 18, -2, 5, 3, '#b5aa91'); } ctx.restore();
  rect(ctx, x + 17, y + 9, 7, 7, '#907758');
  if (lv > 2) { rect(ctx, x - 3, y + 45, 47, 5, C.water); }
}
function ark(ctx, x, y, lv) {
  const h = Math.min(76, 20 + lv * 8);
  rect(ctx, x + 17, y + 50 - h, 50, h, '#c8c3aa'); rect(ctx, x + 11, y + 54 - h, 62, 8, '#ece7d1');
  rect(ctx, x + 33, y + 30, 18, 24, '#6e716c'); rect(ctx, x + 25, y + 58 - h, 34, 7, C.gold);
  rect(ctx, x + 40, y - 2, 4, 18, '#77796e'); rect(ctx, x + 43, y, 12, 6, C.gold);
}
function sign(ctx, x, y, t) { rect(ctx, x + 12, y + 20, 4, 15, C.bark); rect(ctx, x, y, 30, 22, '#bb8c55'); rect(ctx, x + 2, y + 2, 26, 18, '#e0b575'); rect(ctx, x + 7, y + 8, 16, 3, '#765239'); rect(ctx, x + 13, y + 14, 4, 3, '#765239'); rect(ctx, x + 8, y + 2, 4, 4, C.gold); void t; }
function wonder(ctx, site, lv, t) {
  const { x, y, w, h } = site;
  if (lv <= 0) { sign(ctx, x + w / 2 - 15, y + 4, t); return; }
  if (site.id === 'water_tower') { rect(ctx, x + 12, y + 4, 24, 28, '#83b4ba'); rect(ctx, x + 9, y, 30, 6, '#d0ddd0'); rect(ctx, x + 16, y + 10, 16, 3, C.water); rect(ctx, x + 18, y + 30, 4, 12, '#6d6b5c'); rect(ctx, x + 31, y + 30, 4, 12, '#6d6b5c'); }
  else if (site.id === 'fusion_grid') { rect(ctx, x + 9, y + 10, 30, 24, '#6e7777'); rect(ctx, x + 14, y + 5, 20, 25, '#9ee6df'); rect(ctx, x + 18, y + 9, 12, 15, C.water); rect(ctx, x + 23, y + 14, 3, 9, '#ecffd8'); if (lv > 2) rect(ctx, x + 13, y - 5, 22, 6, C.gold); }
  else { rect(ctx, x + 16, y + 30, 12, 22, '#c8c4b0'); rect(ctx, x + 19, y + 8, 6, 24, '#8b8b80'); rect(ctx, x + 11, y + 5, 22, 6, C.red); const p = (t * 12) % 20; rect(ctx, x + 20, y - p, 3, 4, C.gold); if (lv > 2) rect(ctx, x + 24, y + 13, 5, 17, '#eae3c8'); }
}
export function initTownCanvas(canvas, ctxObj) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const state = { canvas, ctx, sim: ctxObj.createSim(), offset: 0, targetOffset: 0, zoom: 1, width: 0, height: 0, dpr: 1, frames: 0, time: 0, selected: null, effects: [], projectiles: [], last: performance.now(), raf: 0, dragging: false, moved: false, startX: 0, startOffset: 0, hordeFxAt: -99 };
  api = { ...ctxObj, state };
  const resize = () => {
    const r = canvas.getBoundingClientRect(); state.width = r.width; state.height = r.height;
    state.dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(r.width * state.dpr)); canvas.height = Math.max(1, Math.round(r.height * state.dpr));
    state.zoom = Math.max(r.height / TOWN_HEIGHT, r.width / TOWN_WIDTH);
    clampOffset(state);
  };
  new ResizeObserver(resize).observe(canvas); resize();
  const onDown = e => { state.dragging = true; state.moved = false; state.startX = e.clientX; state.startOffset = state.offset; canvas.setPointerCapture?.(e.pointerId); };
  const onMove = e => { if (!state.dragging) return; const dx = e.clientX - state.startX; if (Math.abs(dx) > 4) state.moved = true; if (state.moved) { state.offset = state.startOffset - dx / state.zoom; state.targetOffset = state.offset; clampOffset(state); } };
  const onUp = e => { if (!state.dragging) return; state.dragging = false; if (!state.moved) hitTest(e); };
  canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointermove', onMove); canvas.addEventListener('pointerup', onUp); canvas.addEventListener('pointercancel', () => { state.dragging = false; });
  canvas.addEventListener('wheel', e => { e.preventDefault(); state.targetOffset += (e.deltaY || e.deltaX) / state.zoom; clampOffset(state); }, { passive: false });
  state.loop = now => { const dt = Math.min(.1, Math.max(0, (now - state.last) / 1000)); state.last = now; if (!document.hidden) { state.time += dt; tickTownSim(state.sim, dt, api.getState()); state.offset += (state.targetOffset - state.offset) * Math.min(1, dt * 12); state.frames++; draw(state, api); } state.raf = requestAnimationFrame(state.loop); };
  state.raf = requestAnimationFrame(state.loop);
  return { panTo(x) { state.targetOffset = x; clampOffset(state); }, panBy(dx) { state.targetOffset += dx; clampOffset(state); }, getDebug() { return getTownDebug(state); }, getSim() { return getTownSimDebug(state.sim); }, select(id) { api.onSelect(id); }, destroy() { cancelAnimationFrame(state.raf); } };
}
function clampOffset(s) { const max = Math.max(0, TOWN_WIDTH - s.width / s.zoom); s.targetOffset = Math.max(0, Math.min(max, s.targetOffset)); s.offset = Math.max(0, Math.min(max, s.offset)); }
function screenToWorld(s, e) { const r = s.canvas.getBoundingClientRect(); return { x: s.offset + (e.clientX - r.left) / s.zoom, y: (e.clientY - r.top) / s.zoom }; }
function hitTest(e) {
  const s = api.state, p = screenToWorld(s, e);
  const zs = enemyPoints(s, api.getState());
  const z = zs.find(z => Math.hypot(z.x - p.x, z.y - p.y) < 19);
  if (z) { api.onTapZombie(); return; }
  if (api.getHorde?.().active) { const crate = { x: 1030, y: 185 }; if (Math.hypot(crate.x - p.x, crate.y - p.y) < 18) { api.onClaimAirdrop(); return; } }
  const site = Object.values(BUILDING_SITES).find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
  api.onSelect(site?.id || null);
}
export function getTownDebug(s = api?.state) { if (!s) return { offset: 0, frames: 0 }; return { offset: s.offset, targetOffset: s.targetOffset, frames: s.frames, time: s.time, zoom: s.zoom, width: s.width, height: s.height, smoothing: s.ctx.imageSmoothingEnabled, selected: s.selected, effects: s.effects.length, sim: api?.getSimDebug?.(s.sim) }; }
export function addTownUpgrade(id, lv) { const s = api?.state, site = BUILDING_SITES[id]; if (!s || !site) return; for (let i = 0; i < 18; i++) s.effects.push({ type: 'spark', x: site.x + site.w / 2, y: site.y + 20, vx: Math.cos(i / 18 * Math.PI * 2) * (20 + Math.random() * 45), vy: -30 - Math.random() * 70, life: .7 + Math.random() * .5 }); s.effects.push({ type: 'text', x: site.x + site.w / 2, y: site.y, text: `▲ Lv.${lv}`, life: 1.4 }); }
export function setTownDefenseFocus() { if (api) api.state.targetOffset = TOWN_WIDTH - api.state.width / api.state.zoom; clampOffset(api.state); }
export function triggerTownHordeFx(kind) { if (!api) return; api.state.hordeFxAt = api.state.time; if (kind === 'flare') api.state.effects.push({ type: 'flare', x: 1080, y: 90, life: 4 }); else api.state.effects.push({ type: 'fire', x: 1070, y: 190, life: 4 }); }
function person(ctx, x, y, dir, t, color, work = false, carry = null) {
  const step = Math.sin(t * 2) > 0 ? 1 : -1; rect(ctx, x - 3, y - 13, 7, 7, '#edc39a'); rect(ctx, x - 4, y - 15, 8, 4, color);
  rect(ctx, x - 4, y - 6, 8, 7, color); rect(ctx, x - 3, y + 1, 2, 4 + step, '#3e4a50'); rect(ctx, x + 1, y + 1, 2, 4 - step, '#3e4a50');
  if (work) { rect(ctx, x + dir * 5, y - 8, 2, 9, '#795134'); rect(ctx, x + dir * 3, y - 10, 6, 3, '#9da5a0'); }
  if (carry) drawCarry(ctx, carry, x, y - 17);
}
function drawCarry(ctx, carry, x, y) { if (carry === 'wheat') { rect(ctx, x - 5, y - 4, 10, 5, '#dca83e'); rect(ctx, x - 1, y - 8, 2, 6, '#ffe071'); rect(ctx, x + 2, y - 7, 2, 5, '#ffe071'); } else if (carry === 'water') { rect(ctx, x - 4, y - 5, 8, 7, '#5ca8c9'); rect(ctx, x - 2, y - 8, 4, 3, '#a6dcea'); } else { rect(ctx, x - 5, y - 5, 10, 7, '#a87948'); rect(ctx, x - 5, y - 5, 10, 2, '#d3a66a'); } }
function enemyPoints(s, state) {
  const out = [], h = api.getHorde?.();
  if (h?.active) for (const z of h.zombies || []) out.push({ x: 1060 + z.x * 278, y: 166 + (z.lane || 0) * 27, hp: z.hp / z.maxHp, name: z.name, boss: false });
  (state.combat.enemies || []).slice(0, 6).forEach((e, i) => out.push({ x: 1175 + i * 26, y: 173 + (i % 2) * 21, hp: e.hp / e.maxHp, name: e.name, boss: e.boss }));
  return out;
}
function draw(s, api) {
  const ctx = s.ctx, state = api.getState(), h = api.getHorde?.();
  ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0); ctx.imageSmoothingEnabled = false; ctx.fillStyle = '#78ad4d'; ctx.fillRect(0, 0, s.width, s.height);
  ctx.save(); ctx.scale(s.zoom, s.zoom); ctx.translate(-s.offset, 0);
  rect(ctx, 0, 0, TOWN_WIDTH, TOWN_HEIGHT, C.grass);
  for (let y = 0; y < TOWN_HEIGHT; y += 8) for (let x = 0; x < TOWN_WIDTH; x += 8) { if ((x * 7 + y * 3) % 32 === 0) rect(ctx, x, y, 3, 2, C.grass2); }
  // 主路、支路和右端公路
  rect(ctx, 0, 160, TOWN_WIDTH, 37, C.road); rect(ctx, 0, 163, TOWN_WIDTH, 3, C.road2);
  for (let x = 0; x < TOWN_WIDTH; x += 22) rect(ctx, x, 178, 9, 2, '#b99255');
  for (const x of [120, 266, 395, 642, 740, 840, 942]) rect(ctx, x, 110, 17, 50, C.road);
  rect(ctx, 1010, 0, 80, TOWN_HEIGHT, '#9b8c66'); rect(ctx, 1010, 155, 334, 48, '#706f5f');
  for (let x = 1030; x < TOWN_WIDTH; x += 30) rect(ctx, x, 179, 15, 3, '#d6cc9e');
  // 树林边界与木栅栏
  for (let x = -8; x < TOWN_WIDTH; x += 19) { tree(ctx, x, 3 + (x % 3), x); tree(ctx, x, 237 + (x % 4), x); }
  for (let y = 24; y < 238; y += 18) tree(ctx, 0, y, y);
  for (let x = 20; x < 1005; x += 24) fence(ctx, x, 145, 3);
  // 农田 / 水井 / 拆解场
  crops(ctx, 78, 90, state.buildings.greenhouse, s.time);
  well(ctx, 240, 88, state.buildings.well);
  rect(ctx, 352, 90, 92, 56, '#77944c'); workshop(ctx, 360, 94, '#4d8951', state.buildings.scrapyard, s.time);
  for (let i = 0; i < 4; i++) { rect(ctx, 357 + i * 17, 127 + (i % 2) * 6, 13, 7, '#9a6d3e'); rect(ctx, 358 + i * 17, 126 + (i % 2) * 6, 11, 2, '#c38e55'); }
  // 居民小屋（4→24 逐渐点亮）
  const lit = Math.ceil(state.survivors / 2);
  for (let i = 0; i < 12; i++) { const x = 458 + (i % 6) * 24, y = 87 + Math.floor(i / 6) * 32; house(ctx, x, y, 1 + Math.floor(state.survivors / 6), i % 2); if (i >= lit) rect(ctx, x + 4, y + 16, 6, 6, '#7b8068'); }
  // 仓库、工坊、实验室、整备室、风车与方舟
  rect(ctx, 490, 43, 68, 38, '#b9a782'); rect(ctx, 486, 38, 76, 9, '#6f7e68'); rect(ctx, 515, 55, 20, 26, '#76543c'); rect(ctx, 497, 52, 12, 9, C.gold);
  workshop(ctx, 610, 83, C.red, state.buildings.partsFactory, s.time);
  workshop(ctx, 710, 84, C.roof, state.buildings.research, s.time, true);
  workshop(ctx, 810, 86, '#775942', state.buildings.tactical, s.time);
  rect(ctx, 813, 130, 46, 12, '#b89a64'); rect(ctx, 819, 133, 34, 2, '#e3c582');
  windmill(ctx, 1048, 62, s.time, state.buildings.wind);
  ark(ctx, 910, 66, state.buildings.ark);
  // 中央广场石像
  rect(ctx, 780, 107, 62, 34, '#b8aa84'); rect(ctx, 787, 112, 48, 24, '#d3c49c'); rect(ctx, 806, 94, 14, 23, '#8b9484'); rect(ctx, 803, 86, 20, 10, '#c7c6ad'); rect(ctx, 811, 80, 5, 9, C.gold);
  for (const site of Object.values(BUILDING_SITES)) { if (['water_tower', 'fusion_grid', 'orbital_beacon'].includes(site.id)) wonder(ctx, site, state.wonders?.[site.id] || 0, s.time); }
  // 未建施工牌
  for (const [id, site] of Object.entries(BUILDING_SITES)) {
    const lv = state.wonders?.[id] ?? state.buildings[id];
    if (!id.startsWith('water') && id !== 'fusion_grid' && id !== 'orbital_beacon' && id !== 'warehouse' && !lv) sign(ctx, site.x + site.w / 2 - 15, site.y + 18, s.time);
  }
  // 村民与车辆
  s.sim.villagers.forEach((v, i) => person(ctx, v.x, v.y, v.dir, v.animT, ['#e7b44f', '#559bbf', '#d9784d', '#7c9b5d', '#a382b3'][i % 5], v.state === 'work', v.carry));
  s.sim.vehicles.forEach((t, i) => { rect(ctx, t.x, t.y - 8, 28, 12, i ? '#9e7548' : '#668b72'); rect(ctx, t.x + (t.dir > 0 ? 18 : 2), t.y - 14, 9, 8, '#b7d6cf'); rect(ctx, t.x + 3, t.y - 7, 21, 5, '#d6b878'); rect(ctx, t.x + 4, t.y + 3, 6, 5, '#3f4742'); rect(ctx, t.x + 19, t.y + 3, 6, 5, '#3f4742'); });
  // 沙袋、探照灯、机炮、4 人小队
  for (let i = 0; i < 11; i++) { rect(ctx, 1110 + i * 13, 145, 15, 8, '#c5b181'); rect(ctx, 1111 + i * 13, 153, 15, 7, '#aa956c'); }
  rect(ctx, 1092, 98, 4, 46, '#5c6256'); rect(ctx, 1082, 92, 24, 9, '#777f68'); rect(ctx, 1086, 101, 16, 4, C.gold);
  if (state.buildings.wind) { ctx.fillStyle = 'rgba(255,238,166,.12)'; ctx.beginPath(); ctx.moveTo(1094, 101); ctx.lineTo(1335, 130); ctx.lineTo(1335, 228); ctx.fill(); }
  if (state.buildings.scrapyard >= 3 || state.buildings.partsFactory) { rect(ctx, 1168, 118, 7, 25, '#555f57'); rect(ctx, 1160, 115, 25, 7, '#6a7468'); rect(ctx, 1176, 111, 5, 14, '#434b46'); }
  (state.squad.members || []).slice(0, 4).forEach((m, i) => person(ctx, 1148 + i * 22, 150 + (i % 2) * 8, -1, s.time * 4 + i, ['#62865b', '#6a85a3', '#d8d0ae', '#c1854a'][i], false, null));
  // 敌人、血条、弹道
  const enemies = enemyPoints(s, state);
  for (const z of enemies) { rect(ctx, z.x - 5, z.y - 12, 10, 12, z.boss ? '#8d5c86' : '#6f8a55'); rect(ctx, z.x - 4, z.y - 17, 8, 7, '#a5b779'); rect(ctx, z.x - 3, z.y - 15, 2, 2, '#d95045'); rect(ctx, z.x + 1, z.y - 15, 2, 2, '#d95045'); rect(ctx, z.x - 8, z.y - 23, 16, 3, '#493d37'); rect(ctx, z.x - 8, z.y - 23, 16 * Math.max(0, z.hp), 3, C.red); if (z.boss) rect(ctx, z.x - 10, z.y - 28, 20, 3, C.gold); }
  if (enemies.length && s.frames % 20 < 10) { const z = enemies[0]; rect(ctx, 1155, 146, z.x - 1165, 1, '#ffe6a3'); s.effects.push({ type: 'hit', x: z.x, y: z.y - 10, life: .15 }); }
  // 空投箱
  rect(ctx, 1020, 177, 22, 15, '#9a7548'); rect(ctx, 1020, 177, 22, 4, C.gold); rect(ctx, 1029, 181, 4, 11, '#e6d29e');
  // 特效与粒子
  for (const e of s.effects) {
    if (e.type === 'spark') { e.x += e.vx * .016; e.y += e.vy * .016; e.vy += 120 * .016; rect(ctx, e.x, e.y, 3, 3, e.life > .4 ? '#fff1a6' : C.gold); }
    else if (e.type === 'hit') rect(ctx, e.x - 3, e.y, 7, 2, '#fff1bc');
    else if (e.type === 'text') { ctx.font = 'bold 12px monospace'; ctx.textAlign = 'center'; ctx.fillStyle = '#5d3b26'; ctx.fillText(e.text, e.x + 1, e.y - (1.4 - e.life) * 22 + 1); ctx.fillStyle = C.gold; ctx.fillText(e.text, e.x, e.y - (1.4 - e.life) * 22); }
    else if (e.type === 'fire') { for (let i = 0; i < 14; i++) { const fx = e.x + i * 17, fy = e.y + Math.sin(s.time * 8 + i) * 4; rect(ctx, fx, fy - 12 - (i % 3) * 4, 9, 16 + i % 4, '#e87532'); rect(ctx, fx + 2, fy - 8, 5, 10, '#ffd45e'); } }
    else if (e.type === 'flare') { rect(ctx, e.x, e.y - (4 - e.life) * 35, 4, 8, '#fff8c9'); ctx.fillStyle = 'rgba(255,246,193,.13)'; ctx.fillRect(1008, 0, 336, TOWN_HEIGHT); }
  }
  s.effects = s.effects.filter(e => (e.life -= .016) > 0);
  // 血月滤镜与空防红灯（CSS 天幕同步切换）
  if (h?.active) { ctx.fillStyle = 'rgba(121,20,30,.26)'; ctx.fillRect(0, 0, TOWN_WIDTH, TOWN_HEIGHT); for (let i = 0; i < 4; i++) if ((s.time * 2 + i) % 1 < .5) { rect(ctx, 1082 + i * 60, 8, 5, 5, '#ff524d'); } }
  ctx.restore();
  // 选中地标光圈
  if (s.selected && BUILDING_SITES[s.selected]) { const b = BUILDING_SITES[s.selected]; ctx.strokeStyle = '#ffe9a3'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.strokeRect((b.x - s.offset) * s.zoom + 2, b.y * s.zoom + 2, b.w * s.zoom - 4, b.h * s.zoom - 4); ctx.setLineDash([]); }
}
