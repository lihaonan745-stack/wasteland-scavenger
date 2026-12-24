// v5.0 Phase 2 · 16-bit 像素精雕活体小镇。
// 所有坐标均为逻辑像素（56×11 网格，24px/格）；每个矩形都落在设备整数像素上，零抗锯齿、零掉帧。
// 静态景物（草坡/道路/树/建筑/奇观/防线）缓存进离屏图层，动态精灵（作物/风车/烟/小人/货车/丧尸/特效）逐帧绘制。
// 白色贴纸外轮廓：把静态图层顶部剪影染成纯白后多向偏移，用 destination-over 只填充透明区域。
import { TOWN_WIDTH, TOWN_HEIGHT, tickTownSim, getTownSimDebug } from '../engine/town-sim.js';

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

/* ───────── 调色板 ───────── */
const INK = '#1e2d1b';    // 植被暗墨描边
const INKB = '#2a1f18';   // 建筑 / 角色暗墨描边
const SH = 'rgba(22,42,20,.26)'; // 地面柔和投影
const WHITE = '#fffdf4';  // 贴纸白
const GROUND = 44;        // 草坡顶边，其上为透明天幕
const ROAD_Y = 160, ROAD_H = 37;
const BRANCH = [120, 266, 395, 642, 740, 840, 942];
const GRASS = { base: '#7cb24e', light: '#88c159', dark: '#70a846', blade: '#5a963d', hi: '#a9da6c' };
const DIRT = { edge: '#9c7746', base: '#dcb871', light: '#ebd093', dark: '#c9a25e', stone: '#7d5c36' };
const ZK = { walker: '行尸', runner: '疾跑', armored: '重甲' };
const ZSHORT = { '行尸': '行尸', '疯咬丧尸': '疯咬', '疾跑丧尸': '疾跑', '腐烂胖尸': '胖尸', '巨力暴走尸': '尸王', '爬行丧尸': '爬行', '听声猎尸': '猎尸', '尖叫丧尸': '尖叫', '巨臂丧尸': '巨臂', '白骨瘦尸': '瘦尸', '毒雾丧尸': '毒雾', '利爪丧尸': '利爪', '脓包胖尸': '脓胖', '焦黑焚尸': '焚尸', '强酸丧尸': '强酸', '铁甲巨汉尸': '铁甲', '熔渣爬尸': '熔渣', '防暴盾尸': '盾尸', '防弹武装尸': '武装', '辐射猎杀尸': '猎杀', '夜行追猎尸': '夜行', '重装碾压尸': '碾压', '缝合巨尸': '缝合', '熔炉巨兽': '熔炉', '装甲尸王': '尸王' };
const shortName = n => (!n ? '' : ZSHORT[n] || (n.length > 3 ? n.slice(0, 2) : n));

/* ───────── 像素画笔：逻辑像素 → 设备整数像素 ───────── */
function makeP(ctx, z, off) {
  let last = '';
  return (x, y, w, h, c) => {
    const x0 = Math.round((x - off) * z), x1 = Math.round((x + w - off) * z);
    const y0 = Math.round(y * z), y1 = Math.round((y + h) * z);
    if (x1 <= x0 || y1 <= y0) return;
    if (c !== last) { ctx.fillStyle = c; last = c; }
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  };
}
const rr = (P, x, y, w, h, c) => { P(x, y + 1, w, h - 2, c); P(x + 1, y, w - 2, h, c); };            // 切角圆矩形
const box = (P, x, y, w, h, c, o = INKB) => { P(x, y, w, h, o); P(x + 1, y + 1, w - 2, h - 2, c); };  // 直角描边块
const ball = (P, x, y, w, h, c, o = INKB) => { rr(P, x, y, w, h, o); rr(P, x + 1, y + 1, w - 2, h - 2, c); }; // 圆角描边块
function rnd(i) { let t = (Math.imul(i | 0, 0x9E3779B1) + 0x7F4A7C15) >>> 0; t ^= t >>> 15; t = Math.imul(t, 0x85EBCA6B); t ^= t >>> 13; return (t >>> 0) / 4294967296; }
function onRoad(x, y) {
  if (y >= ROAD_Y - 3 && y <= ROAD_Y + ROAD_H + 3) return true;
  if (x >= 1006 && y >= 150 && y <= 208) return true;
  for (const b of BRANCH) if (x >= b - 2 && x <= b + 19 && y >= 104 && y <= ROAD_Y) return true;
  return false;
}
let chimneys = [];

/* ───────── 草木与地貌 ───────── */
function disc(P, cx, cy, r, c) { for (let dy = -r; dy <= r; dy++) { const w = Math.floor(Math.sqrt(r * r - dy * dy) + .5); P(cx - w, cy + dy, w * 2 + 1, 1, c); } }
function tree(P, x, y, v) {
  const big = v % 3 === 0, dark = v % 4 === 1;
  const r1 = big ? 13 : 11, r2 = big ? 10 : 8, cx = x + 14, cy = y + 15;
  const c1 = dark ? '#2b6a3c' : '#327a42', c2 = dark ? '#3e8349' : '#4ea652', hi = dark ? '#63a659' : '#94d567', hi2 = dark ? '#88c26a' : '#c8ee8e';
  P(cx - 9, y + 30, 19, 3, SH);
  box(P, cx - 3, y + 21, 7, 12, '#7b5336', INK);
  P(cx - 1, y + 23, 2, 9, '#5c3c26');
  disc(P, cx, cy + 3, r1 + 1, INK);
  disc(P, cx, cy + 3, r1, c1);
  disc(P, cx - 2, cy - 2, r2 + 1, INK);
  disc(P, cx - 2, cy - 2, r2, c2);
  disc(P, cx - 4, cy - 5, Math.max(3, r2 - 5), hi);
  P(cx - 7, cy - 8, 3, 2, hi2); P(cx + 2, cy - 5, 2, 2, hi2); P(cx - 3, cy - 1, 2, 2, hi);
  P(cx + 3, cy + 4, 5, 3, c1); P(cx - 8, cy + 3, 4, 2, c1);
}
function ell(P, cx, cy, rx, ry, c) { for (let dy = -ry; dy <= ry; dy++) { const w = Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy * dy) / (ry * ry)))); P(cx - w, cy + dy, w * 2 + 1, 1, c); } }
function bush(P, x, y, v) {
  const c = v % 2 ? '#4f9a4c' : '#5aa855', cx = x + 8, cy = y + 5;
  P(cx - 7, cy + 5, 15, 2, SH);
  ell(P, cx, cy, 9, 6, INK);
  ell(P, cx, cy, 8, 5, c);
  P(cx - 5, cy - 3, 5, 2, '#8dcd61'); P(cx - 3, cy - 4, 2, 2, '#b9e27c');
  if (v % 4 === 1) { P(cx + 2, cy - 1, 2, 2, '#ffd84d'); P(cx + 4, cy + 1, 2, 2, '#fff7e0'); }
}
function ground(P) {
  P(0, GROUND, TOWN_WIDTH, TOWN_HEIGHT - GROUND, GRASS.base);
  for (let x = -10; x < TOWN_WIDTH; x += 22) { const hh = 3 + Math.floor(rnd(x + 91) * 7); rr(P, x, GROUND - hh, 26, hh + 8, GRASS.base); }
  for (let i = 0; i < 110; i++) {
    const x = Math.floor(rnd(i * 3 + 1) * TOWN_WIDTH), y = GROUND + 8 + Math.floor(rnd(i * 3 + 2) * (TOWN_HEIGHT - GROUND - 14));
    const w = 16 + Math.floor(rnd(i * 3 + 3) * 28);
    if (onRoad(x, y) || onRoad(x + w, y) || onRoad(x, y + 5)) continue;
    rr(P, x, y, w, 5, i % 2 ? GRASS.light : GRASS.dark);
  }
  for (let i = 0; i < 340; i++) {
    const x = Math.floor(rnd(i * 5 + 11) * TOWN_WIDTH), y = GROUND + 9 + Math.floor(rnd(i * 5 + 12) * (TOWN_HEIGHT - GROUND - 16));
    if (onRoad(x, y) || onRoad(x + 6, y + 4)) continue;
    const k = i % 9;
    if (k === 0) { P(x, y, 2, 2, '#fff7e0'); P(x + 2, y + 1, 2, 2, '#fff7e0'); P(x + 1, y - 1, 2, 2, '#ffd84d'); }
    else if (k === 4) { P(x, y, 2, 2, '#f79ac2'); P(x + 1, y + 1, 2, 2, '#e86aa0'); P(x + 2, y, 2, 2, '#f79ac2'); }
    else { P(x, y + 2, 2, 3, GRASS.blade); P(x + 2, y + 1, 2, 4, '#69a844'); P(x + 4, y + 2, 2, 3, GRASS.blade); P(x + 1, y, 2, 2, GRASS.hi); }
  }
}
function roads(P) {
  for (const b of BRANCH) { P(b, 106, 17, 56, DIRT.edge); P(b + 2, 106, 13, 56, DIRT.base); for (let y = 110; y < 158; y += 11) P(b + 5, y, 7, 2, DIRT.light); }
  P(0, ROAD_Y, 1008, ROAD_H, DIRT.edge);
  P(0, ROAD_Y + 2, 1006, ROAD_H - 4, DIRT.base);
  P(0, ROAD_Y + 2, 1006, 2, DIRT.dark);
  for (let x = 6; x < 1000; x += 30) { P(x, ROAD_Y + 9, 16, 2, DIRT.light); P(x + 13, ROAD_Y + 21, 12, 2, '#d0ae6b'); P(x + 3, ROAD_Y + 29, 10, 2, DIRT.light); }
  for (let x = 3; x < 1000; x += 13) { P(x, ROAD_Y, 3, 2, DIRT.stone); P(x + 6, ROAD_Y + ROAD_H - 2, 3, 2, DIRT.stone); }
  for (let x = 22; x < 1000; x += 43) { P(x, ROAD_Y + 14, 2, 2, '#b08d58'); P(x + 9, ROAD_Y + 25, 3, 2, '#b08d58'); }
  for (const b of BRANCH) { P(b - 1, 106, 2, 54, DIRT.stone); P(b + 16, 106, 2, 54, DIRT.stone); }
  // 右端废土公路（防线）
  P(1004, 156, TOWN_WIDTH - 1004, 54, '#4a473d');
  P(1004, 158, TOWN_WIDTH - 1004, 50, '#6f6c60');
  for (let x = 1016; x < TOWN_WIDTH; x += 30) { P(x, 182, 15, 3, '#e6dcae'); P(x + 12, 164, 10, 2, '#5c5a50'); P(x + 4, 198, 12, 2, '#5c5a50'); }
  // 土路与柏油路的接缝：用参差碎石过渡，避免一条硬竖线
  for (let i = 0; i < 14; i++) { const w = 2 + ((i * 5) % 6); P(1002, 156 + i * 4, w, 4, DIRT.base); P(1002 + w, 156 + i * 4, 2, 4, DIRT.dark); P(1000 + (i % 3), 157 + i * 4, 2, 2, DIRT.stone); }
}
function fenceRow(P, x0, x1, y) {
  const skip = x => BRANCH.some(b => x + 6 > b - 2 && x + 6 < b + 19);
  for (let x = x0; x < x1; x += 12) {
    if (skip(x)) continue;
    P(x + 4, y + 3, 8, 3, INKB); P(x + 4, y + 8, 8, 3, INKB);
    P(x + 4, y + 4, 8, 1, '#e3cf9f'); P(x + 4, y + 9, 8, 1, '#d2ba88');
  }
  for (let x = x0; x < x1; x += 12) { if (skip(x)) continue; box(P, x, y, 4, 13, '#ead9ae', INKB); P(x + 1, y + 1, 2, 2, '#fbf1d4'); }
}

