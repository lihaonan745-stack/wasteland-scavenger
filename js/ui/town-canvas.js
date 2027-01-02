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
  DEFENSE_TOWER_X,
  BARRICADE_X,
  WIRE_X,
  GUARD_MIN_X,
  GUARD_MAX_X,
  ZOMBIE_MIN_X,
  ZOMBIE_MAX_X,
  ZOMBIE_DYING_DURATION,
  clampFootY,
  clampGuardX,
  clampZombieX,
  tickTownSim,
  syncAndTickZombies,
  staggerZombie,
  getTownSimDebug,
  normalizeRole,
  describeVillager,
  triggerVillagerWave,
  isVillagerWarming,
  VILLAGER_ROLE_LABEL,
  CAMPFIRE_X,
  spawnLootCrate,
  openLootCrate,
  getLootDebug,
  LOOT_BEAMS,
  LOOT_CRATE_MAX,
  LOOT_X_MIN,
  LOOT_X_MAX,
  LOOT_AUTO_CARRY_DELAY,
  setLootAutoCarryDelayForTest as setSimLootDelay,
  getLootAutoCarryDelay,
  WAREHOUSE_DROP_X,
  WAREHOUSE_DROP_Y,
  COMPANION_VISUAL_IDS,
  COMPANION_BODY,
  syncCompanions,
  triggerCompanionJoy,
  getCompanionDebug,
  DRONE_SHADOW_Y,
} from '../engine/town-sim.js';
import { getBuildingUnlockState, getAllUnlockStates } from './unlock-state.js';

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

// v5.2/v5.5 各可见建筑在逻辑像素世界中的屋顶锚点（随视觉档位与待建基座动态调整高度）
export const BUILDING_LABEL_ANCHORS = {
  greenhouse: (st) => {
    const u = getBuildingUnlockState(st, 'greenhouse');
    if (u.state === 'foundation') return { x: 118, y: BUILDING_BASE_Y - 14 };
    if (u.visualTier <= 1) return { x: 118, y: BUILDING_BASE_Y - 26 };
    if (u.visualTier === 2) return { x: 118, y: 112 };
    return { x: 118, y: 100 };
  },
  water_tower: (st) => {
    const u = getBuildingUnlockState(st, 'water_tower');
    if (u.state === 'foundation') return { x: 209, y: 94 - 14 };
    const h = Math.min(72, 26 + u.visualTier * 11);
    return { x: 209, y: 94 - h };
  },
  well: (st) => {
    const u = getBuildingUnlockState(st, 'well');
    if (u.state === 'foundation') return { x: 266, y: BUILDING_BASE_Y - 14 };
    if (u.visualTier <= 1) return { x: 266, y: BUILDING_BASE_Y - 28 };
    if (u.visualTier === 2) return { x: 280, y: BUILDING_BASE_Y - 52 };
    return { x: 280, y: BUILDING_BASE_Y - 70 };
  },
  scrapyard: (st) => {
    const u = getBuildingUnlockState(st, 'scrapyard');
    if (u.state === 'foundation') return { x: 382, y: BUILDING_BASE_Y - 14 };
    if (u.visualTier <= 1) return { x: 382, y: BUILDING_BASE_Y - 28 };
    if (u.visualTier === 2) return { x: 382, y: BUILDING_BASE_Y - 46 };
    return { x: 382, y: BUILDING_BASE_Y - 62 };
  },
  warehouse: (st) => {
    const u = getBuildingUnlockState(st, 'warehouse');
    if (u.visualTier <= 1) return { x: 518, y: 74 };
    return { x: 518, y: 54 };
  },
  barracks: (st) => {
    const u = getBuildingUnlockState(st, 'barracks');
    if (u.visualTier <= 1) return { x: 526, y: BUILDING_BASE_Y - 28 };
    if (u.visualTier === 2) return { x: 526, y: BUILDING_BASE_Y - 50 };
    return { x: 526, y: BUILDING_BASE_Y - 70 };
  },
  fusion_grid: (st) => {
    const u = getBuildingUnlockState(st, 'fusion_grid');
    if (u.state === 'foundation') return { x: 580, y: 88 - 14 };
    const h = Math.min(62, 18 + u.visualTier * 9);
    return { x: 580, y: 88 - h };
  },
  partsFactory: (st) => {
    const u = getBuildingUnlockState(st, 'partsFactory');
    if (u.state === 'foundation') return { x: 647, y: BUILDING_BASE_Y - 14 };
    if (u.visualTier <= 1) return { x: 647, y: BUILDING_BASE_Y - 30 };
    if (u.visualTier === 2) return { x: 647, y: BUILDING_BASE_Y - 58 };
    return { x: 647, y: BUILDING_BASE_Y - 72 };
  },
  research: (st) => {
    const u = getBuildingUnlockState(st, 'research');
    if (u.state === 'foundation') return { x: 746, y: BUILDING_BASE_Y - 14 };
    if (u.visualTier <= 1) return { x: 746, y: BUILDING_BASE_Y - 30 };
    if (u.visualTier === 2) return { x: 746, y: BUILDING_BASE_Y - 52 };
    return { x: 746, y: BUILDING_BASE_Y - 68 };
  },
  tactical: (st) => {
    const u = getBuildingUnlockState(st, 'tactical');
    if (u.state === 'foundation') return { x: 845, y: BUILDING_BASE_Y - 14 };
    if (u.visualTier <= 1) return { x: 845, y: BUILDING_BASE_Y - 28 };
    if (u.visualTier === 2) return { x: 845, y: BUILDING_BASE_Y - 46 };
    return { x: 845, y: BUILDING_BASE_Y - 60 };
  },
  ark: (st) => {
    const u = getBuildingUnlockState(st, 'ark');
    if (u.state === 'foundation') return { x: 948, y: BUILDING_BASE_Y - 16 };
    const h = 28 + u.visualTier * 15;
    return { x: 948, y: BUILDING_BASE_Y - h };
  },
  orbital_beacon: (st) => {
    const u = getBuildingUnlockState(st, 'orbital_beacon');
    if (u.state === 'foundation') return { x: 1024, y: 104 - 14 };
    const h = Math.min(92, 24 + u.visualTier * 14);
    return { x: 1024, y: 104 - h };
  },
  defense: (st) => {
    const u = getBuildingUnlockState(st, 'defense');
    if (u.visualTier <= 1) return { x: DEFENSE_TOWER_X + 18, y: BUILDING_BASE_Y - 44 };
    if (u.visualTier === 2) return { x: DEFENSE_TOWER_X + 18, y: 62 };
    return { x: DEFENSE_TOWER_X + 18, y: 46 };
  },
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

/* ───────── v5.5 荒地 / 施工基座 / 逐级进化渲染原语 ───────── */
function wastelandPatch(P, x, base, w, seed = 1) {
  for (let i = 0; i < Math.max(3, Math.floor(w / 18)); i++) {
    const rx = x + 6 + Math.floor(rnd(seed * 31 + i * 17) * Math.max(8, w - 16));
    const ry = base - 2 - Math.floor(rnd(seed * 13 + i * 7) * 8);
    if (i % 3 === 0) {
      P(rx, ry, 3, 2, '#4d463e');
      P(rx + 1, ry, 1, 1, '#665e53');
    } else {
      P(rx, ry + 1, 1, 2, SOIL.scrub);
      P(rx + 2, ry, 1, 3, SOIL.scrubHi);
    }
  }
  if (w >= 48) {
    const bx = x + Math.floor(w * 0.36);
    P(bx, base - 3, 12, 2, '#4a3d33');
    P(bx + 2, base - 4, 5, 1, '#5e4b3d');
  }
}

function constructionFoundation(P, x, base, w, seed = 1) {
  const padX = x + 2;
  const padW = Math.max(24, w - 4);
  P(padX - 1, base, padW + 2, 3, SH);
  box(P, padX, base - 7, padW, 7, '#4f4c46', LINE);
  P(padX + 1, base - 6, padW - 2, 2, '#6c6860');
  for (let sx = padX + 10; sx < padX + padW - 4; sx += 12) {
    P(sx, base - 5, 1, 4, '#3c3a35');
  }
  for (const px of [padX + 1, padX + padW - 4]) {
    P(px, base - 13, 3, 7, '#1d1f22');
    P(px + 1, base - 13, 1, 2, '#e0a93e');
    P(px + 1, base - 9, 1, 2, '#e0a93e');
  }
  if (padW >= 34) {
    P(padX + 4, base - 11, padW - 8, 1, 'rgba(224, 169, 62, 0.45)');
  }
  const crateX = padX + Math.max(6, Math.floor(padW * 0.22));
  box(P, crateX, base - 13, 10, 6, '#7a5d3d', LINE_RUST);
  P(crateX + 1, base - 12, 8, 1, '#9c7850');
  if (padW >= 54) {
    const steelX = padX + padW - 24;
    P(steelX, base - 10, 14, 2, '#5c636a');
    P(steelX + 2, base - 12, 12, 2, '#737c85');
    P(steelX + 4, base - 9, 10, 1, '#8c5338');
  } else if (seed % 2 === 0 && padW >= 34) {
    P(padX + padW - 14, base - 9, 8, 2, '#5c636a');
  }
}

function scaffoldTier(P, x, base, w, h) {
  P(x, base - h, 2, h, '#5b6168');
  P(x + w - 2, base - h, 2, h, '#5b6168');
  for (let y = base - h; y < base - 4; y += 10) {
    P(x, y, w, 1, '#6b727a');
    P(x + 2, y + 4, w - 4, 1, 'rgba(130, 118, 92, 0.55)');
  }
  for (let xx = x + 2; xx < x + w - 4; xx += 6) {
    P(xx, base - 3, 3, 2, '#d9a441');
  }
}

/* ───────── 工业废土建筑群（全部底边对齐 BUILDING_BASE_Y = 152，按 4 态演进） ───────── */
function greenhouseStatic(P, u) {
  const x = 66, w = 80, base = BUILDING_BASE_Y;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, 112, 11); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, 112, 11); return; }

  const tier = u.visualTier;
  const bedW = tier <= 1 ? 54 : w;
  P(x - 2, base, bedW + 4, 3, SH);
  box(P, x, base - 24, bedW, 24, '#3b2e22', LINE_RUST);
  const rows = tier <= 1 ? 2 : 3;
  for (let r = 0; r < rows; r++) P(x + 2, base - 21 + r * 8, bedW - 4, 5, r % 2 ? '#2f241a' : '#35291e');

  if (tier <= 1) {
    const sx = x + 58;
    P(sx, base - 20, 2, 20, '#5a4634');
    P(sx + 20, base - 16, 2, 16, '#5a4634');
    box(P, sx - 2, base - 22, 26, 4, '#5e6b62', LINE);
    P(sx + 4, base - 10, 12, 10, '#6e563c');
    return;
  }

  const gx = 150, gw = 32, gy = base - (tier >= 3 ? 52 : 46);
  P(gx + 1, base, gw, 3, SH);
  box(P, gx, gy + 12, gw, base - (gy + 12), '#3e4c49', LINE);
  for (let i = 4; i < gw - 2; i += 6) P(gx + i, gy + 13, 1, base - (gy + 14), '#2d3735');
  P(gx + 2, gy + 15, gw - 4, 16, tier >= 3 ? 'rgba(156, 206, 178, 0.32)' : 'rgba(138, 174, 168, 0.25)');
  P(gx + 3, gy + 17, 12, 2, 'rgba(218, 232, 224, 0.4)');
  box(P, gx - 1, gy + 4, gw + 2, 9, tier >= 3 ? '#58706a' : '#516360', LINE);
  P(gx + 1, gy + 2, gw - 2, 4, '#6b857e');
  P(gx + 3, gy + 3, gw - 6, 1, '#9ab5ad');
  for (let i = 5; i < gw - 2; i += 6) P(gx + i, gy + 3, 1, 9, '#394644');
  blastDoor(P, gx + 10, base - 16, 12, 16, '#434d4a');
  if (tier >= 3) {
    box(P, gx - 8, base - 18, 8, 18, '#3f6a7d', LINE);
    P(gx - 7, base - 16, 6, 2, '#6cb0cc');
    box(P, gx + 4, gy - 4, 24, 6, '#233b4a', LINE);
    P(gx + 6, gy - 3, 20, 2, '#4e8aa6');
    lamps.push({ x: gx + 16, y: gy + 22, r: 34, c: '240, 200, 108', a: 0.22 });
  } else {
    lamps.push({ x: gx + 16, y: gy + 24, r: 26, c: '224, 175, 92', a: 0.16 });
  }
}

function wellStatic(P, u) {
  const x = 230, base = BUILDING_BASE_Y;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, 76, 17); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, 76, 17); return; }

  const tier = u.visualTier;
  if (tier <= 1) {
    P(x + 6, base, 48, 3, SH);
    concreteWall(P, x + 8, base - 16, 24, 16, '#575854', '#40413e', '#323330');
    box(P, x + 16, base - 24, 4, 8, '#4a555e', LINE);
    P(x + 12, base - 22, 8, 2, '#7d8a94');
    box(P, x + 36, base - 14, 14, 14, '#2f586b', LINE);
    P(x + 37, base - 13, 12, 2, '#548fa8');
    return;
  }

  P(x + 2, base, 72, 3, SH);
  concreteWall(P, x + 4, base - (tier >= 3 ? 26 : 22), 32, tier >= 3 ? 26 : 22, '#575854', '#40413e', '#323330');
  box(P, x + 8, base - 18, 12, 12, '#2f586b', LINE);
  P(x + 9, base - 17, 10, 3, '#548fa8');
  blastDoor(P, x + 22, base - 15, 10, 15, '#3b4348');

  const tx = x + 40;
  const h = tier >= 3 ? 66 : 48;
  const top = base - h;
  P(tx + 4, top + 24, 3, h - 24, '#4e3c30');
  P(tx + 24, top + 24, 3, h - 24, '#4e3c30');
  for (let y = top + 28; y < base - 4; y += 10) P(tx + 6, y, 19, 1, '#5d4739');
  P(tx + 14, top + 24, 2, h - 24, '#496a78');
  panel(P, tx, top, 31, 24, '#5a6b73', '#49585f', LINE);
  P(tx + 2, top + 2, 27, 2, '#7d929c');
  P(tx + 3, top + 14, 10, 2, '#6b4733');
  box(P, tx + 2, top - 4, 27, 5, '#434a50', LINE);
  P(tx + 12, top - 7, 7, 3, '#6b4733');
  if (tier >= 3) {
    P(tx + 2, top + 19, 27, 2, '#b88b3a');
    P(tx + 15, top - 14, 2, 7, '#7d929c');
    P(tx + 14, top - 15, 4, 2, '#62c3e8');
    box(P, x + 6, base - 34, 14, 8, '#3f5b69', LINE);
    lamps.push({ x: x + 27, y: base - 16, r: 28, c: '110, 195, 224', a: 0.18 });
  } else {
    lamps.push({ x: x + 27, y: base - 14, r: 20, c: '215, 165, 86', a: 0.14 });
  }
}

function scrapStatic(P, u) {
  const x = 346, base = BUILDING_BASE_Y;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, 98, 23); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, 98, 23); return; }

  const tier = u.visualTier;
  if (tier <= 1) {
    P(x + 2, base, 76, 3, SH);
    panel(P, x, base - 24, 44, 24, '#55524c', '#43403b', LINE);
    steelRoof(P, x - 2, base - 28, 48, 5, '#494e54', '#636a72', '#7d4d32');
    blastDoor(P, x + 16, base - 16, 12, 16, '#3d4247');
    box(P, x + 48, base - 12, 14, 12, '#694f37', LINE_RUST);
    box(P, x + 64, base - 8, 12, 8, '#4a5c63', LINE);
    return;
  }

  P(x + 2, base, 98, 3, SH);
  const bodyH = tier >= 3 ? 44 : 38;
  panel(P, x, base - bodyH, 62, bodyH, '#55524c', '#43403b', LINE);
  steelRoof(P, x - 3, base - bodyH - 8, 68, 10, '#494e54', '#636a72', '#7d4d32');
  winLit(P, x + 8, base - 26, 12, 9, true);
  blastDoor(P, x + 36, base - 22, 18, 22, '#3d4247');
  box(P, x + 52, base - bodyH - 22, 6, 16, '#3e4246', LINE);
  chimneys.push([x + 55, base - bodyH - 24]);
  P(x + 64, base - 26, 2, 26, '#484c50');
  P(x + 92, base - 26, 2, 26, '#484c50');
  steelRoof(P, x + 62, base - 30, 34, 6, '#4e4841', '#6b635a', '#7d4d32');
  box(P, x + 68, base - 12, 14, 12, '#694f37', LINE_RUST);
  P(x + 70, base - 10, 10, 2, '#87684a');
  box(P, x + 83, base - 16, 10, 16, '#4a5c63', LINE);
  P(x + 84, base - 10, 8, 2, '#6b4733');
  if (tier >= 3) {
    box(P, x + 10, base - bodyH - 20, 6, 14, '#3e4246', LINE);
    chimneys.push([x + 13, base - bodyH - 22]);
    P(x + 2, base - 3, 58, 2, '#b88b3a');
    box(P, x + 66, base - 20, 14, 8, '#596066', LINE);
    P(x + 60, base - bodyH - 12, 34, 3, '#70634d');
    P(x + 91, base - bodyH - 12, 2, 16, '#50565c');
    winLit(P, x + 24, base - 36, 12, 7, true);
    lamps.push({ x: x + 78, y: base - 22, r: 36, c: '245, 190, 96', a: 0.26 });
  } else {
    box(P, x + 66, base - 20, 11, 8, '#596066', LINE);
    lamps.push({ x: x + 78, y: base - 22, r: 30, c: '240, 178, 86', a: 0.22 });
  }
  lamps.push({ x: x + 14, y: base - 22, r: 22, c: '230, 165, 80', a: 0.16 });
}

function warehouseStatic(P, u) {
  const tier = u?.visualTier || 1;
  const x = 472, base = 98, w = tier <= 1 ? 64 : 96;
  const h = tier <= 1 ? 22 : 38;
  P(x + 2, base, w - 2, 3, SH);
  panel(P, x, base - h, w, h, '#464d52', '#373d42', LINE);
  steelRoof(P, x - 2, base - h - 6, w + 4, 7, '#383d42', '#525961', '#6e4733');
  if (tier <= 1) {
    blastDoor(P, x + 20, base - 14, 18, 14, '#363b40');
    return;
  }
  box(P, x + 30, base - 24, 34, 24, '#363b40', LINE);
  for (let y = base - 22; y < base - 2; y += 3) P(x + 31, y, 32, 1, '#4b5259');
  winLit(P, x + 8, base - 26, 14, 7, false);
  winLit(P, x + 72, base - 26, 14, 7, true);
  P(x + 32, base - 28, 30, 2, '#b88b3a');
  if (tier >= 3) {
    box(P, x + 14, base - h - 10, 28, 5, '#233845', LINE);
    P(x + 16, base - h - 9, 24, 2, '#4a859e');
  }
}

function containerDorm(P, x, y, w, h, body, rib, rust, lit) {
  panel(P, x, y, w, h, body, rib, LINE);
  P(x + 1, y + 1, w - 2, 2, 'rgba(255,255,255,0.12)');
  P(x + 4, y + h - 4, 10, 3, rust);
  if (lit) winLit(P, x + 6, y + 6, 8, 6, true);
  else winLit(P, x + 6, y + 6, 8, 6, false);
  if (w >= 40) blastDoor(P, x + w - 16, y + h - 16, 10, 16, '#363b40');
}

function barracksStatic(P, litCount, u) {
  const base = BUILDING_BASE_Y;
  const tier = u?.visualTier || 1;
  containerDorm(P, 466, base - 24, 42, 24, '#4e5848', '#3e473a', '#6b4733', litCount > 0);
  if (tier >= 2 || litCount > 1) {
    containerDorm(P, 510, base - 26, 44, 26, '#485560', '#39444e', '#6e4a35', litCount > 1);
  }
  if (tier >= 2) {
    containerDorm(P, 556, base - 22, 38, 22, '#62483c', '#4f382e', '#40342e', litCount > 2);
    panel(P, 474, base - 46, 38, 22, '#5a554c', '#47433b', LINE);
    steelRoof(P, 472, base - 50, 42, 5, '#3b4046', '#565c63', '#754b34');
    winLit(P, 482, base - 39, 9, 6, litCount > 3);
    winLit(P, 496, base - 39, 9, 6, false);
    box(P, 518, base - 38, 9, 8, '#696e73', LINE);
    P(520, base - 36, 5, 4, '#2f3338');
    panel(P, 546, base - 44, 40, 22, '#475249', '#38423a', LINE);
    steelRoof(P, 544, base - 48, 44, 5, '#3e4246', '#585e64', '#7a4f34');
    winLit(P, 554, base - 37, 8, 6, litCount > 4);
    winLit(P, 568, base - 37, 8, 6, litCount > 5);
  }
  if (tier >= 3) {
    panel(P, 496, base - 66, 48, 20, '#4f5d66', '#3d4850', LINE);
    steelRoof(P, 494, base - 70, 52, 5, '#3a4046', '#5b646e', '#754b34');
    winLit(P, 504, base - 59, 9, 6, true);
    winLit(P, 518, base - 59, 9, 6, true);
    winLit(P, 531, base - 59, 8, 6, true);
    P(540, base - 82, 2, 16, '#626a73');
    P(536, base - 76, 10, 1, '#7a848e');
    lamps.push({ x: 520, y: base - 56, r: 30, c: '240, 186, 98', a: 0.2 });
  } else if (tier >= 2) {
    P(540, base - 56, 2, 30, '#4f555c');
    P(536, base - 50, 10, 1, '#5d646b');
  }
  box(P, 526, base - 8, 8, 9, '#4c4640', LINE);
  P(527, base - 7, 6, 1, '#6b4733');
  lamps.push({ x: 530, y: base - 10, r: 42, c: '235, 148, 56', a: 0.24 });
  lamps.push({ x: 486, y: base - 14, r: 22, c: '220, 165, 86', a: 0.14 });
}

