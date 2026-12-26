// v5.1 硬朗废土写实避难所长卷渲染器。
// 所有坐标为 56×11 逻辑像素（24px/格），与 town-sim.js 严格共享 BUILDING_BASE_Y / WALKABLE_Y_MIN / WALKABLE_Y_MAX。
// 静态层（废土地表/碎石路/铁丝网/集装箱营房/工业建筑/奇观/防线）缓存至离屏 Canvas；动态层按 footY 严格做 Painter's Algorithm 排序。
import {
  TOWN_WIDTH,
  TOWN_HEIGHT,
  BUILDING_BASE_Y,
  WALKABLE_Y_MIN,
  WALKABLE_Y_MAX,
  ROAD_Y,
  ROAD_H,
  clampFootY,
  tickTownSim,
  getTownSimDebug,
} from '../engine/town-sim.js';

export const BUILDING_SITES = {
  greenhouse: { id: 'greenhouse', name: '温室菜棚', x: 64, y: 88, w: 118, h: 66 },
  well: { id: 'well', name: '工业水站', x: 226, y: 74, w: 80, h: 80 },
  scrapyard: { id: 'scrapyard', name: '铁皮焊工坊', x: 344, y: 88, w: 102, h: 66 },
  warehouse: { id: 'warehouse', name: '重型集装箱库', x: 472, y: 54, w: 100, h: 46 },
  partsFactory: { id: 'partsFactory', name: '零件加工厂', x: 604, y: 76, w: 86, h: 78 },
  research: { id: 'research', name: '科研观测站', x: 706, y: 80, w: 82, h: 74 },
  tactical: { id: 'tactical', name: '战术整备室', x: 804, y: 86, w: 84, h: 68 },
  ark: { id: 'ark', name: '避难所指挥堡', x: 902, y: 58, w: 92, h: 96 },
  water_tower: { id: 'water_tower', name: '巨型净水循环塔', x: 186, y: 30, w: 40, h: 64 },
  fusion_grid: { id: 'fusion_grid', name: '聚变能源矩阵', x: 556, y: 36, w: 44, h: 52 },
  orbital_beacon: { id: 'orbital_beacon', name: '废土工业信号塔', x: 1000, y: 14, w: 44, h: 90 },
};

// v5.2 各可见建筑在逻辑像素世界中的屋顶锚点（只读，供高清 DOM 铭牌层与悬停提示定位）
export const BUILDING_LABEL_ANCHORS = {
  greenhouse: (st) => ({ x: 118, y: 120 }),
  water_tower: (st) => {
    const lv = st?.wonders?.water_tower || 0;
    return { x: 209, y: 94 - Math.min(62, 42 + lv * 7) };
  },
  well: (st) => {
    const lv = st?.buildings?.well || 1;
    const h = 44 + Math.min(20, lv * 5);
    return { x: 285, y: BUILDING_BASE_Y - h - 7 };
  },
  scrapyard: () => ({ x: 382, y: BUILDING_BASE_Y - 46 }),
  warehouse: () => ({ x: 518, y: 54 }),
  barracks: () => ({ x: 526, y: BUILDING_BASE_Y - 48 }),
  fusion_grid: (st) => {
    const lv = st?.wonders?.fusion_grid || 0;
    return { x: 580, y: 88 - Math.min(48, 32 + lv * 6) };
  },
  partsFactory: () => ({ x: 647, y: BUILDING_BASE_Y - 56 }),
  research: () => ({ x: 746, y: BUILDING_BASE_Y - 52 }),
  tactical: () => ({ x: 845, y: BUILDING_BASE_Y - 45 }),
  ark: () => ({ x: 948, y: BUILDING_BASE_Y - 90 }),
  orbital_beacon: (st) => {
    const lv = st?.wonders?.orbital_beacon || 0;
    const top = 104 - Math.min(88, 66 + lv * 8);
    return { x: 1024, y: top };
  },
  defense: () => ({ x: 1090, y: 52 }),
};

/* ───────── 废土写实调色板（零纯黑粗框、零儿童高饱和蓝绿） ───────── */
const LINE = '#181b1f';      // 深炭建筑描边
const LINE_RUST = '#221c18'; // 深铁锈描边
const SH = 'rgba(8, 10, 12, 0.42)';
const SKY_CUT = 46;          // 远景荒原上沿，其上透明透出废土暮色天际线

const SOIL = {
  base: '#2b2621',
  dark: '#221e1a',
  mid: '#342e28',
  light: '#403830',
  crack: '#1b1815',
  scrub: '#3a3f30',
  scrubHi: '#4e543f',
};
const ROAD = {
  curb: '#4c4740',
  curbLo: '#2f2b27',
  base: '#3e3831',
  rut: '#2e2924',
  gravel: '#514940',
  asphalt: '#282725',
  asphaltLo: '#1f1e1c',
  mark: '#8a7e5c',
};

const BRANCH_X = [164, 266, 390, 484, 526, 570, 642, 744, 840, 944];

const ZK = { walker: '行尸', runner: '疾跑', armored: '重甲' };
const ZSHORT = {
  '行尸': '行尸', '疯咬丧尸': '疯咬', '疾跑丧尸': '疾跑', '腐烂胖尸': '胖尸', '巨力暴走尸': '尸王',
  '爬行丧尸': '爬行', '听声猎尸': '猎尸', '尖叫丧尸': '尖叫', '巨臂丧尸': '巨臂', '白骨瘦尸': '瘦尸',
  '毒雾丧尸': '毒雾', '利爪丧尸': '利爪', '脓包胖尸': '脓胖', '焦黑焚尸': '焚尸', '强酸丧尸': '强酸',
  '铁甲巨汉尸': '铁甲', '熔渣爬尸': '熔渣', '防暴盾尸': '盾尸', '防弹武装尸': '武装', '辐射猎杀尸': '猎杀',
  '夜行追猎尸': '夜行', '重装碾压尸': '碾压', '缝合巨尸': '缝合', '熔炉巨兽': '熔炉', '装甲尸王': '尸王',
};
const shortName = n => (!n ? '' : ZSHORT[n] || (n.length > 3 ? n.slice(0, 2) : n));

/* ───────── 像素画笔：逻辑像素 → 设备整数像素 ───────── */
function makeP(ctx, z, off) {
  let last = '';
  return (x, y, w, h, c) => {
    const x0 = Math.round((x - off) * z);
    const x1 = Math.round((x + w - off) * z);
    const y0 = Math.round(y * z);
    const y1 = Math.round((y + h) * z);
    if (x1 <= x0 || y1 <= y0) return;
    if (c !== last) { ctx.fillStyle = c; last = c; }
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  };
}
const box = (P, x, y, w, h, c, o = LINE) => {
  P(x, y, w, h, o);
  P(x + 1, y + 1, w - 2, h - 2, c);
};
const panel = (P, x, y, w, h, c, rib, o = LINE) => {
  box(P, x, y, w, h, c, o);
  for (let xx = x + 3; xx < x + w - 2; xx += 4) P(xx, y + 1, 1, h - 2, rib);
};
const steelRoof = (P, x, y, w, h, c = '#4a4f55', hi = '#626970', rust = '#6b4733') => {
  box(P, x, y, w, h, c, LINE);
  P(x + 1, y + 1, w - 2, 1, hi);
  for (let xx = x + 4; xx < x + w - 2; xx += 6) P(xx, y + 1, 1, h - 2, '#35393e');
  P(x + Math.floor(w * 0.2), y + h - 2, Math.max(4, Math.floor(w * 0.22)), 1, rust);
  P(x + Math.floor(w * 0.65), y + 2, 5, 1, rust);
};
const concreteWall = (P, x, y, w, h, c = '#5c5a55', seam = '#474540', grime = '#3d3b36') => {
  box(P, x, y, w, h, c, LINE);
  P(x + 1, y + 1, w - 2, 1, '#706e68');
  for (let yy = y + 8; yy < y + h - 3; yy += 8) P(x + 1, yy, w - 2, 1, seam);
  P(x + 1, y + h - 4, w - 2, 3, grime);
};
const winLit = (P, x, y, w, h, warm = true) => {
  box(P, x, y, w, h, warm ? '#2f2920' : '#1e272e', LINE);
  if (warm) {
    P(x + 1, y + 1, w - 2, h - 2, '#d8a14a');
    P(x + 1, y + 1, Math.max(1, w - 4), 1, '#f5cf82');
    P(x + 1, y + h - 2, w - 2, 1, '#9c6c2d');
  } else {
    P(x + 1, y + 1, w - 2, h - 2, '#2d3b44');
    P(x + 1, y + 1, 2, 1, '#4f6573');
  }
};
const blastDoor = (P, x, y, w, h, c = '#3e4348') => {
  box(P, x, y, w, h, c, LINE);
  P(x + 1, y + 1, w - 2, 1, '#585f66');
  P(x + 1, y + h - 2, w - 2, 1, '#262a2e');
  P(x + Math.floor(w / 2), y + 1, 1, h - 2, LINE);
  P(x + w - 3, y + Math.floor(h / 2), 1, 2, '#d99e3d');
  // 门口水泥踏步
  P(x - 1, BUILDING_BASE_Y, w + 2, 2, '#5a554c');
};
function rnd(i) {
  let t = (Math.imul(i | 0, 0x9E3779B1) + 0x7F4A7C15) >>> 0;
  t ^= t >>> 15;
  t = Math.imul(t, 0x85EBCA6B);
  t ^= t >>> 13;
  return (t >>> 0) / 4294967296;
}
function onRoad(x, y) {
  if (y >= ROAD_Y - 4 && y <= ROAD_Y + ROAD_H + 6) return true;
  if (y >= BUILDING_BASE_Y - 2 && y <= ROAD_Y) return true;
  return false;
}