/* ───────── 建筑部件 ───────── */
function roof(P, x, y, w, h, c, c2, hi) {
  box(P, x, y, w, h, c, INKB);
  for (let j = 2; j < h - 2; j++) for (let i = (j % 4); i < w - 3; i += 6) P(x + 1 + i, y + j, 3, 1, c2);
  P(x + 1, y + 1, w - 2, 2, hi);
  P(x + 1, y + h - 3, w - 2, 2, c2);
}
function wall(P, x, y, w, h, c, c2) {
  box(P, x, y, w, h, c, INKB);
  for (let yy = y + 4; yy < y + h - 2; yy += 4) P(x + 2, yy, w - 4, 1, c2);
  P(x + 1, y + h - 3, w - 2, 2, c2);
}
function win(P, x, y, w, h) {
  box(P, x, y, w, h, '#8fd3ea', INKB);
  P(x + 1, y + 1, 2, h - 2, '#d9f4fc'); P(x + w - 3, y + 1, 1, h - 2, '#5fa8c6');
  if (h >= 7) P(x + 1, y + (h >> 1), w - 2, 1, INKB);
}
function door(P, x, y, w, h, c = '#8a5a3a') {
  box(P, x, y, w, h, c, INKB);
  P(x + 1, y + 1, w - 2, 1, '#b07c50'); P(x + w - 3, y + (h >> 1), 2, 2, '#f2c94a');
  P(x - 1, y + h - 1, w + 2, 2, '#cdb78d');
}
function chimney(P, x, y, h = 12) { box(P, x, y, 7, h, '#9a7860', INKB); P(x + 1, y + 1, 5, 2, '#b99a80'); P(x - 1, y - 2, 9, 3, '#7d604c', INKB); chimneys.push([x + 3, y - 3]); }
function stoneBase(P, x, y, w, h) { P(x + 2, y + h, w - 4, 3, SH); }