function factoryStatic(P, u) {
  const x = 606, base = BUILDING_BASE_Y;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, 82, 29); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, 82, 29); return; }

  const tier = u.visualTier;
  if (tier <= 1) {
    P(x + 2, base, 60, 3, SH);
    panel(P, x + 8, base - 26, 54, 26, '#565550', '#42413d', LINE);
    steelRoof(P, x + 6, base - 31, 58, 6, '#42474d', '#5c6269', '#6e4733');
    blastDoor(P, x + 28, base - 18, 16, 18, '#3b4046');
    winLit(P, x + 12, base - 20, 10, 7, true);
    lamps.push({ x: x + 36, y: base - 16, r: 20, c: '228, 174, 88', a: 0.14 });
    return;
  }

  P(x + 2, base, 82, 3, SH);
  concreteWall(P, x, base - 50, 82, 50, '#595854', '#444340', '#333230');
  steelRoof(P, x - 2, base - 60, 42, 12, '#42474d', '#5c6269', '#6e4733');
  steelRoof(P, x + 38, base - 56, 46, 8, '#3d4247', '#555b61', '#6e4733');
  winLit(P, x + 8, base - 38, 14, 9, true);
  winLit(P, x + 58, base - 38, 16, 9, true);
  blastDoor(P, x + 30, base - 26, 20, 26, '#3b4046');
  box(P, x + 68, base - 78, 7, 24, '#3d4146', LINE);
  P(x + 67, base - 80, 9, 3, '#585d63');
  chimneys.push([x + 71, base - 82]);
  if (tier >= 3) {
    box(P, x + 10, base - 76, 7, 18, '#3d4146', LINE);
    P(x + 9, base - 78, 9, 3, '#585d63');
    chimneys.push([x + 13, base - 80]);
    P(x + 2, base - 3, 78, 2, '#b88b3a');
    winLit(P, x + 30, base - 46, 22, 6, true);
    lamps.push({ x: x + 40, y: base - 28, r: 38, c: '240, 186, 92', a: 0.24 });
  } else {
    P(x + 2, base - 2, 78, 2, '#b88b3a');
    lamps.push({ x: x + 40, y: base - 26, r: 30, c: '228, 174, 88', a: 0.18 });
  }
}

function researchStatic(P, u) {
  const x = 708, base = BUILDING_BASE_Y;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, 76, 37); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, 76, 37); return; }

  const tier = u.visualTier;
  if (tier <= 1) {
    P(x + 6, base, 60, 3, SH);
    concreteWall(P, x + 8, base - 26, 56, 26, '#5a6063', '#454a4d', '#34383b');
    steelRoof(P, x + 6, base - 31, 60, 6, '#3c454c', '#54616b', '#5d4739');
    box(P, x + 14, base - 20, 18, 10, '#1b2b33', LINE);
    P(x + 16, base - 18, 14, 6, '#2e6e80');
    blastDoor(P, x + 40, base - 16, 12, 16, '#3d4a52');
    lamps.push({ x: x + 23, y: base - 15, r: 20, c: '90, 180, 200', a: 0.14 });
    return;
  }

  P(x + 2, base, 76, 3, SH);
  concreteWall(P, x, base - 44, 76, 44, '#5a6063', '#454a4d', '#34383b');
  steelRoof(P, x - 2, base - 50, 80, 7, '#3c454c', '#54616b', '#5d4739');
  box(P, x + 8, base - 62, 26, 12, '#223644', LINE);
  for (let i = 12; i < 32; i += 6) P(x + i, base - 61, 1, 10, '#3a596e');
  P(x + 9, base - 60, 24, 2, '#3d637d');
  box(P, x + 8, base - 30, 24, 14, '#1b2b33', LINE);
  P(x + 10, base - 28, 20, 10, '#2e6e80');
  P(x + 12, base - 26, 8, 2, '#78c6d6');
  P(x + 12, base - 22, 14, 1, '#5ca8ba');
  blastDoor(P, x + 40, base - 22, 14, 22, '#3d4a52');
  winLit(P, x + 58, base - 30, 11, 10, false);
  if (tier >= 3) {
    box(P, x + 40, base - 66, 28, 16, '#485a63', LINE);
    P(x + 44, base - 61, 20, 6, '#3996ad');
    P(x + 46, base - 59, 14, 2, '#9ce8f7');
    lamps.push({ x: x + 20, y: base - 23, r: 34, c: '90, 200, 225', a: 0.24 });
  } else {
    lamps.push({ x: x + 20, y: base - 23, r: 26, c: '90, 180, 200', a: 0.16 });
  }
}

function tacticalStatic(P, u) {
  const x = 806, base = BUILDING_BASE_Y;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, 78, 41); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, 78, 41); return; }

  const tier = u.visualTier;
  if (tier <= 1) {
    P(x + 4, base, 64, 3, SH);
    concreteWall(P, x + 6, base - 24, 54, 24, '#53514b', '#3f3d38', '#302f2b');
    steelRoof(P, x + 4, base - 29, 58, 6, '#3f473e', '#555f53', '#664a35');
    blastDoor(P, x + 24, base - 16, 14, 16, '#3a3e42');
    for (let i = 0; i < 2; i++) box(P, x + 48 + i * 8, base - 8, 9, 6, '#6f6551', LINE_RUST);
    return;
  }

  P(x + 2, base, 78, 3, SH);
  concreteWall(P, x, base - 38, 78, 38, '#53514b', '#3f3d38', '#302f2b');
  steelRoof(P, x - 3, base - 45, 84, 8, '#3f473e', '#555f53', '#664a35');
  for (let i = 0; i < 74; i += 6) P(x + 2 + i, base - 37, 4, 3, i % 12 === 0 ? '#454f3d' : '#363d30');
  winLit(P, x + 8, base - 28, 12, 8, true);
  blastDoor(P, x + 30, base - 24, 18, 24, '#3a3e42');
  for (let i = 0; i < 3; i++) box(P, x + 52 + i * 8, base - 9, 9, 7, '#6f6551', LINE_RUST);
  box(P, x + 56, base - 15, 9, 7, '#7a6f59', LINE_RUST);
  if (tier >= 3) {
    box(P, x + 16, base - 58, 44, 14, '#475045', LINE);
    winLit(P, x + 24, base - 54, 28, 5, true);
    P(x + 68, base - 64, 2, 20, '#6c747c');
    P(x + 67, base - 66, 4, 2, '#e09f3e');
    lamps.push({ x: x + 39, y: base - 26, r: 30, c: '235, 178, 92', a: 0.2 });
  } else {
    lamps.push({ x: x + 39, y: base - 22, r: 22, c: '220, 168, 86', a: 0.14 });
  }
}

function arkStatic(P, u) {
  const x = 904, w = 88, base = BUILDING_BASE_Y;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, w, 53); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, w, 53); return; }

  const stage = u.visualTier;
  P(x + 2, base, w - 2, 3, SH);
  if (stage === 1) {
    concreteWall(P, x, base - 24, w, 24, '#565856', '#404240', '#2e302e');
    scaffoldTier(P, x + 8, base - 24, w - 16, 16);
    box(P, x + 26, base - 18, 36, 18, '#363a3e', LINE);
    P(x + 28, base - 3, 32, 2, '#b88b3a');
    return;
  }
  if (stage === 2) {
    concreteWall(P, x, base - 46, w, 46, '#565856', '#404240', '#2e302e');
    scaffoldTier(P, x + 8, base - 46, w - 16, 18);
    box(P, x + 24, base - 28, 40, 28, '#363a3e', LINE);
    P(x + 43, base - 26, 2, 26, '#232629');
    P(x + 26, base - 3, 36, 2, '#b88b3a');
    return;
  }

  concreteWall(P, x, base - 58, w, 58, '#565856', '#404240', '#2e302e');
  box(P, x + 24, base - 30, 40, 30, '#363a3e', LINE);
  P(x + 26, base - 28, 36, 2, '#51575e');
  P(x + 43, base - 28, 2, 28, '#232629');
  P(x + 26, base - 3, 36, 2, '#b88b3a');
  P(x + 8, base - 46, 12, 4, '#b88b3a');
  P(x + w - 20, base - 46, 12, 4, '#b88b3a');
  box(P, x + 6, base - 76, w - 12, 20, '#4b4e4e', LINE);
  P(x + 8, base - 75, w - 16, 2, '#696e6e');
  if (stage === 3) {
    scaffoldTier(P, x + 16, base - 76, w - 32, 14);
    box(P, x + 36, base - 50, 16, 6, '#23363b', LINE);
    P(x + 38, base - 48, 12, 2, '#4ea6ad');
    return;
  }
  box(P, x + 18, base - 90, 52, 16, '#3e4244', LINE);
  winLit(P, x + 26, base - 85, 36, 5, true);
  box(P, x + 36, base - 50, 16, 6, '#23363b', LINE);
  P(x + 38, base - 48, 12, 2, '#69c2c9');
  if (stage >= 5) {
    P(x + 43, base - 108, 2, 18, '#697078');
    P(x + 38, base - 102, 12, 1, '#585f66');
    P(x + 42, base - 110, 4, 2, '#69e0e8');
    lamps.push({ x: x + 44, y: base - 48, r: 46, c: '105, 200, 210', a: 0.22 });
    lamps.push({ x: x + 44, y: base - 26, r: 44, c: '240, 182, 92', a: 0.24 });
  } else {
    P(x + 43, base - 98, 2, 8, '#585f66');
    lamps.push({ x: x + 44, y: base - 26, r: 40, c: '228, 172, 86', a: 0.19 });
  }
}

/* ───────── 3 座硬朗工业废土奇观（0阶待建空基座 → 1..5阶逐层长高） ───────── */
function waterTower(P, u) {
  const x = 190, base = 94;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, 38, 61); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, 38, 61); return; }

  const stage = u.visualTier;
  P(x + 4, base, 30, 2, SH);
  if (stage === 1) {
    box(P, x + 2, base - 10, 34, 10, '#4f514f', LINE);
    scaffoldTier(P, x + 6, base - 10, 26, 18);
    return;
  }
  const drawH = Math.min(72, 26 + stage * 11);
  const top = base - drawH;
  for (const lx of [x + 8, x + 28]) P(lx, top + 22, 3, drawH - 22, '#4e3c30');
  for (let y = top + 28; y < base - 2; y += 9) P(x + 11, y, 17, 1, '#5d4739');
  if (stage === 2) {
    scaffoldTier(P, x + 5, top + 4, 28, 18);
    return;
  }
  panel(P, x + 3, top + 4, 32, 20, '#50646c', '#405057', LINE);
  P(x + 5, top + 6, 28, 2, '#738d96');
  P(x + 17, top + 24, 2, drawH - 24, '#4c8ca1');
  if (stage >= 4) {
    box(P, x + 6, top, 26, 5, '#3b4247', LINE);
    P(x + 8, top + 12, 22, 3, '#38768c');
  }
  if (stage >= 5) {
    P(x + 10, top + 13, 18, 1, '#84e4f5');
    P(x + 18, top - 6, 2, 6, '#7a8a94');
    lamps.push({ x: x + 19, y: top + 12, r: 28, c: '90, 210, 232', a: 0.22 });
  }
}

function fusionGrid(P, u) {
  const x = 560, base = 88;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, 40, 71); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, 40, 71); return; }

  const stage = u.visualTier;
  P(x + 2, base, 36, 2, SH);
  box(P, x, base - 10, 40, 10, '#41464a', LINE);
  if (stage === 1) {
    scaffoldTier(P, x + 5, base - 10, 30, 16);
    return;
  }
  const h = Math.min(62, 18 + stage * 9);
  const top = base - h;
  box(P, x + 5, top + 4, 30, h - 14, '#4a5358', LINE);
  if (stage === 2) {
    scaffoldTier(P, x + 8, top + 4, 24, 10);
    return;
  }
  box(P, x + 10, top + 8, 20, Math.max(8, h - 22), '#1f393e', LINE);
  if (stage >= 3) {
    P(x + 12, top + 10, 16, Math.max(4, h - 26), stage >= 5 ? '#5ecfd1' : '#3d8f91');
  }
  if (stage >= 4) {
    P(x + 14, top + 12, 12, 2, '#99e2e0');
    box(P, x + 4, top, 32, 5, '#b88b3a', LINE);
  }
  if (stage >= 5) {
    lamps.push({ x: x + 20, y: top + 18, r: 34, c: '90, 224, 226', a: 0.25 });
  }
}

function signalTower(P, u) {
  const x = 1004, base = 104;
  if (!u || u.state === 'locked') { wastelandPatch(P, x, base, 38, 83); return; }
  if (u.state === 'foundation') { constructionFoundation(P, x, base, 38, 83); return; }

  const stage = u.visualTier;
  P(x + 4, base, 30, 2, SH);
  box(P, x + 6, base - 10, 28, 10, '#4f514f', LINE);
  if (stage === 1) {
    scaffoldTier(P, x + 10, base - 10, 20, 18);
    return;
  }
  const h = Math.min(92, 24 + stage * 14);
  const top = base - h;
  for (let y = top + 12; y < base - 10; y += 8) {
    const t = (y - top) / Math.max(1, base - top);
    const w = Math.round(8 + t * 14);
    const lx = x + 20 - Math.floor(w / 2);
    P(lx, y, 2, 8, '#555c63');
    P(lx + w - 2, y, 2, 8, '#555c63');
    P(lx, y + 4, w, 1, '#444a50');
  }
  if (stage >= 3) {
    box(P, x + 12, top + 8, 16, 5, '#42474d', LINE);
  }
  if (stage >= 4) {
    P(x + 19, top - 4, 2, 12, '#6d757d');
    P(x + 14, top + 2, 12, 1, '#6d757d');
  }
  if (stage >= 5) {
    P(x + 19, top - 8, 2, 16, '#87919c');
    lamps.push({ x: x + 20, y: top - 4, r: 28, c: '240, 110, 96', a: 0.22 });
  }
}

/* ───────── 右侧防线静态件（随营地进度 Tier 1 简易哨棚 → Tier 2/3 重装探照灯塔） ───────── */
function defenseStatic(P, u, powered = false) {
  const tx = DEFENSE_TOWER_X;
  const base = BUILDING_BASE_Y;
  const tier = u?.visualTier || 1;
  if (tier <= 1) {
    P(tx + 6, base - 34, 3, 34, '#5a4734');
    P(tx + 27, base - 34, 3, 34, '#5a4734');
    panel(P, tx + 2, base - 42, 32, 14, '#544e43', '#423d35', LINE);
    steelRoof(P, tx, base - 47, 36, 6, '#3e4246', '#585e64', '#7a4f34');
    winLit(P, tx + 10, base - 38, 14, 5, true);
  } else {
    const topY = tier >= 3 ? 48 : 62;
    P(tx + 4, topY + 24, 4, base - (topY + 24), '#3d4247');
    P(tx + 28, topY + 24, 4, base - (topY + 24), '#3d4247');
    P(tx + 5, topY + 24, 1, base - (topY + 24), '#626a73');
    P(tx + 29, topY + 24, 1, base - (topY + 24), '#626a73');
    for (let y = topY + 36; y < base; y += 14) {
      P(tx + 6, y, 24, 2, '#34383d');
      P(tx + 7, y + 4, 2, 2, '#4a5057');
      P(tx + 25, y + 8, 2, 2, '#4a5057');
    }
    panel(P, tx, topY + 6, 36, 20, '#4d534b', '#3b403a', LINE);
    P(tx + 1, topY + 7, 34, 2, '#6c7569');
    steelRoof(P, tx - 3, topY, 42, 7, '#383d42', '#586069', '#6e4733');
    winLit(P, tx + 6, topY + 11, 18, 7, true);
    box(P, tx + 32, topY + 10, 8, 8, '#4f555c', LINE);
    // v5.7 通电点亮强探照灯：通电时哨塔顶灯为冷白强光 + 光晕，未通电只留昏暗应急黄光
    if (powered) {
      P(tx + 37, topY + 10, 4, 8, '#ffffff');
      P(tx + 36, topY + 9, 6, 10, 'rgba(214, 240, 255, 0.55)');
      lamps.push({ x: tx + 39, y: topY + 14, r: 46, c: '210, 236, 255', a: 0.34 });
    } else {
      P(tx + 38, topY + 11, 2, 6, '#8a6a2c');
      lamps.push({ x: tx + 39, y: topY + 14, r: 16, c: '224, 175, 92', a: 0.12 });
    }
    if (tier >= 3) {
      box(P, BARRICADE_X - 38, base - 10, 14, 10, '#4e5b47', LINE);
      P(BARRICADE_X - 36, base - 8, 10, 2, '#738569');
      P(tx + 2, topY + 23, 32, 2, '#b88b3a');
    }
  }

  for (const [cx, cy, rw] of [[BARRICADE_X + 34, 168, 12], [BARRICADE_X + 58, 183, 10], [BARRICADE_X + 76, 165, 9]]) {
    P(cx, cy, rw, 4, '#171513');
    P(cx + 2, cy + 1, rw - 4, 2, '#2d2621');
    P(cx + 1, cy - 1, 3, 1, '#3d342c');
  }
  for (const [hx, hy] of [[WIRE_X - 8, 156], [WIRE_X + 2, 178], [WIRE_X + 26, 162], [WIRE_X + 38, 186]]) {
    P(hx, hy - 10, 2, 12, '#5a4a3c');
    P(hx + 10, hy - 10, 2, 12, '#5a4a3c');
    P(hx - 2, hy - 5, 16, 2, '#473c32');
    P(hx - 1, hy - 8, 14, 1, '#7a838c');
    P(hx + 2, hy - 9, 2, 1, '#9ca6b0');
    P(hx + 8, hy - 7, 2, 1, '#9ca6b0');
  }
}

// 厚实醒目的多层沙袋掩体 + 铁皮防爆墙（纵贯道路走廊，血月下依然高辨识度）
// v5.7 营地建设 → 防线视觉联动（纯视觉，零数值改动）：
//   fort 0 = 原始沙袋；fort 1（废料拆解场 ≥ Lv.4）加装防爆钢板挡片 + 双层加固沙袋；
//   fort 2（拆解场 ≥ Lv.4 且 战术整备室 ≥ Lv.2）再加一层钢板 + 更多铁丝网拒马。
export function getFortificationLevel(st) {
  const b = (st && st.buildings) || {};
  const scrap = Math.max(0, Math.floor(Number(b.scrapyard) || 0));
  const tac = Math.max(0, Math.floor(Number(b.tactical) || 0));
  if (scrap >= 4 && tac >= 2) return 2;
  if (scrap >= 4) return 1;
  return 0;
}
// v5.7 通电判定：营地电力 > 0，或已建风能电站 / 聚变矩阵
export function isCampPowered(st) {
  const b = (st && st.buildings) || {};
  const w = (st && st.wonders) || {};
  const power = Number(st?.resources?.power) || 0;
  return power > 0 || (Number(b.wind) || 0) >= 1 || (Number(w.fusion_grid) || 0) >= 1;
}