let chimneys = [];
let lamps = [];

/* ───────── 荒原植被与围栏 ───────── */
function deadTree(P, x, y, v) {
  const tx = x + 6;
  P(tx - 4, y + 25, 10, 2, SH);
  P(tx, y + 6, 3, 20, '#3a3028');
  P(tx + 1, y + 8, 1, 18, '#28201b');
  P(tx - 4, y + 10, 5, 2, '#3a3028');
  P(tx - 6, y + 7, 3, 3, '#332a23');
  P(tx + 3, y + 12, 5, 2, '#3a3028');
  P(tx + 6, y + 9, 3, 3, '#332a23');
  if (v % 3 === 0) {
    // 稀疏干枯灰绿针叶簇
    P(tx - 7, y + 4, 6, 4, '#2f3629');
    P(tx - 5, y + 3, 4, 2, '#414a37');
    P(tx + 4, y + 6, 5, 4, '#2b3226');
    P(tx + 5, y + 5, 3, 2, '#3d4534');
  }
}
function dryScrub(P, x, y, v) {
  P(x + 1, y + 5, 10, 2, SH);
  const c1 = v % 2 ? '#343a2b' : '#3d3e2e';
  const c2 = v % 2 ? '#474f3b' : '#4f4e39';
  P(x, y + 2, 11, 3, c1);
  P(x + 2, y, 7, 3, c2);
  P(x + 3, y + 1, 2, 1, '#61664c');
  if (v % 4 === 0) P(x + 6, y + 3, 3, 2, '#5c4d3b');
}
function chainFence(P, x0, x1, y) {
  // 铁丝网立柱 + 横梁 + 顶刺丝
  for (let x = x0; x < x1; x += 28) {
    P(x, y - 16, 2, 18, '#4d5257');
    P(x, y - 16, 1, 18, '#666d73');
    P(x - 1, y - 18, 4, 1, '#5a4336');
  }
  for (let x = x0; x < x1; x += 4) {
    P(x, y - 13, 3, 1, 'rgba(98,104,110,0.45)');
    P(x + 2, y - 9, 3, 1, 'rgba(98,104,110,0.35)');
    P(x, y - 5, 3, 1, 'rgba(98,104,110,0.4)');
    if (x % 8 === 0) P(x, y - 17, 2, 1, '#6b5344');
  }
}
function ground(P) {
  // 低饱和压实黄褐土与龟裂荒原
  P(0, SKY_CUT, TOWN_WIDTH, TOWN_HEIGHT - SKY_CUT, SOIL.base);
  for (let x = 0; x < TOWN_WIDTH; x += 24) {
    const h = 2 + Math.floor(rnd(x + 17) * 5);
    P(x, SKY_CUT - h, 24, h + 4, SOIL.dark);
  }
  // 土层纹理块
  for (let i = 0; i < 140; i++) {
    const x = Math.floor(rnd(i * 3 + 5) * TOWN_WIDTH);
    const y = SKY_CUT + 6 + Math.floor(rnd(i * 3 + 9) * (TOWN_HEIGHT - SKY_CUT - 12));
    if (onRoad(x, y)) continue;
    const w = 14 + Math.floor(rnd(i * 3 + 13) * 32);
    P(x, y, w, 4, i % 3 === 0 ? SOIL.mid : i % 3 === 1 ? SOIL.dark : SOIL.light);
  }
  // 龟裂纹与碎石
  for (let i = 0; i < 240; i++) {
    const x = Math.floor(rnd(i * 7 + 1) * TOWN_WIDTH);
    const y = SKY_CUT + 10 + Math.floor(rnd(i * 7 + 2) * (TOWN_HEIGHT - SKY_CUT - 16));
    if (onRoad(x, y)) continue;
    if (i % 5 === 0) {
      P(x, y, 5, 1, SOIL.crack);
      P(x + 4, y + 1, 3, 1, SOIL.crack);
    } else if (i % 3 === 0) {
      P(x, y, 2, 1, '#585148');
    } else {
      P(x, y + 1, 1, 2, SOIL.scrub);
      P(x + 2, y, 1, 3, SOIL.scrubHi);
    }
  }
}
function roads(P) {
  // 建筑门前碎石小径 apron（严格对应 WALKABLE_Y_MIN..ROAD_Y）
  P(56, BUILDING_BASE_Y, 950, ROAD_Y - BUILDING_BASE_Y + 2, '#4a433a');
  for (let x = 60; x < 1002; x += 14) {
    P(x, BUILDING_BASE_Y + 2 + ((x * 3) % 4), 4, 1, '#5e564b');
    P(x + 6, BUILDING_BASE_Y + 5, 3, 1, '#36312b');
  }
  // 门口连接小道
  for (const bx of BRANCH_X) {
    P(bx - 6, BUILDING_BASE_Y - 1, 16, 12, '#544c42');
    P(bx - 4, BUILDING_BASE_Y + 1, 12, 10, '#494239');
  }
  // 主压实碎石土路
  P(0, ROAD_Y, 1006, ROAD_H, ROAD.curbLo);
  P(0, ROAD_Y + 1, 1004, 2, ROAD.curb);
  P(0, ROAD_Y + 3, 1004, ROAD_H - 6, ROAD.base);
  P(0, ROAD_Y + ROAD_H - 3, 1004, 2, ROAD.curb);
  // 车辙与碎石斑驳
  for (let x = 4; x < 1000; x += 26) {
    P(x, ROAD_Y + 10, 18, 2, ROAD.rut);
    P(x + 8, ROAD_Y + 22, 16, 2, ROAD.rut);
    P(x + 4, ROAD_Y + 15, 10, 1, ROAD.gravel);
    P(x + 14, ROAD_Y + 29, 8, 1, ROAD.gravel);
  }
  for (let x = 18; x < 996; x += 48) {
    P(x, ROAD_Y + 17, 14, 2, 'rgba(138, 126, 92, 0.35)');
  }
  // 路沿石分缝
  for (let x = 0; x < 1004; x += 18) {
    P(x, ROAD_Y + 1, 1, 2, '#2a2622');
    P(x + 9, ROAD_Y + ROAD_H - 3, 1, 2, '#2a2622');
  }
  // 右端废土柏油防线公路
  P(1004, ROAD_Y - 2, TOWN_WIDTH - 1004, ROAD_H + 6, '#1a1918');
  P(1004, ROAD_Y, TOWN_WIDTH - 1004, ROAD_H + 2, ROAD.asphalt);
  for (let x = 1014; x < TOWN_WIDTH; x += 30) {
    P(x, ROAD_Y + 18, 14, 2, ROAD.mark);
    P(x + 6, ROAD_Y + 7, 10, 1, ROAD.asphaltLo);
    P(x + 14, ROAD_Y + 29, 11, 1, ROAD.asphaltLo);
  }
  // 警戒黄黑斜纹过渡带（防线边界）
  for (let y = ROAD_Y; y < ROAD_Y + ROAD_H + 2; y += 6) {
    P(1002, y, 4, 3, '#b88b3a');
    P(1002, y + 3, 4, 3, '#22201d');
  }
}