/* ───────── 8 座营地建筑 ───────── */
function farmStatic(P) {
  const x = 72, y = 88, w = 84, h = 54;
  P(x - 3, y + h, w + 6, 3, SH);
  box(P, x - 2, y - 2, w + 4, h + 4, '#8c6238', INKB);
  for (let r = 0; r < 5; r++) P(x, y + 2 + r * 10, w, 8, r % 2 ? '#a1764a' : '#96693f');
  for (let r = 0; r < 5; r++) for (let c = 0; c < 7; c++) P(x + 5 + c * 11, y + 9 + r * 10, 6, 1, '#7d5632');
  // 玻璃温室
  const gx = 158, gy = 92;
  stoneBase(P, gx, gy, 22, 50);
  box(P, gx, gy + 14, 22, 36, '#cfe9ee', INKB);
  for (let i = 2; i < 20; i += 6) P(gx + i, gy + 16, 1, 32, '#8fb9c4');
  P(gx + 1, gy + 30, 20, 1, '#8fb9c4');
  ball(P, gx - 1, gy + 4, 24, 13, '#a8dcea', INKB);
  P(gx + 1, gy + 6, 20, 2, '#dff6fb'); P(gx + 4, gy + 9, 5, 2, '#ffffff');
  for (let i = 4; i < 20; i += 6) P(gx + i, gy + 5, 1, 10, '#7fb3c2');
  win(P, gx + 3, gy + 20, 7, 9); win(P, gx + 12, gy + 20, 7, 9);
  door(P, gx + 7, gy + 36, 8, 14, '#6d8f7b');
}
function farmFence(P) {
  const x = 70, y = 142, w = 88;
  for (let i = 0; i <= 7; i++) { const px = x + i * 12; box(P, px, y - 2, 4, 12, '#ead9ae', INKB); P(px + 1, y - 1, 2, 2, '#fbf1d4'); }
  P(x + 4, y + 2, w - 2, 3, INKB); P(x + 4, y + 3, w - 2, 1, '#e3cf9f');
  P(x + 4, y + 7, w - 2, 2, INKB); P(x + 4, y + 7, w - 2, 1, '#d2ba88');
}
function wellStatic(P, lv) {
  const x = 236;
  stoneBase(P, x, 92, 66, 56);
  // 石砌圆井
  ball(P, x, 116, 40, 26, '#b9b5a3', INKB);
  for (let i = 2; i < 38; i += 7) P(x + i, 118, 1, 22, '#9b9786');
  P(x + 1, 130, 38, 1, '#9b9786');
  ball(P, x + 5, 120, 30, 14, '#4c9bc1', INKB);
  P(x + 7, 122, 12, 2, '#8fd3ea');
  // 木架 + 红瓦顶
  box(P, x + 3, 98, 4, 20, '#8a5f3c', INKB); box(P, x + 33, 98, 4, 20, '#8a5f3c', INKB);
  roof(P, x - 2, 90, 44, 10, '#cf5148', '#b03f38', '#e8776c');
  P(x + 18, 100, 2, 16, '#6b4a30');
  box(P, x + 15, 106, 8, 7, '#8a6a48', INKB); P(x + 16, 107, 6, 2, '#c9a56b');
  // 蓄水池
  ball(P, x + 44, 120, 26, 24, '#a9a593', INKB);
  ball(P, x + 47, 123, 20, 15, '#57bfe2', INKB);
  P(x + 49, 125, 8, 2, '#a8e4f5');
  if (lv > 1) { box(P, x + 48, 92, 5, 28, '#8a5f3c', INKB); box(P, x + 62, 92, 5, 28, '#8a5f3c', INKB); ball(P, x + 44, 74, 28, 20, '#7fb0b6', INKB); P(x + 46, 78, 24, 2, '#57bfe2'); box(P, x + 42, 70, 32, 6, '#d7e2d4', INKB); }
}
function scrapStatic(P, lv) {
  const x = 354;
  stoneBase(P, x, 94, 92, 56);
  box(P, x, 112, 54, 34, '#cdb98f', INKB);
  for (let yy = 116; yy < 144; yy += 4) P(x + 2, yy, 50, 1, '#b8a379');
  roof(P, x - 3, 96, 60, 18, '#4d8951', '#3d7343', '#6fb06f');
  win(P, x + 6, 120, 12, 11); door(P, x + 30, 124, 12, 22, '#6d4f38');
  box(P, x + 58, 100, 6, 14, '#8f7a66', INKB); chimneys.push([x + 61, 98]);
  // 锯台
  box(P, x + 60, 124, 32, 6, '#9a7a52', INKB);
  box(P, x + 63, 130, 4, 16, '#7b5c3c', INKB); box(P, x + 85, 130, 4, 16, '#7b5c3c', INKB);
  // 原木 / 废铁堆
  for (let i = 0; i < 4; i++) { ball(P, x + 2 + i * 12, 140 + (i % 2) * 5, 13, 8, '#9a6d3e', INKB); P(x + 4 + i * 12, 142 + (i % 2) * 5, 9, 2, '#c38e55'); P(x + 4 + i * 12, 145 + (i % 2) * 5, 3, 2, '#6d4a2a'); }
  if (lv > 2) { box(P, x + 62, 138, 12, 9, '#7d848a', INKB); P(x + 63, 139, 10, 2, '#aab1b6'); }
}
function factoryStatic(P, lv) {
  const x = 606;
  stoneBase(P, x, 82, 80, 74);
  wall(P, x, 112, 78, 42, '#d2bb90', '#bda679');
  wall(P, x + 8, 92, 62, 22, '#dcc79e', '#c4ad82');
  roof(P, x - 3, 80, 84, 14, '#cf5148', '#b03f38', '#e8776c');
  roof(P, x + 4, 100, 70, 9, '#4a87b8', '#3a6f9c', '#7db4dc');
  win(P, x + 12, 96, 10, 9); win(P, x + 28, 96, 10, 9); win(P, x + 44, 96, 10, 9);
  win(P, x + 6, 122, 12, 12); door(P, x + 30, 126, 16, 28, '#655343');
  win(P, x + 56, 122, 14, 12);
  chimney(P, x + 62, 66, 16);
  // 室外铁砧 / 淬火槽 / 货箱
  box(P, x + 2, 146, 14, 5, '#6b6f72', INKB); P(x + 4, 147, 10, 2, '#9aa0a4'); box(P, x + 6, 151, 6, 5, '#4f5356', INKB);
  ball(P, x + 20, 144, 14, 12, '#7d848a', INKB); P(x + 22, 146, 10, 4, '#57bfe2');
  box(P, x + 58, 144, 16, 12, '#a87948', INKB); P(x + 59, 145, 14, 2, '#d3a66a'); P(x + 65, 145, 2, 10, '#f2c94a');
  if (lv > 3) P(x - 2, 155, 82, 2, '#f8c94a');
}
function researchStatic(P, lv) {
  const x = 706;
  stoneBase(P, x, 84, 76, 70);
  wall(P, x, 112, 76, 40, '#d8d2bd', '#c0b9a2');
  roof(P, x - 3, 96, 82, 18, '#4a87b8', '#3a6f9c', '#7db4dc');
  // 观测圆顶
  ball(P, x + 10, 82, 30, 16, '#e9e6d6', INKB); P(x + 13, 85, 10, 3, '#ffffff'); P(x + 24, 84, 2, 12, '#8f8a7a');
  box(P, x + 46, 76, 5, 22, '#7c7467', INKB); box(P, x + 58, 80, 5, 18, '#7c7467', INKB);
  // 发光蓝屏
  box(P, x + 8, 122, 22, 16, '#1f4e68', INKB); P(x + 10, 124, 18, 12, '#3fb6e8'); P(x + 12, 126, 6, 2, '#b9f0ff'); P(x + 12, 130, 12, 1, '#b9f0ff'); P(x + 12, 133, 8, 1, '#b9f0ff');
  door(P, x + 36, 126, 14, 26, '#4f6f7c');
  win(P, x + 56, 122, 12, 12);
  if (lv > 2) { box(P, x + 4, 88, 10, 10, '#57bfe2', INKB); P(x + 5, 89, 8, 3, '#c6f1ff'); }
}
function tacticalStatic(P, lv) {
  const x = 806;
  stoneBase(P, x, 88, 76, 66);
  wall(P, x, 114, 74, 38, '#c9b48c', '#b09a72');
  roof(P, x - 3, 98, 80, 18, '#775942', '#5f4533', '#9c7b5f');
  win(P, x + 8, 122, 12, 12); door(P, x + 28, 126, 16, 26, '#5b4334');
  // 武器架
  box(P, x + 50, 120, 20, 20, '#8a6a48', INKB); P(x + 52, 122, 16, 2, '#b98f5f');
  for (let i = 0; i < 4; i++) { P(x + 53 + i * 4, 124, 2, 14, '#4b4f52'); P(x + 53 + i * 4, 124, 2, 3, '#9aa0a4'); }
  // 沙袋掩体
  for (let i = 0; i < 4; i++) { ball(P, x - 2 + i * 10, 144, 12, 9, '#c5b181', INKB); P(x + i * 10, 146, 8, 2, '#dccb9f'); }
  if (lv > 2) { ball(P, x + 44, 142, 12, 10, '#cf5148', INKB); P(x + 46, 145, 8, 4, '#fff3d1'); }
}
function barnStatic(P) {
  const x = 468, w = 88, top = 8;
  stoneBase(P, x, top, w, 84);
  wall(P, x + 2, 46, w - 4, 44, '#b8564a', '#9c443a');
  for (let xx = x + 6; xx < x + w - 6; xx += 8) P(xx, 48, 1, 40, '#8f3b32');
  // 复斜屋顶（抬高到树线之上，纳入白色贴纸剪影）
  ball(P, x - 3, top, w + 6, 42, '#cf5148', INKB);
  P(x + 1, top + 2, w - 2, 4, '#e8776c');
  for (let j = 8; j < 38; j += 5) for (let i = (j % 6); i < w - 4; i += 8) P(x + i, top + j, 4, 2, '#b03f38');
  P(x + 1, top + 38, w - 2, 3, '#8f3b32');
  box(P, x + w / 2 - 4, top - 2, 9, 8, '#f4ead2', INKB);
  win(P, x + w / 2 - 7, top + 12, 14, 12);
  // 大门
  box(P, x + 24, 58, 40, 32, '#8f3b32', INKB);
  P(x + 26, 60, 36, 2, '#b8564a'); P(x + 43, 60, 2, 28, '#f4ead2'); P(x + 26, 74, 36, 2, '#f4ead2');
  P(x + 24, 58, 3, 32, '#f4ead2'); P(x + 61, 58, 3, 32, '#f4ead2');
  P(x + 22, 89, 44, 3, '#cdb78d');
  win(P, x + 6, 62, 12, 12); win(P, x + 70, 62, 12, 12);
}
function houseStatic(P, x, y, v, lit) {
  const roofs = [['#4a87b8', '#3a6f9c', '#7db4dc'], ['#d97b3f', '#b8622f', '#f0a066'], ['#cf5148', '#b03f38', '#e8776c']];
  const r = roofs[v % 3];
  stoneBase(P, x, y, 24, 26);
  wall(P, x + 2, y + 11, 20, 15, '#e2cfa6', '#cbb68c');
  roof(P, x - 1, y + 2, 24, 11, r[0], r[1], r[2]);
  P(x + 10, y, 4, 3, INKB); P(x + 11, y + 1, 2, 2, r[0]);
  win(P, x + 4, y + 14, 7, 7); door(P, x + 14, y + 15, 7, 11, '#7a563a');
  if (!lit) { P(x + 5, y + 15, 5, 5, '#4a5560'); }
  if (v % 2 === 0) { box(P, x + 16, y - 4, 5, 8, '#9a7860', INKB); chimneys.push([x + 18, y - 5]); }
}
function arkStatic(P, lv) {
  const x = 908, w = 76, base = 156;
  stoneBase(P, x, 120, w, 36);
  box(P, x, base - 14, w, 14, '#bdb69c', INKB);
  box(P, x + 7, base - 26, w - 14, 13, '#cbc5ad', INKB);
  for (let i = 4; i < w - 4; i += 8) P(x + i, base - 12, 1, 10, '#a49d84');
  // 船体
  const hh = 64, hy = base - 26 - hh;
  ball(P, x + 10, hy, w - 20, hh + 4, '#ddd7c0', INKB);
  for (let y = hy + 8; y < hy + hh; y += 7) P(x + 13, y, w - 26, 1, '#c2bba4');
  P(x + 12, hy + hh - 6, w - 24, 4, '#b5ae96');
  // 舷窗
  for (let i = 0; i < 3; i++) win(P, x + 20 + i * 14, hy + 20, 9, 9);
  // 桅杆 + 金帆（阶梯三角，抬高到树线之上）
  box(P, x + w / 2 - 2, 8, 5, hy - 8, '#8a6e4b', INKB);
  const sh = 14 + Math.min(4, lv) * 3;
  for (let i = 0; i < sh; i++) { const ww = 8 + i * 3; P(x + w / 2 - (ww >> 1) - 1, 11 + i * 2, ww + 2, 3, INKB); }
  for (let i = 0; i < sh; i++) { const ww = 8 + i * 3; P(x + w / 2 - (ww >> 1), 12 + i * 2, ww, 2, i % 2 ? '#f8c94a' : '#e6ae38'); }
  box(P, x + w / 2 - 3, 4, 7, 6, '#f8c94a', INKB);
  if (lv > 0) { ball(P, x + w / 2 - 7, hy + 40, 15, 15, '#9ee6df', INKB); P(x + w / 2 - 4, hy + 43, 9, 9, '#ecffd8'); }
  if (lv > 2) P(x + 2, base - 28, w - 4, 3, '#f8c94a');
}
function plazaStatic(P) {
  const x = 612, y = 48, w = 178, h = 28;
  P(x + 2, y + h, w - 4, 3, SH);
  box(P, x, y, w, h, '#e6dfca', INKB);
  for (let j = 0; j < 4; j++) { const by = y + 2 + j * 6; P(x + 2, by + 5, w - 4, 1, '#cbc2a8'); for (let i = 0; i < 16; i++) { const bx = x + 3 + i * 11 + (j % 2 ? 5 : 0); if (bx < x + w - 3) P(bx, by, 1, 5, '#cbc2a8'); } }
  for (const [fx, fy] of [[x + 6, y + 3], [x + w - 24, y + 3], [x + 6, y + h - 12], [x + w - 24, y + h - 12]]) { box(P, fx, fy, 18, 9, '#8c6238', INKB); for (let i = 0; i < 4; i++) { P(fx + 2 + i * 4, fy + 3, 2, 4, '#5fa646'); P(fx + 2 + i * 4, fy + 1, 2, 2, i % 2 ? '#f79ac2' : '#ffd84d'); } }
  // 石像纪念碑（举金色火炬）
  const mx = x + w / 2 - 10;
  box(P, mx - 8, y + 6, 36, 20, '#b9b199', INKB);
  box(P, mx - 3, y - 4, 26, 12, '#c9c1a9', INKB);
  for (let i = 0; i < 4; i++) P(mx - 5 + i * 8, y + 9, 1, 14, '#a39b83');
  box(P, mx + 2, y - 22, 16, 20, '#d8d1ba', INKB);
  P(mx + 4, y - 20, 4, 16, '#ece6d2');
  ball(P, mx + 3, y - 32, 14, 12, '#e6e0cb', INKB);
  P(mx + 6, y - 29, 2, 2, INKB); P(mx + 11, y - 29, 2, 2, INKB);
  box(P, mx + 16, y - 32, 4, 20, '#8a6e4b', INKB);
  ball(P, mx + 13, y - 40, 10, 10, '#f8c94a', INKB); P(mx + 15, y - 38, 6, 5, '#fff3b0');
}
function pondStatic(P) {
  const cx = 33, cy = 118;
  P(cx - 20, cy + 16, 42, 3, SH);
  ell(P, cx, cy, 25, 18, INKB);
  ell(P, cx, cy, 24, 17, '#8fa9a0');
  ell(P, cx, cy, 20, 13, INKB);
  ell(P, cx, cy, 19, 12, '#57bfe2');
  P(cx - 12, cy - 7, 12, 2, '#a8e4f5'); P(cx + 2, cy + 1, 11, 2, '#a8e4f5'); P(cx - 8, cy + 7, 9, 2, '#a8e4f5');
  P(cx + 8, cy - 6, 7, 5, '#5fa646', INK); P(cx + 10, cy - 5, 2, 2, '#f79ac2');
  P(cx - 6, cy - 1, 5, 4, '#6aa844', INK);
}
function propsStatic(P) {
  ball(P, 308, 104, 14, 12, '#e8c66a', INKB); P(310, 106, 10, 2, '#f6dc94'); P(313, 108, 2, 6, '#c9a544');
  ball(P, 322, 110, 12, 10, '#e0b85a', INKB); P(324, 112, 8, 2, '#f0d488');
  box(P, 318, 138, 10, 14, '#9a6d3e', INKB); P(319, 141, 8, 1, '#5c3c26'); P(319, 147, 8, 1, '#5c3c26'); P(320, 139, 6, 2, '#c38e55');
  box(P, 330, 142, 10, 11, '#a87948', INKB); P(331, 145, 8, 1, '#5c3c26'); P(332, 143, 6, 2, '#d3a66a');
  box(P, 690, 138, 12, 12, '#a87948', INKB); P(691, 139, 10, 2, '#d3a66a'); P(695, 139, 2, 10, '#f2c94a');
  box(P, 786, 140, 11, 11, '#7d848a', INKB); P(787, 141, 9, 2, '#aab1b6');
}
function windmillStatic(P) {
  stoneBase(P, 1048, 36, 30, 68);
  box(P, 1053, 44, 21, 54, '#e2d8ba', INKB);
  for (let y = 50; y < 96; y += 6) P(1055, y, 17, 1, '#c9bd9c');
  box(P, 1049, 94, 29, 9, '#a3916f', INKB); P(1051, 96, 25, 2, '#c0ae8a');
  door(P, 1059, 80, 9, 15, '#7a563a');
  win(P, 1059, 58, 9, 9);
  ball(P, 1050, 34, 27, 13, '#cf5148', INKB); P(1053, 37, 21, 2, '#e8776c');
}