// v5.7 建筑立面屏幕避让用包围盒（世界坐标）：铭牌排布时不得压住「其它建筑」的立面
export function getBuildingFacadeRects(st) {
  const u = getAllUnlockStates(st);
  const base = BUILDING_BASE_Y;
  const out = [];
  for (const [id, site] of Object.entries(BUILDING_SITES)) {
    if (u[id]?.state === 'locked') continue;
    out.push({ id, x: site.x, y: site.y, w: site.w, h: site.h });
  }
  // 集装箱营房（不在 BUILDING_SITES 中，按视觉档位给出立面包围盒）
  const bt = u.barracks?.visualTier || 1;
  out.push({
    id: 'barracks',
    x: 464,
    y: bt >= 3 ? base - 84 : bt >= 2 ? base - 52 : base - 28,
    w: bt >= 2 ? 132 : 92,
    h: bt >= 3 ? 84 : bt >= 2 ? 52 : 28,
  });
  // 哨塔 + 沙袋工事
  const dt = u.defense?.visualTier || 1;
  const topY = dt >= 3 ? 48 : dt === 2 ? 62 : base - 47;
  out.push({ id: 'defense', x: DEFENSE_TOWER_X - 3, y: topY, w: 42, h: base - topY });
  out.push({ id: 'fort', x: BARRICADE_X - 12, y: 144, w: 34, h: 58 });
  return out;
}
function sandbags(P, fort = 0) {
  const bx = BARRICADE_X - 10;
  // 地面阴影与混凝土基条
  P(bx - 2, 146, 18, 56, 'rgba(6,8,10,0.45)');
  // 后层铁皮防爆挡板（黄黑警示斜纹边）
  box(P, bx, 144, 10, 56, '#464d54', LINE);
  for (let y = 148; y < 198; y += 8) {
    P(bx + 1, y, 2, 4, '#d9a441');
    P(bx + 1, y + 4, 2, 4, '#1e2022');
    P(bx + 4, y + 2, 4, 2, '#5d6670');
  }
  // 4 层厚实堆叠沙袋（高对比暖卡其 + 亮顶边，一眼识别为沙袋防线）
  for (let row = 0; row < 6; row++) {
    const y = 146 + row * 9;
    const xShift = (row % 2) * 3;
    // 底排沙袋
    box(P, bx + 4 + xShift, y, 12, 8, '#8a7a5c', '#261e15');
    P(P_X(bx + 5 + xShift, 1, 0, 0), y + 1, 10, 2, '#b39f79');
    P(bx + 5 + xShift, y + 5, 10, 2, '#5e523d');
    // 前排补厚沙袋
    box(P, bx + 1 + (row % 2 ? 0 : 2), y + 4, 11, 7, '#7d6e52', '#261e15');
    P(bx + 2 + (row % 2 ? 0 : 2), y + 5, 9, 1, '#a8946f');
  }
  if (fort >= 1) {
    // 防爆钢板挡片：钉在沙袋墙迎敌面的冷灰钢板 + 铆钉 + 顶部黄黑警示边
    for (let i = 0; i < 3; i++) {
      const py = 148 + i * 18;
      box(P, bx + 10, py, 6, 15, '#5b6570', LINE);
      P(bx + 11, py + 1, 4, 2, '#8794a1');
      P(bx + 11, py + 11, 4, 2, '#3c444d');
      P(bx + 12, py + 5, 1, 1, '#c7d0da');
      P(bx + 14, py + 8, 1, 1, '#c7d0da');
      P(bx + 10, py, 6, 1, '#d9a441');
      P(bx + 10, py + 1, 6, 1, '#1e2022');
    }
    // 双层加固沙袋：墙顶再压一层深卡其沙袋（掩体明显加高加厚）
    for (let i = 0; i < 2; i++) {
      const x = bx - 1 + i * 7;
      box(P, x, 136, 8, 8, '#6f6148', '#261e15');
      P(x + 1, 137, 6, 2, '#94835f');
      P(x + 1, 141, 6, 1, '#4f452f');
    }
    box(P, bx - 2, 143, 14, 2, '#4f452f');
  }
  if (fort >= 2) {
    // 第二层钢板挡片（更靠外、更高，带警示斜纹）
    for (let i = 0; i < 2; i++) {
      const py = 154 + i * 22;
      box(P, bx + 16, py, 6, 18, '#4e5861', LINE);
      P(bx + 17, py + 1, 4, 2, '#7b8894');
      P(bx + 17, py + 14, 4, 2, '#343b42');
      P(bx + 17, py + 6, 2, 2, '#d9a441');
      P(bx + 19, py + 9, 2, 2, '#d9a441');
    }
    // 更多铁丝网拒马（交叉木桩 + 铁丝，铺在沙袋与既有拒马之间）
    for (const [cx, cy] of [[BARRICADE_X + 28, 158], [BARRICADE_X + 46, 180], [BARRICADE_X + 64, 166]]) {
      P(cx, cy - 10, 2, 12, '#5a4a3c');
      P(cx + 10, cy - 10, 2, 12, '#5a4a3c');
      P(cx - 2, cy - 5, 16, 2, '#473c32');
      P(cx - 1, cy - 8, 14, 1, '#7a838c');
      P(cx + 2, cy - 9, 2, 1, '#9ca6b0');
      P(cx + 8, cy - 7, 2, 1, '#9ca6b0');
    }
  }
}

// 沙袋防爆墙上的自动重机枪炮塔（动态绘制带后坐力与枪口焰）
function drawAutoTurret(P, recoilX, muzzleOn, t) {
  const tx = BARRICADE_X - 16 - recoilX;
  const ty = 152;
  // 钢支架底座
  box(P, BARRICADE_X - 14, ty + 10, 14, 6, '#34393e', LINE);
  P(BARRICADE_X - 11, ty + 6, 8, 5, '#464d54');
  // 炮塔装甲机身
  box(P, tx, ty - 2, 16, 10, '#5a636b', LINE);
  P(tx + 1, ty - 1, 14, 2, '#7d8894');
  P(tx + 2, ty + 3, 6, 3, '#b88b3a'); // 警示条
  // 双联重机枪枪管朝右
  box(P, tx + 14, ty, 18, 4, '#2d3136', LINE);
  P(tx + 15, ty + 1, 16, 1, '#68727d');
  P(tx + 28, ty + 1, 3, 2, '#d49a3a');
  // 炮塔顶运行绿/琥珀指示灯
  P(tx + 5, ty - 4, 3, 2, Math.floor(t * 4) % 2 ? '#6ba368' : '#e09f3e');
  if (muzzleOn) {
    P(tx + 32, ty - 5, 12, 14, '#ffcf5c');
    P(tx + 35, ty - 3, 9, 10, '#fff6cc');
    P(tx + 38, ty - 1, 5, 6, '#ffffff');
    P(tx + 44, ty + 1, 5, 3, '#ff8e3c');
  }
}

// 哨塔顶部守望射手（严格站立在当前等级哨塔屋顶上，持续朝右瞄准点射）
function drawTowerGunner(P, muzzleOn, roofY = 48) {
  const gx = DEFENSE_TOWER_X + 18;
  const gy = roofY + 6;
  // 半身守望兵
  box(P, gx - 2, gy - 11, 7, 7, '#4d5c45', LINE);
  P(gx - 1, gy - 10, 5, 2, '#697d5e');
  box(P, gx - 1, gy - 16, 5, 5, '#cca787', LINE);
  P(gx - 2, gy - 17, 7, 2, '#3d4a3a');
  P(gx, gy - 14, 4, 1, '#5ea8c4');
  // 高架狙击/机炮枪管
  P(gx + 3, gy - 9, 13, 2, '#282d33');
  P(gx + 10, gy - 9, 5, 1, '#7a848e');
  if (muzzleOn) {
    P(gx + 16, gy - 13, 10, 9, '#ffd773');
    P(gx + 19, gy - 12, 7, 7, '#fff8d6');
    P(gx + 21, gy - 11, 4, 5, '#ffffff');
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

  warehouseStatic(P, st.u.warehouse);
  greenhouseStatic(P, st.u.greenhouse);
  wellStatic(P, st.u.well);
  scrapStatic(P, st.u.scrapyard);
  barracksStatic(P, st.lit, st.u.barracks);
  factoryStatic(P, st.u.partsFactory);
  researchStatic(P, st.u.research);
  tacticalStatic(P, st.u.tactical);
  arkStatic(P, st.u.ark);
  waterTower(P, st.u.water_tower);
  fusionGrid(P, st.u.fusion_grid);
  signalTower(P, st.u.orbital_beacon);
  defenseStatic(P, st.u.defense, st.powered);
  sandbags(P, st.fort);
}

function staticKey(s, st) {
  const u = getAllUnlockStates(st);
  const parts = Object.keys(u).sort().map(k => `${k}:${u[k].state}:${u[k].visualTier}`);
  return [s.canvas.width, s.canvas.height, Math.ceil((st.survivors || 0) / 2), `fort${getFortificationLevel(st)}`, `pw${isCampPowered(st) ? 1 : 0}`, ...parts].join('|');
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
    u: getAllUnlockStates(st),
    lit: Math.ceil((st.survivors || 0) / 2),
    fort: getFortificationLevel(st),
    powered: isCampPowered(st),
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

/* ───────── v5.6 精绘营地小人：13×24px 硬朗写实比例 + 4 帧步态 + 职业具象物资 + 干活动作 ───────── */
const VILLAGER_W = 13;
const VILLAGER_H = 24;

const VLOOK = {
  farmer: {
    line: '#1b2418', skin: '#c9a585', hair: '#3a2c22',
    hat: '#b9a273', hat2: '#8d784f',            // 遮阳布帽
    top: '#4a6b41', top2: '#628a55', apron: '#2f4a30', // 深绿耐脏围裙
    pants: '#35393c', boot: '#1e1c1a',
  },
  water: {
    line: '#16222b', skin: '#c6a182', hair: '#27262a',
    hat: '#3d5567', hat2: '#58788c',
    top: '#44647d', top2: '#5f86a0', cape: '#2c4454', // 冷灰蓝防水工装 + 披肩
    pants: '#2b3138', boot: '#191c20',
  },
  scavenger: {
    line: '#241a12', skin: '#c09a7b', hair: '#3a2820',
    hat: '#d9732a', hat2: '#f2a44c',            // 铁锈橘黄安全帽
    top: '#5d4a3b', top2: '#7b6350', goggles: '#63b4cf',
    pants: '#302c28', boot: '#1c1815',
  },
  tech: {
    line: '#1b2026', skin: '#cba888', hair: '#2a2826',
    top: '#8d959d', top2: '#adb5bd', scarf: '#4b7382', // 浅灰工装 + 防尘围巾
    goggles: '#63b4cf', badge: '#6fe0e0',
    pants: '#353b43', boot: '#1b1e22',
  },
  idle: {
    line: '#1f1a14', skin: '#c7a283', hair: '#352c25',
    top: '#6b5a41', top2: '#86714f',            // 深卡其
    jacket: '#3f4d60', jacket2: '#56677d',      // 旧牛仔夹克
    pack: '#8f6a3c', pack2: '#b98f58',          // 皮革棕背包（与牛仔夹克明显区分）
    pants: '#2f2d2b', boot: '#1b1917',
  },
  // v6.0 补给搬运者：琥珀反光背心，一眼与营地常驻小人区分
  logistics: {
    line: '#1f1a14', skin: '#c7a283', hair: '#2f2722',
    top: '#5b5f4a', top2: '#73785e',
    vest: '#e09f3e',
    pants: '#2f2d2b', boot: '#1b1917',
  },
};

const GREETINGS = {
  farmer: ['收成还行', '苗长高了', '有新鲜菜'],
  water: ['水够喝', '井水干净', '桶满了'],
  scavenger: ['收到！', '又拆一车', '废铁不少'],
  tech: ['设备正常', '修好了', '零件够用'],
  idle: ['防线稳着呢', '物资够用', '歇会儿'],
};

// 极克制微图标气泡（9×8 像素图标 + 1px 深色衬底，整体 ≤12px）
const BUBBLES = {
  leaf: { rows: ['....gg...', '...gGGg..', '..gGGGg..', '..gGGg...', '.gGg.....', '.gg......', 'g........', '.........'], pal: { g: '#3f6b34', G: '#8fd16a' } },
  drop: { rows: ['....b....', '...bb....', '...bBb...', '..bBBb...', '..bBBb...', '..bBb....', '...b.....', '.........'], pal: { b: '#2f6f8c', B: '#8fd8f2' } },
  gear: { rows: ['...yyy...', '..yYYYy..', '.yYYyYYy.', '..yYyYy..', '.yYYyYYy.', '..yYYYy..', '...yyy...', '.........'], pal: { y: '#7a6238', Y: '#e0b24a' } },
  flame: { rows: ['....o....', '...oo....', '..oOo....', '..oOOo...', '.oOOOo...', '.oOOOo...', '..oOo....', '.........'], pal: { o: '#c45323', O: '#f7d56e' } },
};

function microBubble(P, ctx, x, y, kind, alpha) {
  const def = BUBBLES[kind] || BUBBLES.gear;
  const X = Math.round(x) - 5;
  const Y = Math.round(y) - 9;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  P(X - 1, Y - 1, 11, 10, 'rgba(14, 17, 22, 0.82)');
  def.rows.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx++) {
      const c = row[rx];
      if (c === '.') continue;
      P(X + rx, Y + ry, 1, 1, def.pal[c]);
    }
  });
  ctx.globalAlpha = prev;
}

/**
 * 精绘营地小人。返回实际渲染包围尺寸（供命中检测与 QA 断言）。
 * 坐标：X0 = cx-6（13px 宽），Y0 = footY-24（24px 高，含 1px 深色同类色描边）。
 */
function villager(P, ctx, s, cx, footY, o) {
  const by = Math.round(footY);
  const d = o.dir < 0 ? -1 : 1;
  const look = VLOOK[o.role] || VLOOK.idle;
  const X0 = Math.round(cx) - 6;
  const Y0 = by - VILLAGER_H;
  const moving = !!o.moving;
  const phase = ((Math.floor(o.phase ?? 0) % 4) + 4) % 4;
  const stride = !moving ? 0 : (phase === 0 ? 1 : phase === 2 ? -1 : 0);
  const bob = moving && (phase === 1 || phase === 3) ? -1 : 0;
  const waveProg = o.state === 'wave' ? Math.max(0, Math.min(1, 1 - (o.waveT || 0) / 0.8)) : 0;
  const hop = o.state === 'wave' ? Math.round(Math.sin(Math.PI * waveProg) * 3) : 0;
  const workBeat = Math.floor((o.animT || 0) * 1.6) % 2;
  const warming = o.warming !== undefined ? !!o.warming : (Math.floor((o.animT || 0) * 0.7) % 3 !== 2);

  // 干活动作：农夫弯腰照料、拾荒工俯身焊割、技术员半蹲检修
  let uy = 0;
  let ux = 0;
  if (o.state === 'work') {
    if (o.role === 'farmer') { uy = 2 + workBeat; ux = 1; }
    else if (o.role === 'scavenger') { uy = 1; ux = 1; }
    else if (o.role === 'tech') { uy = 1; ux = 0; }
  }
  const ub = bob + uy - hop;      // 上半身纵向偏移
  const crouch = o.state === 'work' && o.role === 'farmer' ? 2 : (o.state === 'work' ? 1 : 0);

  const m = (x, w) => (d > 0 ? x : VILLAGER_W - x - w);
  const R = (x, y, w, h, c) => P(X0 + m(x, w), Y0 + y, w, h, c);
  const part = (x, y, w, h, c) => { R(x - 1, y - 1, w + 2, h + 2, look.line); R(x, y, w, h, c); };

  drawShadow(ctx, cx, by, 6.6, 2.4, s);

  /* 双腿：4 帧交替迈步（脚底严格贴地；后迈腿先画，前迈腿后画以保证双腿都清晰可辨） */
  const legX = [3, 8];
  const frontIdx = stride > 0 ? 0 : 1;
  const legs = [0, 1].map(i => {
    const isFront = stride !== 0 && i === frontIdx;
    return { x: legX[i] + (stride === 0 ? 0 : (isFront ? 1 : -1)), lift: stride !== 0 && !isFront ? 1 : 0 };
  });
  const legOrder = stride === 0 ? [0, 1] : (frontIdx === 0 ? [1, 0] : [0, 1]);
  for (const i of legOrder) {
    const lg = legs[i];
    const h = 8 - lg.lift - crouch;
    part(lg.x, 23 - h - hop, 2, h, look.pants);
    R(lg.x, 22 - hop, 2, 1, look.boot);
  }

  /* 躯干 */
  part(3 + ux, 8 + ub, 7, 9, look.top);
  R(4 + ux, 9 + ub, 5, 2, look.top2);

  /* 头 */
  part(4 + ux, 1 + ub, 5, 7, look.skin);
  R(4 + ux, 1 + ub, 5, 2, look.hair);
  R(7 + ux, 4 + ub, 1, 1, '#2b2420');   // 1px 眼神：让朝向一眼可辨

  /* 职业外观细节 */
  if (o.role === 'farmer') {
    R(4 + ux, 0 + ub, 5, 2, look.hat2);
    R(2 + ux, 2 + ub, 9, 1, look.hat);       // 宽帽檐
    R(4 + ux, 11 + ub, 5, 6, look.apron);    // 深绿围裙
    R(5 + ux, 9 + ub, 1, 3, look.apron);
    R(8 + ux, 9 + ub, 1, 3, look.apron);
  } else if (o.role === 'water') {
    R(4 + ux, 0 + ub, 5, 2, look.hat);
    R(3 + ux, 2 + ub, 7, 1, look.hat2);
    R(2 + ux, 8 + ub, 9, 3, look.cape);      // 防水披肩
    R(3 + ux, 11 + ub, 7, 1, look.cape);
  } else if (o.role === 'scavenger') {
    R(3 + ux, 0 + ub, 7, 3, look.hat);       // 铁锈橘黄安全帽
    R(2 + ux, 2 + ub, 9, 1, look.hat2);
    R(4 + ux, 4 + ub, 5, 2, look.goggles);   // 护目镜
    R(4 + ux, 6 + ub, 5, 1, '#2a3d47');
  } else if (o.role === 'tech') {
    R(3 + ux, 8 + ub, 7, 2, look.scarf);     // 防尘围巾
    R(4 + ux, 4 + ub, 5, 2, look.goggles);   // 护目镜
    R(7 + ux, 12 + ub, 2, 2, look.badge);
  } else if (o.role === 'logistics') {
    R(3 + ux, 8 + ub, 2, 9, look.vest);     // 琥珀反光背心（补给搬运者）
    R(8 + ux, 8 + ub, 2, 9, look.vest);
    R(3 + ux, 13 + ub, 7, 1, look.vest);
    R(4 + ux, 9 + ub, 5, 2, look.top2);
  } else {
    R(3 + ux, 8 + ub, 2, 9, look.jacket);    // 旧牛仔夹克（后片被背包压住，前片 3px 保持可辨）
    R(7 + ux, 8 + ub, 3, 9, look.jacket);
    R(3 + ux, 8 + ub, 7, 2, look.jacket2);
    R(5 + ux, 10 + ub, 2, 7, look.top);
  }

  /* 手臂（依状态切换；画在职业细节之后，避免被围裙/披肩盖住） */
  if (o.state === 'carry') {
    part(8, 10 + ub, 3, 4, look.top2);
  } else if (o.state === 'wave') {
    const wig = Math.floor((o.animT || 0) * 7) % 2;
    part(1, 9 + ub, 2, 7, look.top2);
    part(9 + wig, 2 + ub, 2, 8, look.top2);   // 举手挥手
    R(9 + wig, 1 + ub, 2, 2, look.skin);
  } else if (o.state === 'campfire') {
    if (warming) {
      part(1, 9 + ub, 2, 7, look.top2);       // 后臂自然下垂
      part(9, 9 + ub, 7, 2, look.top2);       // 前臂朝火前伸 7px
      part(16, 8 + ub, 2, 4, look.skin);      // 手掌（2x4，朝火一侧，清晰可辨）
    } else {
      part(1, 9 + ub, 2, 7, look.top2);
      part(10, 9 + ub, 2, 7, look.top2);
    }
  } else if (o.state === 'work') {
    part(1, 9 + ub, 2, 7, look.top2);
    const swing = workBeat ? 2 : 0;
    if (o.role === 'water') {
      part(9, 6 + ub + swing, 2, 7, look.top2);       // 提拉井绳
      R(10, 4 + ub + swing, 1, 3, '#8a8172');
    } else if (o.role === 'scavenger') {
      part(9, 10 + ub, 3, 3, look.top2);               // 焊枪前伸
      R(12, 10 + ub, 2, 2, '#3a3f45');
      if (workBeat) R(13, 9 + ub, 2, 2, '#fff0a8');
    } else if (o.role === 'tech') {
      part(9, 8 + ub + swing, 2, 5, look.top2);       // 小扳手敲修
      R(11, 6 + ub + swing, 2, 4, '#99a1a8');
      R(11, 5 + ub + swing, 3, 1, '#b9c1c9');
    } else {
      part(9, 11 + ub + swing, 2, 5, look.top2);      // 农夫弯腰照料
      R(11, 15 + ub + swing, 2, 2, look.skin);
    }
  } else {
    const sw = stride;
    part(1, 9 + ub + sw, 2, 7, look.top2);
    part(10, 9 + ub - sw, 2, 7, look.top2);
  }

  /* v5.6 返修：休整小人背包改为手臂之后绘制并加宽到 5px，正面/侧面朝向都有明确 1px 描边轮廓 */
  if (o.role === 'idle') {
    part(0, 7 + ub, 5, 9, look.pack);        // 皮革棕背包主体（5px 宽）
    R(1, 8 + ub, 3, 2, look.pack2);          // 顶盖
    R(1, 11 + ub, 3, 1, look.pack2);         // 横向绑带
    R(2, 12 + ub, 1, 1, '#e0c08a');          // 金属扣
  }

  /* 具象搬运物资 */
  if (o.state === 'carry' && o.carry) {
    if (o.carry === 'veg') {                 // 嫩绿蔬菜筐
      R(10, 8 + ub, 7, 4, '#4f7d3f');
      R(11, 7 + ub, 2, 2, '#8fd16a');
      R(14, 7 + ub, 2, 2, '#7fb85a');
      R(10, 12 + ub, 7, 4, '#7a5d3d');
      R(11, 13 + ub, 5, 1, '#a8835a');
    } else if (o.carry === 'bucket') {       // 泛蓝反光净水桶
      R(11, 12 + ub, 6, 7, '#3d728a');
      R(12, 13 + ub, 4, 1, '#a6e2f5');
      R(12, 16 + ub, 2, 1, '#2b5367');
      R(11, 10 + ub, 6, 1, '#6b7480');
      R(11, 11 + ub, 1, 1, '#6b7480');
    } else if (o.carry === 'scrap' && o.cart) { // 推小手推车
      R(12, 15, 10, 3, '#4a5056');
      R(12, 12, 10, 3, '#5c6066');
      R(13, 10, 7, 2, '#7b828b');
      R(16, 11, 3, 1, '#8c5338');
      R(11, 13, 1, 4, '#3a3f45');
      R(13, 18, 4, 4, '#1f2226');
      R(14, 19, 2, 2, '#6f7780');
    } else if (o.carry === 'scrap') {        // 肩扛废铁捆（不遮挡面部）
      R(9, 5 + ub, 8, 4, '#5c6066');
      R(10, 4 + ub, 5, 2, '#8b9199');
      R(15, 6 + ub, 2, 2, '#8c5338');
      R(10, 8 + ub, 1, 3, '#3a3f45');
    } else if (o.carry === 'parts') {        // 带青蓝微光的精密零件/数据箱（8x6 箱体 + 青蓝高光描边 + 发光芯）
      R(9, 8 + ub, 10, 8, 'rgba(111, 224, 224, 0.22)');   // 外圈微光晕
      R(10, 9 + ub, 8, 6, '#6fe0e0');                      // 青蓝发光描边
      R(11, 10 + ub, 6, 4, '#1d3139');                     // 箱体暗面
      R(12, 11 + ub, 4, 2, '#8ff5f0');                     // 发光芯
      R(12, 10 + ub, 1, 1, '#eaffff');                     // 高光点
      R(11, 13 + ub, 6, 1, '#3d8f96');                     // 底部数据条
    } else {
      R(10, 10 + ub, 7, 5, '#7a5d3d');
      R(11, 11 + ub, 5, 1, '#c49645');
    }
  }

  /* v5.6 返修：烤火小人朝火一侧叠一层暖光，让营火暖光映身明确可辨 */
  if (o.state === 'campfire') {
    R(7, 1 + ub, 5, 16, 'rgba(245, 160, 70, 0.24)');
  }

  return { w: VILLAGER_W + (o.role === 'idle' ? 1 : 0), h: VILLAGER_H };
}