/* ───────── 工业废土建筑群（全部底边对齐 BUILDING_BASE_Y = 152） ───────── */
function greenhouseStatic(P) {
  const x = 66, w = 80, base = BUILDING_BASE_Y;
  // 深土垄菜床（带铁丝围框）
  P(x - 2, base, w + 4, 3, SH);
  box(P, x, base - 26, w, 26, '#3b2e22', LINE_RUST);
  for (let r = 0; r < 3; r++) P(x + 2, base - 23 + r * 8, w - 4, 5, r % 2 ? '#2f241a' : '#35291e');
  // 塑料拱棚温室（钢架 + 半透明旧棚膜）
  const gx = 150, gw = 32, gy = base - 46;
  P(gx + 1, base, gw, 3, SH);
  box(P, gx, gy + 12, gw, 34, '#3e4c49', LINE);
  for (let i = 4; i < gw - 2; i += 6) P(gx + i, gy + 13, 1, 32, '#2d3735');
  P(gx + 2, gy + 15, gw - 4, 16, 'rgba(138, 174, 168, 0.25)');
  P(gx + 3, gy + 17, 10, 2, 'rgba(218, 232, 224, 0.35)');
  // 拱顶
  box(P, gx - 1, gy + 4, gw + 2, 9, '#516360', LINE);
  P(gx + 1, gy + 2, gw - 2, 4, '#647874');
  P(gx + 3, gy + 3, gw - 6, 1, '#8ea39e');
  for (let i = 5; i < gw - 2; i += 6) P(gx + i, gy + 3, 1, 9, '#394644');
  blastDoor(P, gx + 10, base - 16, 12, 16, '#434d4a');
  lamps.push({ x: gx + 16, y: gy + 24, r: 26, c: '224, 175, 92', a: 0.16 });
}
function wellStatic(P, lv) {
  const x = 230, base = BUILDING_BASE_Y;
  P(x + 2, base, 72, 3, SH);
  // 混凝土底座与净水罐
  concreteWall(P, x + 4, base - 22, 32, 22, '#575854', '#40413e', '#323330');
  box(P, x + 8, base - 18, 12, 12, '#2f586b', LINE);
  P(x + 9, base - 17, 10, 3, '#548fa8');
  blastDoor(P, x + 22, base - 15, 10, 15, '#3b4348');
  // 锈铁支架工业水塔
  const tx = x + 40, h = 44 + Math.min(20, (lv || 1) * 5), top = base - h;
  P(tx + 4, top + 24, 3, h - 24, '#4e3c30');
  P(tx + 24, top + 24, 3, h - 24, '#4e3c30');
  for (let y = top + 28; y < base - 4; y += 10) P(tx + 6, y, 19, 1, '#5d4739');
  P(tx + 14, top + 24, 2, h - 24, '#496a78'); // 主水管
  panel(P, tx, top, 31, 24, '#5a6b73', '#49585f', LINE);
  P(tx + 2, top + 2, 27, 2, '#7d929c');
  P(tx + 3, top + 14, 10, 2, '#6b4733');
  box(P, tx + 2, top - 4, 27, 5, '#434a50', LINE);
  P(tx + 12, top - 7, 7, 3, '#6b4733');
  lamps.push({ x: x + 27, y: base - 14, r: 20, c: '215, 165, 86', a: 0.14 });
}
function scrapStatic(P, lv) {
  const x = 346, base = BUILDING_BASE_Y;
  P(x + 2, base, 98, 3, SH);
  // 铁皮焊工坊
  panel(P, x, base - 38, 62, 38, '#55524c', '#43403b', LINE);
  steelRoof(P, x - 3, base - 46, 68, 10, '#494e54', '#636a72', '#7d4d32');
  winLit(P, x + 8, base - 26, 12, 9, true);
  blastDoor(P, x + 36, base - 22, 18, 22, '#3d4247');
  // 排气管烟囱
  box(P, x + 52, base - 60, 6, 16, '#3e4246', LINE);
  chimneys.push([x + 55, base - 62]);
  // 室外焊接棚 + 废铁堆 + 油桶
  P(x + 64, base - 26, 2, 26, '#484c50');
  P(x + 92, base - 26, 2, 26, '#484c50');
  steelRoof(P, x + 62, base - 30, 34, 6, '#4e4841', '#6b635a', '#7d4d32');
  // 堆叠废钢板与木箱
  box(P, x + 68, base - 12, 14, 12, '#694f37', LINE_RUST);
  P(x + 70, base - 10, 10, 2, '#87684a');
  box(P, x + 83, base - 16, 10, 16, '#4a5c63', LINE);
  P(x + 84, base - 10, 8, 2, '#6b4733');
  if (lv > 2) box(P, x + 66, base - 20, 11, 8, '#596066', LINE);
  lamps.push({ x: x + 78, y: base - 22, r: 30, c: '240, 178, 86', a: 0.22 });
  lamps.push({ x: x + 14, y: base - 22, r: 22, c: '230, 165, 80', a: 0.16 });
}
function warehouseStatic(P) {
  const x = 472, base = 98, w = 96;
  P(x + 2, base, w - 2, 3, SH);
  panel(P, x, base - 38, w, 38, '#464d52', '#373d42', LINE);
  steelRoof(P, x - 2, base - 44, w + 4, 8, '#383d42', '#525961', '#6e4733');
  // 卷帘门
  box(P, x + 30, base - 24, 34, 24, '#363b40', LINE);
  for (let y = base - 22; y < base - 2; y += 3) P(x + 31, y, 32, 1, '#4b5259');
  winLit(P, x + 8, base - 26, 14, 7, false);
  winLit(P, x + 72, base - 26, 14, 7, true);
  P(x + 32, base - 28, 30, 2, '#b88b3a'); // 警示条
}
function containerDorm(P, x, y, w, h, body, rib, rust, lit) {
  panel(P, x, y, w, h, body, rib, LINE);
  P(x + 1, y + 1, w - 2, 2, 'rgba(255,255,255,0.12)');
  P(x + 4, y + h - 4, 10, 3, rust);
  if (lit) winLit(P, x + 6, y + 6, 8, 6, true);
  else winLit(P, x + 6, y + 6, 8, 6, false);
  if (w >= 40) blastDoor(P, x + w - 16, y + h - 16, 10, 16, '#363b40');
}
function barracksStatic(P, litCount) {
  const base = BUILDING_BASE_Y;
  // 错落有致的集装箱改建营房（彻底替代 2×5 积木方阵）
  // 下层 3 个不同色系集装箱
  containerDorm(P, 466, base - 24, 42, 24, '#4e5848', '#3e473a', '#6b4733', litCount > 0);
  containerDorm(P, 510, base - 26, 44, 26, '#485560', '#39444e', '#6e4a35', litCount > 1);
  containerDorm(P, 556, base - 22, 38, 22, '#62483c', '#4f382e', '#40342e', litCount > 2);
  // 上层错落叠放（留出露台、雨棚与梯子）
  panel(P, 474, base - 46, 38, 22, '#5a554c', '#47433b', LINE);
  steelRoof(P, 472, base - 50, 42, 5, '#3b4046', '#565c63', '#754b34');
  winLit(P, 482, base - 39, 9, 6, litCount > 3);
  winLit(P, 496, base - 39, 9, 6, false);
  // 空调外机与天线
  box(P, 518, base - 38, 9, 8, '#696e73', LINE);
  P(520, base - 36, 5, 4, '#2f3338');
  P(540, base - 56, 2, 30, '#4f555c');
  P(536, base - 50, 10, 1, '#5d646b');
  // 二层铁皮棚屋
  panel(P, 546, base - 44, 40, 22, '#475249', '#38423a', LINE);
  steelRoof(P, 544, base - 48, 44, 5, '#3e4246', '#585e64', '#7a4f34');
  winLit(P, 554, base - 37, 8, 6, litCount > 4);
  winLit(P, 568, base - 37, 8, 6, litCount > 5);
  // 门前油桶篝火位（动态火焰在 draw 中绘制）
  box(P, 526, base - 8, 8, 9, '#4c4640', LINE);
  P(527, base - 7, 6, 1, '#6b4733');
  lamps.push({ x: 530, y: base - 10, r: 42, c: '235, 148, 56', a: 0.24 });
  lamps.push({ x: 486, y: base - 14, r: 22, c: '220, 165, 86', a: 0.14 });
}
function factoryStatic(P, lv) {
  const x = 606, base = BUILDING_BASE_Y;
  P(x + 2, base, 82, 3, SH);
  concreteWall(P, x, base - 50, 82, 50, '#595854', '#444340', '#333230');
  // 锯齿工业屋顶
  steelRoof(P, x - 2, base - 60, 42, 12, '#42474d', '#5c6269', '#6e4733');
  steelRoof(P, x + 38, base - 56, 46, 8, '#3d4247', '#555b61', '#6e4733');
  winLit(P, x + 8, base - 38, 14, 9, true);
  winLit(P, x + 58, base - 38, 16, 9, true);
  blastDoor(P, x + 30, base - 26, 20, 26, '#3b4046');
  // 排烟管
  box(P, x + 68, base - 78, 7, 24, '#3d4146', LINE);
  P(x + 67, base - 80, 9, 3, '#585d63');
  chimneys.push([x + 71, base - 82]);
  if (lv > 2) P(x + 2, base - 2, 78, 2, '#b88b3a');
  lamps.push({ x: x + 40, y: base - 26, r: 30, c: '228, 174, 88', a: 0.18 });
}
function researchStatic(P, lv) {
  const x = 708, base = BUILDING_BASE_Y;
  P(x + 2, base, 76, 3, SH);
  concreteWall(P, x, base - 44, 76, 44, '#5a6063', '#454a4d', '#34383b');
  steelRoof(P, x - 2, base - 50, 80, 7, '#3c454c', '#54616b', '#5d4739');
  // 太阳能板阵列
  box(P, x + 8, base - 62, 26, 12, '#223644', LINE);
  for (let i = 12; i < 32; i += 6) P(x + i, base - 61, 1, 10, '#3a596e');
  P(x + 9, base - 60, 24, 2, '#3d637d');
  // 蓝光观测窗
  box(P, x + 8, base - 30, 24, 14, '#1b2b33', LINE);
  P(x + 10, base - 28, 20, 10, '#2e6e80');
  P(x + 12, base - 26, 8, 2, '#78c6d6');
  P(x + 12, base - 22, 14, 1, '#5ca8ba');
  blastDoor(P, x + 40, base - 22, 14, 22, '#3d4a52');
  winLit(P, x + 58, base - 30, 11, 10, false);
  lamps.push({ x: x + 20, y: base - 23, r: 26, c: '90, 180, 200', a: 0.16 });
  if (lv > 2) box(P, x + 60, base - 62, 10, 12, '#4a626b', LINE);
}
function tacticalStatic(P, lv) {
  const x = 806, base = BUILDING_BASE_Y;
  P(x + 2, base, 78, 3, SH);
  concreteWall(P, x, base - 38, 78, 38, '#53514b', '#3f3d38', '#302f2b');
  steelRoof(P, x - 3, base - 45, 84, 8, '#3f473e', '#555f53', '#664a35');
  // 伪装网挂边
  for (let i = 0; i < 74; i += 6) P(x + 2 + i, base - 37, 4, 3, i % 12 === 0 ? '#454f3d' : '#363d30');
  winLit(P, x + 8, base - 28, 12, 8, true);
  blastDoor(P, x + 30, base - 24, 18, 24, '#3a3e42');
  // 沙袋矮墙
  for (let i = 0; i < 3; i++) box(P, x + 52 + i * 8, base - 9, 9, 7, '#6f6551', LINE_RUST);
  box(P, x + 56, base - 15, 9, 7, '#7a6f59', LINE_RUST);
  if (lv > 2) box(P, x + 54, base - 26, 16, 10, '#4f5d47', LINE);
  lamps.push({ x: x + 39, y: base - 22, r: 22, c: '220, 168, 86', a: 0.14 });
}
function arkStatic(P, lv) {
  const x = 904, w = 88, base = BUILDING_BASE_Y;
  P(x + 2, base, w - 2, 3, SH);
  // 重装甲混凝土避难所指挥堡（彻底替代卡通木头帆船）
  concreteWall(P, x, base - 58, w, 58, '#565856', '#404240', '#2e302e');
  // 倾斜装甲护肩
  box(P, x + 6, base - 76, w - 12, 20, '#4b4e4e', LINE);
  P(x + 8, base - 75, w - 16, 2, '#696e6e');
  // 顶部雷达与通讯塔
  box(P, x + 18, base - 90, 52, 16, '#3e4244', LINE);
  winLit(P, x + 26, base - 85, 36, 5, true);
  P(x + 43, base - 108, 2, 18, '#697078');
  P(x + 38, base - 102, 12, 1, '#585f66');
  // 防爆巨门
  box(P, x + 24, base - 30, 40, 30, '#363a3e', LINE);
  P(x + 26, base - 28, 36, 2, '#51575e');
  P(x + 43, base - 28, 2, 28, '#232629');
  P(x + 26, base - 3, 36, 2, '#b88b3a');
  // 警示灯与编号带
  P(x + 8, base - 46, 12, 4, '#b88b3a');
  P(x + w - 20, base - 46, 12, 4, '#b88b3a');
  if (lv > 0) {
    box(P, x + 36, base - 50, 16, 6, '#23363b', LINE);
    P(x + 38, base - 48, 12, 2, '#69c2c9');
  }
  lamps.push({ x: x + 44, y: base - 26, r: 40, c: '228, 172, 86', a: 0.19 });
}