/* ───────── 3 座奇观（随阶数长高发光） ───────── */
function waterTower(P, lv) {
  const x = 190, base = 86, h = Math.min(72, 52 + lv * 12), top = base - h;
  P(x + 4, base, 34, 3, SH);
  for (const lx of [x + 8, x + 30]) { box(P, lx, top + 34, 5, h - 34, '#7b5c3c', INKB); }
  for (let y = top + 40; y < base - 4; y += 12) { P(x + 13, y, 17, 2, '#6b4a30'); P(x + 13, y + 1, 17, 1, '#9a7450'); }
  box(P, x + 6, top + 30, 31, 5, '#8a6a48', INKB);
  ball(P, x + 3, top + 6, 37, 26, '#7fb0b6', INKB);
  for (let y = top + 12; y < top + 28; y += 5) P(x + 5, y, 33, 1, '#5f9299');
  P(x + 6, top + 9, 31, 3, '#a9d5d8');
  P(x + 8, top + 16, 8, 3, '#57bfe2'); P(x + 20, top + 20, 9, 3, '#57bfe2');
  ball(P, x + 6, top - 3, 31, 12, '#d7e2d4', INKB); P(x + 9, top, 25, 2, '#f4fbf2');
  box(P, x + 19, top - 6, 5, 6, '#f8c94a', INKB);
  if (lv > 1) { P(x + 16, top + 34, 2, h - 36, '#57bfe2'); P(x + 25, top + 34, 2, h - 36, '#57bfe2'); }
  if (lv > 2) { ball(P, x + 12, top + 12, 18, 12, '#9ee6df', INKB); P(x + 15, top + 15, 12, 5, '#ecffd8'); }
}
function fusionGrid(P, lv, t) {
  const x = 558, base = 86, h = Math.min(58, 40 + lv * 8), top = base - h;
  P(x + 3, base, 42, 3, SH);
  box(P, x, base - 12, 44, 12, '#6e7777', INKB);
  for (let i = 3; i < 42; i += 7) P(x + i, base - 10, 1, 8, '#565e5e');
  ball(P, x + 5, top, 34, h - 10, '#8b9494', INKB);
  ball(P, x + 11, top + 5, 22, h - 20, '#9ee6df', INKB);
  const p = (t * 2) % 1;
  P(x + 15, top + 9, 14, Math.max(2, (h - 28) * p), '#ecffd8');
  P(x + 14, top + 8, 16, 2, '#ffffff');
  for (let y = top + 6; y < top + h - 14; y += 6) P(x + 12, y, 20, 1, '#57bfe2');
  box(P, x + 4, top - 6, 36, 8, '#f8c94a', INKB); P(x + 6, top - 4, 32, 2, '#ffe58a');
  if (lv > 2) { box(P, x + 2, top + 4, 4, h - 16, '#f8c94a', INKB); box(P, x + 38, top + 4, 4, h - 16, '#f8c94a', INKB); }
}
function beacon(P, lv) {
  const x = 1004, base = 90, h = Math.min(78, 56 + lv * 12), top = base - h;
  P(x + 4, base, 34, 3, SH);
  box(P, x + 4, base - 10, 32, 10, '#b3ab93', INKB);
  const bw = 20, bx = x + 10;
  box(P, bx, top + 16, bw, h - 26, '#f1ecda', INKB);
  for (let y = top + 24; y < base - 14; y += 14) P(bx + 1, y, bw - 2, 7, '#cf5148');
  P(bx + 1, top + 17, 3, h - 28, '#ffffff');
  win(P, bx + 6, top + 34, 8, 9);
  box(P, bx - 3, top + 10, bw + 6, 7, '#8b8b80', INKB);
  ball(P, bx, top, bw, 12, '#fff3b0', INKB); P(bx + 3, top + 3, 6, 5, '#ffffff');
  box(P, bx + 2, top - 5, bw - 4, 7, '#cf5148', INKB);
  box(P, bx + (bw >> 1) - 1, top - 10, 3, 6, '#f8c94a', INKB);
  if (lv > 2) { box(P, bx + 2, top + 52, bw - 4, 5, '#9ee6df', INKB); P(bx + 4, top + 53, bw - 8, 2, '#ecffd8'); }
}
function sign(P, x, y) {
  P(x + 10, y + 22, 4, 12, SH);
  box(P, x + 12, y + 14, 4, 18, '#795134', INKB);
  box(P, x, y, 28, 17, '#c79358', INKB);
  P(x + 2, y + 2, 24, 2, '#e6bd80');
  P(x + 5, y + 6, 18, 2, '#6b4830'); P(x + 9, y + 10, 10, 2, '#6b4830');
  P(x + 3, y + 3, 4, 3, '#f8c94a');
}

/* ───────── 右侧防线静态件 ───────── */
function defenseStatic(P, lv) {
  // 探照灯塔
  box(P, 1088, 72, 5, 46, '#5c6256', INKB);
  box(P, 1084, 116, 13, 6, '#4b4f52', INKB);
  ball(P, 1080, 64, 21, 11, '#777f68', INKB); P(1083, 66, 15, 5, '#ffe6a3');
  // 自动机炮（技师炮台）
  box(P, 1198, 100, 24, 9, '#555f57', INKB);
  box(P, 1202, 88, 16, 13, '#6a7468', INKB); P(1204, 90, 12, 2, '#8d9499');
  box(P, 1214, 84, 16, 5, '#434b46', INKB); P(1215, 85, 14, 2, '#9aa0a4');
  box(P, 1206, 80, 6, 8, '#f2c94a', INKB);
  // 弹药箱
  box(P, 1236, 94, 15, 11, '#a87948', INKB); P(1237, 95, 13, 2, '#d3a66a'); P(1242, 95, 2, 9, '#f2c94a');
  if (lv > 2) { box(P, 1262, 86, 16, 16, '#4c6b7a', INKB); P(1264, 88, 12, 4, '#9ee6df'); }
}
function sandbags(P) {
  for (let x = 1104; x < 1300; x += 16) { P(x, 100, 2, 14, '#4b4f52'); P(x - 3, 103, 8, 1, '#8d9499'); P(x - 3, 108, 8, 1, '#8d9499'); P(x + 2, 102, 4, 1, '#8d9499'); }
  for (let i = 0; i < 14; i++) { const x = 1098 + i * 14, y = 112 + (i % 2) * 2; ball(P, x, y, 15, 10, '#c5b181', INKB); P(x + 2, y + 2, 11, 2, '#dccb9f'); }
  for (let i = 0; i < 13; i++) { const x = 1105 + i * 14; ball(P, x, 122, 15, 9, '#b39c72', INKB); P(x + 2, 124, 11, 2, '#c9b78c'); }
}

/* ───────── 静态图层 ───────── */
// 天际线地标占位：这些 x 段的树冠整体下压，让谷仓/水塔/方舟/灯塔/风车/石像探出树线，纳入白色贴纸剪影
const CLEAR = [[184, 238], [460, 564], [676, 738], [900, 992], [998, 1094]];
const clearOf = x => CLEAR.some(([a, b]) => x + 14 > a && x + 14 < b) ? 14 : 0;
function paintStatic(P, st) {
  chimneys = [];
  ground(P);
  roads(P);
  fenceRow(P, 20, 1004, 146);
  // 树林天际线：后层深色 + 前层亮色，树冠高低错落
  for (let i = 0, x = -16; x < TOWN_WIDTH + 10; i++, x += 24) tree(P, x, 4 + Math.floor(rnd(i * 7 + 3) * 7) + clearOf(x), i * 3);
  for (let i = 0, x = -10; x < TOWN_WIDTH + 10; i++, x += 26) tree(P, x, 16 + Math.floor(rnd(i * 11 + 5) * 8) + clearOf(x), i);
  for (let i = 0, x = 6; x < TOWN_WIDTH; i++, x += 27) bush(P, x, 38 + Math.floor(rnd(i * 5 + 9) * 5) + clearOf(x), i);
  for (let i = 0, x = -6; x < TOWN_WIDTH; i++, x += 23) bush(P, x, 206 + Math.floor(rnd(i * 13 + 7) * 8), i);
  plazaStatic(P);
  pondStatic(P);
  propsStatic(P);
  farmStatic(P);
  wellStatic(P, st.b.well);
  scrapStatic(P, st.b.scrapyard);
  for (let i = 0; i < 12; i++) houseStatic(P, 456 + (i % 6) * 25, 94 + Math.floor(i / 6) * 26, i, i < st.lit);
  barnStatic(P);
  factoryStatic(P, st.b.partsFactory);
  researchStatic(P, st.b.research);
  tacticalStatic(P, st.b.tactical);
  arkStatic(P, st.b.ark);
  waterTower(P, st.w.water_tower || 0);
  fusionGrid(P, st.w.fusion_grid || 0, 0);
  beacon(P, st.w.orbital_beacon || 0);
  windmillStatic(P);
  defenseStatic(P, st.b.scrapyard);
  for (const [id, site] of Object.entries(BUILDING_SITES)) {
    const lv = st.w[id] ?? st.b[id];
    if (!lv && !['warehouse', 'water_tower', 'fusion_grid', 'orbital_beacon'].includes(id)) sign(P, site.x + site.w / 2 - 14, site.y + 22);
  }
}
function staticKey(s, st) {
  const b = st.buildings || {}, w = st.wonders || {};
  return [s.canvas.width, s.canvas.height, b.greenhouse, b.well, b.scrapyard, b.wind, b.partsFactory, b.research, b.tactical, b.ark, w.water_tower, w.fusion_grid, w.orbital_beacon, Math.ceil((st.survivors || 0) / 2)].join('|');
}
function buildStatic(s, st) {
  const z = s.zoom * s.dpr, W = Math.ceil(TOWN_WIDTH * z) + 2, H = Math.max(1, s.canvas.height);
  const c = s.staticLayer && s.staticLayer.width === W && s.staticLayer.height === H ? s.staticLayer : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const cx = c.getContext('2d'); cx.setTransform(1, 0, 0, 1, 0, 0); cx.imageSmoothingEnabled = false; cx.clearRect(0, 0, W, H);
  paintStatic(makeP(cx, z, 0), { b: st.buildings || {}, w: st.wonders || {}, lit: Math.ceil((st.survivors || 0) / 2) });
  s.staticLayer = c; s.chimneys = chimneys.slice();
  const bh = Math.min(H, Math.ceil((GROUND + 30) * z));
  const sc = s.silStatic && s.silStatic.width === W && s.silStatic.height === bh ? s.silStatic : Object.assign(document.createElement('canvas'), { width: W, height: bh });
  const sx = sc.getContext('2d'); sx.setTransform(1, 0, 0, 1, 0, 0); sx.clearRect(0, 0, W, bh); sx.drawImage(c, 0, 0, W, bh, 0, 0, W, bh);
  sx.globalCompositeOperation = 'source-in'; sx.fillStyle = WHITE; sx.fillRect(0, 0, W, bh); sx.globalCompositeOperation = 'source-over';
  s.silStatic = sc;
  if (!s.sil || s.sil.w !== W || s.sil.h !== bh) { const k = document.createElement('canvas'); k.width = W; k.height = bh; s.sil = { canvas: k, ctx: k.getContext('2d'), w: W, h: bh }; }
}