/**
 * v5.6 调试/QA 用：把单个营地小人精灵渲染到任意 2D 上下文（纯绘制，无状态副作用）。
 * 供自动化断言精确核对精灵尺寸与像素构成。
 */
export function renderVillagerSprite(ctx, zoom, x, footY, o) {
  const P = makeP(ctx, zoom, 0);
  return villager(P, ctx, { zoom, dpr: 1, offset: 0 }, x, footY, o);
}

/* ───────── v6.1 三阶废土伴侣精灵（硬朗末世像素画风，绝不萌系粉嫩） ───────── */
function drawDog(P, ctx, s, e, hovered = false) {
  const by = Math.round(e.y);
  const X0 = Math.round(e.x) - 11;
  const Y0 = by - 13;
  const d = e.dir < 0 ? -1 : 1;
  const m = (x, w) => (d > 0 ? x : 22 - x - w);
  const R = (x, y, w, h, c) => P(X0 + m(x, w), Y0 + y, w, h, c);
  const rb = (x, y, w, h, c, o = LINE) => { R(x - 1, y - 1, w + 2, h + 2, o); R(x, y, w, h, c); };
  const joy = e.joyT > 0;
  const wag = joy ? (Math.floor(e.animT * 12) % 2) : 0;
  const stride = e.moving ? (Math.floor(e.phase || 0) % 2) : 0;

  drawShadow(ctx, e.x, by, 10.5, 2.6, s);
  if (hovered) {
    P(X0 - 1, Y0 - 2, 24, 1, '#fff6cc');
    P(X0 - 1, by, 24, 1, '#fff6cc');
    P(X0 - 1, Y0 - 2, 1, 16, '#fff6cc');
    P(X0 + 22, Y0 - 2, 1, 16, '#fff6cc');
  }

  // 尾巴：静止时斜垂；互动成功时左右摇（脚底始终贴地，零浮空）
  R(1 + wag, 4 - wag, 3, 2, '#3a312b');
  R(0 + wag, 5 - wag, 2, 2, '#2e2622');
  // 四条腿（交替迈步，脚掌严格落在 footY）
  R(4, 9 + (stride ? 0 : 1), 2, 4 - (stride ? 0 : 1), '#3a312b');
  R(7, 9 + (stride ? 1 : 0), 2, 4 - (stride ? 1 : 0), '#3a312b');
  R(13, 9 + (stride ? 1 : 0), 2, 4 - (stride ? 1 : 0), '#3a312b');
  R(15, 9 + (stride ? 0 : 1), 2, 4 - (stride ? 0 : 1), '#3a312b');
  for (const fx of [4, 7, 13, 15]) R(fx, 12, 2, 1, '#1a1614');
  // 躯干（深棕铁灰皮毛）
  rb(4, 4, 12, 5, '#4a3f36');
  R(5, 5, 10, 1, '#5d5146');
  // 头 + 立耳 + 吻部
  rb(14, 1, 7, 6, '#4a3f36');
  R(19, 3, 3, 3, '#3a312b');
  R(21, 3, 1, 1, '#141210');
  R(17, 2, 1, 1, '#e0a03e');
  R(15, 0, 2, 1, '#3a312b');
  R(18, 0, 2, 1, '#3a312b');
  // 锈红战术项圈 + 护胸
  R(13, 4, 6, 2, '#8c3b26');
  R(14, 4, 4, 1, '#b0492f');
  R(12, 6, 4, 3, '#6b3a2a');
  R(13, 7, 2, 1, '#8c3b26');
}

function drawCrawler(P, ctx, s, e, hovered = false) {
  const by = Math.round(e.y);
  const X0 = Math.round(e.x) - 13;
  const Y0 = by - 15;
  const d = e.dir < 0 ? -1 : 1;
  const m = (x, w) => (d > 0 ? x : 26 - x - w);
  const R = (x, y, w, h, c) => P(X0 + m(x, w), Y0 + y, w, h, c);
  const rb = (x, y, w, h, c, o = LINE) => { R(x - 1, y - 1, w + 2, h + 2, o); R(x, y, w, h, c); };
  const spin = e.moving ? Math.floor(e.animT * 6) % 4 : 0;
  const lamp = (e.joyT > 0 ? Math.floor(e.animT * 9) : Math.floor(e.animT * 1.4)) % 2 === 0;

  drawShadow(ctx, e.x, by, 13, 2.8, s);
  if (hovered) {
    P(X0 - 1, Y0 - 2, 28, 1, '#fff6cc');
    P(X0 - 1, by, 28, 1, '#fff6cc');
    P(X0 - 1, Y0 - 2, 1, 18, '#fff6cc');
    P(X0 + 26, Y0 - 2, 1, 18, '#fff6cc');
  }

  // 履带（底部严格贴地）+ 4 帧轮辐
  rb(1, 10, 24, 5, '#2a2e33');
  R(2, 11, 22, 3, '#35393e');
  for (const wx of [3, 10, 17]) {
    R(wx, 11, 5, 3, '#1f2226');
    if (spin === 0) R(wx + 2, 12, 1, 1, '#6f7780');
    else if (spin === 1) R(wx + 3, 11, 1, 3, '#6f7780');
    else if (spin === 2) R(wx + 2, 13, 1, 1, '#6f7780');
    else R(wx + 1, 11, 1, 3, '#6f7780');
  }
  // 机身（橄榄灰 + 铁锈下沿 + 铆钉）
  rb(3, 3, 18, 8, '#5a6048');
  R(4, 4, 16, 2, '#727a5c');
  R(4, 9, 16, 2, '#6b4733');
  R(5, 6, 1, 1, '#2a2e33');
  R(11, 6, 1, 1, '#2a2e33');
  R(17, 6, 1, 1, '#2a2e33');
  // 货斗
  rb(4, 0, 10, 4, '#4a4f55');
  R(5, 1, 8, 1, '#626970');
  // 顶部微弱琥珀警示灯
  R(17, 1, 3, 2, lamp ? '#ffb648' : '#7a5620');
  // 前置小机械爪
  R(21, 6, 3, 2, '#6f7780');
  R(24, 5, 2, 1, '#99a1a8');
  R(24, 8, 2, 1, '#99a1a8');
}

/**
 * 战术巡逻无人机：暗钢四旋翼，机腹极淡冷白扫描锥，正下方路面单独绘制椭圆地面投影。
 * topY 由渲染器按当前缩放计算，保证机体整体位于建筑铭牌带之下、路面之上。
 */
function drawDrone(P, ctx, s, e, topY, t, hovered = false) {
  const X0 = Math.round(e.x) - 10;
  const Y0 = Math.round(topY);
  const z = s.zoom * s.dpr;
  const gx = Math.round((e.x - s.offset) * z);
  if (hovered) {
    P(X0 - 1, Y0 - 1, 22, 1, '#fff6cc');
    P(X0 - 1, Y0 + 8, 22, 1, '#fff6cc');
    P(X0 - 1, Y0 - 1, 1, 10, '#fff6cc');
    P(X0 + 20, Y0 - 1, 1, 10, '#fff6cc');
  }
  // 正下方路面的椭圆地面投影
  ctx.fillStyle = 'rgba(7, 9, 12, 0.30)';
  ctx.beginPath();
  ctx.ellipse(gx, Math.round(DRONE_SHADOW_Y * z), Math.max(2, Math.round(8 * z)), Math.max(1, Math.round(2.2 * z)), 0, 0, Math.PI * 2);
  ctx.fill();
  // 机腹极淡冷白扫描锥（机腹 → 地面投影）
  const y0 = Math.round((topY + 7) * z);
  const y1 = Math.round(DRONE_SHADOW_Y * z);
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, 'rgba(214, 240, 255, 0.13)');
  g.addColorStop(1, 'rgba(214, 240, 255, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(gx - Math.round(2 * z), y0);
  ctx.lineTo(gx + Math.round(2 * z), y0);
  ctx.lineTo(gx + Math.round(9 * z), y1);
  ctx.lineTo(gx - Math.round(9 * z), y1);
  ctx.closePath();
  ctx.fill();
  // 旋翼（2 帧闪烁）
  const spin = Math.floor(t * 22) % 2;
  P(X0, Y0 + 1, 5, 1, spin ? '#9aa4ae' : '#6f7780');
  P(X0 + 15, Y0 + 1, 5, 1, spin ? '#9aa4ae' : '#6f7780');
  P(X0 + 2, Y0 + 2, 3, 1, '#2a2e33');
  P(X0 + 15, Y0 + 2, 3, 1, '#2a2e33');
  // 机身（暗钢）
  P(X0 + 4, Y0 + 1, 12, 6, LINE);
  P(X0 + 5, Y0 + 2, 10, 4, '#3a4048');
  P(X0 + 6, Y0 + 3, 8, 1, '#4f5761');
  P(X0 + 9, Y0 + 4, 2, 1, '#7fe6ff');
}