/* ───────── 3 座硬朗工业废土奇观 ───────── */
function waterTower(P, lv) {
  const x = 190, base = 94, h = Math.min(62, 42 + lv * 7), top = base - h;
  P(x + 4, base, 30, 2, SH);
  for (const lx of [x + 8, x + 28]) P(lx, top + 24, 3, h - 24, '#4e3c30');
  for (let y = top + 30; y < base - 2; y += 9) P(x + 11, y, 17, 1, '#5d4739');
  panel(P, x + 3, top + 4, 32, 20, '#50646c', '#405057', LINE);
  P(x + 5, top + 6, 28, 2, '#738d96');
  box(P, x + 6, top, 26, 5, '#3b4247', LINE);
  if (lv > 1) P(x + 17, top + 24, 2, h - 24, '#4c8ca1');
}
function fusionGrid(P, lv) {
  const x = 560, base = 88, h = Math.min(48, 32 + lv * 6), top = base - h;
  box(P, x, base - 10, 40, 10, '#41464a', LINE);
  box(P, x + 5, top + 4, 30, h - 14, '#4a5358', LINE);
  box(P, x + 10, top + 8, 20, h - 22, '#1f393e', LINE);
  P(x + 12, top + 10, 16, Math.max(4, h - 26), '#4ca6a8');
  P(x + 14, top + 12, 12, 2, '#99e2e0');
  box(P, x + 4, top, 32, 5, '#b88b3a', LINE);
}
function signalTower(P, lv) {
  // 废土工业信号塔 / 末世雷达灯塔（彻底替代白石火柴人雕像与红白卡通灯塔）
  const x = 1004, base = 104, h = Math.min(88, 66 + lv * 8), top = base - h;
  // 混凝土基座
  box(P, x + 6, base - 10, 28, 10, '#4f514f', LINE);
  // 钢桁架塔身
  for (let y = top + 12; y < base - 10; y += 8) {
    const t = (y - top) / (base - top);
    const w = Math.round(8 + t * 14);
    const lx = x + 20 - Math.floor(w / 2);
    P(lx, y, 2, 8, '#555c63');
    P(lx + w - 2, y, 2, 8, '#555c63');
    P(lx, y + 4, w, 1, '#444a50');
  }
  // 雷达平台与天线桅杆
  box(P, x + 12, top + 8, 16, 5, '#42474d', LINE);
  P(x + 19, top - 6, 2, 14, '#6d757d');
  P(x + 14, top + 2, 12, 1, '#6d757d');
}

/* ───────── 右侧防线静态件 ───────── */
function defenseStatic(P, lv) {
  const base = BUILDING_BASE_Y;
  // 哨塔 + 探照灯
  P(1078, 76, 4, base - 76, '#43484c');
  P(1098, 76, 4, base - 76, '#43484c');
  for (let y = 92; y < base; y += 16) P(1080, y, 20, 2, '#3a3e42');
  panel(P, 1074, 58, 32, 20, '#4e524c', '#3d403c', LINE);
  steelRoof(P, 1071, 52, 38, 7, '#383d42', '#525860', '#6e4733');
  winLit(P, 1080, 63, 20, 7, true);
  // 探照灯头
  box(P, 1104, 62, 7, 7, '#4f555c', LINE);
  P(1109, 63, 2, 5, '#f2d98a');
  // 自动机炮台
  box(P, 1192, base - 10, 24, 10, '#3e4347', LINE);
  box(P, 1196, base - 22, 16, 13, '#52595f', LINE);
  box(P, 1210, base - 19, 18, 4, '#363b40', LINE);
  P(1226, base - 18, 2, 2, '#d49a3a');
  // 拒马铁丝网
  for (const hx of [1254, 1286]) {
    P(hx, base - 12, 2, 14, '#5a4a3c');
    P(hx + 10, base - 12, 2, 14, '#5a4a3c');
    P(hx - 2, base - 6, 16, 2, '#4d4136');
    P(hx - 2, base - 10, 16, 1, '#6d747a');
  }
  if (lv > 2) box(P, 1232, base - 12, 14, 12, '#4e5b47', LINE);
}
function sandbags(P) {
  const y = 152;
  for (let i = 0; i < 10; i++) {
    const x = 1104 + i * 11;
    box(P, x, y - 6, 11, 6, i % 2 ? '#6e6450' : '#635a47', LINE_RUST);
    P(x + 1, y - 5, 8, 1, '#857963');
  }
}