/* ───────── 动态精灵 ───────── */
function plant(P, x, y, kind, stage) {
  if (kind === 0) { // 金黄麦穗
    if (stage === 0) { box(P, x + 2, y + 4, 7, 6, '#7cc45a', INK); P(x + 3, y + 5, 2, 3, '#b9e27c'); P(x + 6, y + 5, 2, 3, '#8fce5c'); }
    else if (stage === 1) { box(P, x + 1, y + 2, 9, 8, '#8fce5c', INK); P(x + 2, y + 3, 3, 3, '#b9e27c'); P(x + 6, y + 5, 2, 3, '#7cc45a'); P(x + 2, y + 7, 7, 2, '#6fb24e'); }
    else if (stage === 2) { box(P, x + 1, y + 1, 9, 9, '#c3d95a', INK); P(x + 2, y + 2, 3, 3, '#e9e06a'); P(x + 6, y + 4, 2, 4, '#a8c74e'); P(x + 2, y + 7, 7, 2, '#96b848'); }
    else { box(P, x, y, 11, 10, '#e8b93f', INK); P(x + 1, y + 1, 3, 4, '#ffe071'); P(x + 5, y + 1, 3, 4, '#ffd24d'); P(x + 9, y + 2, 1, 3, '#ffe071'); P(x + 1, y + 6, 9, 3, '#c99432'); P(x + 4, y + 1, 2, 2, '#fff3b0'); }
  } else if (kind === 1) { // 圆润向日葵
    if (stage === 0) { box(P, x + 2, y + 4, 7, 6, '#6aa844', INK); P(x + 3, y + 3, 2, 2, '#8fce5c'); P(x + 6, y + 3, 2, 2, '#8fce5c'); }
    else if (stage === 1) { box(P, x + 3, y + 2, 5, 8, '#6aa844', INK); box(P, x, y + 5, 4, 4, '#8fce5c', INK); box(P, x + 7, y + 4, 4, 4, '#8fce5c', INK); P(x + 4, y + 3, 2, 2, '#b9e27c'); }
    else if (stage === 2) { box(P, x + 3, y + 3, 5, 7, '#6aa844', INK); box(P, x, y + 6, 4, 4, '#8fce5c', INK); box(P, x + 7, y + 5, 4, 4, '#8fce5c', INK); ball(P, x + 1, y, 9, 8, '#f2c94a', INK); P(x + 3, y + 2, 5, 4, '#8a5a2a'); }
    else { box(P, x + 4, y + 6, 3, 4, '#6aa844', INK); box(P, x, y + 7, 4, 4, '#8fce5c', INK); box(P, x + 7, y + 7, 4, 4, '#8fce5c', INK); ball(P, x, y - 1, 11, 11, '#f8c94a', INK); P(x + 1, y, 9, 2, '#ffe071'); ball(P, x + 3, y + 2, 5, 5, '#8a5a2a', INK); P(x + 4, y + 3, 2, 2, '#b9813f'); }
  } else if (kind === 2) { // 露头胡萝卜
    if (stage === 0) { box(P, x + 2, y + 4, 7, 6, '#6aa844', INK); P(x + 3, y + 3, 2, 3, '#8fce5c'); P(x + 6, y + 4, 2, 2, '#8fce5c'); }
    else if (stage === 1) { box(P, x + 2, y + 2, 7, 8, '#6aa844', INK); box(P, x, y + 4, 4, 4, '#8fce5c', INK); box(P, x + 7, y + 4, 4, 4, '#8fce5c', INK); P(x + 4, y + 3, 2, 3, '#b9e27c'); }
    else if (stage === 2) { box(P, x + 2, y + 1, 7, 8, '#6aa844', INK); box(P, x, y + 3, 4, 4, '#8fce5c', INK); box(P, x + 7, y + 3, 4, 4, '#8fce5c', INK); box(P, x + 3, y + 8, 5, 3, '#e8843e', INK); }
    else { box(P, x + 2, y, 7, 6, '#6aa844', INK); box(P, x, y + 2, 4, 4, '#8fce5c', INK); box(P, x + 7, y + 2, 4, 4, '#8fce5c', INK); P(x + 4, y + 1, 2, 3, '#b9e27c'); ball(P, x + 2, y + 5, 7, 5, '#e8843e', INK); P(x + 3, y + 6, 5, 2, '#f6a55c'); }
  } else { // 圆鼓鼓大南瓜
    if (stage === 0) { box(P, x + 2, y + 4, 7, 6, '#6aa844', INK); P(x + 3, y + 3, 2, 2, '#8fce5c'); P(x + 6, y + 5, 2, 2, '#8fce5c'); }
    else if (stage === 1) { box(P, x + 2, y + 3, 7, 7, '#6aa844', INK); P(x + 3, y + 2, 2, 2, '#8fce5c'); P(x + 6, y + 4, 2, 2, '#b9e27c'); }
    else if (stage === 2) { ball(P, x + 1, y + 2, 9, 8, '#8fae4c', INK); P(x + 2, y + 3, 4, 2, '#b9d86a'); P(x + 5, y + 1, 2, 2, '#6aa844'); }
    else { ball(P, x, y + 1, 11, 9, '#e8843e', INK); P(x + 1, y + 2, 9, 2, '#f6a55c'); P(x + 4, y + 3, 1, 6, '#c96a2a'); P(x + 7, y + 3, 1, 6, '#c96a2a'); P(x + 5, y, 2, 2, '#6aa844'); }
  }
}
function crops(P, t) {
  for (let r = 0; r < 5; r++) for (let c = 0; c < 7; c++) {
    const stage = (r * 2 + c + Math.floor(t * .5)) % 4;
    plant(P, 75 + c * 11, 91 + r * 10, r % 4, stage);
  }
  farmFence(P);
}
function blades(P, t, white) {
  const cx = 1063, cy = 34, a0 = t * .9;
  for (let i = 0; i < 4; i++) {
    const a = a0 + i * Math.PI / 2;
    for (let k = 1; k <= 5; k++) {
      const r = k * 5, x = Math.round(cx + Math.cos(a) * r) - 2, y = Math.round(cy + Math.sin(a) * r) - 2;
      if (white) P(x - 1, y - 1, 6, 6, WHITE);
      else { P(x - 1, y - 1, 6, 6, INKB); P(x, y, 4, 4, k === 5 ? '#d8cba6' : '#f8f1da'); }
    }
  }
  if (!white) { P(cx - 3, cy - 3, 7, 7, INKB); P(cx - 2, cy - 2, 5, 5, '#c9a56b'); P(cx - 1, cy - 1, 2, 2, '#f8c94a'); }
}
function smoke(P, list, t) {
  list.forEach(([x, y], i) => {
    for (let k = 0; k < 3; k++) {
      const p = ((t * .5 + i * .37 + k * .33) % 1), sx = x + Math.sin(p * 5 + i) * 4, sy = y - p * 22;
      const a = Math.max(0, .8 - p * .8);
      P(Math.round(sx) - 2, Math.round(sy) - 2, 5, 4, `rgba(248,246,238,${a.toFixed(2)})`);
      P(Math.round(sx) - 1, Math.round(sy) - 3, 3, 2, `rgba(255,255,255,${a.toFixed(2)})`);
    }
  });
}
function carry(P, kind, cx, y) {
  const x = Math.round(cx) - 5;
  if (kind === 'wheat') { box(P, x, y - 8, 11, 8, '#e0a93c', INKB); P(x + 1, y - 7, 9, 2, '#ffe071'); P(x + 2, y - 4, 7, 2, '#c58a2b'); P(x + 4, y - 8, 2, 2, '#fff3b0'); }
  else if (kind === 'water') { box(P, x + 1, y - 8, 9, 8, '#5ca8c9', INKB); P(x + 2, y - 7, 7, 2, '#a6dcea'); P(x + 3, y - 11, 5, 3, '#8b8b80', INKB); P(x + 4, y - 10, 3, 1, '#c9c9c0'); }
  else if (kind === 'scrap') { box(P, x, y - 8, 11, 8, '#8c8f8a', INKB); P(x + 1, y - 7, 4, 2, '#b9bcb6'); P(x + 6, y - 6, 3, 3, '#6d706b'); P(x + 2, y - 4, 6, 2, '#5d605b'); }
  else if (kind === 'parts') { box(P, x, y - 8, 11, 8, '#4c6b7a', INKB); P(x + 2, y - 6, 7, 4, '#9ee6df'); P(x + 3, y - 5, 3, 2, '#ecffd8'); }
  else { box(P, x, y - 9, 11, 9, '#a87948', INKB); P(x + 1, y - 8, 9, 2, '#d3a66a'); P(x + 4, y - 6, 3, 5, '#f2c94a'); }
}
function person(P, cx, by, o) {
  const x = Math.round(cx) - 6, y = Math.round(by) - 16, d = o.dir < 0 ? -1 : 1;
  const step = o.frame ? 1 : 0;
  P(x + 1, by - 1, 10, 2, SH);
  // 腿
  box(P, x + 2, y + 12 - step, 3, 4 + step, o.pants, INKB);
  box(P, x + 7, y + 12 + step - (o.frame ? 1 : 0), 3, 4 - step + (o.frame ? 1 : 0), o.pants, INKB);
  P(x + 2, y + 15 - step, 3, 1, '#3a2e26'); P(x + 7, y + 15, 3, 1, '#3a2e26');
  // 身体
  box(P, x + 1, y + 8, 10, 6, o.top, INKB);
  P(x + 2, y + 9, 8, 2, o.top2);
  if (o.badge) P(x + 5, y + 10, 3, 3, o.badge);
  // 手臂
  if (o.carry) { box(P, x - 1, y + 3, 3, 8, o.top2, INKB); box(P, x + 10, y + 3, 3, 8, o.top2, INKB); P(x, y + 3, 1, 2, o.skin); P(x + 11, y + 3, 1, 2, o.skin); }
  else if (o.work) { const a = o.frame ? 0 : 3, ax = d > 0 ? 9 : -1; box(P, x + ax, y + 8 - a, 3, 6, o.top2, INKB); P(x + ax + 1, y + 7 - a, 1, 2, o.skin); if (o.tool) { box(P, x + ax + (d > 0 ? 2 : -2), y + 2 - a, 3, 9, '#8a6a48', INKB); box(P, x + ax + (d > 0 ? 0 : -3), y - a, 7, 3, '#9da5a0', INKB); } }
  else { box(P, x - 1, y + 9 - step, 3, 5, o.top2, INKB); box(P, x + 10, y + 9 + step, 3, 5, o.top2, INKB); P(x, y + 13 - step, 1, 1, o.skin); P(x + 11, y + 13 + step, 1, 1, o.skin); }
  // 头
  ball(P, x + 1, y, 10, 9, o.skin, INKB);
  P(x + 2, y + 1, 8, 3, o.hair); P(x + 2, y + 3, 2, 2, o.hair); P(x + 8, y + 3, 2, 2, o.hair);
  const ex = d > 0 ? 0 : -1;
  P(x + 3 + ex, y + 5, 2, 2, '#2a1f18'); P(x + 7 + ex, y + 5, 2, 2, '#2a1f18');
  P(x + 3 + ex, y + 5, 1, 1, '#ffffff'); P(x + 7 + ex, y + 5, 1, 1, '#ffffff');
  P(x + 4 + ex, y + 7, 4, 1, '#d99a7a');
  if (o.hat) { P(x, y, 12, 2, INKB); P(x + 1, y - 1, 10, 3, o.hat); P(x + 2, y - 3, 8, 3, o.hat); P(x + 2, y - 3, 8, 1, o.hat2 || o.hat); P(x + 1, y + 1, 10, 1, o.hat2 || o.hat); }
  if (o.carry) carry(P, o.carry, cx, y - 1);
  if (o.gear === 'shield') { ball(P, x + (d > 0 ? 9 : -3), y + 6, 6, 9, '#8a94a0', INKB); P(x + (d > 0 ? 10 : -2), y + 8, 4, 5, '#c9d2da'); }
  if (o.gear === 'rifle') { box(P, x + (d > 0 ? 8 : -4), y + 8, 8, 3, '#4b4f52', INKB); P(x + (d > 0 ? 14 : -5), y + 8, 2, 2, '#9aa0a4'); }
  if (o.gear === 'medic') { box(P, x + (d > 0 ? 9 : -3), y + 8, 5, 6, '#f4f1e6', INKB); P(x + (d > 0 ? 11 : -1), y + 9, 1, 4, '#d43b36'); P(x + (d > 0 ? 10 : -2), y + 10, 3, 2, '#d43b36'); }
  if (o.gear === 'wrench') { box(P, x + (d > 0 ? 10 : -4), y + 4, 3, 8, '#9aa0a4', INKB); P(x + (d > 0 ? 9 : -5), y + 3, 5, 3, '#c9d2da', INKB); }
}
const OUTFIT = {
  farmer: { skin: '#f0c79c', hair: '#6b4a2a', hat: '#e8c66a', hat2: '#c9a544', top: '#5c8f4a', top2: '#4b7a3c', pants: '#4f5f7a' },
  water: { skin: '#f0c79c', hair: '#2f2a26', hat: '#f2c94a', hat2: '#d19c2c', top: '#4a87b8', top2: '#3a6f9c', pants: '#44506b' },
  scavenger: { skin: '#e6b88c', hair: '#8a4b2a', top: '#cf5148', top2: '#a83e38', pants: '#5a4a3a', badge: '#fff3d1' },
  technician: { skin: '#f0c79c', hair: '#3a2f2a', top: '#4a6fa5', top2: '#3a5a8a', pants: '#3f4a5a', badge: '#f2c94a' },
  idle: { skin: '#f0c79c', hair: '#5a3d2a', top: '#c98f4a', top2: '#a8713a', pants: '#5a4a3a' },
  logistics: { skin: '#f0c79c', hair: '#2f2a26', top: '#f2c94a', top2: '#d19c2c', pants: '#4f5f7a' },
};
const SQUAD = {
  tank: { skin: '#f0c79c', hair: '#2f2a26', top: '#6a85a3', top2: '#51698a', pants: '#3f4a5a', gear: 'shield', hat: '#8a94a0', hat2: '#6b7480' },
  ranger: { skin: '#e6b88c', hair: '#5a3d2a', top: '#62865b', top2: '#4d6b47', pants: '#4a4a3a', gear: 'rifle', hat: '#5a7a4a', hat2: '#44603a' },
  medic: { skin: '#f0c79c', hair: '#8a4b2a', top: '#f4f1e6', top2: '#dcd7c4', pants: '#5a6a7a', gear: 'medic', badge: '#d43b36' },
  scavenger: { skin: '#e6b88c', hair: '#2f2a26', top: '#c1854a', top2: '#9c6a38', pants: '#4a3f33', gear: 'wrench', hat: '#f2c94a', hat2: '#d19c2c' },
};
function truck(P, x, y, dir, t, v) {
  const X = Math.round(x), Y = Math.round(y) - 14, c = v ? '#b9744a' : '#5f8f6f', c2 = v ? '#96593a' : '#4b7559';
  P(X + 2, y, 30, 3, SH);
  box(P, X, Y + 4, 34, 11, c, INKB);
  P(X + 1, Y + 5, 32, 2, v ? '#d99a72' : '#86b898');
  // 货箱
  box(P, X + (dir > 0 ? 2 : 14), Y - 3, 18, 9, '#c79a5a', INKB);
  P(X + (dir > 0 ? 3 : 15), Y - 2, 16, 2, '#e6bd80');
  P(X + (dir > 0 ? 8 : 20), Y - 2, 2, 7, '#f2c94a');
  // 驾驶室
  box(P, X + (dir > 0 ? 21 : 1), Y - 1, 12, 9, c2, INKB);
  win(P, X + (dir > 0 ? 24 : 3), Y + 1, 7, 5);
  // 车轮（滚动）
  for (const wx of [X + 6, X + 25]) {
    ball(P, wx, Y + 10, 8, 8, '#3f4742', INKB);
    const a = t * 6 + (wx - X), sx = Math.round(Math.cos(a) * 2), sy = Math.round(Math.sin(a) * 2);
    P(wx + 3 + sx, Y + 13 + sy, 2, 2, '#c9d2da'); P(wx + 3 - sx, Y + 13 - sy, 2, 2, '#8d9499');
  }
}
function zombie(P, cx, by, o) {
  const big = o.boss, w = big ? 16 : 12, h = big ? 21 : 16;
  const X = Math.round(cx - w / 2), Y = Math.round(by) - h, st = o.frame ? 1 : 0;
  P(X + 1, by - 1, w - 2, 2, SH);
  box(P, X + 2, Y + h - 5 - st, 3, 5 + st, o.pants, INKB);
  box(P, X + w - 5, Y + h - 5 + st - (o.frame ? 1 : 0), 3, 5 - st + (o.frame ? 1 : 0), o.pants, INKB);
  box(P, X + 1, Y + 8, w - 2, h - 12, o.coat, INKB);
  P(X + 2, Y + 10, 2, 3, o.coat2); P(X + w - 5, Y + 12, 2, 3, o.coat2); P(X + 4, Y + h - 6, 3, 2, o.skin);
  // 前伸双臂
  box(P, X - 4, Y + 9, 6, 3, o.skin, INKB);
  box(P, X - 4, Y + 13, 6, 3, o.skin, INKB);
  P(X - 4, Y + 9, 2, 3, '#3d5a34'); P(X - 4, Y + 13, 2, 3, '#3d5a34');
  ball(P, X + 1, Y, w - 2, 10, o.skin, INKB);
  P(X + 2, Y + 1, w - 4, 3, o.hair);
  P(X + 3, Y + 5, 2, 2, '#ff5a4d'); P(X + w - 5, Y + 5, 2, 2, '#ff5a4d');
  P(X + 3, Y + 5, 1, 1, '#fff3b0'); P(X + w - 5, Y + 5, 1, 1, '#fff3b0');
  P(X + 4, Y + 8, w - 8, 1, '#4a2424');
  if (o.armor) { box(P, X, Y + 7, w, 5, '#6b7480', INKB); P(X + 2, Y + 8, w - 4, 2, '#9aa3ad'); ball(P, X + 1, Y - 2, w - 2, 6, '#7d868f', INKB); P(X + 3, Y - 1, w - 6, 2, '#b9c1c9'); }
  if (big) { box(P, X + 1, Y + h - 8, w - 2, 3, '#f8c94a', INKB); }
}
const ZLOOK = {
  walker: { skin: '#7fae5a', hair: '#3d5a34', coat: '#6b5a4a', coat2: '#8a7a66', pants: '#4a4a55' },
  runner: { skin: '#8fbf62', hair: '#2f4a2a', coat: '#7a4a4a', coat2: '#9c6a66', pants: '#3f3f4a' },
  armored: { skin: '#6f9a52', hair: '#2f4a2a', coat: '#5a6470', coat2: '#7d8894', pants: '#3a4048', armor: true },
  fat: { skin: '#86b25e', hair: '#3d5a34', coat: '#7a6a4a', coat2: '#9c8a62', pants: '#4a4038' },
  boss: { skin: '#8a6a9a', hair: '#3a2a4a', coat: '#5a3a5a', coat2: '#7a5a7a', pants: '#2f2438', armor: true },
};