function truck(P, ctx, s, x, footY, dir, t, v) {
  const X = Math.round(x);
  const Y = Math.round(footY) - 13;
  const body = v ? '#5e4c3b' : '#4a5448';
  const hi = v ? '#78624d' : '#606d5e';
  const d = dir < 0 ? -1 : 1;
  const PX = (x0, w) => X + (d > 0 ? x0 : 32 - x0 - w);

  // 温暖前照灯光锥（画在车身之前，不遮挡车轮与货堆）
  {
    const z = s.zoom * s.dpr;
    const hx = Math.round((PX(32, 0) - s.offset) * z);
    const hy = Math.round((Y + 8) * z);
    const len = Math.round(46 * z);
    const g = ctx.createLinearGradient(hx, hy, hx + d * len, hy + Math.round(8 * z));
    g.addColorStop(0, 'rgba(248, 214, 140, 0.34)');
    g.addColorStop(1, 'rgba(248, 214, 140, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(hx, hy - Math.round(1 * z));
    ctx.lineTo(hx + d * len, hy + Math.round(1 * z));
    ctx.lineTo(hx + d * len, hy + Math.round(15 * z));
    ctx.lineTo(hx, hy + Math.round(3 * z));
    ctx.closePath();
    ctx.fill();
  }

  drawShadow(ctx, X + 16, footY, 17, 2.5, s);
  box(P, X, Y + 3, 32, 9, body, LINE);
  // 车厢货堆（木箱 + 废铁捆 + 防水布）
  P(PX(2, 17), Y - 3, 17, 7, '#3f4448');
  P(PX(3, 15), Y - 2, 15, 2, hi);
  box(P, PX(3, 7), Y - 6, 7, 4, '#7a5d3d', LINE_RUST);
  P(PX(4, 5), Y - 5, 5, 1, '#a8835a');
  box(P, PX(11, 7), Y - 5, 7, 3, '#5c6066', LINE);
  P(PX(12, 4), Y - 4, 4, 1, '#8c5338');
  // 驾驶室
  box(P, PX(19, 12), Y - 1, 12, 8, body, LINE);
  P(PX(22, 6), Y + 1, 6, 4, '#27353d');
  P(PX(23, 4), Y + 1, 2, 1, '#4f6573');
  // 车灯
  P(PX(31, 2), Y + 7, 2, 2, '#f6dd96');
  // 车轮转动帧（轮辐按 4 帧循环）
  const spin = Math.floor(t * 1.4) % 4;
  for (const wx of [X + 5, X + 23]) {
    box(P, wx, Y + 9, 6, 5, '#1f2226', LINE);
    if (spin === 0) P(wx + 2, Y + 11, 2, 1, '#6f7780');
    else if (spin === 1) P(wx + 3, Y + 10, 1, 3, '#6f7780');
    else if (spin === 2) P(wx + 2, Y + 12, 2, 1, '#6f7780');
    else P(wx + 2, Y + 10, 1, 3, '#6f7780');
  }
}

// 根据类型返回准确的渲染尺寸（胖尸显著宽大臃肿 ≥1.8×，与普通行尸和瘦长士兵一眼区分）
function getZombieDims(kind, boss) {
  if (boss || kind === 'boss') return { w: 20, h: 28 };
  if (kind === 'fat') return { w: 17, h: 23 };
  if (kind === 'armored') return { w: 12, h: 20 };
  if (kind === 'runner') return { w: 10, h: 16 };
  return { w: 9, h: 19 };
}

// 4 类鲜明像素丧尸剪影（全部面朝左扑向防线，支持 4 帧蹒跚步态、受击闪白、抵近挥爪与阵亡淡出）
function zombie(P, ctx, s, cx, footY, o) {
  const kind = o.boss ? 'boss' : (o.kind || 'walker');
  const dims = getZombieDims(kind, o.boss);
  const phase4 = ((Math.floor(o.phase ?? (o.frame ? 2 : 0)) % 4) + 4) % 4;
  const st = phase4 === 0 ? 1 : phase4 === 2 ? -1 : 0;
  const bob = (phase4 === 1 || phase4 === 3) ? -1 : 0;
  const isDying = o.state === 'dying';
  const dyingP = isDying ? Math.max(0, Math.min(1, o.dyingProgress || 0)) : 0;
  const lunge = o.attacking ? (phase4 === 0 || phase4 === 2 ? -2 : 0) : 0;
  const by = Math.round(footY) + (isDying ? Math.round(dyingP * 3) : bob);
  const xBase = Math.round(cx) + lunge + (isDying ? Math.round(dyingP * 4) : 0);
  const flash = !!o.flash;

  const skin = flash ? '#f7f9fc' : o.skin;
  const coat = flash ? '#eef2f6' : o.coat;
  const coat2 = flash ? '#ffffff' : o.coat2;
  const pants = flash ? '#d9e0e8' : o.pants;
  const hair = flash ? '#ffffff' : o.hair;
  const line = flash ? '#cfd8e3' : LINE;

  const prevAlpha = ctx.globalAlpha;
  if (isDying) ctx.globalAlpha = Math.max(0, prevAlpha * (1 - dyingP));

  drawShadow(ctx, xBase, Math.round(footY), dims.w * 0.56, kind === 'fat' || kind === 'boss' ? 2.8 : 2.0, s);

  if (kind === 'fat') {
    // 胖尸 / 巨怪：1.85× 宽大臃肿体型 + 明显突出大肚腩 + 粗壮双臂 + 变异脓疱
    const X = xBase - 8;
    const Y = by - 23;
    // 粗短腿（沉重交替迈步）
    P(X + 3 + (st > 0 ? -1 : 0), Y + 17 - Math.max(0, st), 4, 6 + Math.max(0, st), pants);
    P(X + 10 + (st < 0 ? 1 : 0), Y + 17 + Math.min(0, st), 4, 6 - Math.min(0, st), pants);
    // 臃肿圆肚躯干
    box(P, X + 1, Y + 6, 15, 13, coat, line);
    P(X, Y + 9, 17, 9, skin);           // 裂开衣衫露出的巨大腐绿肚腩
    P(X + 2, Y + 10, 12, 6, flash ? '#ffffff' : '#7b8c63');
    P(X + 1, Y + 14, 15, 3, flash ? '#e8edf2' : '#566345');
    // 破烂肩背衣襟与黄色脓疱变异点
    P(X + 2, Y + 6, 13, 3, coat2);
    if (!flash) {
      P(X + 3, Y + 12, 2, 2, '#d4b856');
      P(X + 11, Y + 11, 2, 2, '#c9ab4a');
      P(X + 13, Y + 7, 2, 2, '#d4b856');
    }
    // 粗壮双臂前垂/扑抓
    P(X - 4, Y + 8 - st, 6, 4, skin);
    P(X - 5, Y + 10 + st, 4, 3, skin);
    P(X + 13, Y + 9, 4, 6, skin);
    // 矮缩宽头嵌在厚肩里
    box(P, X + 4, Y + 1, 8, 6, skin, line);
    P(P_X(X + 5, 1, 0, 0), Y + 1, 6, 2, hair);
    if (!flash) P(X + 5, Y + 3, 2, 2, '#e85d4a'); // 浊红凶眼
    if (isDying) ctx.globalAlpha = prevAlpha;
    return dims;
  }

  if (kind === 'boss') {
    // 精英 / 尸王：20×28 压迫感巨型变异体 + 红金肩甲与脊刺
    const X = xBase - 10;
    const Y = by - 28;
    // 粗壮下肢（威压缓步）
    P(X + 3 + (st > 0 ? -1 : 0), Y + 20 - Math.max(0, st), 5, 8 + Math.max(0, st), pants);
    P(X + 12 + (st < 0 ? 1 : 0), Y + 20 + Math.min(0, st), 5, 8 - Math.min(0, st), pants);
    // 宽厚重甲胸腔
    box(P, X + 1, Y + 7, 18, 15, coat, line);
    box(P, X, Y + 6, 6, 8, flash ? '#ffffff' : '#573b47', line);
    box(P, X + 14, Y + 6, 6, 8, flash ? '#ffffff' : '#573b47', line);
    P(X + 2, Y + 7, 16, 2, flash ? '#ffffff' : '#e09f3e');
    P(X + 6, Y + 12, 8, 6, flash ? '#ffffff' : '#9c3c36');
    // 巨大前挥利爪
    P(X - 6, Y + 9 - st, 8, 4, skin);
    P(X - 8, Y + 11, 3, 2, flash ? '#ffffff' : '#e09f3e');
    P(X - 5, Y + 14 + st, 7, 3, skin);
    // 狰狞头颅与变异红角
    box(P, X + 5, Y + 1, 10, 7, skin, line);
    P(X + 4, Y, 3, 3, flash ? '#ffffff' : '#d65a4f');
    P(X + 13, Y, 3, 3, flash ? '#ffffff' : '#d65a4f');
    if (!flash) {
      P(X + 6, Y + 3, 2, 2, '#ff4d42');
      P(X + 10, Y + 3, 2, 2, '#ff4d42');
    }
    if (isDying) ctx.globalAlpha = prevAlpha;
    return dims;
  }

  if (kind === 'runner') {
    // 疾跑 / 疯咬：压低身姿前冲姿态 + 猩红双眼 + 细微速度残影
    const X = xBase - 5;
    const Y = by - 16;
    if (!flash && !isDying) {
      // 右侧速度残影
      P(X + 10, Y + 5, 5, 1, 'rgba(214,90,79,0.35)');
      P(X + 12, Y + 9, 4, 1, 'rgba(214,90,79,0.28)');
      P(X + 11, Y + 13, 3, 1, 'rgba(214,90,79,0.22)');
    }
    // 跨步蹬地双腿（步幅更大）
    P(X + 2 - st * 2, Y + 11, 2, 5, pants);
    P(X + 7 + st * 2, Y + 11, 2, 5, pants);
    // 明显前倾躯干
    box(P, X + 2, Y + 5, 7, 7, coat, line);
    P(X + 3, Y + 6, 4, 2, coat2);
    // 低垂前伸利爪
    P(X - 4, Y + 5 + st, 6, 2, skin);
    P(X - 3, Y + 8 - st, 5, 2, skin);
    // 前探头部 + 醒目猩红双眼
    box(P, X - 1, Y, 6, 5, skin, line);
    P(X - 1, Y, 6, 2, hair);
    if (!flash) P(X, Y + 2, 2, 1, '#ff3b30');
    if (isDying) ctx.globalAlpha = prevAlpha;
    return dims;
  }

  if (kind === 'armored') {
    // 重甲尸：宽肩防暴背心与头盔
    const X = xBase - 6;
    const Y = by - 20;
    P(X + 2 - (st > 0 ? 1 : 0), Y + 14 - Math.max(0, st), 3, 6 + Math.max(0, st), pants);
    P(X + 7 + (st < 0 ? 1 : 0), Y + 14 + Math.min(0, st), 3, 6 - Math.min(0, st), pants);
    box(P, X, Y + 6, 12, 9, coat, line);
    P(X + 1, Y + 7, 10, 3, flash ? '#ffffff' : '#6b7785');
    P(X + 1, Y + 11, 10, 2, flash ? '#e8edf2' : '#3a424a');
    P(X - 4, Y + 8 - st, 5, 2, skin);
    P(X - 3, Y + 11 + st, 4, 2, skin);
    box(P, X + 2, Y, 8, 6, skin, line);
    box(P, X + 1, Y - 1, 10, 3, flash ? '#ffffff' : '#535e69', line);
    if (!flash) P(X + 3, Y + 3, 2, 1, '#e8685a');
    if (isDying) ctx.globalAlpha = prevAlpha;
    return dims;
  }

  // walker 普通行尸：明显驼背佝偻、4帧一瘸一拐交替迈步、躯干微晃、双臂前伸蹒跚
  const sway = phase4 === 0 ? -1 : 0;
  const X = xBase - 4 + sway;
  const Y = by - 19;
  // 拖沓弯曲双腿（4 帧明显交替步态）
  P(X + 2 - st, Y + 13 - Math.max(0, st), 2, 6 + Math.max(0, st), pants);
  P(X + 5 + st, Y + 13 + Math.min(0, st), 2, 6 - Math.min(0, st), pants);
  // 驼背前倾躯干
  box(P, X + 1, Y + 6, 8, 8, coat, line);
  P(X + 4, Y + 5, 5, 3, coat2); // 拱起驼背轮廓
  // 双臂水平僵硬前伸朝左（微摆）
  P(X - 5, Y + 7 + (st > 0 ? 1 : 0), 6, 2, skin);
  P(X - 4, Y + 10 + (st < 0 ? -1 : 0), 5, 2, skin);
  // 前倾低头
  box(P, X, Y + 1, 6, 5, skin, line);
  P(X, Y + 1, 6, 2, hair);
  if (!flash) P(X + 1, Y + 3, 1, 1, '#e04f43');
  if (isDying) ctx.globalAlpha = prevAlpha;
  return dims;
}

const ZLOOK = {
  walker: { skin: '#6c8256', hair: '#2e3329', coat: '#433b35', coat2: '#5d5148', pants: '#2c2d30' },
  runner: { skin: '#7c8f62', hair: '#2a2220', coat: '#5c2f2d', coat2: '#7a3f3c', pants: '#262426' },
  armored: { skin: '#586951', hair: '#272b24', coat: '#444d57', coat2: '#626f7d', pants: '#262b30', armor: true },
  fat: { skin: '#768c5c', hair: '#2d3326', coat: '#544a38', coat2: '#73654d', pants: '#2e2924' },
  boss: { skin: '#73586e', hair: '#2a1f29', coat: '#472a36', coat2: '#693b4b', pants: '#221c22', armor: true },
};

// 收集当前逻辑敌人描述（真实 X 坐标与缓步推进交由 town-sim.js 视觉状态机驱动，严禁原地定桩抖动）
function collectIncomingEnemies(state) {
  const out = [];
  const h = api.getHorde?.();
  if (h?.active) {
    for (const z of h.zombies || []) {
      const zy = clampFootY(164 + (z.lane || 0) * 13);
      out.push({
        id: z.id || `h_${out.length}`,
        y: zy,
        hp: Math.max(0, Math.min(1, z.hp / Math.max(1, z.maxHp))),
        name: ZK[z.kind] || '行尸',
        kind: z.kind || 'walker',
        boss: false,
        source: 'horde',
      });
    }
  }
  const combatEnemies = (state.combat.enemies || []).slice(0, 6);
  combatEnemies.forEach((e, i) => {
    const nm = e.name || '';
    const isFat = /胖|巨|肿|脓|缝|肉/.test(nm);
    const isRunner = /疯|疾|猎|爪|爬|夜/.test(nm);
    const isArmored = /甲|盾|武|碾|炉|铁/.test(nm);
    const isWalker = /行尸|普通|丧尸/.test(nm) && !isFat && !isRunner && !isArmored;
    const kind = e.boss ? 'boss' : isFat ? 'fat' : isRunner ? 'runner' : isArmored ? 'armored' : isWalker ? 'walker' : ['walker', 'runner', 'fat', 'armored'][i % 4];
    const laneY = clampFootY(162 + (i % 3) * 13);
    out.push({
      id: e.id || `c_${i}_${e.name || ''}`,
      y: laneY,
      hp: Math.max(0, Math.min(1, e.hp / Math.max(1, e.maxHp))),
      name: e.name,
      kind,
      boss: !!e.boss,
      source: 'combat',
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

// 水平优先错位，Y 严格钳位在地面走廊内（v5.6 小人加宽至 13px，错位间距同步放大）
const VSEP_X = [0, 14, -14, 26, -26, 38, -38, 52, -52, 66, -66];

/* v5.6 返修：油桶营火在屏幕空间的实际绘制包围盒（油桶 x526..533/y144..152 + 火苗 y134..144，含 1px 余量）。
   站位生成与遮挡判定一律用它，而不是模拟态的 |x - CAMPFIRE_X|。 */
const FIRE_BOX = { x: 525, y: BUILDING_BASE_Y - 19, w: 10, h: 21 };
const VILLAGER_HALF_W = 8;
const FIRE_ZONE = 90; // 营火区半径（世界像素）：区内小人两两保持最小屏幕 x 间距
const villagerHitsFire = (tx, footY) =>
  tx + VILLAGER_HALF_W >= FIRE_BOX.x && tx - VILLAGER_HALF_W <= FIRE_BOX.x + FIRE_BOX.w &&
  footY >= FIRE_BOX.y && footY - VILLAGER_H - 1 <= FIRE_BOX.y + FIRE_BOX.h;

/* ───────── v6.0 废土轻量天气（低打扰：粒子 alpha 恒 <= 0.28，绘制层在全部文字 / 铭牌 / HUD 之下） ─────────
   - 4 种程序化天气：clear 晴霾（默认）/ dust 废土尘埃 / rain 废土细雨 / embers 血月余烬
   - 自动模式每 15–25 分钟轻度自然轮换；血月期间强制 embers，血月结束后恢复
   - prefers-reduced-motion: reduce → 恒为静止晴霾（零粒子、零位移）
   - 粒子数量硬上限（dust 26 / rain 46 / embers 30）：每帧最多 ~50 次 fillRect/stroke，
     在 1440×~390 的画布上对帧率影响可忽略，同时保证挂机一夜也不会堆出光污染
   - 页面隐藏（document.hidden）时主循环整体停画，天气粒子随之冻结，不占后台 CPU */
export const WEATHER_MAX_ALPHA = 0.28;
export const WEATHER_KINDS = ['clear', 'dust', 'rain', 'embers'];
export const WEATHER_MODE_ORDER = ['auto', 'rain', 'dust', 'off'];
export const WEATHER_MODE_LABEL = {
  auto: '废土天气：自动轮换（点击切换/关闭）',
  rain: '废土天气：废土细雨（点击切换/关闭）',
  dust: '废土天气：废土尘埃（点击切换/关闭）',
  off: '废土天气：已关闭（点击恢复自动轮换）',
};
export const WEATHER_KIND_LABEL = { clear: '晴霾', dust: '废土尘埃', rain: '废土细雨', embers: '血月余烬' };
const WEATHER_CAP = { clear: 0, dust: 26, rain: 46, embers: 34 };
// 余烬只铺在营地一侧（画布左侧 72%），右侧防线交火公路留空，避免盖住战斗小人与地面军需箱
const EMBER_X_RATIO = 0.72;
const EMBER_X_LIMIT = 0.76;
const WEATHER_ROTATE_MIN = 900;   // 15 分钟
const WEATHER_ROTATE_MAX = 1500;  // 25 分钟
const WEATHER_STORAGE_KEY = 'wasteland_v6_weather_mode';
const WEATHER_AUTO_POOL = ['clear', 'dust', 'rain'];

function weatherRand(w) {
  let s = (w.seed = (w.seed + 0x6D2B79F5) >>> 0);
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function createWeatherState() {
  let saved = 'auto';
  try { const v = localStorage.getItem(WEATHER_STORAGE_KEY); if (WEATHER_MODE_ORDER.includes(v)) saved = v; } catch { /* 隐私模式下忽略 */ }
  let reduced = false;
  try { reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true; } catch { reduced = false; }
  const w = { mode: saved, kind: 'clear', nextAt: 0, particles: [], reduced, seed: 0x5eed1234, lastKind: 'clear', forcedKind: null, seededKind: null };
  // 默认从晴霾起步：首次自动轮换发生在 15–25 分钟之后，绝不一进页面就下雨
  w.nextAt = WEATHER_ROTATE_MIN + weatherRand(w) * (WEATHER_ROTATE_MAX - WEATHER_ROTATE_MIN);
  return w;
}

function resolveWeatherKind(w, hordeActive, now) {
  if (w.reduced) return 'clear';
  if (w.mode === 'off') return 'clear';
  if (hordeActive) return 'embers';
  if (w.mode === 'rain' || w.mode === 'dust') return w.mode;
  if (w.forcedKind) return w.forcedKind;
  if (!(now >= w.nextAt)) return w.kind === 'embers' ? 'clear' : w.kind;
  const pool = WEATHER_AUTO_POOL.filter(k => k !== w.kind);
  w.kind = pool[Math.floor(weatherRand(w) * pool.length)] || 'clear';
  w.nextAt = now + WEATHER_ROTATE_MIN + weatherRand(w) * (WEATHER_ROTATE_MAX - WEATHER_ROTATE_MIN);
  return w.kind;
}

function seedWeatherParticles(w, kind, W, H) {
  w.particles = [];
  const n = WEATHER_CAP[kind] || 0;
  for (let i = 0; i < n; i++) w.particles.push(makeWeatherParticle(w, kind, W, H, true));
}

function makeWeatherParticle(w, kind, W, H, initial) {
  const r = () => weatherRand(w);
  if (kind === 'rain') {
    return {
      x: r() * (W + 80), y: initial ? r() * H : -8 - r() * 40,
      vx: -46 - r() * 22, vy: 190 + r() * 80, len: 7 + r() * 7, a: 0.16 + r() * 0.12, c: '176, 190, 204',
    };
  }
  if (kind === 'embers') {
    return {
      x: r() * W * EMBER_X_RATIO, y: initial ? H - r() * H * 0.9 : H + 4,
      vx: (r() - 0.5) * 8, vy: -(14 + r() * 18), s: r() < 0.3 ? 2 : 1, a: 0.15 + r() * 0.1, c: r() < 0.5 ? '240, 122, 60' : '214, 90, 79',
    };
  }
  // dust：极细暗金微尘横向缓飘
  return {
    x: initial ? r() * W : -4, y: r() * H,
    vx: 9 + r() * 13, vy: (r() - 0.5) * 3, s: 1, a: 0.14 + r() * 0.14, c: '196, 168, 108',
  };
}

function tickWeather(w, kind, dt, W, H) {
  w.kind = kind;
  if (kind === 'clear' || !W || !H) { w.particles = []; w.seededKind = null; return; }
  if (w.seededKind !== kind || w.particles.length !== (WEATHER_CAP[kind] || 0)) {
    w.seededKind = kind;
    seedWeatherParticles(w, kind, W, H);
  }
  const list = w.particles;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (kind === 'rain' && (p.y > H + 12 || p.x < -20)) list[i] = makeWeatherParticle(w, kind, W, H, false);
    else if (kind === 'embers' && (p.y < -6 || p.x < -8 || p.x > W * EMBER_X_LIMIT)) list[i] = makeWeatherParticle(w, kind, W, H, false);
    else if (kind === 'dust' && p.x > W + 6) list[i] = makeWeatherParticle(w, kind, W, H, false);
  }
}

function drawWeather(ctx, s, w) {
  const kind = w.kind;
  if (kind === 'clear' || !w.particles.length) return;
  const W = s.canvas.width, H = s.canvas.height;
  ctx.save();
  if (kind === 'rain') {
    ctx.lineWidth = Math.max(1, Math.round(s.dpr));
    for (const p of w.particles) {
      const a = Math.min(WEATHER_MAX_ALPHA, p.a);
      ctx.strokeStyle = `rgba(${p.c}, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(Math.round(p.x), Math.round(p.y));
      ctx.lineTo(Math.round(p.x - p.len * 0.24), Math.round(p.y + p.len));
      ctx.stroke();
    }
    // 路面零星像素水花（同样受 alpha 上限约束）
    for (let i = 0; i < 6; i++) {
      const ph = (s.time * 1.7 + i * 0.37) % 1;
      const sx = Math.round(((i * 197 + Math.floor(s.time * 1.7 + i * 0.37) * 131) % Math.max(1, W)));
      const sy = Math.round(H * (0.62 + ((i * 37) % 30) / 100));
      ctx.fillStyle = `rgba(190, 204, 216, ${Math.min(WEATHER_MAX_ALPHA, 0.24 * (1 - ph)).toFixed(3)})`;
      ctx.fillRect(sx, sy, 2, 1);
    }
  } else {
    for (const p of w.particles) {
      const a = Math.min(WEATHER_MAX_ALPHA, p.a);
      ctx.fillStyle = `rgba(${p.c}, ${a.toFixed(3)})`;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), p.s || 1, p.s || 1);
    }
  }
  ctx.restore();
}

export function setWeatherMode(mode, persist = true) {
  if (!api?.state?.weather) return 'auto';
  const w = api.state.weather;
  const next = WEATHER_MODE_ORDER.includes(mode) ? mode : 'auto';
  w.mode = next;
  w.forcedKind = null;
  w.nextAt = 0;
  if (persist) { try { localStorage.setItem(WEATHER_STORAGE_KEY, next); } catch { /* 忽略 */ } }
  return next;
}
export function cycleWeatherMode() {
  if (!api?.state?.weather) return 'auto';
  const cur = api.state.weather.mode;
  const idx = WEATHER_MODE_ORDER.indexOf(cur);
  return setWeatherMode(WEATHER_MODE_ORDER[(idx + 1) % WEATHER_MODE_ORDER.length]);
}
export function setWeatherKindForTest(kind) {
  if (!api?.state?.weather) return null;
  api.state.weather.forcedKind = WEATHER_KINDS.includes(kind) ? kind : null;
  return api.state.weather.forcedKind;
}
export function getWeatherDebug() {
  const w = api?.state?.weather;
  if (!w) return { mode: 'auto', kind: 'clear', particles: 0, reduced: false, maxAlpha: WEATHER_MAX_ALPHA };
  return {
    mode: w.mode,
    kind: w.kind,
    particles: w.particles.length,
    cap: WEATHER_CAP[w.kind] || 0,
    reduced: !!w.reduced,
    maxAlpha: WEATHER_MAX_ALPHA,
    alphaMax: w.particles.reduce((m, p) => Math.max(m, p.a), 0),
    label: WEATHER_MODE_LABEL[w.mode] || '',
    kindLabel: WEATHER_KIND_LABEL[w.kind] || '',
  };
}

/* ───────── v6.0 军需箱 / 光柱 / 搬运者绘制 ───────── */
function drawLootBeam(ctx, s, crate, t) {
  const z = s.zoom * s.dpr;
  const beam = crate.beam;
  const x = Math.round((crate.x - s.offset) * z);
  const top = Math.round((crate.footY - 9) * z);
  const h = Math.round(beam.height * z);
  if (x < -40 || x > s.canvas.width + 40) return;
  const w = Math.max(3, Math.round(7 * z));
  const g = ctx.createLinearGradient(0, top, 0, top - h);
  g.addColorStop(0, `${hexToRgba(beam.color, 0.66)}`);
  g.addColorStop(0.55, `${hexToRgba(beam.color, 0.34)}`);
  g.addColorStop(1, `${hexToRgba(beam.color, 0)}`);
  ctx.fillStyle = g;
  ctx.fillRect(x - Math.round(w / 2), top - h, w, h);
  // 亮芯
  ctx.fillStyle = hexToRgba('#ffffff', 0.42);
  ctx.fillRect(x - Math.max(1, Math.round(w / 6)), top - Math.round(h * 0.72), Math.max(1, Math.round(w / 3)), Math.round(h * 0.72));
  // 光柱两侧 1px 实色边：低档（普通绿）静帧里也能一眼认出是一根光柱而不是地面反光
  ctx.fillStyle = hexToRgba(beam.color, 0.55);
  ctx.fillRect(x - Math.round(w / 2) - 1, top - Math.round(h * 0.6), 1, Math.round(h * 0.6));
  ctx.fillRect(x + Math.round(w / 2), top - Math.round(h * 0.6), 1, Math.round(h * 0.6));
  // 史诗 / 传说：顶部微粒上升
  if (beam.sparks) {
    for (let i = 0; i < 4; i++) {
      const p = (t * 0.6 + i * 0.25) % 1;
      ctx.fillStyle = hexToRgba(beam.color, Math.max(0, 0.55 * (1 - p)));
      ctx.fillRect(x - Math.round(w / 2) + Math.round(((i * 5) % 7) - 3) * z, top - Math.round(h * (0.35 + p * 0.75)), Math.max(1, Math.round(z)), Math.max(1, Math.round(z)));
    }
  }
}
function hexToRgba(hex, a) {
  const v = hex.replace('#', '');
  const n = parseInt(v.length === 3 ? v.split('').map(c => c + c).join('') : v, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
function drawLootCrate(P, ctx, s, crate, hovered) {
  const x = Math.round(crate.x) - 6;
  const y = Math.round(crate.footY) - 9;
  // 椭圆接地阴影：与营地小人同一套 drawShadow，箱底严格压在路面可走区
  drawShadow(ctx, crate.x, crate.footY, 7.5, 2.6, s);
  box(P, x, y, 12, 9, '#6b543a', LINE_RUST);
  P(x + 1, y + 1, 10, 2, '#8f7250');
  P(x + 5, y + 1, 2, 7, '#3d2f22');
  // 品质色带（一眼可辨品质）
  P(x + 1, y + 4, 10, 2, crate.beam.color);
  // 整圈品质色描边：1× 下 1 逻辑像素 ≈ 1.2 屏幕像素，静帧放大可辨
  P(x - 1, y - 1, 14, 1, crate.beam.color);
  P(x - 1, y + 9, 14, 1, crate.beam.color);
  P(x - 1, y - 1, 1, 11, crate.beam.color);
  P(x + 12, y - 1, 1, 11, crate.beam.color);
  if (hovered) {
    P(x - 1, y - 1, 14, 1, '#fff6cc');
    P(x - 1, y + 9, 14, 1, '#fff6cc');
    P(x - 1, y - 1, 1, 11, '#fff6cc');
    P(x + 12, y - 1, 1, 11, '#fff6cc');
  }
  // 返回「渲染后」的屏幕空间包围盒与阴影（设备像素），供 QA 浮空断言使用，绝不用模拟态坐标
  const z = s.zoom * s.dpr;
  const y0 = Math.round(y * z);
  const y1 = Math.round((y + 9) * z);
  return {
    id: crate.id,
    quality: crate.quality,
    beamColor: crate.beam.color,
    boxPx: { x: Math.round((x - s.offset) * z), y: y0, w: Math.round(12 * z), h: y1 - y0 },
    bottomPx: y1,
    bottomWorldY: +(y1 / z).toFixed(2),
    shadowPx: {
      cx: Math.round((crate.x - s.offset) * z),
      cy: Math.round(crate.footY * z),
      rx: Math.max(2, Math.round(7.5 * z)),
      ry: Math.max(1, Math.round(2.6 * z)),
    },
    shadowDrawn: true,
    // 光柱探针：QA 用它做「光柱颜色真的画出来了」的像素判（而非只看模拟态颜色表）
    beamPx: { cx: Math.round((crate.x - s.offset) * z), y: Math.round((crate.footY - 9) * z) - Math.max(3, Math.round(4 * z)) },
  };
}
function drawCarrierCrate(P, ctx, s, carrier, crate) {
  // 抱在胸前的军需箱：箱体紧贴搬运者躯干（脚底上方 9–17px），绝不留悬空缝隙；
  // 品质色块加高到 3px 并加一圈品质色描边，静帧里也能一眼看出搬的是哪一档。
  const d = carrier.dir > 0 ? 1 : -1;
  const by = Math.round(carrier.y);
  const x = Math.round(carrier.x) + (d > 0 ? 3 : -15);
  const y = by - 18;
  const color = crate ? crate.beam.color : '#e09f3e';
  // 整只箱子只画一个箱体 + 一条实心品质色带（不再叠加多层高光，避免被读成「一摞小箱」）
  box(P, x, y, 12, 9, '#6b543a', LINE_RUST);
  P(x + 1, y + 4, 10, 3, color);
  P(x - 1, y - 1, 14, 1, color);
  P(x - 1, y + 9, 14, 1, color);
  P(x - 1, y - 1, 1, 11, color);
  P(x + 12, y - 1, 1, 11, color);
}

/** 结算一个军需箱（点击或测试触发）：绽放品质色火花 + 箱子上方 1 行飘字。零物品 / 零资源发放。 */
export function settleLootCrate(s, id, how = 'click') {
  const crate = openLootCrate(s.sim, id);
  if (!crate) return null;
  const color = crate.beam.color;
  for (let i = 0; i < 10; i++) {
    s.lootSparks.push({
      x: crate.x + (Math.random() - 0.5) * 8,
      y: crate.footY - 8 - Math.random() * 6,
      vx: (Math.random() - 0.5) * 60,
      vy: -30 - Math.random() * 50,
      life: 0.45 + Math.random() * 0.3,
      color,
    });
  }
  if (s.lootTexts.length >= 4) s.lootTexts.shift();
  s.lootTexts.push({ x: crate.x, y: crate.footY - 18, text: crate.label, color, life: 1.4, maxLife: 1.4, how });
  return crate;
}
/** QA 确定性演练：直接生成一个纯视觉军需箱（不发放任何物品 / 资源，不影响存档）。 */
export function spawnLootCrateForTest(info = {}) {
  if (!api?.state) return null;
  return spawnLootCrate(api.state.sim, info);
}
/** 真实掉落具象化入口：由 v5-main 的掉落监听调用，只生成视觉箱子，不改任何状态。 */
export function pushLootCrate(info = {}) {
  if (!api?.state) return null;
  return spawnLootCrate(api.state.sim, info);
}
export function openLootCrateForTest(id) {
  if (!api?.state) return null;
  return settleLootCrate(api.state, id, 'test');
}
export function clearLootCratesForTest() {
  if (!api?.state?.sim) return 0;
  const n = api.state.sim.lootCrates.length;
  api.state.sim.lootCrates = [];
  api.state.sim.lootCarriers = [];
  api.state.lootTexts = [];
  return n;
}
/** QA 确定性钩子：临时缩短自动扛箱延迟（传 null 还原为真实的 11 秒）。 */
export function setLootAutoCarryDelayForTest(sec) { return setSimLootDelay(sec); }
export function getLootAutoCarryDelayForTest() { return getLootAutoCarryDelay(); }
/** QA 确定性钩子：把指定地面箱摆到确定站位（仍严格钳位在防线公路可走区内），用于截图取景。 */
export function placeLootCrateForTest(id, x, footY) {
  const c = api?.state?.sim?.lootCrates?.find(k => k.id === id);
  if (!c) return null;
  if (Number.isFinite(Number(x))) c.x = Math.max(LOOT_X_MIN, Math.min(LOOT_X_MAX, Math.round(Number(x))));
  if (Number.isFinite(Number(footY))) c.footY = clampFootY(Math.round(Number(footY)));
  return { id: c.id, x: c.x, footY: c.footY };
}
/** QA 确定性钩子：把指定箱子「提前落地」sec 秒，用于在不等待真实 11 秒的前提下触发自动扛箱。 */
export function ageLootCrateForTest(id, sec) {
  const c = api?.state?.sim?.lootCrates?.find(x => x.id === id);
  if (!c) return null;
  c.bornAt -= Number(sec) || 0;
  return c.id;
}
export { LOOT_AUTO_CARRY_DELAY };

/* ───────── v6.1 通用飘字 / 火花入口（沿用军需箱那套「视口内夹取、绝不右缘截断」的绘制管线） ───────── */
export function pushTownText(text, opts = {}) {
  const s = api?.state;
  if (!s || !text) return null;
  if (s.lootTexts.length >= 6) s.lootTexts.shift();
  const life = Number(opts.life) > 0 ? Number(opts.life) : 1.7;
  const item = {
    x: Number.isFinite(Number(opts.x)) ? Number(opts.x) : 0,
    y: Number.isFinite(Number(opts.y)) ? Number(opts.y) : 150,
    text: String(text),
    color: opts.color || '#f0c45c',
    life,
    maxLife: life,
  };
  s.lootTexts.push(item);
  return item;
}
export function pushTownSparks(x, y, color = '#f0c45c', n = 8) {
  const s = api?.state;
  if (!s) return 0;
  for (let i = 0; i < n; i++) {
    s.lootSparks.push({
      x: x + (Math.random() - 0.5) * 10,
      y: y - Math.random() * 6,
      vx: (Math.random() - 0.5) * 50,
      vy: -24 - Math.random() * 40,
      life: 0.4 + Math.random() * 0.3,
      color,
    });
  }
  return n;
}
/** QA 确定性钩子：只播放伴侣互动微动画（不改任何数值）。 */
export function triggerCompanionJoyForTest(id) {
  if (!api?.state?.sim) return null;
  return triggerCompanionJoy(api.state.sim, id);
}

let api = null;
export function initTownCanvas(canvas, ctxObj) {
  const ctx = canvas.getContext('2d', { alpha: true });
  const state = {
    canvas, ctx, sim: ctxObj.createSim(),
    offset: 0, targetOffset: 0, zoom: 1, width: 0, height: 0, dpr: 1,
    frames: 0, time: 0, selected: null, effects: [],
    last: performance.now(), raf: 0, lastDt: 0.016,
    dragging: false, moved: false, startX: 0, startOffset: 0, hordeFxAt: -99,
    // v5.3 防线战斗视觉特效状态（纯粹客户端视觉演出，不碰数值引擎）
    tracers: [],
    shellCasings: [],
    dmgTexts: [],
    lootOrbs: [],
    deathPuffs: [],
    hitFlashes: {}, // id -> expiry time
    lastEnemyHp: {},
    lastEnemyPos: {},
    muzzleTimers: { turret: 0, tower: 0, guards: [0, 0, 0, 0] },
    turretRecoil: 0,
    barricadeShake: 0,
    nextShotAt: 0,
    nextTurretAt: 0,
    nextTowerAt: 0,
    nextKillBurstAt: 0,
    totalTracersSpawned: 0,
    totalDmgTextsSpawned: 0,
    totalLootOrbsSpawned: 0,
    lastGuardsDebug: [],
    lastZombiesDebug: [],
    // v5.6 营地小人命中检测、挥手计数与微粒子
    lastVillagerDebug: [],
    villagerDust: [],
    villagerSparks: [],
    waveCount: 0,
    hoverVillagerId: null,
    pinnedVillagerId: null,
    tipTick: 0,
    // v6.0 防线军需箱（纯视觉）与废土轻量天气
    hoverCrateId: null,
    lootTexts: [],
    lootSparks: [],
    weather: createWeatherState(),
    // v6.1 三阶废土伴侣（纯视觉）与巡逻无人机血月支援点射
    lastCompanionDebug: [],
    hoverCompanionId: null,
    nextDroneShotAt: 0,
    droneShots: 0,
    reducedMotion: !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  };
  api = { ...ctxObj, state };
  // 只读调试钩子（供自动化 QA 与截图验收精确断言）
  window.__v5TownDebug = () => {
    const st = api.getState();
    const unlockMap = getAllUnlockStates(st);
    const buildingsDebug = {};
    for (const [id, info] of Object.entries(unlockMap)) {
      buildingsDebug[id] = {
        unlockState: info.state,
        unlocked: info.unlocked,
        visualTier: info.visualTier,
        level: info.level,
        tier: info.tier,
      };
    }
    const visibleLabels = [...document.querySelectorAll('.b-label')]
      .filter(el => !el.hidden && el.offsetParent !== null)
      .map(el => ({
        id: el.dataset.buildingLabel,
        text: (el.querySelector('.b-label-title')?.textContent || '').trim(),
        unbuilt: el.classList.contains('is-unbuilt'),
      }));
    return {
      barricadeX: BARRICADE_X,
      wireX: WIRE_X,
      towerX: DEFENSE_TOWER_X,
      guardMaxX: GUARD_MAX_X,
      zombieMinX: ZOMBIE_MIN_X,
      visibleRightX: state.zoom > 0 ? +(state.offset + state.width / state.zoom).toFixed(1) : TOWN_WIDTH,
      offset: state.offset,
      zoom: state.zoom,
      width: state.width,
      height: state.height,
      buildings: buildingsDebug,
      visibleLabels,
      guards: state.lastGuardsDebug.map(g => ({ ...g })),
      zombies: state.lastZombiesDebug.map(z => ({ ...z })),
      villagers: state.lastVillagerDebug.map(v => ({ ...v, renderHeight: v.renderH, renderWidth: v.renderW })),
      waveCount: state.waveCount || 0,
      campfireX: CAMPFIRE_X,
      fireBox: { ...FIRE_BOX },
      // v5.7 营地 → 防线视觉联动自证数据（纯视觉参数，零数值引擎改动）
      fortification: {
        level: getFortificationLevel(st),
        steelPlates: getFortificationLevel(st) >= 1 ? 3 : 0,
        doubleSandbags: getFortificationLevel(st) >= 1,
        extraWireObstacles: getFortificationLevel(st) >= 2 ? 3 : 0,
      },
      searchlight: { ...(state.searchlight || { powered: isCampPowered(st), length: 0, spread: 0, alpha: 0, tier: 1 }), campPowered: isCampPowered(st) },
      // v6.0 军需箱与天气自证数据（纯视觉，零数值引擎改动）
      loot: { ...getLootDebug(state.sim), maxCrates: LOOT_CRATE_MAX, hoverCrateId: state.hoverCrateId, texts: state.lootTexts.map(t => ({ text: t.text, color: t.color, life: +t.life.toFixed(2) })), textBoxes: (state.lastLootTextBoxes || []).map(b => ({ ...b })), rendered: (state.lastLootRendered || []).map(r => ({ ...r })) },
      weather: getWeatherDebug(),
      // v6.1 三阶伴侣（屏幕空间包围盒 + 接地阴影自证数据，纯视觉）
      companions: (state.lastCompanionDebug || []).map(c => ({ ...c })),
      companionFx: { droneShots: state.droneShots || 0, hoverId: state.hoverCompanionId || null },
      fxCounts: {
        tracers: state.tracers.length,
        totalTracersSpawned: state.totalTracersSpawned,
        dmgTexts: state.dmgTexts.length,
        totalDmgTextsSpawned: state.totalDmgTextsSpawned,
        lootOrbs: state.lootOrbs.length,
        totalLootOrbsSpawned: state.totalLootOrbsSpawned,
        shellCasings: state.shellCasings.length,
        hitFlashes: Object.keys(state.hitFlashes).length,
        effects: state.effects.length,
      },
    };
  };
  const resize = () => {
    const r = canvas.getBoundingClientRect();
    state.width = r.width;
    state.height = r.height;
    state.dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(r.width * state.dpr));
    canvas.height = Math.max(1, Math.round(r.height * state.dpr));
    state.zoom = Math.max(r.height / TOWN_HEIGHT, r.width / TOWN_WIDTH);
    clampOffset(state);
    // v5.6 返修：视口尺寸变化后旧指针坐标已失效，立即清掉小人悬停，避免名牌指向画面外的小人
    if (state.hoverVillagerId) {
      state.hoverVillagerId = null;
      api.onVillagerHover?.(null);
    }
    if (state.hoverCompanionId) {
      state.hoverCompanionId = null;
      api.onCompanionHover?.(null);
    }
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
      // v6.0 军需箱悬停：手型光标 + 轻微高亮，且不抢建筑 / 小人悬停
      const crate = findCrateAt(p);
      const cid = crate ? crate.id : null;
      if (state.hoverCrateId !== cid) state.hoverCrateId = cid;
      canvas.style.cursor = cid ? 'pointer' : '';
      if (cid) {
        if (state.hovered) { state.hovered = null; api.onHover?.(null); }
        if (state.hoverVillagerId) { state.hoverVillagerId = null; api.onVillagerHover?.(null); }
        return;
      }
      // v5.6 小人优先命中：不抢建筑悬停、不干扰拖拽
      const vv = findVillagerAt(p);
      const vid = vv ? vv.id : null;
      if (state.hoverVillagerId !== vid) {
        state.hoverVillagerId = vid;
        api.onVillagerHover?.(vid ? { ...vv } : null);
      }
      if (vid) {
        if (state.hovered) {
          state.hovered = null;
          api.onHover?.(null);
        }
        return;
      }
      // v6.1 伴侣悬停：手型光标 + 轻微高亮，不抢建筑悬停
      const comp = findCompanionAt(p);
      const compId = comp ? comp.id : null;
      if (state.hoverCompanionId !== compId) {
        state.hoverCompanionId = compId;
        api.onCompanionHover?.(comp ? { ...comp } : null);
      }
      if (compId) {
        canvas.style.cursor = 'pointer';
        if (state.hovered) { state.hovered = null; api.onHover?.(null); }
        return;
      }
      canvas.style.cursor = '';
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
    if (state.hoverCrateId) { state.hoverCrateId = null; canvas.style.cursor = ''; }
    if (state.hoverCompanionId) { state.hoverCompanionId = null; canvas.style.cursor = ''; api.onCompanionHover?.(null); }
    if (state.hovered) {
      state.hovered = null;
      api.onHover?.(null);
    }
    if (state.hoverVillagerId) {
      state.hoverVillagerId = null;
      api.onVillagerHover?.(null);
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
      state.lastDt = dt;
      tickTownSim(state.sim, dt, api.getState());
      state.offset += (state.targetOffset - state.offset) * Math.min(1, dt * 12);
      state.frames++;
      draw(state, api);
      // v5.6 名牌跟随：每 6 帧把当前悬停/点击小人的最新位置推给 UI
      if (state.pinnedVillagerId && state.time >= (state.pinnedUntil || 0)) {
        state.pinnedVillagerId = null;
        api.onVillagerPinEnd?.();
      }
      const trackId = state.hoverVillagerId || state.pinnedVillagerId;
      if (trackId && (state.tipTick = ((state.tipTick || 0) + 1) % 6) === 0) {
        const info = state.lastVillagerDebug.find(v => v.id === trackId);
        if (info) api.onVillagerAnchor?.({ ...info });
      }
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
    getLoot() { return getLootDebug(state.sim); },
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
  const st = api?.getState?.();
  const site = Object.values(BUILDING_SITES).find(b => {
    if (!(p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)) return false;
    if (st && getBuildingUnlockState(st, b.id).state === 'locked') return false;
    return true;
  });
  if (site) return site.id;
  // 集装箱营房（地面主区域）
  if (p.x >= 466 && p.x <= 594 && p.y >= 102 && p.y <= BUILDING_BASE_Y) return 'barracks';
  // 右侧哨塔、沙袋防爆墙与自动机炮防线
  if (p.x >= DEFENSE_TOWER_X - 4 && p.x <= BARRICADE_X + 16 && p.y >= 48 && p.y <= 198) return 'defense';
  return null;
}
function findVillagerAt(p) {
  const list = api?.state?.lastVillagerDebug || [];
  // 自上而下（最靠前的小人优先）
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i];
    if (Math.abs(p.x - v.x) <= 9 && p.y >= v.footY - v.renderH - 3 && p.y <= v.footY + 3) return v;
  }
  return null;
}
// v6.0 军需箱命中：地面箱按绘制包围盒判定（±9 宽、脚底上方 14px 到脚底下方 4px）
function findCrateAt(p) {
  const list = api?.state?.sim?.lootCrates || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i];
    if (c.state !== 'ground' && c.state !== 'carried') continue;
    if (Math.abs(p.x - c.x) <= 9 && p.y >= c.footY - 14 && p.y <= c.footY + 4) return c;
  }
  return null;
}
// v6.1 伴侣命中：按渲染器上报的真实包围盒判定（地面伴侣含脚底下方 3px，无人机按机体包围盒）
function findCompanionAt(p) {
  const list = api?.state?.lastCompanionDebug || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i].hitBox;
    if (b && p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1) return list[i];
  }
  return null;
}
function hitTest(e) {
  const s = api.state;
  const p = screenToWorld(s, e);
  // v6.0 军需箱优先：点击立刻开箱（同一箱子只结算一次，重复点击被 openLootCrate 拦截）
  const crate = findCrateAt(p);
  if (crate) { settleLootCrate(s, crate.id, 'click'); return; }
  // v5.6 小人精准命中优先：点击立刻触发约 0.8s 蹦跳挥手 + 名牌招呼语，绝不抢建筑/铭牌点击
  const vv = findVillagerAt(p);
  if (vv) {
    s.waveCount = (s.waveCount || 0) + 1;
    const pool = GREETINGS[vv.role] || GREETINGS.idle;
    const greet = pool[s.waveCount % pool.length];
    triggerVillagerWave(s.sim, vv.id, greet);
    s.pinnedVillagerId = vv.id;
    s.pinnedUntil = s.time + 3.6;
    api.onVillagerClick?.({ ...vv, greet, text: `${vv.name} · ${VILLAGER_ROLE_LABEL[vv.role] || '幸存者'} · 挥手回应` });
    return;
  }
  // v6.1 伴侣点击：只把命中结果交给宿主，由宿主调用唯一一次 petCompanion
  const comp = findCompanionAt(p);
  if (comp) { api.onCompanionClick?.({ ...comp }); return; }
  const zs = (s.sim?.zombieActors || []).filter(a => a.state !== 'dying' && a.enterDelay <= 0);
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
  const cx = site.x + site.w / 2;
  const baseY = site.y + site.h;
  // v5.5 暖黄焊接火花 + 扬尘微粒 + 0.35s 升起落成动效
  for (let i = 0; i < 18; i++) {
    s.effects.push({
      type: 'spark', x: cx + (Math.random() - 0.5) * site.w * 0.6, y: baseY - 10 - Math.random() * 14,
      vx: Math.cos(i / 18 * Math.PI * 2) * (18 + Math.random() * 42),
      vy: -26 - Math.random() * 64, life: 0.65 + Math.random() * 0.35,
    });
  }
  for (let i = 0; i < 10; i++) {
    s.effects.push({
      type: 'dust', x: cx + (Math.random() - 0.5) * site.w * 0.7, y: baseY - 2,
      vx: (Math.random() - 0.5) * 32, vy: -8 - Math.random() * 16, life: 0.5 + Math.random() * 0.3,
    });
  }
  s.effects.push({ type: 'risePulse', x: site.x, y: baseY, w: site.w, h: Math.min(48, site.h), life: 0.35, maxLife: 0.35 });
  s.effects.push({ type: 'text', x: cx, y: Math.max(16, baseY - 28), text: lv ? `▲ Lv.${lv}` : '▲ 已落成', life: 1.4 });
}
export function setTownSelection(id) { if (api) api.state.selected = id || null; }
export function setTownDefenseFocus() {
  if (api) { api.state.targetOffset = TOWN_WIDTH - api.state.width / api.state.zoom; clampOffset(api.state); }
}
export function triggerTownHordeFx(kind) {
  if (!api) return;
  const s = api.state;
  s.hordeFxAt = s.time;
  if (kind === 'flare') {
    s.effects.push({ type: 'flare', x: BARRICADE_X - 24, y: 120, tx: BARRICADE_X + 76, ty: 38, life: 4.5, maxLife: 4.5 });
  } else {
    // 抛物线投掷燃烧瓶 → 杀伤带爆炸成多层像素火海
    s.effects.push({ type: 'molotovArc', x0: BARRICADE_X - 18, y0: 152, x1: BARRICADE_X + 68, y1: 184, life: 0.42, maxLife: 0.42 });
    s.effects.push({ type: 'fire', x: BARRICADE_X + 16, y: 192, life: 4.2, maxLife: 4.2 });
    s.barricadeShake = 2;
  }
}
export function triggerTownUltFx(cls, name) {
  if (!api) return;
  const s = api.state;
  s.effects.push({ type: 'ult', cls: cls || 'ranger', name: name || '', x: BARRICADE_X + 6, y: 156, life: 1.4, maxLife: 1.4 });
  // 怒气大招触发密集扫射曳光弹雨
  for (let i = 0; i < 6; i++) {
    s.tracers.push({
      x0: BARRICADE_X + 6, y0: 150 + (i % 4) * 9,
      x1: ZOMBIE_MIN_X + 40 + i * 24, y1: 156 + ((i * 7) % 28),
      life: 0.16 + i * 0.03, maxLife: 0.16 + i * 0.03,
      color: { ranger: '#7fe6ff', tank: '#ffb648', medic: '#8ff0a4', scavenger: '#ff7a4a' }[cls] || '#ffe494',
      heavy: true,
    });
    s.totalTracersSpawned++;
  }
  s.turretRecoil = 3;
  s.barricadeShake = 2;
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

  /* v6.0 废土轻量天气：绘制在静态地表之上、全部角色 / 文字 / HUD 之下，绝不糊字 */
  {
    const w = s.weather;
    const kind = resolveWeatherKind(w, !!h?.active, t);
    tickWeather(w, kind, s.lastDt || 0.016, s.canvas.width, s.canvas.height);
    drawWeather(ctx, s, w);
  }
  /* v6.0 军需箱光柱：箱子本体进入 Painter's Algorithm 排序；光柱本身作为发光体在角色之后绘制，
     保证任何战斗小人都无法把光柱挡住（盲审曾因丧尸站在箱子前而读成「没有绿档光柱」）。 */

  /* 动态景物：仅在已建造状态下绘制作物、烟雾、焊花、油桶营火、雷达、信标灯 */
  const uAll = getAllUnlockStates(st);
  if (uAll.greenhouse?.state === 'built') crops(P, t);
  smoke(P, s.chimneys || [], t);

  // 铁皮工坊间歇性焊花（仅 Lv.4+ 加固及以上或已建工坊）
  if (uAll.scrapyard?.state === 'built' && uAll.scrapyard.visualTier >= 2 && Math.sin(t * 2.2) > 0.25) {
    for (let i = 0; i < 3; i++) {
      const p = (t * 3.1 + i * 0.33) % 1;
      P(Math.round(426 + Math.cos(i * 2.1 + t * 5) * 9 * p), Math.round(132 - p * 10), 2, 2, p < 0.5 ? '#fff0a8' : '#e09f3e');
    }
  }
  // 营房前油桶营火
  flame(P, 527, BUILDING_BASE_Y - 8, 6, 8 + Math.round(Math.sin(t * 9) * 2));
  // v5.6 返修：营火地面暖光光晕（画在角色之下，让烤火圈地面有一圈明确可辨的暖色）
  {
    const gx = Math.round((CAMPFIRE_X - s.offset) * z);
    const gy = Math.round(160 * z);
    const gr = Math.round(48 * z);
    const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
    g.addColorStop(0, 'rgba(255, 176, 76, 0.36)');
    g.addColorStop(0.55, 'rgba(236, 128, 48, 0.17)');
    g.addColorStop(1, 'rgba(220, 110, 40, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(gx, gy, gr, Math.round(gr * 0.42), 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 科研站旋转雷达（仅 Tier 2+）
  if (uAll.research?.state === 'built' && uAll.research.visualTier >= 2) {
    const sweep = Math.sin(t * 1.4) * 4;
    P(754, BUILDING_BASE_Y - 58, 2, 8, '#69727a');
    P(Math.round(750 + sweep), BUILDING_BASE_Y - 62, 10, 3, '#8d99a4');
  }
  // 废土工业信号塔旋转雷达与闪烁红信标（仅 4 阶及以上）
  if (uAll.orbital_beacon?.state === 'built' && uAll.orbital_beacon.visualTier >= 4) {
    const h = Math.min(92, 24 + uAll.orbital_beacon.visualTier * 14);
    const top = 104 - h;
    const rx = Math.round(Math.sin(t * 1.8) * 6);
    P(1024 - Math.abs(rx), top + 5, Math.abs(rx) * 2 + 2, 2, '#9ba4ad');
    const blink = Math.floor(t * 2.2) % 2 === 0;
    P(1022, top - 8, 4, 3, blink ? '#ff594d' : '#5e2420');
  }

  /* 收集全部地面实体，严格按 footY 做 Painter's Algorithm 排序 */
  const actors = [];

  // v6.1 伴侣：按引擎解锁视图同步显隐（只读视图，零数值改动）
  syncCompanions(s.sim, api.getCompanions?.());
  const companionActors = [];
  for (const id of COMPANION_VISUAL_IDS) {
    const e = s.sim.companions?.[id];
    if (e && e.present) companionActors.push(e);
  }
  for (const e of companionActors) {
    if (e.id !== 'patrol_drone') actors.push({ kind: 'companion', y: clampFootY(e.y), e });
  }

  // 幸存者
  const placed = [];
  const vs = s.sim.villagers.map(v => ({ v, x: v.x, y: clampFootY(v.y) })).sort((a, b) => a.y - b.y || a.x - b.x);
  /* v5.6 三次返修：营火区站位求解。
     - 烤火小人优先占固定槽位（先求解），其余小人（含路过者）必须避让，烤火者因此绝不会被人挤走；
     - 营火区内任意两人的屏幕 x 中心距 ≥ 18px（世界单位换算），且前伸手臂额外留空，杜绝同 x 叠罗汉；
     - 任何小人的绘制包围盒都不得与油桶营火相交。 */
  const minZoneDx = Math.max(18 / s.zoom, 21);
  const inFireZone = (x) => Math.abs(x - CAMPFIRE_X) <= FIRE_ZONE;
  const placeOrder = [...vs].sort((a, b) =>
    (a.v.state === 'campfire' ? 0 : 1) - (b.v.state === 'campfire' ? 0 : 1) || a.y - b.y || a.x - b.x);
  for (const o of placeOrder) {
    const zone = inFireZone(o.v.x);
    let chosen = null;
    for (const dx of VSEP_X) {
      const tx = o.v.x + dx;
      if (villagerHitsFire(tx, o.y)) continue;
      if (!placed.some(p => Math.abs(p.x - tx) < 13 && Math.abs(p.y - o.y) < 9)) {
        const clash = zone && placed.some(p => p.zone && Math.abs(p.x - tx) < minZoneDx);
        if (!clash) { chosen = tx; break; }
      }
    }
    o.x = chosen === null ? o.v.x : chosen;
    placed.push({ x: o.x, y: o.y, zone: zone || inFireZone(o.x) });
  }
  for (const o of vs) actors.push({ kind: 'villager', y: o.y, o });

  // 运输卡车
  s.sim.vehicles.forEach((tr, i) => {
    actors.push({ kind: 'truck', y: clampFootY(tr.y), tr, i });
  });

  // 右侧防线小队（严格依托沙袋掩体后方 x <= BARRICADE_X - 10，绝不冲入尸堆混站）
  const guardPositions = [
    { x: BARRICADE_X - 24, y: 164 },
    { x: BARRICADE_X - 28, y: 178 },
    { x: BARRICADE_X - 42, y: 169 },
    { x: BARRICADE_X - 44, y: 186 },
  ];
  const squadMembers = (st.squad.members || []).slice(0, 4);
  const guardsDebug = [];
  squadMembers.forEach((m, i) => {
    const pos = guardPositions[i] || guardPositions[0];
    const gx = clampGuardX(pos.x);
    const gy = clampFootY(pos.y);
    guardsDebug.push({ id: m.id, cls: m.cls, x: gx, y: gy });
    actors.push({ kind: 'squad', y: gy, x: gx, m, i });
  });
  s.lastGuardsDebug = guardsDebug;

  // v6.0 军需箱与补给搬运者（按 footY 参与同一套 Painter's Algorithm 排序）
  for (const c of s.sim.lootCrates || []) {
    if (c.state === 'ground') actors.push({ kind: 'crate', y: clampFootY(c.footY), c });
  }
  for (const k of s.sim.lootCarriers || []) {
    actors.push({ kind: 'carrier', y: clampFootY(k.y), k });
  }

  // 丧尸（v5.4 纯视觉行军状态机：从右端可见公路缓缓步行逼近，严格钳位 x >= ZOMBIE_MIN_X = BARRICADE_X + 16）
  const visibleRightX = s.zoom > 0 ? s.offset + s.width / s.zoom : TOWN_WIDTH;
  const targetRightX = s.zoom > 0 ? s.targetOffset + s.width / s.zoom : TOWN_WIDTH;
  const incomingEnemies = collectIncomingEnemies(st);
  const enemies = syncAndTickZombies(s.sim, s.lastDt || 0.016, incomingEnemies, Math.max(visibleRightX, targetRightX));
  const liveTargets = enemies.filter(e => e.state !== 'dying' && e.x >= ZOMBIE_MIN_X - 2 && e.x <= visibleRightX - 4);

  // 侦测丧尸掉血与击杀，触发受击闪白、伤害飘字、击杀爆掉落飞回营地
  const nowIds = new Set();
  const spawnDmgText = (ex, ey, val, isCrit) => {
    if (s.dmgTexts.length >= 10) s.dmgTexts.shift();
    const laneShift = (s.dmgTexts.length % 3) * 6;
    s.dmgTexts.push({
      x: ex + (Math.random() - 0.5) * 18,
      y: ey - (isCrit ? 30 : 22) - laneShift,
      text: isCrit ? `${val}!` : `${val}`,
      crit: isCrit,
      life: 0.72,
      maxLife: 0.72,
    });
    s.totalDmgTextsSpawned++;
  };
  const spawnKillLoot = (ex, ey, kind) => {
    // 控制同屏掉落光球上限，弧线优雅飞回营地不杂乱
    if (s.lootOrbs.length >= 6) return;
    // 灰绿血肉微粒爆散
    const count = kind === 'fat' || kind === 'boss' ? 8 : 5;
    for (let k = 0; k < count; k++) {
      s.deathPuffs.push({
        x: ex + (Math.random() - 0.5) * 8,
        y: ey - 6 - Math.random() * 8,
        vx: (Math.random() - 0.35) * 34,
        vy: -20 - Math.random() * 30,
        life: 0.48 + Math.random() * 0.25,
        color: k % 2 ? '#6f8756' : '#4a573d',
      });
    }
    // 1-2 颗废料/芯片微光点弧线飞回左侧营地
    const orbCount = kind === 'boss' ? 2 : (Math.random() < 0.55 ? 2 : 1);
    for (let k = 0; k < orbCount; k++) {
      s.lootOrbs.push({
        x: ex,
        y: ey - 10,
        x0: ex,
        y0: ey - 10,
        tx: 985 + Math.random() * 45,
        ty: 150 + Math.random() * 12,
        p: 0,
        dur: 0.78 + k * 0.14,
        color: k === 0 ? '#f0c45c' : '#7fe6ff',
      });
      s.totalLootOrbsSpawned++;
    }
  };

  for (const e of enemies) {
    if (e.state === 'dying') continue;
    nowIds.add(e.id);
    const prevHp = s.lastEnemyHp[e.id];
    if (prevHp !== undefined && e.hp < prevHp - 0.004) {
      s.hitFlashes[e.id] = t + 0.095;
      staggerZombie(s.sim, e.id, 0.1, 1.5);
      const dmgVal = Math.max(12, Math.round((prevHp - e.hp) * (e.boss ? 2800 : 480)));
      spawnDmgText(e.x, e.y, dmgVal, dmgVal >= 85 || Math.random() < 0.28);
    }
    s.lastEnemyHp[e.id] = e.hp;
    s.lastEnemyPos[e.id] = { x: e.x, y: e.y, kind: e.kind };
  }
  for (const oldId of Object.keys(s.lastEnemyHp)) {
    if (!nowIds.has(oldId)) {
      const lp = s.lastEnemyPos[oldId];
      if (lp) spawnKillLoot(lp.x, lp.y, lp.kind);
      delete s.lastEnemyHp[oldId];
      delete s.lastEnemyPos[oldId];
    }
  }

  // 常态战斗火力演出：守卫点射 + 哨塔高架机炮 + 防爆墙自动重机枪（只瞄准已进入公路可见段的活跃丧尸，绝不往屏外空地瞎射）
  const fireTracer = (x0, y0, target, color, heavy = false) => {
    const tx = target.x + (Math.random() - 0.5) * 6;
    const ty = target.y - 8 - Math.random() * 6;
    s.tracers.push({ x0, y0, x1: tx, y1: ty, life: heavy ? 0.15 : 0.12, maxLife: heavy ? 0.15 : 0.12, color, heavy });
    s.totalTracersSpawned++;
    // 飞出弹壳
    s.shellCasings.push({
      x: x0 - 4,
      y: y0 - 1,
      vx: -14 - Math.random() * 14,
      vy: -24 - Math.random() * 16,
      life: 0.48,
    });
    s.hitFlashes[target.id] = t + 0.085;
    // 受击微顿与 1-2px 轻微后挫
    staggerZombie(s.sim, target.id, 0.09 + Math.random() * 0.03, heavy ? 1.8 : 1.2);
    // 同步轻克制伤害飘字与偶尔的视觉掉落飞回演出
    if (Math.random() < (heavy ? 0.55 : 0.4)) {
      const crit = Math.random() < 0.24;
      const dmg = Math.round((heavy ? 64 : 38) * (crit ? 2.1 : 0.85 + Math.random() * 0.35));
      spawnDmgText(target.x, target.y, dmg, crit);
    }
  };

  if (liveTargets.length) {
    // 守卫步枪连射
    if (t >= s.nextShotAt) {
      const gi = Math.floor(Math.random() * Math.max(1, guardsDebug.length));
      const g = guardsDebug[gi] || { x: BARRICADE_X - 24, y: 168 };
      const tgt = liveTargets[Math.floor(Math.random() * Math.min(3, liveTargets.length))];
      s.muzzleTimers.guards[gi] = 0.09;
      fireTracer(g.x + 12, g.y - 10, tgt, '#ffe494', false);
      s.nextShotAt = t + (h?.active ? 0.16 : 0.28) + Math.random() * 0.12;
    }
    // 重机枪自动炮塔点射（带后坐力）
    if (t >= s.nextTurretAt) {
      const tgt = liveTargets[0];
      s.muzzleTimers.turret = 0.1;
      s.turretRecoil = 2.5;
      fireTracer(BARRICADE_X + 18, 154, tgt, '#ffbe55', true);
      s.nextTurretAt = t + (h?.active ? 0.19 : 0.34);
    }
    // 哨塔高架机炮压制
    const defRoofY = (uAll.defense?.visualTier || 1) <= 1 ? BUILDING_BASE_Y - 47 : ((uAll.defense?.visualTier || 1) === 2 ? 62 : 48);
    if (t >= s.nextTowerAt) {
      const tgt = liveTargets[Math.min(liveTargets.length - 1, Math.random() < 0.5 ? 0 : 1)];
      s.muzzleTimers.tower = 0.11;
      fireTracer(DEFENSE_TOWER_X + 35, defRoofY - 2, tgt, '#fff0b3', true);
      s.nextTowerAt = t + (h?.active ? 0.42 : 0.72);
    }
    // 周期性击杀微光掉落飞回演出（保证挂机“刷怪→收货”爽感不断档）
    if (t >= s.nextKillBurstAt) {
      const tgt = liveTargets[Math.floor(Math.random() * Math.min(2, liveTargets.length))];
      spawnKillLoot(tgt.x, tgt.y, tgt.kind);
      s.nextKillBurstAt = t + (h?.active ? 1.1 : 1.9);
    }
    // 抵近沙袋的丧尸触发沙袋微震与火花
    if (liveTargets.some(e => e.state === 'attacking') && Math.random() < 0.08) {
      s.barricadeShake = 1.4;
      s.deathPuffs.push({ x: BARRICADE_X + 10, y: 158 + Math.random() * 28, vx: -12, vy: -14, life: 0.28, color: '#d9a441' });
    }
  }

  // 衰减计时器
  s.turretRecoil = Math.max(0, s.turretRecoil - 0.25);
  s.barricadeShake = Math.max(0, s.barricadeShake - 0.18);
  s.muzzleTimers.turret = Math.max(0, s.muzzleTimers.turret - 0.016);
  s.muzzleTimers.tower = Math.max(0, s.muzzleTimers.tower - 0.016);
  for (let i = 0; i < 4; i++) s.muzzleTimers.guards[i] = Math.max(0, s.muzzleTimers.guards[i] - 0.016);
  for (const [k, exp] of Object.entries(s.hitFlashes)) if (exp < t) delete s.hitFlashes[k];

  // 动态绘制沙袋微震高对比描边与自动重机枪炮塔（在 actor 之前绘制塔顶守望兵）
  const shakeX = s.barricadeShake > 0.2 ? Math.round((Math.sin(t * 90)) * s.barricadeShake) : 0;
  if (shakeX !== 0) {
    // 轻微沙袋受击尘土闪边
    P(BARRICADE_X + 8 + shakeX, 148, 2, 46, 'rgba(235, 196, 128, 0.32)');
  }
  const defenseRoofY = (uAll.defense?.visualTier || 1) <= 1 ? BUILDING_BASE_Y - 47 : ((uAll.defense?.visualTier || 1) === 2 ? 62 : 48);
  drawTowerGunner(P, s.muzzleTimers.tower > 0, defenseRoofY);
  drawAutoTurret(P, Math.round(s.turretRecoil), s.muzzleTimers.turret > 0, t);

  enemies.forEach((e, i) => {
    actors.push({ kind: 'zombie', y: e.y, e, i });
  });

  const zombiesDebug = [];
  const villagerDebug = [];
  const lootRendered = [];
  actors.sort((a, b) => a.y - b.y);
  for (const a of actors) {
    if (a.kind === 'villager') {
      const v = a.o.v;
      const role = normalizeRole(v.role);
      const st = (v.waveT || 0) > 0 ? 'wave' : v.state;
      const carry = v.state === 'carry' ? (v.carry || 'crate') : null;
      // v5.6 三次返修：只有紧贴火焰（屏幕距离 ≤24px）的近槽小人才伸手取暖，外圈休整者保持双臂下垂
      const warming = st === 'campfire' && Math.abs(a.o.x - CAMPFIRE_X) <= 26 && isVillagerWarming(v);
      // v5.6 返修：烤火小人朝向按屏幕空间实际绘制位置判定（火在左则面朝左、火在右则面朝右），伸手取暖的手永远朝火
      const dir = st === 'campfire' ? (a.o.x < CAMPFIRE_X ? 1 : -1) : v.dir;
      const dims = villager(P, ctx, s, a.o.x, a.o.y, {
        role, dir, state: st, carry, cart: v.cart,
        moving: v.moving, phase: v.phase, animT: v.animT, waveT: v.waveT, warming,
      });
      villagerDebug.push({
        id: v.id,
        name: v.name,
        role,
        state: st,
        x: a.o.x,
        footY: a.o.y,
        renderW: dims.w,
        renderH: dims.h,
        carry,
        cart: !!v.cart,
        dir,
        warming,
        greet: v.greet || '',
        text: describeVillager(v),
      });
      // 高速搬运/推车：脚后极克制的 1-2px 尘土微粒
      if (v.moving && (carry || v.cart) && s.villagerDust.length < 14 && Math.random() < 0.28) {
        s.villagerDust.push({ x: a.o.x - v.dir * (5 + Math.random() * 3), y: a.o.y - 1, vx: -v.dir * (4 + Math.random() * 5), vy: -3 - Math.random() * 4, s: Math.random() < 0.5 ? 1 : 2, life: 0.42 });
      }
      // 拾荒工在拆解场干活时偶发暖黄小焊花
      if (v.state === 'work' && role === 'scavenger' && s.villagerSparks.length < 10 && Math.random() < 0.16) {
        s.villagerSparks.push({ x: a.o.x + v.dir * 8, y: a.o.y - 12, vx: v.dir * (6 + Math.random() * 16), vy: -14 - Math.random() * 16, life: 0.34 });
      }
    } else if (a.kind === 'truck') {
      truck(P, ctx, s, a.tr.x, a.y, a.tr.dir, a.tr.animT, a.i);
    } else if (a.kind === 'companion') {
      const e = a.e;
      const hovered = s.hoverCompanionId === e.id;
      if (e.id === 'rust_dog') drawDog(P, ctx, s, e, hovered);
      else drawCrawler(P, ctx, s, e, hovered);
    } else if (a.kind === 'crate') {
      const rb = drawLootCrate(P, ctx, s, a.c, s.hoverCrateId === a.c.id);
      if (rb) lootRendered.push(rb);
    } else if (a.kind === 'carrier') {
      const k = a.k;
      const crate = (s.sim.lootCrates || []).find(c => c.id === k.crateId);
      const hauling = k.state === 'toWarehouse';
      villager(P, ctx, s, k.x, a.y, {
        // 扛箱时用 carry 态：前臂前伸托住箱子，箱子画在躯干前而不是头顶上方
        role: 'logistics', dir: k.dir, state: hauling ? 'carry' : 'walk', carry: null,
        moving: true, phase: k.phase, animT: k.animT, waveT: 0, warming: false,
      });
      if (hauling) drawCarrierCrate(P, ctx, s, k, crate);
    } else if (a.kind === 'squad') {
      const o = { ...(SQUAD[a.m.cls] || SQUAD.ranger), dir: 1, frame: Math.floor(t * 2 + a.i) % 2 };
      person(P, ctx, s, a.x, a.y, o);
      // 守卫步枪枪口焰
      if (s.muzzleTimers.guards[a.i] > 0) {
        P(a.x + 9, a.y - 13, 9, 6, '#ffd773');
        P(a.x + 11, a.y - 12, 6, 4, '#fff8d6');
        P(a.x + 13, a.y - 11, 3, 2, '#ffffff');
      }
    } else if (a.kind === 'zombie') {
      const e = a.e;
      const look = ZLOOK[e.kind] || ZLOOK.walker;
      const flash = e.state !== 'dying' && (s.hitFlashes[e.id] || 0) > t;
      const recoil = flash ? 1.5 : 0;
      const dyingProgress = e.state === 'dying' ? Math.max(0, Math.min(1, 1 - e.dyingTimer / ZOMBIE_DYING_DURATION)) : 0;
      const dims = zombie(P, ctx, s, e.x + recoil, e.y, {
        ...look,
        kind: e.kind,
        boss: e.boss,
        attacking: e.state === 'attacking',
        state: e.state,
        dyingProgress,
        phase: e.phase,
        flash,
        frame: Math.floor(e.phase || 0) % 2,
      });
      const hpRatio = Math.max(0, Math.min(1, e.hp));
      const hasHpBar = !!(e.boss || hpRatio < 0.99 || e.attacking || h?.active);
      zombiesDebug.push({
        id: e.id,
        kind: e.kind,
        x: +e.x.toFixed(2),
        y: +e.y.toFixed(1),
        spawnX: +e.spawnX.toFixed(2),
        speed: e.speed,
        state: e.state,
        phase: +(e.phase || 0).toFixed(2),
        renderW: dims.w,
        renderH: dims.h,
        boss: !!e.boss,
        hasBigLabel: !!e.boss, // 彻底移除杂兵大黑框，仅 Boss/精英显示紧凑短名牌
        inView: e.x >= s.offset && e.x <= visibleRightX,
        hpRatio: +hpRatio.toFixed(3),
        hasHpBar,
      });
      // 紧贴头顶的超细精致微血条（3-4px 上方，宽 14-24px、高 2-3px）
      const bw = e.boss ? 26 : (e.kind === 'fat' ? 20 : 14);
      const bh = e.boss ? 4 : 3;
      const bx = Math.round(e.x - bw / 2);
      const by = Math.round(e.y - dims.h - bh - 3);
      if (hasHpBar) {
        P(bx, by, bw, bh, 'rgba(14, 17, 22, 0.85)');
        const fillCol = hpRatio > 0.55 ? '#6ba368' : hpRatio > 0.25 ? '#e0a43b' : '#e04f43';
        P(bx + 1, by + 1, Math.max(1, Math.round((bw - 2) * hpRatio)), bh - 2, fillCol);
      } else {
        // 满血非交战态极低调细线，不挡画面
        P(bx, by + 1, bw, 2, 'rgba(14, 17, 22, 0.45)');
        P(bx + 1, by + 1, Math.max(1, bw - 2), 1, 'rgba(107, 163, 104, 0.65)');
      }
      e._ly = by - 3;
    }
  }
  s.lastZombiesDebug = zombiesDebug;
  s.lastVillagerDebug = villagerDebug;
  s.lastLootRendered = lootRendered;

  /* v6.1 三阶伴侣：屏幕空间包围盒自证数据 + 巡逻无人机（机体位于建筑铭牌带之下、路面之上） */
  {
    // 建筑铭牌底边在屏幕空间的上界换算回世界坐标：铭牌排布统一受 maxLabelBottom = 152z − 24 约束
    const labelFloorWorld = 152 - 24 / s.zoom;
    const droneTop = Math.min(146, Math.max(134, labelFloorWorld + 3));
    const compDebug = [];
    const zc = s.zoom * s.dpr;
    for (const e of companionActors) {
      const body = COMPANION_BODY[e.id];
      const drone = e.id === 'patrol_drone';
      if (drone) e.altTop = droneTop;
      const topY = drone ? droneTop : clampFootY(e.y) - body.h;
      const footY = drone ? droneTop + body.h : clampFootY(e.y);
      const hitBox = {
        x0: e.x - body.w / 2 - 1,
        x1: e.x + body.w / 2 + 1,
        y0: topY - 2,
        y1: drone ? footY + 2 : footY + 3,
      };
      compDebug.push({
        id: e.id,
        x: +e.x.toFixed(2),
        footY: +footY.toFixed(2),
        topY: +topY.toFixed(2),
        groundY: drone ? DRONE_SHADOW_Y : +clampFootY(e.y).toFixed(2),
        dir: e.dir,
        moving: !!e.moving,
        state: e.joyT > 0 ? 'joy' : (e.moving ? 'walk' : 'rest'),
        renderW: body.w,
        renderH: body.h,
        hitBox,
        // 画布 CSS 像素坐标系下的真实包围盒（QA 用它与 .b-label 的 DOM 包围盒做屏幕空间零交集判定）
        screenBox: {
          x0: +((hitBox.x0 - s.offset) * s.zoom).toFixed(2),
          x1: +((hitBox.x1 - s.offset) * s.zoom).toFixed(2),
          y0: +(hitBox.y0 * s.zoom).toFixed(2),
          y1: +(hitBox.y1 * s.zoom).toFixed(2),
        },
        shadowPx: {
          cx: Math.round((e.x - s.offset) * zc),
          cy: Math.round((drone ? DRONE_SHADOW_Y : clampFootY(e.y)) * zc),
          rx: Math.max(2, Math.round((drone ? 8 : (e.id === 'rust_dog' ? 10.5 : 13)) * zc)),
          ry: Math.max(1, Math.round((drone ? 2.2 : (e.id === 'rust_dog' ? 2.6 : 2.8)) * zc)),
        },
        hovered: s.hoverCompanionId === e.id,
        labelFloorWorld: +labelFloorWorld.toFixed(2),
      });
    }
    s.lastCompanionDebug = compDebug;
    // 无人机在全部地面角色之后绘制，保证机体不被任何地面角色遮住
    for (const e of companionActors) {
      if (e.id !== 'patrol_drone') continue;
      drawDrone(P, ctx, s, e, e.altTop, s.reducedMotion ? 0 : t, s.hoverCompanionId === e.id);
      // 血月期间偶发向右侧防线打细长青白辅助点射（呼应引擎 getPatrolDroneDpsMult 的 +5% 血月支援）
      if (h?.active && t >= s.nextDroneShotAt) {
        s.nextDroneShotAt = t + 1.1 + Math.random() * 1.6;
        s.tracers.push({
          x0: e.x + 8, y0: e.altTop + 4,
          x1: BARRICADE_X + 40 + Math.random() * 60, y1: 150 + Math.random() * 30,
          life: 0.14, maxLife: 0.14, color: '#bfefff', heavy: false,
        });
        s.totalTracersSpawned++;
        s.droneShots = (s.droneShots || 0) + 1;
      }
    }
  }

  /* v6.0 军需箱光柱（发光体，绘制在全部角色之后、飘字 / 伤害数字 / Boss 名牌之前，仍在铭牌与 HUD 之下） */
  for (const c of s.sim.lootCrates || []) {
    if (c.state === 'ground') drawLootBeam(ctx, s, c, t);
  }

  /* v5.6 返修：油桶与火苗在小人之上重绘，作为「火苗永不被任何小人遮住」的硬保证
     （站位已在屏幕空间排除火焰包围盒，正常情况下此处不会压到任何小人） */
  box(P, 526, BUILDING_BASE_Y - 8, 8, 9, '#4c4640', LINE);
  P(527, BUILDING_BASE_Y - 7, 6, 1, '#6b4733');
  flame(P, 527, BUILDING_BASE_Y - 8, 6, 8 + Math.round(Math.sin(t * 9) * 2));

  /* v5.6 小人脚下微尘、拾荒焊花与克制微图标气泡 */
  for (const p of s.villagerDust) {
    p.x += p.vx * 0.016;
    p.y += p.vy * 0.016;
    p.life -= 0.016;
    P(p.x, p.y, p.s, p.s, `rgba(176, 162, 140, ${Math.max(0, Math.min(0.38, p.life)).toFixed(2)})`);
  }
  s.villagerDust = s.villagerDust.filter(p => p.life > 0);
  for (const p of s.villagerSparks) {
    p.x += p.vx * 0.016;
    p.y += p.vy * 0.016;
    p.vy += 90 * 0.016;
    p.life -= 0.016;
    P(p.x, p.y, 2, 2, p.life > 0.2 ? '#fff0a8' : '#e09f3e');
  }
  s.villagerSparks = s.villagerSparks.filter(p => p.life > 0);
  for (const b of s.sim.bubbles || []) {
    const vd = villagerDebug.find(x => x.id === b.vid);
    if (!vd) continue;
    microBubble(P, ctx, vd.x + 2, vd.footY - vd.renderH - 3, b.kind, Math.min(1, b.life / 0.45));
  }

  // 高速清晰曳光弹轨迹线（横穿中区交火带）
  for (const tr of s.tracers) {
    const a = Math.max(0, tr.life / tr.maxLife);
    const x0 = Math.round((tr.x0 - s.offset) * z);
    const y0 = Math.round(tr.y0 * z);
    const x1 = Math.round((tr.x1 - s.offset) * z);
    const y1 = Math.round(tr.y1 * z);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = tr.color;
    ctx.lineWidth = Math.max(1.5, (tr.heavy ? 2.4 : 1.5) * z);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    // 弹头高亮点
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x1 - 2, y1 - 1, Math.max(3, Math.round(3 * z)), Math.max(2, Math.round(2 * z)));
    ctx.restore();
    tr.life -= 0.016;
  }
  s.tracers = s.tracers.filter(tr => tr.life > 0);

  // 飞出黄铜弹壳
  for (const sc of s.shellCasings) {
    sc.x += sc.vx * 0.016;
    sc.y += sc.vy * 0.016;
    sc.vy += 120 * 0.016;
    P(sc.x, sc.y, 2, 1, '#e6b85c');
    sc.life -= 0.016;
  }
  s.shellCasings = s.shellCasings.filter(sc => sc.life > 0);

  // 击杀血肉溅射 / 沙袋火花微粒
  for (const pf of s.deathPuffs) {
    pf.x += pf.vx * 0.016;
    pf.y += pf.vy * 0.016;
    pf.vy += 90 * 0.016;
    P(pf.x, pf.y, 2, 2, pf.color);
    pf.life -= 0.016;
  }
  s.deathPuffs = s.deathPuffs.filter(pf => pf.life > 0);

  // 击杀爆掉落弧线飞回左侧营地（解压正反馈）
  for (const orb of s.lootOrbs) {
    orb.p += 0.016 / orb.dur;
    if (orb.p >= 1) continue;
    const p = orb.p;
    const arc = Math.sin(p * Math.PI) * 38;
    const ox = orb.x0 + (orb.tx - orb.x0) * p;
    const oy = orb.y0 + (orb.ty - orb.y0) * p - arc;
    P(ox - 1, oy - 1, 4, 4, 'rgba(240, 196, 92, 0.35)');
    P(ox, oy, 2, 2, orb.color);
  }
  s.lootOrbs = s.lootOrbs.filter(orb => orb.p < 1);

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
  // v5.7 探照灯扫射光锥：通电 → 明亮宽广冷白强光；未通电 → 昏暗窄束应急黄光
  {
    const powered = isCampPowered(st);
    const sx = Math.round((DEFENSE_TOWER_X + 38 - s.offset) * z);
    const sy = Math.round((defenseRoofY + 14) * z);
    const swing = Math.sin(t * 0.45) * 16;
    const len = powered ? 300 : 132;
    const yTop = powered ? 110 : 152;
    const yBot = powered ? 216 : 186;
    const alpha = powered ? 0.46 : 0.15;
    const rgb = powered ? '232, 244, 255' : '236, 190, 96';
    const g = ctx.createLinearGradient(sx, sy, sx + Math.round(len * z), sy + Math.round(125 * z));
    g.addColorStop(0, `rgba(${rgb}, ${alpha})`);
    g.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.round(len * z), Math.round((yTop + swing) * z));
    ctx.lineTo(sx + Math.round(len * z), Math.round((yBot + swing) * z));
    ctx.closePath();
    ctx.fill();
    if (powered) {
      // 强光核心：再叠一层更亮更窄的冷白光芯，肉眼一眼可辨「已通电」
      const core = ctx.createLinearGradient(sx, sy, sx + Math.round(200 * z), sy + Math.round(90 * z));
      core.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
      core.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.round(200 * z), Math.round((146 + swing * 0.6) * z));
      ctx.lineTo(sx + Math.round(200 * z), Math.round((186 + swing * 0.6) * z));
      ctx.closePath();
      ctx.fill();
    }
    s.searchlight = { powered, length: len, spread: yBot - yTop, alpha, tier: uAll.defense?.visualTier || 1 };
  }

  /* 特效与粒子 */
  for (const ev of s.sim.lootEvents || []) {
    if (ev.type === 'delivered') s.effects.push({ type: 'depositFlash', x: ev.x, y: ev.y, life: 0.5, maxLife: 0.5, quality: ev.quality });
  }
  s.sim.lootEvents = [];
  for (const e of s.effects) {
    if (e.type === 'spark') {
      e.x += e.vx * 0.016; e.y += e.vy * 0.016; e.vy += 120 * 0.016;
      P(e.x, e.y, 2, 2, e.life > 0.4 ? '#fff0b3' : '#e09f3e');
    } else if (e.type === 'dust') {
      e.x += e.vx * 0.016; e.y += e.vy * 0.016;
      const a = Math.max(0, Math.min(0.45, e.life * 0.6));
      P(e.x, e.y, 3, 2, `rgba(176, 162, 140, ${a.toFixed(2)})`);
    } else if (e.type === 'risePulse') {
      const p = 1 - Math.max(0, e.life / (e.maxLife || 0.35));
      const a = Math.max(0, (1 - p) * 0.38);
      const riseH = Math.round(e.h * (0.25 + p * 0.75));
      P(e.x + 2, e.y - riseH, e.w - 4, riseH, `rgba(240, 200, 118, ${(a * 0.35).toFixed(2)})`);
      P(e.x, e.y - riseH, e.w, 2, `rgba(255, 224, 140, ${a.toFixed(2)})`);
    } else if (e.type === 'text') {
      ctx.font = `bold ${Math.round(11 * z)}px "Microsoft YaHei",sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = Math.max(2, Math.round(2 * z));
      ctx.strokeStyle = '#12161b';
      ctx.strokeText(e.text, Math.round((e.x - s.offset) * z), Math.round((e.y - (1.4 - e.life) * 20) * z));
      ctx.fillStyle = '#e09f3e';
      ctx.fillText(e.text, Math.round((e.x - s.offset) * z), Math.round((e.y - (1.4 - e.life) * 20) * z));
    } else if (e.type === 'molotovArc') {
      const p = 1 - Math.max(0, e.life / e.maxLife);
      const mx = e.x0 + (e.x1 - e.x0) * p;
      const my = e.y0 + (e.y1 - e.y0) * p - Math.sin(p * Math.PI) * 58;
      P(mx - 2, my - 2, 4, 5, '#c95e28');
      P(mx - 1, my - 5, 2, 3, '#fff0a8');
    } else if (e.type === 'fire') {
      // 燃油火焰池：暗橙余烬底 + 不规则高低跳动火舌（覆盖中区交火带）
      const gx = Math.round((e.x + 68 - s.offset) * z);
      const gy = Math.round((e.y - 4) * z);
      const gr = Math.round(92 * z);
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      g.addColorStop(0, 'rgba(242, 128, 42, 0.34)');
      g.addColorStop(1, 'rgba(180, 60, 20, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(gx - gr, gy - Math.round(gr * 0.45), gr * 2, Math.round(gr * 0.7));
      P(e.x - 4, e.y - 2, 146, 3, 'rgba(196, 83, 35, 0.7)');
      for (let i = 0; i < 13; i++) {
        const fx = e.x + i * 11 + ((i * 7) % 5) - 2;
        const w = 6 + (i % 3) * 3;
        const hh = 8 + ((i * 5 + Math.floor(t * 11)) % 7) * 2 + (i % 2 ? 4 : 0);
        flame(P, fx, e.y, w, hh);
      }
    } else if (e.type === 'flare') {
      const p = Math.min(1, (e.maxLife - e.life) / 0.8);
      const fx = e.x + (e.tx - e.x) * p;
      const fy = e.y + (e.ty - e.y) * p + (p >= 1 ? Math.sin(t * 2) * 3 : 0);
      const gx = Math.round((fx - s.offset) * z);
      const gy = Math.round(fy * z);
      const gr = Math.round(108 * z);
      const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      g.addColorStop(0, 'rgba(255, 232, 168, 0.62)');
      g.addColorStop(0.5, 'rgba(255, 198, 112, 0.18)');
      g.addColorStop(1, 'rgba(255, 160, 80, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
      P(fx - 2, fy - 2, 5, 5, '#fff8d6');
    } else if (e.type === 'ult') {
      const p = 1 - e.life / (e.maxLife || 1.4);
      const col = { ranger: '#78c6d6', tank: '#e09f3e', medic: '#6ba368', scavenger: '#d65a4f' }[e.cls] || '#ffffff';
      P(BARRICADE_X + 6, 152, 150 * p + 18, 3, col);
      P(BARRICADE_X + 6, 168, 130 * p + 14, 2, '#fff6cc');
    } else if (e.type === 'depositFlash') {
      // v6.0 军需箱送抵物资仓库的轻微入库闪光
      const p = 1 - Math.max(0, e.life / (e.maxLife || 0.5));
      const a = Math.max(0, (1 - p) * 0.5);
      const r = Math.round(5 + p * 13);
      P(e.x - r, e.y - r, r * 2, r * 2, `rgba(240, 200, 118, ${(a * 0.5).toFixed(2)})`);
      P(e.x - 5, e.y - 17, 10, 2, `rgba(255, 232, 168, ${a.toFixed(2)})`);
    }
  }
  s.effects = s.effects.filter(e => (e.life -= 0.016) > 0);

  /* v6.0 开箱品质色火花 + 简洁 1 行飘字（真实物品名 + 品质，绝不编造假数值） */
  for (const sp of s.lootSparks) {
    sp.x += sp.vx * 0.016;
    sp.y += sp.vy * 0.016;
    sp.vy += 150 * 0.016;
    P(sp.x, sp.y, 2, 2, sp.color);
    sp.life -= 0.016;
  }
  s.lootSparks = s.lootSparks.filter(sp => sp.life > 0);
  if (s.lootTexts.length) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const boxes = [];
    for (const lt of s.lootTexts) {
      const p = 1 - Math.max(0, lt.life / lt.maxLife);
      const a = p < 0.75 ? 1 : Math.max(0, (1 - p) / 0.25);
      ctx.save();
      ctx.globalAlpha = a;
      const fs = Math.max(9, Math.round(10.5 * z));
      ctx.font = `700 ${fs}px "Microsoft YaHei","PingFang SC",sans-serif`;
      // 视口内夹取：按实测文字宽度把整行夹在画布内（必要时改为向左侧展开），绝不出现右缘截断半个字
      const tw = ctx.measureText(lt.text).width;
      const pad = Math.max(4, Math.round(6 * z));
      const half = tw / 2;
      const halfH = fs / 2;
      let sx = Math.round((lt.x - s.offset) * z);
      let sy = Math.round((lt.y - p * 14) * z);
      if (sx + half > s.canvas.width - pad) sx = Math.round(s.canvas.width - pad - half);
      if (sx - half < pad) sx = Math.round(pad + half);
      if (sy - halfH < pad) sy = Math.round(pad + halfH);
      if (sy + halfH > s.canvas.height - pad) sy = Math.round(s.canvas.height - pad - halfH);
      ctx.lineWidth = Math.max(2, Math.round(2.2 * z));
      ctx.strokeStyle = '#101418';
      ctx.strokeText(lt.text, sx, sy);
      ctx.fillStyle = lt.color;
      ctx.fillText(lt.text, sx, sy);
      ctx.restore();
      boxes.push({ text: lt.text, x0: +(sx - half).toFixed(1), x1: +(sx + half).toFixed(1), y0: +(sy - halfH).toFixed(1), y1: +(sy + halfH).toFixed(1), canvasW: s.canvas.width, canvasH: s.canvas.height });
      lt.life -= 0.016;
    }
    s.lastLootTextBoxes = boxes;
    s.lootTexts = s.lootTexts.filter(lt => lt.life > 0);
    ctx.textBaseline = 'alphabetic';
  } else if (s.lastLootTextBoxes && s.lastLootTextBoxes.length) {
    s.lastLootTextBoxes = [];
  }

  /* 清晰克制的伤害飘字（普通白字 / 暴击大号金红字） */
  if (s.dmgTexts.length) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const dt of s.dmgTexts) {
      const p = 1 - Math.max(0, dt.life / dt.maxLife);
      const a = p < 0.7 ? 1 : Math.max(0, (1 - p) / 0.3);
      const fs = Math.round((dt.crit ? 12 : 9.5) * z);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `700 ${fs}px "Microsoft YaHei","PingFang SC",sans-serif`;
      const sx = Math.round((dt.x - s.offset) * z);
      const sy = Math.round((dt.y - p * 18) * z);
      ctx.lineWidth = Math.max(2, Math.round(2 * z));
      ctx.strokeStyle = '#101418';
      ctx.strokeText(dt.text, sx, sy);
      ctx.fillStyle = dt.crit ? '#ffb84d' : '#f0f4f8';
      ctx.fillText(dt.text, sx, sy);
      ctx.restore();
      dt.life -= 0.016;
    }
    s.dmgTexts = s.dmgTexts.filter(dt => dt.life > 0);
    ctx.textBaseline = 'alphabetic';
  }

  /* v5.3 彻底砍掉普通杂兵大黑框：仅 Boss / 精英怪显示紧凑精致暗红金短名牌 */
  const bossEnemies = enemies.filter(e => e.boss && e.state !== 'dying');
  if (bossEnemies.length) {
    const fs = Math.max(9, Math.round(9 * z));
    ctx.font = `700 ${fs}px "Microsoft YaHei","PingFang SC",sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const e of bossEnemies) {
      const label = shortName(e.name) || '尸王';
      const w = Math.ceil(ctx.measureText(label).width / z) + 8;
      const h = Math.ceil(fs / z) + 4;
      const rx = Math.round(e.x - w / 2);
      const ry = Math.round(Math.max(4, e._ly - h));
      P(rx - 1, ry - 1, w + 2, h + 2, '#1a0c0e');
      P(rx, ry, w, h, 'rgba(92, 22, 26, 0.94)');
      P(rx, ry, w, 1, '#e8a848');
      P(rx, ry + h - 1, w, 1, '#e8a848');
      ctx.fillStyle = '#ffd98a';
      ctx.fillText(label, Math.round((rx + w / 2 - s.offset) * z), Math.round((ry + h / 2 + 0.5) * z));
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