/* ───────── 静态图层组装 ───────── */
function paintStatic(P, st) {
  chimneys = [];
  lamps = [];
  ground(P);
  roads(P);
  // 铁丝网边界 + 稀疏荒原枯树灌木
  chainFence(P, 8, 1068, 72);
  for (let i = 0, x = 8; x < TOWN_WIDTH; i++, x += 48) {
    if (x > 180 && x < 236) continue;
    if (x > 460 && x < 596) continue;
    if (x > 896 && x < 1052) continue;
    deadTree(P, x, 36 + Math.floor(rnd(i * 9 + 3) * 8), i);
  }
  for (let i = 0, x = 12; x < TOWN_WIDTH; i++, x += 38) {
    dryScrub(P, x, 58 + Math.floor(rnd(i * 5 + 7) * 6), i);
    if (i % 2 === 0) dryScrub(P, x + 8, 206 + Math.floor(rnd(i * 11 + 5) * 14), i + 3);
  }
  // 左侧荒原蓄水坑
  box(P, 14, 106, 36, 22, '#2d3738', LINE);
  P(17, 109, 30, 16, '#233238');
  P(20, 112, 12, 2, '#3b545e');
  P(28, 120, 10, 1, '#3b545e');

  warehouseStatic(P);
  greenhouseStatic(P);
  wellStatic(P, st.b.well);
  scrapStatic(P, st.b.scrapyard);
  barracksStatic(P, st.lit);
  factoryStatic(P, st.b.partsFactory);
  researchStatic(P, st.b.research);
  tacticalStatic(P, st.b.tactical);
  arkStatic(P, st.b.ark);
  waterTower(P, st.w.water_tower || 0);
  fusionGrid(P, st.w.fusion_grid || 0);
  signalTower(P, st.w.orbital_beacon || 0);
  defenseStatic(P, st.b.scrapyard);
  sandbags(P);
}

function staticKey(s, st) {
  const b = st.buildings || {};
  const w = st.wonders || {};
  return [
    s.canvas.width,
    s.canvas.height,
    b.greenhouse, b.well, b.scrapyard, b.wind,
    b.partsFactory, b.research, b.tactical, b.ark,
    w.water_tower, w.fusion_grid, w.orbital_beacon,
    Math.ceil((st.survivors || 0) / 2),
  ].join('|');
}

function buildStatic(s, st) {
  const z = s.zoom * s.dpr;
  const W = Math.ceil(TOWN_WIDTH * z) + 2;
  const H = Math.max(1, s.canvas.height);
  const c = s.staticLayer && s.staticLayer.width === W && s.staticLayer.height === H
    ? s.staticLayer
    : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const cx = c.getContext('2d');
  cx.setTransform(1, 0, 0, 1, 0, 0);
  cx.imageSmoothingEnabled = false;
  cx.clearRect(0, 0, W, H);
  paintStatic(makeP(cx, z, 0), {
    b: st.buildings || {},
    w: st.wonders || {},
    lit: Math.ceil((st.survivors || 0) / 2),
  });
  s.staticLayer = c;
  s.chimneys = chimneys.slice();
  s.lamps = lamps.slice();
}

/* ───────── 动态精灵 ───────── */
function crops(P, t) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 6; c++) {
      const stage = (r * 2 + c + Math.floor(t * 0.4)) % 4;
      const x = 70 + c * 12;
      const y = BUILDING_BASE_Y - 24 + r * 8;
      if (stage === 0) P(x + 2, y + 3, 2, 2, '#516944');
      else if (stage === 1) { P(x + 1, y + 2, 4, 3, '#536e42'); P(x + 2, y + 1, 2, 2, '#739158'); }
      else if (stage === 2) { P(x + 1, y + 1, 5, 4, '#607d47'); P(x + 2, y, 3, 2, '#8fa663'); }
      else { P(x, y + 1, 6, 4, '#7d6e3a'); P(x + 1, y, 4, 2, '#b39a4b'); }
    }
  }
}
function smoke(P, list, t) {
  list.forEach(([x, y], i) => {
    for (let k = 0; k < 3; k++) {
      const p = (t * 0.38 + i * 0.37 + k * 0.33) % 1;
      const sx = x + Math.sin(p * 4 + i) * 3 + p * 6;
      const sy = y - p * 24;
      const a = Math.max(0, 0.45 - p * 0.45);
      P(Math.round(sx) - 2, Math.round(sy) - 2, 5, 3, `rgba(110,115,120,${a.toFixed(2)})`);
    }
  });
}
function carryBox(P, kind, cx, y) {
  const x = Math.round(cx) - 4;
  if (kind === 'wheat') { box(P, x, y, 8, 6, '#9c7c3e', LINE_RUST); P(x + 1, y + 1, 6, 1, '#c4a154'); }
  else if (kind === 'water') { box(P, x + 1, y, 6, 6, '#3d728a', LINE); P(x + 2, y + 1, 4, 1, '#79b2c9'); }
  else if (kind === 'scrap') { box(P, x, y, 8, 6, '#5c6066', LINE); P(x + 1, y + 1, 3, 2, '#8b9199'); }
  else if (kind === 'parts') { box(P, x, y, 8, 6, '#435e69', LINE); P(x + 2, y + 2, 4, 2, '#7bc2c7'); }
  else { box(P, x, y, 8, 6, '#7a5d3e', LINE_RUST); P(x + 3, y + 1, 2, 4, '#c49645'); }
}

// 更修长写实比例的末世幸存者（约 1:2.8 头身比，总高 20px，脚底严格落于 footY，带柔和落地椭圆阴影）
function drawShadow(ctx, cx, footY, rx, ry, s) {
  const z = s.zoom * s.dpr;
  ctx.fillStyle = 'rgba(7, 9, 12, 0.48)';
  ctx.beginPath();
  ctx.ellipse(
    Math.round((cx - s.offset) * z),
    Math.round(footY * z),
    Math.max(2, Math.round(rx * z)),
    Math.max(1, Math.round(ry * z)),
    0, 0, Math.PI * 2
  );
  ctx.fill();
}

function person(P, ctx, s, cx, footY, o) {
  const by = Math.round(footY);
  const x = Math.round(cx) - 4;
  const y = by - 20;
  const d = o.dir < 0 ? -1 : 1;
  const step = o.frame ? 1 : 0;

  drawShadow(ctx, cx, by, 5.5, 2.1, s);

  // 腿（更修长比例：6px 高）
  P(x + 2, y + 14 - step, 2, 6 + step, o.pants);
  P(x + 5, y + 14 + step - (o.frame ? 1 : 0), 2, 6 - step + (o.frame ? 1 : 0), o.pants);
  P(x + 2, y + 19, 2, 1, '#1d1b19');
  P(x + 5, y + 19, 2, 1, '#1d1b19');

  // 背包（在躯干后方）
  const packX = d > 0 ? x - 1 : x + 7;
  P(packX, y + 7, 3, 6, '#3a352f');
  P(packX + 1, y + 8, 1, 3, '#524b42');

  // 躯干（战术夹克/防风衣）
  box(P, x + 1, y + 6, 7, 8, o.top, LINE);
  P(x + 2, y + 7, 5, 2, o.top2);
  if (o.badge) P(x + 4, y + 9, 2, 2, o.badge);

  // 手臂
  if (o.carry) {
    P(x, y + 6, 2, 5, o.top2);
    P(x + 7, y + 6, 2, 5, o.top2);
    carryBox(P, o.carry, cx + d * 2, y + 7);
  } else if (o.work) {
    const swing = o.frame ? 0 : 2;
    const ax = d > 0 ? x + 7 : x;
    P(ax, y + 7 + swing, 2, 4, o.top2);
    P(ax + (d > 0 ? 1 : -1), y + 4 + swing, 1, 7, '#6b6f75');
    P(ax + (d > 0 ? 1 : -2), y + 3 + swing, 3, 2, '#99a1a8');
  } else {
    P(x, y + 7 + step, 1, 5, o.top2);
    P(x + 8, y + 7 - step + 1, 1, 5, o.top2);
  }

  // 头（克制比例 5×5，无大头娃娃感）
  box(P, x + 2, y, 5, 6, o.skin, LINE);
  P(x + 2, y, 5, 2, o.hair);
  if (o.goggles) P(x + 2, y + 2, 5, 1, '#5ea8c4');
  if (o.hat) {
    P(x + 1, y - 1, 7, 2, o.hat);
    P(x + 2, y - 2, 5, 1, o.hat2 || o.hat);
  }

  // 小队装备
  if (o.gear === 'shield') {
    box(P, x + (d > 0 ? 6 : -2), y + 6, 5, 9, '#4c5761', LINE);
    P(x + (d > 0 ? 7 : -1), y + 8, 3, 2, '#7b8994');
  } else if (o.gear === 'rifle') {
    P(P_X(x, d, 5, -5), y + 9, 8, 2, '#2a2e33');
    P(P_X(x, d, 10, -7), y + 9, 3, 1, '#6f7780');
  } else if (o.gear === 'medic') {
    P(x + (d > 0 ? 7 : -2), y + 8, 4, 4, '#cfd6de');
    P(x + (d > 0 ? 8 : -1), y + 9, 2, 2, '#b8463e');
  }
}
const P_X = (x, d, right, left) => x + (d > 0 ? right : left);