/* ───────── 敌人坐标（点击命中 + 绘制共用） ───────── */
function enemyPoints(s, state) {
  const out = [], h = api.getHorde?.();
  if (h?.active) for (const z of h.zombies || []) out.push({ x: 1060 + z.x * 278, y: 174 + (z.lane || 0) * 13, hp: z.hp / z.maxHp, name: ZK[z.kind] || '行尸', kind: z.kind, boss: false, hit: z.hit });
  (state.combat.enemies || []).slice(0, 6).forEach((e, i) => out.push({ x: 1175 + i * 26, y: 174 + (i % 2) * 13, hp: e.hp / e.maxHp, name: e.name, kind: e.boss ? 'boss' : ['walker', 'runner', 'fat', 'armored'][i % 4], boss: e.boss, hit: false }));
  return out;
}

/* ───────── 像素火焰：暗墨描边 + 橙黄白内芯 + 跳动舌尖 ───────── */
function flame(P, x, y, w, h) {
  const a = Math.max(4, Math.round(h * .5)), b = Math.max(a + 2, Math.round(h * .78));
  P(x - 1, y - a - 1, w + 2, a + 2, INKB);
  P(x, y - b - 1, w, b - a + 2, INKB);
  P(x + 1, y - h - 1, w - 2, h - b + 2, INKB);
  P(x, y - a, w, a, '#e87532');
  P(x + 1, y - b, w - 2, b - a, '#f08a34');
  P(x + 2, y - h, Math.max(1, w - 4), h - b, '#f8a23c');
  const c1 = Math.round(a * .7), c2 = Math.round(b * .72);
  P(x + 1, y - c1, w - 2, c1, '#ffd45e');
  P(x + 2, y - c2, Math.max(1, w - 4), Math.max(1, c2 - c1 + 1), '#ffd45e');
  P(x + 2, y - Math.round(a * .38), Math.max(1, w - 4), Math.round(a * .38), '#fff3b0');
}