const OUTFIT = {
  farmer: { skin: '#cca787', hair: '#3b2e24', hat: '#4d5943', hat2: '#637356', top: '#4f5d42', top2: '#647555', pants: '#34383b' },
  water: { skin: '#c9a484', hair: '#2a2724', hat: '#455a66', hat2: '#5d7787', top: '#3f5a69', top2: '#557587', pants: '#2f3438', goggles: true },
  scavenger: { skin: '#c29c7c', hair: '#3b2920', top: '#6e4c3a', top2: '#8a624c', pants: '#33302c', goggles: true, badge: '#d6a145' },
  technician: { skin: '#cca787', hair: '#2b2826', hat: '#52585e', hat2: '#6c747c', top: '#3f4a56', top2: '#556273', pants: '#2d3238', badge: '#d6a145' },
  idle: { skin: '#c9a484', hair: '#362d26', top: '#58534a', top2: '#6e685d', pants: '#343230' },
  logistics: { skin: '#c9a484', hair: '#2b2826', hat: '#6b5638', top: '#66543a', top2: '#826b4b', pants: '#33373b' },
};
const SQUAD = {
  tank: { skin: '#c9a484', hair: '#242424', hat: '#3e464d', hat2: '#5a646e', top: '#3b4852', top2: '#50616e', pants: '#292e33', gear: 'shield', goggles: true },
  ranger: { skin: '#c29c7c', hair: '#2f2924', hat: '#3d4a3a', hat2: '#52634e', top: '#445240', top2: '#5b6e56', pants: '#2c2f2a', gear: 'rifle', goggles: true },
  medic: { skin: '#cca787', hair: '#3b2920', hat: '#4d5459', top: '#5f666b', top2: '#7a8287', pants: '#32373b', gear: 'medic', badge: '#c44b43' },
  scavenger: { skin: '#c29c7c', hair: '#292522', hat: '#5c4b37', top: '#69503a', top2: '#85664b', pants: '#312c28', gear: 'rifle', goggles: true },
};

function truck(P, ctx, s, x, footY, dir, t, v) {
  const X = Math.round(x);
  const Y = Math.round(footY) - 13;
  const body = v ? '#5e4c3b' : '#4a5448';
  const hi = v ? '#78624d' : '#606d5e';
  drawShadow(ctx, X + 16, footY, 17, 2.5, s);
  box(P, X, Y + 3, 32, 9, body, LINE);
  P(P_X(X, dir, 1, 14), Y - 3, 17, 7, '#3f4448');
  P(P_X(X, dir, 2, 15), Y - 2, 15, 2, hi);
  box(P, P_X(X, dir, 19, 1), Y - 1, 12, 8, body, LINE);
  P(P_X(X, dir, 22, 3), Y + 1, 6, 4, '#27353d');
  // 车灯微光
  P(P_X(X, dir, 31, -1), Y + 7, 2, 2, '#f0d48a');
  for (const wx of [X + 5, X + 23]) {
    box(P, wx, Y + 9, 6, 5, '#1f2226', LINE);
    P(wx + 2, Y + 11, 2, 1, '#6f7780');
  }
}

function zombie(P, ctx, s, cx, footY, o) {
  const big = o.boss;
  const by = Math.round(footY);
  const h = big ? 23 : 19;
  const w = big ? 11 : 8;
  const X = Math.round(cx - w / 2);
  const Y = by - h;
  const st = o.frame ? 1 : 0;

  drawShadow(ctx, cx, by, big ? 7 : 4.8, 2.0, s);

  P(X + 1, Y + h - 6 - st, 2, 6 + st, o.pants);
  P(X + w - 3, Y + h - 6 + st, 2, 6 - st, o.pants);
  box(P, X, Y + 6, w, h - 11, o.coat, LINE);
  P(X + 1, Y + 8, 2, 3, o.coat2);
  // 前伸手臂（朝向左防线）
  P(X - 4, Y + 7, 5, 2, o.skin);
  P(X - 3, Y + 10, 4, 2, o.skin);
  // 头部（低饱和腐绿/灰白）
  box(P, X + 1, Y, w - 2, 6, o.skin, LINE);
  P(X + 1, Y, w - 2, 2, o.hair);
  P(X + 2, Y + 3, 1, 1, '#d14f45');
  if (o.armor) {
    box(P, X, Y + 6, w, 4, '#4c545c', LINE);
    P(X + 1, Y - 1, w - 2, 3, '#576069');
  }
  if (big) P(X + 1, Y + h - 8, w - 2, 2, '#d49a3a');
}

const ZLOOK = {
  walker: { skin: '#647356', hair: '#2e3329', coat: '#453e38', coat2: '#5c524a', pants: '#2f3033' },
  runner: { skin: '#6e7d5d', hair: '#2a2e25', coat: '#543836', coat2: '#6e4947', pants: '#2b2c30' },
  armored: { skin: '#58664f', hair: '#272b24', coat: '#40474f', coat2: '#56606b', pants: '#272c30', armor: true },
  fat: { skin: '#687857', hair: '#2e3329', coat: '#524938', coat2: '#6b5e49', pants: '#302c28' },
  boss: { skin: '#6c5a6e', hair: '#2d2530', coat: '#423342', coat2: '#5c465c', pants: '#241f26', armor: true },
};

function enemyPoints(s, state) {
  const out = [];
  const h = api.getHorde?.();
  if (h?.active) {
    for (const z of h.zombies || []) {
      out.push({
        x: 1120 + z.x * 210,
        y: clampFootY(172 + (z.lane || 0) * 11),
        hp: z.hp / z.maxHp,
        name: ZK[z.kind] || '行尸',
        kind: z.kind,
        boss: false,
      });
    }
  }
  (state.combat.enemies || []).slice(0, 6).forEach((e, i) => {
    out.push({
      x: 1188 + i * 24,
      y: clampFootY(172 + (i % 2) * 12),
      hp: e.hp / e.maxHp,
      name: e.name,
      kind: e.boss ? 'boss' : ['walker', 'runner', 'fat', 'armored'][i % 4],
      boss: e.boss,
    });
  });
  return out;
}

function flame(P, x, y, w, h) {
  const a = Math.max(4, Math.round(h * 0.5));
  const b = Math.max(a + 2, Math.round(h * 0.78));
  P(x, y - a, w, a, '#c45323');
  P(x + 1, y - b, Math.max(1, w - 2), b - a, '#e07a2c');
  P(x + 2, y - h, Math.max(1, w - 4), h - b, '#f0a63a');
  P(x + 1, y - Math.round(a * 0.55), Math.max(1, w - 2), Math.round(a * 0.55), '#f7d56e');
}

const LABEL_AVOID = [
  { x: 1094, y: 120, w: 150, h: 36 },
  { x: 1188, y: 122, w: 40, h: 34 },
  { x: 1070, y: 50, w: 44, h: 104 },
];
const LABEL_TRY = [[0, 0], [16, 0], [-16, 0], [0, -13], [16, -13], [-16, -13], [0, -26]];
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
function drawLabel(P, r, boss) {
  const x = Math.round(r.x), y = Math.round(r.y), w = Math.round(r.w), h = Math.round(r.h);
  P(x - 1, y - 1, w + 2, h + 2, '#121519');
  P(x, y, w, h, boss ? '#4a3519' : 'rgba(22, 26, 32, 0.9)');
  P(x, y, w, 1, boss ? '#e09f3e' : '#56606b');
}

// 水平优先错位，Y 严格钳位在地面走廊内
const VSEP_X = [0, 9, -9, 17, -17, 24, -24];