/* ───────── 丧尸名牌：亮底深字 + 1px 暗墨描边 + 指针，按最近可用空位避让 ───────── */
const LABEL_AVOID = [{ x: 1094, y: 98, w: 212, h: 34 }, { x: 1194, y: 78, w: 44, h: 34 }, { x: 1078, y: 62, w: 26, h: 60 }];
const LABEL_TRY = [[0, 0], [16, 0], [-16, 0], [0, -13], [16, -13], [-16, -13], [0, -26], [24, 0], [-24, 0], [0, -39], [24, -13], [-24, -13]];
const rectHit = (r, a) => r.x < a.x + a.w && r.x + r.w > a.x && r.y < a.y + a.h && r.y + r.h > a.y;
function placeLabel(cx, bottom, w, h, used, extra) {
  for (const [dx, dy] of LABEL_TRY) {
    const r = { x: cx + dx - w / 2, y: bottom + dy - h, w, h };
    if (r.y < 4 || r.x < 2 || r.x + r.w > TOWN_WIDTH - 2) continue;
    if (used.some(u => rectHit(r, u)) || LABEL_AVOID.some(a => rectHit(r, a)) || extra.some(a => rectHit(r, a))) continue;
    return r;
  }
  return { x: cx - w / 2, y: bottom - h, w, h };
}
function drawLabel(P, str, r, boss) {
  const x = Math.round(r.x), y = Math.round(r.y), w = Math.round(r.w), h = Math.round(r.h), fill = boss ? '#ffe58a' : '#fff7e0';
  P(x - 1, y - 1, w + 2, h + 2, '#22170f');
  P(x, y, w, h, fill);
  P(x, y, w, 1, '#ffffff');
  const px = Math.round(r.x + w / 2);
  P(px - 2, y + h + 1, 5, 1, '#22170f'); P(px - 1, y + h + 2, 3, 1, '#22170f'); P(px - 1, y + h + 1, 3, 1, fill);
}
/* 同屏小人错位：只影响渲染坐标，不改 town-sim */
const VSEP = [[0, 0], [7, 0], [-7, 0], [0, 5], [7, 5], [-7, 5], [0, -5], [13, 0], [-13, 0], [13, 5], [-13, 5]];

let api = null;
export function initTownCanvas(canvas, ctxObj) {
  const ctx = canvas.getContext('2d', { alpha: true });
  const state = { canvas, ctx, sim: ctxObj.createSim(), offset: 0, targetOffset: 0, zoom: 1, width: 0, height: 0, dpr: 1, frames: 0, time: 0, selected: null, effects: [], last: performance.now(), raf: 0, dragging: false, moved: false, startX: 0, startOffset: 0, hordeFxAt: -99 };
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
  const z = zs.find(z => Math.hypot(z.x - p.x, z.y - 8 - p.y) < 19);
  if (z) { api.onTapZombie(); return; }
  if (api.getHorde?.().active) { const crate = { x: 1030, y: 185 }; if (Math.hypot(crate.x - p.x, crate.y - p.y) < 18) { api.onClaimAirdrop(); return; } }
  const site = Object.values(BUILDING_SITES).find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
  s.selected = site?.id || null;
  api.onSelect(site?.id || null);
}
export function getTownDebug(s = api?.state) { if (!s) return { offset: 0, frames: 0 }; return { offset: s.offset, targetOffset: s.targetOffset, frames: s.frames, time: s.time, zoom: s.zoom, width: s.width, height: s.height, smoothing: s.ctx.imageSmoothingEnabled, selected: s.selected, effects: s.effects.length, sim: api?.getSimDebug?.(s.sim) }; }
export function addTownUpgrade(id, lv) { const s = api?.state, site = BUILDING_SITES[id]; if (!s || !site) return; for (let i = 0; i < 18; i++) s.effects.push({ type: 'spark', x: site.x + site.w / 2, y: site.y + 20, vx: Math.cos(i / 18 * Math.PI * 2) * (20 + Math.random() * 45), vy: -30 - Math.random() * 70, life: .7 + Math.random() * .5 }); s.effects.push({ type: 'text', x: site.x + site.w / 2, y: site.y, text: `▲ Lv.${lv}`, life: 1.4 }); }
export function setTownSelection(id) { if (api) api.state.selected = id || null; }
export function setTownDefenseFocus() { if (api) api.state.targetOffset = TOWN_WIDTH - api.state.width / api.state.zoom; clampOffset(api.state); }
export function triggerTownHordeFx(kind) { if (!api) return; api.state.hordeFxAt = api.state.time; if (kind === 'flare') api.state.effects.push({ type: 'flare', x: 1080, y: 90, life: 4 }); else api.state.effects.push({ type: 'fire', x: 1150, y: 204, life: 4 }); }
export function triggerTownUltFx(cls, name) { if (!api) return; api.state.effects.push({ type: 'ult', cls: cls || 'ranger', name: name || '', x: 1148, y: 140, life: 1.3 }); }

const RING = [];
for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; RING.push([Math.cos(a), Math.sin(a)]); }
for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + .2; RING.push([Math.cos(a) * .5, Math.sin(a) * .5]); }

function draw(s, api) {
  const ctx = s.ctx, st = api.getState(), h = api.getHorde?.();
  const z = s.zoom * s.dpr, off = Math.round(s.offset * z), t = s.time;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, s.canvas.width, s.canvas.height);
  const key = staticKey(s, st);
  if (s.staticKey !== key || !s.staticLayer) { buildStatic(s, st); s.staticKey = key; }
  ctx.drawImage(s.staticLayer, -off, 0);
  const P = makeP(ctx, z, s.offset);

  /* 农田作物 + 动态景物 */
  crops(P, t);
  blades(P, t, false);
  smoke(P, s.chimneys || [], t);
  // 锯台圆锯 + 焊花
  { const a = t * 5; for (let i = 0; i < 8; i++) { const ang = a + i * Math.PI / 4; P(Math.round(425 + Math.cos(ang) * 7) - 1, Math.round(123 + Math.sin(ang) * 7) - 1, 3, 3, i % 2 ? '#c9d2da' : '#8d9499'); } P(423, 121, 5, 5, INKB); P(424, 122, 3, 3, '#f8c94a'); }
  for (let i = 0; i < 3; i++) { const p = (t * 2.4 + i * .33) % 1; P(Math.round(430 + Math.cos(i * 2 + t * 3) * 9 * p), Math.round(118 - p * 14), 2, 2, p < .5 ? '#fff3b0' : '#f8c94a'); }
  // 蓄水池波纹
  for (let i = 0; i < 3; i++) { const p = (t * .6 + i * .33) % 1; P(285 + Math.round(p * 14), 126 + i * 4, 6, 1, '#c6f1ff'); }
  // 雷达天线
  { const a = Math.sin(t * 1.6) * 3; box(P, Math.round(736 + a), 76, 4, 8, '#9aa0a4', INKB); P(Math.round(734 + a), 74, 8, 3, '#c9d2da'); }
  // 信标灯
  if ((st.wonders?.orbital_beacon || 0) > 0) { const on = Math.floor(t * 3) % 2; P(1016, 90 - Math.min(78, 56 + (st.wonders.orbital_beacon || 0) * 12) + 3, 8, 5, on ? '#ffffff' : '#ffe58a'); }

  /* 村民与货车（渲染层错位，避免同屏小人完全重叠） */
  { const placed = [], vs = s.sim.villagers.map(v => ({ v, x: v.x, y: v.y })).sort((a, b) => a.y - b.y || a.x - b.x);
    for (const o of vs) {
      for (const [dx, dy] of VSEP) { const x = o.v.x + dx, y = o.v.y + dy; if (!placed.some(p => Math.abs(p.x - x) < 11 && Math.abs(p.y - y) < 6)) { o.x = x; o.y = y; break; } }
      placed.push(o);
      const v = o.v, base = OUTFIT[v.role] || OUTFIT.idle;
      const oo = { ...base, dir: v.dir, frame: Math.floor(v.animT * 1.4) % 2, carry: v.state === 'carry' ? (v.carry || 'crate') : null, work: v.state === 'work', tool: v.role !== 'idle' };
      if (v.state === 'rest') oo.frame = 0;
      person(P, o.x, o.y, oo);
    } }
  s.sim.vehicles.forEach((tr, i) => truck(P, tr.x, tr.y + 4, tr.dir, tr.animT, i));

  /* 右侧防线：小队、丧尸、空投 */
  (st.squad.members || []).slice(0, 4).forEach((m, i) => {
    const o = { ...(SQUAD[m.cls] || SQUAD.ranger), dir: -1, frame: Math.floor(t * 2 + i) % 2 };
    person(P, 1112 + i * 22, 116 + (i % 2) * 4, o);
  });
  sandbags(P);
  const enemies = enemyPoints(s, st).sort((a, b) => a.y - b.y);
  enemies.forEach((e, i) => {
    const look = ZLOOK[e.kind] || ZLOOK.walker;
    zombie(P, e.x, e.y, { ...look, boss: e.boss, frame: Math.floor(t * (e.kind === 'runner' ? 7 : 3.5) + i) % 2 });
    const bw = e.boss ? 24 : 18, bx = Math.round(e.x - bw / 2), by = e.y - (e.boss ? 30 : 24);
    box(P, bx, by, bw, 5, '#2a1f18', '#2a1f18');
    P(bx + 1, by + 1, Math.max(1, Math.round((bw - 2) * Math.max(0, Math.min(1, e.hp)))), 3, e.hp > .5 ? '#63c96a' : e.hp > .25 ? '#f2c94a' : '#e0483e');
    P(bx + 1, by + 1, Math.max(1, Math.round((bw - 2) * Math.max(0, Math.min(1, e.hp)))), 1, '#ffffff88');
    if (e.boss) P(bx, by - 4, bw, 3, '#f8c94a');
    e._lx = e.x; e._ly = by - 3;
  });
  // 枪口焰 + 子弹拖尾
  if (enemies.length && enemies[0].x > 1250) {
    const zt = enemies[0];
    if (s.frames % 16 < 8) { P(1230, 83, 5, 6, '#fff3b0'); P(1235, 82, 4, 8, '#f8c94a'); P(1239, 84, 4, 4, '#ffffff'); }
    for (let k = 0; k < 6; k++) { const p = k / 5; P(1234 + (zt.x - 1234) * p, 86 + (zt.y - 10 - 86) * p, 6, 2, k % 2 ? '#f8c94a' : '#fff3b0'); }
    if (s.frames % 16 < 8) s.effects.push({ type: 'hit', x: zt.x - 6, y: zt.y - 12, life: .12 });
  }
  // 空投箱 + 降落伞
  { const cx = 1020, cy = 177; box(P, cx, cy, 22, 15, '#a87948', INKB); P(cx + 1, cy + 1, 20, 3, '#f8c94a'); P(cx + 9, cy + 4, 4, 10, '#f4ead2'); P(cx + 3, cy + 8, 16, 1, '#8a5f3c');
    if (h?.active) { ball(P, cx - 6, cy - 24, 34, 16, '#f4f1e6', INKB); for (let i = 0; i < 5; i++) P(cx - 2 + i * 6, cy - 22, 2, 13, i % 2 ? '#cf5148' : '#f4f1e6'); P(cx + 2, cy - 9, 2, 9, '#6b4a30'); P(cx + 18, cy - 9, 2, 9, '#6b4a30'); } }

  /* 特效与粒子 */
  for (const e of s.effects) {
    if (e.type === 'spark') { e.x += e.vx * .016; e.y += e.vy * .016; e.vy += 120 * .016; P(e.x, e.y, 3, 3, e.life > .4 ? '#fff1a6' : '#f8c94a'); }
    else if (e.type === 'hit') { P(e.x - 3, e.y, 7, 2, '#fff1bc'); P(e.x, e.y - 3, 2, 7, '#fff1bc'); }
    else if (e.type === 'text') { ctx.font = `bold ${Math.round(11 * z)}px "Microsoft YaHei",sans-serif`; ctx.textAlign = 'center'; ctx.lineWidth = Math.max(2, Math.round(2 * z)); ctx.lineJoin = 'round'; ctx.strokeStyle = '#3a2a1c'; ctx.strokeText(e.text, Math.round((e.x - s.offset) * z), Math.round((e.y - (1.4 - e.life) * 22) * z)); ctx.fillStyle = '#ffe58a'; ctx.fillText(e.text, Math.round((e.x - s.offset) * z), Math.round((e.y - (1.4 - e.life) * 22) * z)); }
    else if (e.type === 'fire') {
      // 燃烧瓶实体（瓶身 + 瓶口火苗）
      box(P, e.x - 13, e.y - 9, 7, 9, '#6f8f5a', INKB); P(e.x - 12, e.y - 8, 5, 2, '#a9c98a');
      box(P, e.x - 12, e.y - 13, 5, 5, '#8a6a48', INKB); P(e.x - 11, e.y - 16, 3, 3, '#f8a23c'); P(e.x - 10, e.y - 15, 1, 2, '#fff3b0');
      for (let i = 0; i < 11; i++) {
        const fx = e.x + i * 17, k = (i * 7 + Math.floor(t * 9)) % 5;
        const hh = 12 + k * 4 + Math.round(Math.sin(t * 11 + i * 1.7) * 3), w = 7 + (i % 3) * 2;
        flame(P, fx, e.y, w, hh);
        P(fx + (i % 4), e.y - hh - 4 - (i % 3) * 2, 2, 2, '#f8a23c');
        if ((i + Math.floor(t * 6)) % 3 === 0) P(fx + 3, e.y - hh - 9, 2, 2, '#ffe58a');
      }
    }
    else if (e.type === 'flare') {
      const fy = e.y - (4 - e.life) * 35;
      for (let k = 1; k <= 5; k++) P(e.x + 1, fy + 9 + k * 4, 2, 3, k % 2 ? '#ffe58a' : '#f8c94a');
      P(e.x - 7, fy - 2, 18, 14, 'rgba(255,248,201,.20)');
      P(e.x - 5, fy - 4, 14, 18, 'rgba(255,248,201,.26)');
      P(e.x - 3, fy - 1, 10, 12, 'rgba(255,252,224,.42)');
      P(e.x - 2, fy + 2, 8, 4, '#fff8c9'); P(e.x - 1, fy - 1, 6, 10, '#fff8c9'); P(e.x, fy, 4, 8, '#ffffff');
    }
    else if (e.type === 'ult') {
      const p = 1 - e.life / 1.3, col = { ranger: '#7fe6ff', tank: '#ffb648', medic: '#8ff0a4', scavenger: '#ff7a4a' }[e.cls] || '#ffffff';
      if (e.cls === 'ranger') { for (let i = 0; i < 3; i++) { const yy = 132 + i * 14; P(1180, yy, 150 * p + 10, 3, col); P(1180, yy + 1, 150 * p + 10, 1, '#ffffff'); } }
      else if (e.cls === 'tank') { const r = 20 + p * 70; for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; P(Math.round(1150 + Math.cos(a) * r) - 2, Math.round(150 + Math.sin(a) * r * .5) - 2, 5, 5, i % 2 ? col : '#fff3b0'); } }
      else if (e.cls === 'medic') { for (let i = 0; i < 8; i++) { const yy = 146 - i * 6 - p * 20; P(1142 + i * 24, yy, 12, 4, col); P(1146 + i * 24, yy - 3, 4, 10, '#ffffff'); } }
      else { for (let i = 0; i < 5; i++) { const a = i * 1.3, r = p * 90; P(Math.round(1200 + Math.cos(a) * r) - 4, Math.round(170 + Math.sin(a) * r * .4) - 4, 9, 9, INKB); P(Math.round(1200 + Math.cos(a) * r) - 3, Math.round(170 + Math.sin(a) * r * .4) - 3, 7, 7, col); P(Math.round(1200 + Math.cos(a) * r) - 1, Math.round(170 + Math.sin(a) * r * .4) - 1, 3, 3, '#fff3b0'); } }
    }
  }
  s.effects = s.effects.filter(e => (e.life -= .016) > 0);

  /* 丧尸名牌（亮底深字 + 暗墨描边，按最近可用空位避让） */
  if (enemies.length) {
    const fs = Math.max(9, Math.round(9.5 * z));
    ctx.font = `bold ${fs}px "Microsoft YaHei","PingFang SC",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const used = [], extra = [];
    if (s.effects.some(e => e.type === 'fire')) extra.push({ x: 1140, y: 176, w: 200, h: 32 });
    for (const e of enemies) extra.push({ x: e.x - 10, y: e.y - 27, w: 20, h: 29 });
    for (const e of enemies) {
      const label = shortName(e.name); if (!label) continue;
      const w = Math.ceil(ctx.measureText(label).width / z) + 6, h = Math.ceil(fs / z) + 4;
      const r = placeLabel(e.x, e._ly, w, h, used, extra);
      used.push(r);
      drawLabel(P, label, r, e.boss);
      ctx.fillStyle = '#2a1f18';
      ctx.fillText(label, Math.round((r.x + r.w / 2 - s.offset) * z), Math.round((r.y + r.h / 2 + .5) * z));
    }
    ctx.textBaseline = 'alphabetic';
  }

  /* 叠加层：只落在已有像素上（不污染透明天幕与白描边） */
  ctx.globalCompositeOperation = 'source-atop';
  if (st.buildings.wind) { ctx.fillStyle = 'rgba(255,238,166,.13)'; ctx.beginPath(); ctx.moveTo(Math.round((1094 - s.offset) * z), Math.round(70 * z)); ctx.lineTo(s.canvas.width, Math.round(112 * z)); ctx.lineTo(s.canvas.width, Math.round(210 * z)); ctx.lineTo(Math.round((1094 - s.offset) * z), Math.round(74 * z)); ctx.fill(); }
  for (const e of s.effects) if (e.type === 'flare') { ctx.fillStyle = 'rgba(255,246,193,.14)'; ctx.fillRect(0, 0, s.canvas.width, s.canvas.height); }
  if (h?.active) { ctx.fillStyle = 'rgba(121,20,30,.24)'; ctx.fillRect(0, 0, s.canvas.width, s.canvas.height); }
  ctx.globalCompositeOperation = 'destination-over';

  /* 白色贴纸外轮廓：多向偏移的纯白剪影，只填充透明区域 */
  const sil = s.sil, sc = sil.ctx;
  sc.setTransform(1, 0, 0, 1, 0, 0); sc.clearRect(0, 0, sil.w, sil.h);
  sc.drawImage(s.silStatic, -off, 0);
  blades(makeP(sc, z, s.offset), t, true);
  const R = Math.max(2, Math.round(3.4 * z));
  for (const [dx, dy] of RING) ctx.drawImage(sil.canvas, Math.round(dx * R), Math.round(dy * R));
  ctx.globalCompositeOperation = 'source-over';

  /* 血月空防红灯 */
  if (h?.active) for (let i = 0; i < 4; i++) if ((t * 2 + i) % 1 < .5) { P(1082 + i * 60, 6, 5, 5, INKB); P(1083 + i * 60, 7, 3, 3, '#ff524d'); }
}