let api = null;
export function initTownCanvas(canvas, ctxObj) {
  const ctx = canvas.getContext('2d', { alpha: true });
  const state = {
    canvas, ctx, sim: ctxObj.createSim(),
    offset: 0, targetOffset: 0, zoom: 1, width: 0, height: 0, dpr: 1,
    frames: 0, time: 0, selected: null, effects: [],
    last: performance.now(), raf: 0,
    dragging: false, moved: false, startX: 0, startOffset: 0, hordeFxAt: -99,
  };
  api = { ...ctxObj, state };
  const resize = () => {
    const r = canvas.getBoundingClientRect();
    state.width = r.width;
    state.height = r.height;
    state.dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(r.width * state.dpr));
    canvas.height = Math.max(1, Math.round(r.height * state.dpr));
    state.zoom = Math.max(r.height / TOWN_HEIGHT, r.width / TOWN_WIDTH);
    clampOffset(state);
  };
  new ResizeObserver(resize).observe(canvas);
  resize();
  const onDown = e => {
    state.dragging = true; state.moved = false;
    state.startX = e.clientX; state.startOffset = state.offset;
    canvas.setPointerCapture?.(e.pointerId);
  };
  const onMove = e => {
    if (!state.dragging) {
      const p = screenToWorld(state, e);
      const hit = findBuildingAt(p);
      if (state.hovered !== hit) {
        state.hovered = hit;
        api.onHover?.(hit);
      }
      return;
    }
    const dx = e.clientX - state.startX;
    if (Math.abs(dx) > 4) state.moved = true;
    if (state.moved) {
      state.offset = state.startOffset - dx / state.zoom;
      state.targetOffset = state.offset;
      clampOffset(state);
    }
  };
  const onLeave = () => {
    if (state.hovered) {
      state.hovered = null;
      api.onHover?.(null);
    }
  };
  const onUp = e => {
    if (!state.dragging) return;
    state.dragging = false;
    if (!state.moved) hitTest(e);
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', () => { state.dragging = false; });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    state.targetOffset += (e.deltaY || e.deltaX) / state.zoom;
    clampOffset(state);
  }, { passive: false });
  state.loop = now => {
    const dt = Math.min(0.1, Math.max(0, (now - state.last) / 1000));
    state.last = now;
    if (!document.hidden) {
      state.time += dt;
      tickTownSim(state.sim, dt, api.getState());
      state.offset += (state.targetOffset - state.offset) * Math.min(1, dt * 12);
      state.frames++;
      draw(state, api);
      const tKey = `${Math.round(state.offset * 10)}|${Math.round(state.zoom * 1000)}|${Math.round(state.width)}|${Math.round(state.height)}`;
      if (state.lastTransformKey !== tKey) {
        state.lastTransformKey = tKey;
        api.onTransform?.();
      }
    }
    state.raf = requestAnimationFrame(state.loop);
  };
  state.raf = requestAnimationFrame(state.loop);
  return {
    panTo(x) { state.targetOffset = x; clampOffset(state); },
    panBy(dx) { state.targetOffset += dx; clampOffset(state); },
    getDebug() { return getTownDebug(state); },
    getSim() { return getTownSimDebug(state.sim); },
    select(id) { api.onSelect(id); },
    destroy() { cancelAnimationFrame(state.raf); },
  };
}
function clampOffset(s) {
  const max = Math.max(0, TOWN_WIDTH - s.width / s.zoom);
  s.targetOffset = Math.max(0, Math.min(max, s.targetOffset));
  s.offset = Math.max(0, Math.min(max, s.offset));
}
function screenToWorld(s, e) {
  const r = s.canvas.getBoundingClientRect();
  return { x: s.offset + (e.clientX - r.left) / s.zoom, y: (e.clientY - r.top) / s.zoom };
}
function findBuildingAt(p) {
  const site = Object.values(BUILDING_SITES).find(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
  if (site) return site.id;
  // 集装箱营房（地面主区域）
  if (p.x >= 466 && p.x <= 594 && p.y >= 102 && p.y <= BUILDING_BASE_Y) return 'barracks';
  // 右侧哨塔与自动机炮防线
  if (p.x >= 1070 && p.x <= 1244 && p.y >= 52 && p.y <= BUILDING_BASE_Y) return 'defense';
  return null;
}
function hitTest(e) {
  const s = api.state;
  const p = screenToWorld(s, e);
  const zs = enemyPoints(s, api.getState());
  const z = zs.find(z => Math.hypot(z.x - p.x, z.y - 10 - p.y) < 19);
  if (z) { api.onTapZombie(); return; }
  if (api.getHorde?.().active) {
    if (Math.hypot(1030 - p.x, 185 - p.y) < 18) { api.onClaimAirdrop(); return; }
  }
  const hit = findBuildingAt(p);
  s.selected = hit || null;
  api.onSelect(hit || null);
}
export function getTownDebug(s = api?.state) {
  if (!s) return { offset: 0, frames: 0 };
  return {
    offset: s.offset, targetOffset: s.targetOffset, frames: s.frames, time: s.time,
    zoom: s.zoom, width: s.width, height: s.height, smoothing: s.ctx.imageSmoothingEnabled,
    selected: s.selected, effects: s.effects.length,
    walkableBounds: { minY: WALKABLE_Y_MIN, maxY: WALKABLE_Y_MAX, buildingBaseY: BUILDING_BASE_Y },
    sim: api?.getSimDebug?.(s.sim),
  };
}
export function addTownUpgrade(id, lv) {
  const s = api?.state, site = BUILDING_SITES[id];
  if (!s || !site) return;
  for (let i = 0; i < 16; i++) {
    s.effects.push({
      type: 'spark', x: site.x + site.w / 2, y: site.y + 20,
      vx: Math.cos(i / 16 * Math.PI * 2) * (18 + Math.random() * 40),
      vy: -28 - Math.random() * 64, life: 0.7 + Math.random() * 0.4,
    });
  }
  s.effects.push({ type: 'text', x: site.x + site.w / 2, y: site.y, text: `▲ Lv.${lv}`, life: 1.4 });
}
export function setTownSelection(id) { if (api) api.state.selected = id || null; }
export function setTownDefenseFocus() {
  if (api) { api.state.targetOffset = TOWN_WIDTH - api.state.width / api.state.zoom; clampOffset(api.state); }
}
export function triggerTownHordeFx(kind) {
  if (!api) return;
  api.state.hordeFxAt = api.state.time;
  if (kind === 'flare') api.state.effects.push({ type: 'flare', x: 1090, y: 92, life: 4 });
  else api.state.effects.push({ type: 'fire', x: 1140, y: 192, life: 4 });
}
export function triggerTownUltFx(cls, name) {
  if (!api) return;
  api.state.effects.push({ type: 'ult', cls: cls || 'ranger', name: name || '', x: 1148, y: 152, life: 1.3 });
}

function draw(s, api) {
  const ctx = s.ctx;
  const st = api.getState();
  const h = api.getHorde?.();
  const z = s.zoom * s.dpr;
  const off = Math.round(s.offset * z);
  const t = s.time;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, s.canvas.width, s.canvas.height);

  const key = staticKey(s, st);
  if (s.staticKey !== key || !s.staticLayer) { buildStatic(s, st); s.staticKey = key; }
  ctx.drawImage(s.staticLayer, -off, 0);
  const P = makeP(ctx, z, s.offset);

  /* 动态景物：作物、烟雾、焊花、油桶营火、雷达、信标灯 */
  crops(P, t);
  smoke(P, s.chimneys || [], t);

  // 铁皮工坊间歇性焊花
  if (Math.sin(t * 2.2) > 0.25) {
    for (let i = 0; i < 3; i++) {
      const p = (t * 3.1 + i * 0.33) % 1;
      P(Math.round(426 + Math.cos(i * 2.1 + t * 5) * 9 * p), Math.round(132 - p * 10), 2, 2, p < 0.5 ? '#fff0a8' : '#e09f3e');
    }
  }
  // 营房前油桶营火
  flame(P, 527, BUILDING_BASE_Y - 8, 6, 8 + Math.round(Math.sin(t * 9) * 2));

  // 科研站旋转雷达
  {
    const sweep = Math.sin(t * 1.4) * 4;
    P(754, BUILDING_BASE_Y - 58, 2, 8, '#69727a');
    P(Math.round(750 + sweep), BUILDING_BASE_Y - 62, 10, 3, '#8d99a4');
  }
  // 废土工业信号塔旋转雷达与闪烁红信标
  {
    const lv = st.wonders?.orbital_beacon || 0;
    const top = 104 - Math.min(88, 66 + lv * 8);
    const rx = Math.round(Math.sin(t * 1.8) * 6);
    P(1024 - Math.abs(rx), top + 5, Math.abs(rx) * 2 + 2, 2, '#9ba4ad');
    const blink = Math.floor(t * 2.2) % 2 === 0;
    P(1022, top - 8, 4, 3, blink ? '#ff594d' : '#5e2420');
  }

  /* 收集全部地面实体，严格按 footY 做 Painter's Algorithm 排序 */
  const actors = [];

  // 幸存者
  const placed = [];
  const vs = s.sim.villagers.map(v => ({ v, x: v.x, y: clampFootY(v.y) })).sort((a, b) => a.y - b.y || a.x - b.x);
  for (const o of vs) {
    for (const dx of VSEP_X) {
      const tx = o.v.x + dx;
      if (!placed.some(p => Math.abs(p.x - tx) < 8 && Math.abs(p.y - o.y) < 5)) {
        o.x = tx;
        break;
      }
    }
    placed.push(o);
    actors.push({ kind: 'villager', y: o.y, o });
  }

  // 运输卡车
  s.sim.vehicles.forEach((tr, i) => {
    actors.push({ kind: 'truck', y: clampFootY(tr.y), tr, i });
  });

  // 右侧防线小队（严格站在防线地面 WALKABLE_Y_MIN..WALKABLE_Y_MIN+10）
  (st.squad.members || []).slice(0, 4).forEach((m, i) => {
    const sy = clampFootY(155 + (i % 2) * 3);
    actors.push({ kind: 'squad', y: sy, x: 1110 + i * 21, m, i });
  });

  // 丧尸
  const enemies = enemyPoints(s, st);
  enemies.forEach((e, i) => {
    actors.push({ kind: 'zombie', y: e.y, e, i });
  });

  actors.sort((a, b) => a.y - b.y);
  for (const a of actors) {
    if (a.kind === 'villager') {
      const v = a.o.v;
      const base = OUTFIT[v.role] || OUTFIT.idle;
      const oo = {
        ...base, dir: v.dir,
        frame: v.state === 'rest' ? 0 : Math.floor(v.animT * 1.4) % 2,
        carry: v.state === 'carry' ? (v.carry || 'crate') : null,
        work: v.state === 'work',
      };
      person(P, ctx, s, a.o.x, a.o.y, oo);
    } else if (a.kind === 'truck') {
      truck(P, ctx, s, a.tr.x, a.y, a.tr.dir, a.tr.animT, a.i);
    } else if (a.kind === 'squad') {
      const o = { ...(SQUAD[a.m.cls] || SQUAD.ranger), dir: 1, frame: Math.floor(t * 2 + a.i) % 2 };
      person(P, ctx, s, a.x, a.y, o);
    } else if (a.kind === 'zombie') {
      const e = a.e;
      const look = ZLOOK[e.kind] || ZLOOK.walker;
      zombie(P, ctx, s, e.x, e.y, { ...look, boss: e.boss, frame: Math.floor(t * (e.kind === 'runner' ? 6 : 3) + a.i) % 2 });
      const bw = e.boss ? 22 : 16;
      const bx = Math.round(e.x - bw / 2);
      const by = e.y - (e.boss ? 29 : 25);
      box(P, bx, by, bw, 4, '#181b1f', '#181b1f');
      P(bx + 1, by + 1, Math.max(1, Math.round((bw - 2) * Math.max(0, Math.min(1, e.hp)))), 2, e.hp > 0.5 ? '#6ba368' : e.hp > 0.25 ? '#e09f3e' : '#d65a4f');
      e._ly = by - 3;
    }
  }

  // 自动机炮枪口焰与曳光弹
  if (enemies.length) {
    const zt = enemies[0];
    if (s.frames % 18 < 5) {
      P(1228, BUILDING_BASE_Y - 21, 6, 5, '#ffd773');
      P(1233, BUILDING_BASE_Y - 20, 4, 3, '#fff7cf');
      for (let k = 0; k < 5; k++) {
        const p = k / 4;
        P(1232 + (zt.x - 1232) * p, (BUILDING_BASE_Y - 19) + (zt.y - 10 - (BUILDING_BASE_Y - 19)) * p, 5, 1, k % 2 ? '#e09f3e' : '#fff0b3');
      }
    }
  }

  // 空投补给箱
  if (h?.active) {
    const cx = 1020, cy = 176;
    box(P, cx, cy, 18, 12, '#6f5c3f', LINE_RUST);
    P(cx + 1, cy + 1, 16, 2, '#e09f3e');
    box(P, cx - 4, cy - 18, 26, 12, '#4d5846', LINE);
    P(cx + 2, cy - 6, 1, 6, '#36322d');
    P(cx + 15, cy - 6, 1, 6, '#36322d');
  }

  /* 局域暖光（营火、工作灯、哨塔探照灯光锥） */
  for (const lm of s.lamps || []) {
    const gx = Math.round((lm.x - s.offset) * z);
    const gy = Math.round(lm.y * z);
    const gr = Math.round(lm.r * z);
    if (gx + gr < 0 || gx - gr > s.canvas.width) continue;
    const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
    g.addColorStop(0, `rgba(${lm.c},${lm.a})`);
    g.addColorStop(1, `rgba(${lm.c},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
  }
  // 探照灯扫射光锥
  {
    const sx = Math.round((1110 - s.offset) * z);
    const sy = Math.round(65 * z);
    const swing = Math.sin(t * 0.45) * 18;
    const g = ctx.createLinearGradient(sx, sy, sx + Math.round(210 * z), sy + Math.round(125 * z));
    g.addColorStop(0, 'rgba(245, 224, 152, 0.24)');
    g.addColorStop(1, 'rgba(245, 224, 152, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.round(230 * z), Math.round((124 + swing) * z));
    ctx.lineTo(sx + Math.round(230 * z), Math.round((198 + swing) * z));
    ctx.closePath();
    ctx.fill();
  }

  /* 特效与粒子 */
  for (const e of s.effects) {
    if (e.type === 'spark') {
      e.x += e.vx * 0.016; e.y += e.vy * 0.016; e.vy += 120 * 0.016;
      P(e.x, e.y, 2, 2, e.life > 0.4 ? '#fff0b3' : '#e09f3e');
    } else if (e.type === 'text') {
      ctx.font = `bold ${Math.round(11 * z)}px "Microsoft YaHei",sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = Math.max(2, Math.round(2 * z));
      ctx.strokeStyle = '#12161b';
      ctx.strokeText(e.text, Math.round((e.x - s.offset) * z), Math.round((e.y - (1.4 - e.life) * 20) * z));
      ctx.fillStyle = '#e09f3e';
      ctx.fillText(e.text, Math.round((e.x - s.offset) * z), Math.round((e.y - (1.4 - e.life) * 20) * z));
    } else if (e.type === 'fire') {
      // 燃油火焰池：暗橙余烬底 + 不规则高低跳动火舌
      const gx = Math.round((e.x + 76 - s.offset) * z);
      const gy = Math.round((e.y - 3) * z);
      const gr = Math.round(96 * z);
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      g.addColorStop(0, 'rgba(232, 118, 38, 0.28)');
      g.addColorStop(1, 'rgba(180, 60, 20, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(gx - gr, gy - Math.round(gr * 0.45), gr * 2, Math.round(gr * 0.7));
      P(e.x - 4, e.y - 2, 166, 3, 'rgba(196, 83, 35, 0.65)');
      for (let i = 0; i < 14; i++) {
        const fx = e.x + i * 11 + ((i * 7) % 5) - 2;
        const w = 6 + (i % 3) * 3;
        const hh = 7 + ((i * 5 + Math.floor(t * 10)) % 7) * 2 + (i % 2 ? 3 : 0);
        flame(P, fx, e.y, w, hh);
      }
    } else if (e.type === 'flare') {
      const fy = e.y - (4 - e.life) * 26;
      const gx = Math.round((e.x - s.offset) * z);
      const gy = Math.round(fy * z);
      const gr = Math.round(54 * z);
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      g.addColorStop(0, 'rgba(255, 224, 150, 0.55)');
      g.addColorStop(1, 'rgba(255, 160, 80, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
      P(e.x - 1, fy - 1, 5, 5, '#fff6cc');
    } else if (e.type === 'ult') {
      const p = 1 - e.life / 1.3;
      const col = { ranger: '#78c6d6', tank: '#e09f3e', medic: '#6ba368', scavenger: '#d65a4f' }[e.cls] || '#ffffff';
      P(1160, 146, 150 * p + 12, 2, col);
    }
  }
  s.effects = s.effects.filter(e => (e.life -= 0.016) > 0);

  /* 丧尸名牌（暗色终端胶囊） */
  if (enemies.length) {
    const fs = Math.max(9, Math.round(9 * z));
    ctx.font = `600 ${fs}px "Microsoft YaHei","PingFang SC",sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const used = [], extra = [];
    for (const e of enemies) extra.push({ x: e.x - 8, y: e.y - 26, w: 16, h: 26 });
    for (const e of enemies) {
      const label = shortName(e.name);
      if (!label) continue;
      const w = Math.ceil(ctx.measureText(label).width / z) + 6;
      const h = Math.ceil(fs / z) + 4;
      const r = placeLabel(e.x, e._ly, w, h, used, extra);
      used.push(r);
      drawLabel(P, r, e.boss);
      ctx.fillStyle = e.boss ? '#f2cb72' : '#cfd6de';
      ctx.fillText(label, Math.round((r.x + r.w / 2 - s.offset) * z), Math.round((r.y + r.h / 2 + 0.5) * z));
    }
    ctx.textBaseline = 'alphabetic';
  }

  /* 血月暗红雾气覆盖（仅作用于已有像素，不污染透明天幕） */
  if (h?.active) {
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = 'rgba(128, 22, 24, 0.26)';
    ctx.fillRect(0, 0, s.canvas.width, s.canvas.height);
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 4; i++) {
      if ((t * 2 + i) % 1 < 0.5) P(1086 + i * 60, 54, 4, 4, '#d65a4f');
    }
  }
}
