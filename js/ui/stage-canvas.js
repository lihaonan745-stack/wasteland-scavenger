// v4.0 Phase 1：横版侧视 Canvas 2D 活体丧尸防线舞台
// 分层：Layer 0 底图热插槽（WebP 未就绪时程序像素兜底）→ Layer 1 昼夜/天气 → Layer 2 小队 & 丧尸精灵 → Layer 3 特效 & 互动
// 交互：点击右侧丧尸区 → onTapZombie()（引擎节流补刀）；点击降落空投箱 → onClaimAirdrop()
// 约束：初始化后不改动 #scene 任何 DOM 子节点（仅逐帧重绘 canvas 像素），严格满足 MutationObserver childList = 0。

import { SCENE_ASSETS, getSceneAssetUrl } from '../config/scene-assets.js';
import { getAirdropView, consumeStageEvents } from '../engine/stage.js';
import { getMemberStats } from '../engine/combat.js';
import { getMods, getCampTier } from '../engine/economy.js';

export const STAGE_DESIGN = { width: 390, height: 172, groundRatio: 0.80 };

let canvas = null;
let ctx = null;
let opts = null;
let rafId = 0;
let running = false;
let W = 374;
let H = 170;
let dpr = 1;
let groundY = Math.round(H * STAGE_DESIGN.groundRatio);

let reducedMotion = false;
let motionQuery = null;

// 视觉飞行物 / 飘字（全部纯内存，不写 DOM、不写存档）
let floaters = [];
let tracers = [];
let muzzles = [];
let heals = [];
let dropFx = [];
let enemyFx = [];
let shootFx = {}; // memberId -> until (ms)
let killPulseUntil = 0;
let bossBanner = { text: '', until: 0 };
let lastEngageKey = '';
let lastEnemyMode = '';
let smokePuffs = [];
let crateVisualY = -30;
let lastAirdropActive = false;
let hitTestCrate = { x: 0, y: 0, r: 26, valid: false };

const assetCache = new Map();
let assetMode = 'fallback';

const debug = {
  frames: 0,
  events: 0,
  clicks: 0,
  tapAck: 0,
  tapFx: 0,
  claims: 0,
  lastEventType: '',
  lastEventAt: 0,
  lastTapDmg: 0,
  lastTapReason: '',
  lastFrameAt: 0,
  assetMode: 'fallback',
  assetReady: {},
  canvasW: 0,
  canvasH: 0,
  dpr: 1,
  reducedMotion: false,
};

// ===== 工具 =====
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, f) => a + (b - a) * f;
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

function px(x, y, w, h, c) {
  ctx.fillStyle = c;
  ctx.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));
}

function rgba(c, a) {
  return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
}

// ===== 昼夜循环：薄雾清晨 → 灰黄午后 → 血色黄昏 → 起雾/细雨黑夜 =====
const ATMOS_KEYS = [
  { t: 0.00, top: [50, 70, 92], mid: [120, 142, 146], bot: [182, 168, 138], night: 0.10, stars: 0.18, rain: 0.0, fog: 0.58, fire: 0.32 },
  { t: 0.26, top: [86, 102, 116], mid: [164, 156, 128], bot: [194, 170, 116], night: 0.00, stars: 0.0, rain: 0.0, fog: 0.24, fire: 0.22 },
  { t: 0.50, top: [64, 36, 54], mid: [148, 70, 56], bot: [198, 112, 62], night: 0.22, stars: 0.14, rain: 0.0, fog: 0.20, fire: 0.72 },
  { t: 0.76, top: [8, 11, 24], mid: [16, 22, 42], bot: [36, 36, 48], night: 0.62, stars: 1.0, rain: 0.38, fog: 0.62, fire: 1.0 },
  { t: 1.00, top: [50, 70, 92], mid: [120, 142, 146], bot: [182, 168, 138], night: 0.10, stars: 0.18, rain: 0.0, fog: 0.58, fire: 0.32 },
];

function getAtmosphere(state) {
  const playSec = state?.runStats?.playSec || 0;
  const day = 1 + Math.floor(playSec / 86400);
  // 4 分钟一个完整视觉昼夜循环，并随 day 缓慢推进相位（柔和循环）
  const cycle = ((((playSec % 240) / 240) + (day - 1) * 0.11) % 1 + 1) % 1;
  let a = ATMOS_KEYS[0], b = ATMOS_KEYS[ATMOS_KEYS.length - 1];
  for (let i = 0; i < ATMOS_KEYS.length - 1; i++) {
    if (cycle >= ATMOS_KEYS[i].t && cycle <= ATMOS_KEYS[i + 1].t) { a = ATMOS_KEYS[i]; b = ATMOS_KEYS[i + 1]; break; }
  }
  const span = Math.max(1e-6, b.t - a.t);
  const f = clamp((cycle - a.t) / span, 0, 1);
  return {
    cycle, day,
    top: a.top.map((v, i) => Math.round(lerp(v, b.top[i], f))),
    mid: a.mid.map((v, i) => Math.round(lerp(v, b.mid[i], f))),
    bot: a.bot.map((v, i) => Math.round(lerp(v, b.bot[i], f))),
    night: lerp(a.night, b.night, f),
    stars: lerp(a.stars, b.stars, f),
    rain: lerp(a.rain, b.rain, f),
    fog: lerp(a.fog, b.fog, f),
    fire: lerp(a.fire, b.fire, f),
  };
}

// ===== Layer 0：底图（WebP 热插槽 / 程序像素兜底） =====
function ensureAsset(tier) {
  if (!SCENE_ASSETS.enabled) return null;
  let rec = assetCache.get(tier);
  if (!rec) {
    const url = getSceneAssetUrl(tier);
    if (!url) return null;
    const img = new Image();
    rec = { img, ready: false, failed: false };
    img.onload = () => { rec.ready = true; debug.assetReady[tier] = true; };
    img.onerror = () => { rec.failed = true; debug.assetReady[tier] = false; };
    img.src = url;
    assetCache.set(tier, rec);
  }
  return rec;
}

function drawAssetLayer(tier, atmo) {
  const rec = SCENE_ASSETS.enabled ? ensureAsset(tier) : null;
  if (rec && rec.ready && rec.img && rec.img.naturalWidth > 0) {
    if (assetMode !== 'webp') { assetMode = 'webp'; debug.assetMode = 'webp'; }
    const iw = rec.img.naturalWidth, ih = rec.img.naturalHeight;
    const scale = Math.max(W / iw, H / ih);
    const dw = iw * scale, dh = ih * scale;
    const dx = (W - dw) / 2;
    // cover 裁切：底部地平线对齐画面地面线（可在 manifest.horizon 调整）
    let dy = groundY - dh * SCENE_ASSETS.horizon;
    dy = clamp(dy, H - dh, 0);
    ctx.imageSmoothingEnabled = !SCENE_ASSETS.pixelated;
    ctx.drawImage(rec.img, dx, dy, dw, dh);
    ctx.imageSmoothingEnabled = false;
    return;
  }
  if (assetMode !== 'fallback') { assetMode = 'fallback'; debug.assetMode = 'fallback'; }
  drawFallbackScenery(tier, atmo);
}

const STARS = [
  [0.08, 0.14], [0.16, 0.30], [0.24, 0.10], [0.33, 0.24], [0.42, 0.12], [0.50, 0.32],
  [0.58, 0.16], [0.66, 0.28], [0.74, 0.10], [0.82, 0.24], [0.90, 0.14], [0.94, 0.34],
  [0.12, 0.42], [0.38, 0.44], [0.60, 0.46], [0.86, 0.44],
];

function drawFallbackScenery(tier, atmo) {
  // 天空渐变
  const sky = ctx.createLinearGradient(0, 0, 0, groundY);
  sky.addColorStop(0, `rgb(${atmo.top.join(',')})`);
  sky.addColorStop(0.56, `rgb(${atmo.mid.join(',')})`);
  sky.addColorStop(1, `rgb(${atmo.bot.join(',')})`);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, groundY + 1);

  // 星与月（夜晚更清晰）
  if (atmo.stars > 0.03) {
    for (let i = 0; i < STARS.length; i++) {
      const [sx, sy] = STARS[i];
      const tw = 0.55 + 0.45 * Math.sin(atmo.cycle * 40 + i * 1.9);
      ctx.globalAlpha = clamp(atmo.stars * (0.35 + 0.65 * tw), 0, 1);
      px(sx * W, sy * H, 1.4, 1.4, '#e9e3cf');
    }
    ctx.globalAlpha = 1;
    const mx = W * 0.52, my = H * 0.23;
    ctx.globalAlpha = clamp(atmo.stars, 0, 1) * 0.92;
    ctx.fillStyle = 'rgba(226,217,184,0.18)';
    ctx.beginPath(); ctx.arc(mx, my, 15, 0, Math.PI * 2); ctx.fill();
    px(mx - 6, my - 6, 12, 12, '#e2d9b8');
    px(mx - 1, my - 6, 6, 12, `rgb(${atmo.top.map(v => Math.min(255, v + 14)).join(',')})`);
    ctx.globalAlpha = 1;
  }

  const dark1 = `rgb(${atmo.top.map(v => Math.round(v * 0.45 + 6)).join(',')})`;
  const dark2 = `rgb(${atmo.top.map(v => Math.round(v * 0.32 + 4)).join(',')})`;
  const groundCol = `rgb(${atmo.bot.map(v => Math.round(v * 0.34)).join(',')})`;

  // 远景：左侧城市残骸 / 中央高架断桥 / 右侧电线杆与树影
  ctx.fillStyle = dark1;
  const ruins = [
    [0.02, 0.44, 0.09], [0.10, 0.52, 0.07], [0.29, 0.48, 0.08], [0.44, 0.42, 0.06],
    [0.66, 0.47, 0.07], [0.74, 0.40, 0.09], [0.85, 0.50, 0.06],
  ];
  for (let i = 0; i < ruins.length; i++) {
    const [rx, rh, rw] = ruins[i];
    const x = rx * W, h = rh * groundY, w = rw * W;
    ctx.fillRect(x, groundY - h, w, h);
    // 破口
    if (i % 2 === 0) ctx.fillRect(x + w * 0.25, groundY - h - 4, w * 0.3, 4);
    // 零星窗洞
    ctx.fillStyle = dark2;
    for (let k = 0; k < 3; k++) {
      const wy = groundY - h + 6 + k * 9;
      if (wy < groundY - 4) ctx.fillRect(x + 4 + (k % 2) * 6, wy, 2, 3);
    }
    ctx.fillStyle = dark1;
  }
  // 右侧公路高架与电线杆剪影
  ctx.fillStyle = dark2;
  ctx.fillRect(W * 0.58, groundY - 34, W * 0.42, 4);
  ctx.fillRect(W * 0.64, groundY - 34, 4, 34);
  ctx.fillRect(W * 0.88, groundY - 34, 4, 34);
  // 电线杆
  ctx.fillStyle = dark1;
  px(W * 0.71, groundY - 46, 2, 46, dark1);
  px(W * 0.69, groundY - 44, 7, 1.5, dark1);
  ctx.strokeStyle = 'rgba(10,12,16,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(W * 0.69, groundY - 43);
  ctx.quadraticCurveTo(W * 0.80, groundY - 36, W * 0.94, groundY - 42);
  ctx.stroke();

  // 地面 / 公路
  const gg = ctx.createLinearGradient(0, groundY, 0, H);
  gg.addColorStop(0, groundCol);
  gg.addColorStop(1, 'rgb(12,11,10)');
  ctx.fillStyle = gg;
  ctx.fillRect(0, groundY, W, H - groundY);
  // 左侧安全屋泥地
  ctx.fillStyle = `rgba(${atmo.bot.map(v => Math.round(v * 0.42)).join(',')},0.75)`;
  ctx.fillRect(0, groundY, W * 0.43, H - groundY);
  // 右侧柏油路 + 破损车道线
  ctx.fillStyle = `rgba(18,18,20,0.55)`;
  ctx.fillRect(W * 0.44, groundY, W * 0.56, H - groundY);
  for (let i = 0; i < 5; i++) {
    const lx = W * (0.50 + i * 0.11);
    ctx.fillStyle = 'rgba(206,172,78,0.34)';
    ctx.fillRect(lx, groundY + (H - groundY) * 0.42, W * 0.045, 2);
  }
  // 地面纹理
  ctx.fillStyle = 'rgba(255,240,210,0.05)';
  for (let i = 0; i < 8; i++) ctx.fillRect((i * 0.13 + 0.03) * W, groundY + 6 + (i % 3) * 5, 12, 1);

  // 左侧安全屋（随营地 1~5 阶变化）
  drawSafehouse(tier, atmo);
  // 防线前沿：木栅栏 + 铁丝网（x ≈ 38%~43%）
  drawBarricade(atmo);
}

function drawSafehouse(tier, atmo) {
  const gy = groundY;
  const t = tier || 1;
  // 营地暖光
  const glowX = W * 0.105, glowY = gy - 8;
  const g = ctx.createRadialGradient(glowX, glowY, 2, glowX, glowY, 46 + atmo.fire * 26);
  g.addColorStop(0, `rgba(255,176,84,${0.34 * atmo.fire + 0.1})`);
  g.addColorStop(0.55, `rgba(232,120,42,${0.14 * atmo.fire + 0.04})`);
  g.addColorStop(1, 'rgba(232,120,42,0)');
  ctx.fillStyle = g;
  ctx.fillRect(glowX - 80, gy - 80, 160, 120);

  // 帐篷 / 铁皮棚 / 掩体 / 方舟剪影
  if (t <= 1) {
    // 破帐篷
    ctx.fillStyle = '#55452e';
    ctx.beginPath(); ctx.moveTo(W * 0.02, gy); ctx.lineTo(W * 0.075, gy - 30); ctx.lineTo(W * 0.13, gy); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#3a2d1d';
    ctx.beginPath(); ctx.moveTo(W * 0.075, gy - 30); ctx.lineTo(W * 0.13, gy); ctx.lineTo(W * 0.098, gy); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#17110a';
    ctx.beginPath(); ctx.moveTo(W * 0.07, gy); ctx.lineTo(W * 0.078, gy - 16); ctx.lineTo(W * 0.088, gy); ctx.closePath(); ctx.fill();
    px(W * 0.074, gy - 34, 1.5, 6, '#8a7551');
  } else if (t <= 3) {
    // 铁皮棚
    const bx = W * 0.015, bw = W * 0.115, bh = 30;
    px(bx, gy - bh, bw, bh, '#262b2d');
    px(bx - 3, gy - bh - 5, bw + 6, 6, '#343a3c');
    px(bx + bw * 0.25, gy - bh + 12, bw * 0.24, bh - 12, '#111416');
    px(bx + bw * 0.62, gy - bh + 8, bw * 0.2, 8, atmo.night > 0.3 ? '#f0b24a' : '#d99a3c');
    px(bx + bw * 0.62 + bw * 0.09, gy - bh + 8, 1, 8, '#262b2d');
    px(bx + bw * 0.4, gy - bh - 16, 3, 12, '#3a4246');
    if (t >= 3) {
      // 探照灯
      px(W * 0.155, gy - 34, 2, 34, '#3a4654');
      const sweep = Math.sin(atmo.cycle * 60) * 0.35;
      ctx.save();
      ctx.translate(W * 0.156, gy - 34);
      ctx.rotate(-0.5 + sweep);
      const cone = ctx.createLinearGradient(0, 0, 54, 0);
      cone.addColorStop(0, 'rgba(246,227,161,0.28)');
      cone.addColorStop(1, 'rgba(246,227,161,0)');
      ctx.fillStyle = cone;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(54, -5); ctx.lineTo(54, 8); ctx.closePath(); ctx.fill();
      ctx.restore();
      px(W * 0.152, gy - 38, 6, 6, '#f6e3a1');
    }
  } else if (t === 4) {
    // 地下掩体入口
    const bx = W * 0.02, bw = W * 0.13, bh = 24;
    px(bx, gy - bh, bw, bh, '#1d2620');
    ctx.fillStyle = '#3e5142';
    ctx.beginPath(); ctx.moveTo(bx - 3, gy - bh); ctx.lineTo(bx + bw * 0.5, gy - bh - 10); ctx.lineTo(bx + bw + 3, gy - bh); ctx.closePath(); ctx.fill();
    px(bx + bw * 0.3, gy - bh + 7, bw * 0.4, bh - 7, '#121a15');
    px(bx + bw * 0.34, gy - bh + 13, bw * 0.32, 2, '#7ee081');
    px(bx + bw * 0.1, gy - bh + 5, 3, 3, '#8ee39a');
  } else {
    // 末日方舟舰体 + 轨道信标
    px(W * 0.01, gy - 38, W * 0.14, 16, '#1f2a44');
    px(W * 0.03, gy - 46, W * 0.1, 8, '#2a3960');
    px(W * 0.055, gy - 58, 3, 12, '#56688f');
    px(W * 0.03, gy - 40, 7, 4, '#f0b93d');
    px(W * 0.065, gy - 40, 7, 4, '#f0b93d');
    px(W * 0.10, gy - 40, 7, 4, '#f0b93d');
    ctx.save();
    const beamX = W * 0.06;
    const beam = ctx.createLinearGradient(0, gy - 58, 0, 0);
    beam.addColorStop(0, 'rgba(240,185,61,0.38)');
    beam.addColorStop(1, 'rgba(240,185,61,0)');
    ctx.fillStyle = beam;
    ctx.fillRect(beamX - 4, 0, 8, gy - 58);
    ctx.restore();
  }

  // 篝火（石圈 + 柴 + 动态火苗）
  const fx = W * 0.105, fy = gy - 2;
  const flick = 0.75 + 0.25 * Math.sin(atmo.cycle * 180 + 1.3);
  px(fx - 9, fy - 1, 18, 3, '#2e2014');
  px(fx - 6, fy - 4, 4, 4, '#3a3630');
  px(fx + 3, fy - 4, 4, 4, '#3a3630');
  ctx.globalAlpha = 0.9;
  px(fx - 4, fy - 4 - 8 * flick, 8, 8 * flick + 4, '#e8842d');
  px(fx - 2.5, fy - 4 - 12 * flick, 5, 9 * flick + 2, '#f5b73d');
  px(fx - 1, fy - 4 - 14 * flick, 2, 8 * flick, '#ffe9a8');
  ctx.globalAlpha = 1;
  // 火星
  for (let i = 0; i < 5; i++) {
    const ph = ((atmo.cycle * 240 * 6 + i * 53) % 100) / 100;
    const ex = fx + Math.sin(i * 2.1 + atmo.cycle * 60) * 5;
    const ey = fy - 10 - ph * 26;
    if (ph < 0.75) {
      ctx.globalAlpha = (1 - ph / 0.75) * 0.8;
      px(ex, ey, 1.4, 1.4, '#ffb648');
    }
  }
  ctx.globalAlpha = 1;
}

function drawBarricade(atmo) {
  const gy = groundY;
  const bx = W * 0.395;
  const bw = W * 0.045;
  // 木桩
  for (let i = 0; i < 3; i++) {
    const x = bx + (i / 2) * bw;
    px(x - 1.5, gy - 30, 3.5, 32, i % 2 ? '#5a4428' : '#6b5231');
    px(x - 1.5, gy - 30, 3.5, 3, i % 2 ? '#7a5e3a' : '#8a6c43');
  }
  // 铁丝网
  ctx.strokeStyle = 'rgba(160,170,176,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(bx - 2, gy - 26);
  ctx.lineTo(bx + bw + 2, gy - 16);
  ctx.moveTo(bx - 2, gy - 16);
  ctx.lineTo(bx + bw + 2, gy - 26);
  ctx.stroke();
  // 沙袋
  px(bx - 3, gy - 8, 12, 8, '#5d5540');
  px(bx + 4, gy - 5, 12, 5, '#4d4635');
  ctx.fillStyle = atmo.night > 0.4 ? 'rgba(240,178,74,0.75)' : 'rgba(200,190,160,0.3)';
  ctx.fillRect(bx + bw - 2, gy - 34, 2, 2);
}

// ===== Layer 1：昼夜 & 天气氛围 =====
function drawWeather(atmo, t) {
  // 薄雾 / 雾带
  if (atmo.fog > 0.02) {
    const bands = reducedMotion ? 1 : 3;
    for (let i = 0; i < bands; i++) {
      const drift = Math.sin(t * 0.22 + i * 1.7) * W * 0.05;
      const fx = W * (0.12 + i * 0.32) + drift;
      ctx.fillStyle = `rgba(206,214,214,${0.055 * atmo.fog})`;
      ctx.beginPath();
      ctx.ellipse(fx, groundY - 18 - i * 10, W * 0.26, 15 + i * 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // 夜雾压暗
  if (atmo.night > 0.02) {
    ctx.fillStyle = `rgba(4,7,18,${atmo.night * 0.78})`;
    ctx.fillRect(0, 0, W, H);
    // 夜间暖光：篝火 / 车灯
    ctx.globalCompositeOperation = 'lighter';
    const lx = W * 0.105, ly = groundY - 10;
    const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, 56);
    g.addColorStop(0, `rgba(255,168,72,${0.34 * atmo.fire})`);
    g.addColorStop(0.5, `rgba(232,120,42,${0.12 * atmo.fire})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(lx - 60, ly - 60, 120, 120);
    // 远处废墟窗光
    ctx.fillStyle = `rgba(240,180,80,${0.22 * atmo.night})`;
    for (let i = 0; i < 4; i++) ctx.fillRect((0.31 + i * 0.14) * W, groundY - 22 - (i % 2) * 9, 2, 3);
    ctx.globalCompositeOperation = 'source-over';
  }
  // 细雨
  if (atmo.rain > 0.05) {
    const n = reducedMotion ? 6 : 26;
    ctx.strokeStyle = `rgba(176,200,216,${0.28 * atmo.rain})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const sp = 60 + (i % 5) * 18;
      const rx = ((i * 0.137 + t * 0.02) % 1.05) * W;
      const ry = ((i * 0.271 + t * 0.62) % 1) * (groundY - 8);
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 4, ry + 9);
      void sp;
    }
    ctx.stroke();
  }
}

// ===== 精灵布局 =====
const CLASS_SLOT_X = { tank: 0.335, ranger: 0.268, medic: 0.208, scavenger: 0.15 };

function computeSquadLayout(state, restore = false) {
  const members = state?.squad?.members || [];
  const used = {};
  const mode = state?.combat?.mode || 'search';
  const resting = restore || mode === 'rest';
  return members.map((m, i) => {
    const cls = m.cls || 'ranger';
    if (resting) {
      const slots = [0.165, 0.215, 0.265, 0.09];
      return { member: m, cls, x: slots[i % slots.length] * W, y: groundY, resting: true };
    }
    let base = CLASS_SLOT_X[cls] ?? (0.15 + i * 0.055);
    const n = used[cls] || 0; used[cls] = n + 1;
    base -= n * 0.048;
    base = clamp(base, 0.075, 0.365);
    return { member: m, cls, x: base * W, y: groundY, resting: false };
  });
}

function computeEnemyLayout(state) {
  const enemies = (state?.combat?.mode === 'fight' ? state.combat.enemies : []) || [];
  const n = enemies.length;
  return enemies.map((e, i) => {
    const boss = !!e.boss;
    let nx;
    if (boss) nx = 0.77;
    else if (n <= 1) nx = 0.74;
    else nx = 0.555 + (i / (n - 1)) * 0.375;
    nx += Math.sin(i * 2.3 + 0.7) * 0.018;
    nx = clamp(nx, 0.52, 0.94);
    return { enemy: e, i, x: nx * W, y: groundY, boss, scale: boss ? 1.85 : 1 };
  });
}

// ===== Layer 2：活体像素精灵（左侧小队 + 后台工人 / 右侧尸潮） =====
function drawWorker(x, y, t, i, atmo) {
  const step = Math.sin(t * 3.2 + i * 2.1) > 0 ? 1 : 0;
  const skin = atmo.night > 0.5 ? '#a98f72' : '#c79f78';
  px(x - 3, y - 10, 2, 5 + step * 2, '#2a3024');
  px(x + 1, y - 10, 2, 7 - step * 2, '#2a3024');
  px(x - 4, y - 19, 8, 9, '#4f5c33');
  px(x - 4, y - 19, 2, 9, '#39432a');
  px(x - 3, y - 25, 6, 6, skin);
  px(x - 4, y - 27, 8, 3, '#9aa08a');
  px(x + 2, y - 22, 1, 1, '#221d16');
  // 头顶小灯（夜间）
  if (atmo.night > 0.45) {
    ctx.fillStyle = 'rgba(255,224,150,0.75)';
    ctx.fillRect(Math.round(x - 5), Math.round(y - 29), 2, 2);
  }
}

function drawSquadMember(pos, state, mods, t) {
  const { x, y, cls, member, resting } = pos;
  const st = getMemberStats(state, member, mods);
  const hpRaw = state.combat?.hp?.[member?.id];
  const hp = hpRaw === undefined ? st.maxHp : hpRaw;
  const downed = !resting && hp <= 0;
  const firing = (shootFx[member?.id] || 0) > nowMs();
  const bob = resting ? 0 : Math.sin(t * 2.4 + x * 0.05) * 0.8;
  const yy = y + bob;
  const pal = {
    ranger: { coat: '#55663b', coatD: '#3c4a2a', hat: '#6f7d55', accent: '#d9b45a', pants: '#2f3629' },
    tank: { coat: '#46536b', coatD: '#333e52', hat: '#3c4658', accent: '#8d7a4e', pants: '#2a303b' },
    medic: { coat: '#cfcabd', coatD: '#a39e90', hat: '#e3ded0', accent: '#e65b4c', pants: '#3d4038' },
    scavenger: { coat: '#7a5a33', coatD: '#563e22', hat: '#d6c98f', accent: '#c9a14a', pants: '#35302a' },
  }[cls] || { coat: '#55663b', coatD: '#3c4a2a', hat: '#6f7d55', accent: '#d9b45a', pants: '#2f3629' };
  const skin = downed ? '#8d8a80' : '#d2a67c';
  const skinD = downed ? '#6f6d66' : '#b58863';

  if (resting || downed) {
    // 蹲坐篝火旁 / 倒地包扎
    const sx = x - 1;
    px(sx - 5, yy - 8, 11, 8, pal.coat);
    px(sx - 5, yy - 8, 3, 8, pal.coatD);
    px(sx + 3, yy - 9, 4, 6, pal.coatD);
    px(sx - 2, yy - 15, 6, 6, skin);
    px(sx - 3, yy - 17, 8, 3, pal.hat);
    px(sx + 1, yy - 13, 1, 1, '#221d16');
    // 绷带 / 包扎小十字
    px(sx + 5, yy - 4, 5, 5, '#e9e4d5');
    px(sx + 7, yy - 3, 1, 3, '#d9534a');
    px(sx + 6, yy - 2, 3, 1, '#d9534a');
    if (cls === 'medic') {
      px(sx - 8, yy - 10, 4, 8, '#b8b2a2');
      px(sx - 7, yy - 8, 2, 4, '#e65b4c');
      px(sx - 8, yy - 7, 4, 2, '#e65b4c');
    }
    if (downed) {
      ctx.fillStyle = 'rgba(230,90,76,0.8)';
      ctx.fillRect(Math.round(x - 2), Math.round(yy - 22), 4, 1);
      ctx.fillRect(Math.round(x - 0.5), Math.round(yy - 23.5), 1, 4);
    }
    return;
  }

  // 站立作战姿态（面向右）
  const step = firing ? 0 : (Math.sin(t * 2.1 + x * 0.04) > 0 ? 1 : 0);
  // 腿
  px(x - 3, yy - 10, 2.5, 10 + step, pal.pants);
  px(x + 0.5, yy - 10, 2.5, 10 - step, pal.pants);
  // 躯干
  px(x - 5, yy - 21, 10, 11, pal.coat);
  px(x - 5, yy - 21, 3, 11, pal.coatD);
  px(x + 3, yy - 20, 2, 9, pal.coatD);
  // 头
  px(x - 3.5, yy - 28, 7, 7, skin);
  px(x - 1, yy - 25, 1, 1, '#221d16');
  px(x + 1, yy - 25, 1, 1, '#221d16');
  px(x - 4, yy - 30, 8, 3, pal.hat);
  px(x + 2, yy - 29, 3, 1, pal.hat);
  // 职业特征
  if (cls === 'tank') {
    // 防暴盾牌 + 消防斧
    px(x + 5, yy - 22, 6, 17, '#7f8a97');
    px(x + 6, yy - 21, 4, 15, '#9aa6b3');
    px(x + 7, yy - 17, 2, 7, '#5d6874');
    px(x - 7, yy - 30, 2, 22, '#5a4a33');
    px(x - 10, yy - 31, 8, 4, '#c9c9c0');
    px(x - 4, yy - 31, 3, 3, '#464540');
  } else if (cls === 'ranger') {
    // 步枪
    px(x + 1, yy - 17, 13, 2, '#2d2b28');
    px(x + 12, yy - 16, 4, 1.4, '#4a4740');
    px(x + 4, yy - 19, 5, 2, '#3b3833');
    if (firing) px(x + 15, yy - 19, 5, 5, '#ffe07a');
  } else if (cls === 'medic') {
    // 药箱 + 绿十字
    px(x - 9, yy - 22, 5, 11, '#d9d4c6');
    px(x - 8, yy - 19, 3, 1.6, '#4fbf6a');
    px(x - 6.2, yy - 21, 1.6, 5, '#4fbf6a');
    px(x - 4, yy - 30, 7, 2, '#f2eee2');
  } else if (cls === 'scavenger') {
    // 工具包
    px(x - 9, yy - 15, 5, 8, '#4b4b4b');
    px(x - 8, yy - 16, 3, 1.5, '#c9a14a');
    px(x + 4, yy - 22, 4, 3, '#c9a14a');
  }
  // 持枪手 / 手部
  px(x + 2, yy - 16, 3, 3, skinD);

  // 头顶微型血条（受伤或战斗中显示）
  if (hp < st.maxHp - 0.5 || state.combat?.mode === 'fight') {
    const bw = 14, bx = x - bw / 2, by = yy - 35;
    px(bx - 1, by - 1, bw + 2, 4, 'rgba(8,8,8,0.75)');
    const pct = clamp(st.maxHp > 0 ? hp / st.maxHp : 0, 0, 1);
    px(bx, by, bw * pct, 2, pct > 0.5 ? '#7fd06a' : pct > 0.25 ? '#e8b84a' : '#e0553d');
  }
}

function zombiePalette(enemy) {
  const name = enemy.name || '';
  if (enemy.boss) return { key: 'boss', skin: '#6f8450', skinD: '#4b5c36', cloth: '#4a2a25', clothD: '#2d1815', metal: '#8a5a3a', eye: '#ff5a3c', blood: '#a52c2c' };
  if (/爬行/.test(name)) return { key: 'crawler', skin: '#8aa05c', skinD: '#64783f', cloth: '#5a5248', clothD: '#3f3932', metal: '#7c8087', eye: '#f2d24b', blood: '#8f2f2f' };
  if (/防暴|防弹|重甲|重装|装甲|禁卫|铁盔/.test(name)) return { key: 'armored', skin: '#7d9256', skinD: '#5a6e3c', cloth: '#2f3b52', clothD: '#1e2738', metal: '#8b96a3', eye: '#ffdf6b', blood: '#8f2f2f' };
  if (/病号|防化/.test(name)) return { key: 'hospital', skin: '#93a870', skinD: '#6c7f50', cloth: '#c9c4b4', clothD: '#9d988a', metal: '#b5a94e', eye: '#f2d24b', blood: '#9a3a3a' };
  if (/焊工|工装|搬运|管道/.test(name)) return { key: 'industrial', skin: '#86985a', skinD: '#5e6f3e', cloth: '#b0602c', clothD: '#7d411d', metal: '#9aa0a6', eye: '#f2d24b', blood: '#8f2f2f' };
  if (/变异|深层|潜行|狂暴/.test(name)) return { key: 'deep', skin: '#7d8c7a', skinD: '#525f52', cloth: '#4a3558', clothD: '#32233d', metal: '#7f7a90', eye: '#e06bff', blood: '#6d2350' };
  if (/狂奔|猎杀/.test(name)) return { key: 'runner', skin: '#8fa861', skinD: '#657c42', cloth: '#5d4a3c', clothD: '#3e3128', metal: '#7c8087', eye: '#ffb347', blood: '#952e2e' };
  return { key: 'walker', skin: '#8aa05c', skinD: '#64783f', cloth: '#5a5248', clothD: '#3f3932', metal: '#7c8087', eye: '#f2d24b', blood: '#8f2f2f' };
}

function drawZombie(layout, t, now) {
  const { enemy, i, x, y, scale } = layout;
  const fx = enemyFx[i] || {};
  const flash = (fx.hitUntil || 0) > now;
  const pal = zombiePalette(enemy);
  const s = scale * (pal.key === 'armored' ? 1.08 : 1);
  const kb = fx.kb || 0;
  const lurch = Math.sin(t * (pal.key === 'runner' ? 9 : 4.2) + i * 1.7);
  const zx = x + kb * 14 + lurch * (pal.key === 'crawler' ? 1.5 : 2);
  const bob = pal.key === 'crawler' ? 0 : Math.abs(lurch) * 1.2 * s;
  const yy = y - bob;

  const skin = flash ? '#f6f6ea' : pal.skin;
  const skinD = flash ? '#dcdcd0' : pal.skinD;
  const cloth = flash ? '#ffffff' : pal.cloth;
  const clothD = flash ? '#d8d8dc' : pal.clothD;
  const metal = flash ? '#f0f0f0' : pal.metal;

  const r = (dx, dy, w, h, c) => px(zx + dx * s, yy + dy * s, w * s, h * s, c);

  if (pal.key === 'crawler') {
    // 爬行尸：贴地拖行
    r(-10, -7, 20, 6, cloth);
    r(-10, -7, 5, 6, clothD);
    r(-15, -5, 7, 3, skin);
    r(-17, -4, 3, 2, skinD);
    r(8, -7, 5, 5, skin);
    r(9, -9, 4, 2, '#2a2420');
    if (!flash) r(9, -6, 1.4, 1.4, pal.eye);
    r(-4, -2, 3, 2, clothD);
    r(2, -2, 3, 2, clothD);
    r(-13, -3, 3, 1.4, pal.blood);
  } else {
    // 站立 / 奔跑 / 重装 / BOSS
    const stride = pal.key === 'runner' ? 2.5 : 1.2;
    // 腿
    r(-4.5, -10, 3.5, 10 + (lurch > 0 ? stride : 0), clothD);
    r(1, -10, 3.5, 10 - (lurch > 0 ? stride : 0), clothD);
    // 躯干
    r(-6, -21, 12, 11, cloth);
    r(-6, -21, 4, 11, clothD);
    r(3, -20, 3, 9, clothD);
    // 破口血迹
    r(-2, -15, 3, 2, pal.blood);
    // 向前伸出的双臂（朝左，向安全屋逼近）
    const armLen = pal.key === 'boss' ? 13 : 10;
    r(-6 - armLen, -18 + lurch * 0.8, armLen, 3.6, cloth);
    r(-6 - armLen - 3, -17.5 + lurch * 0.8, 4, 3, skin);
    r(-6 - armLen - 5, -17 + lurch * 0.8, 2.5, 1.8, skinD);
    // 头
    const headX = -4 + lurch * 0.6;
    r(headX, -30, 8, 9, skin);
    r(headX, -30, 8, 2.4, '#2a2420');
    if (!flash) {
      r(headX + 4.4, -26.5, 1.6, 1.6, pal.eye);
      r(headX + 6.6, -25.5, 1.4, 2.2, skinD);
    } else {
      r(headX + 4.4, -26.5, 1.6, 1.6, '#333');
    }
    // 嘴 / 血
    if (!flash) r(headX + 3, -22.6, 3, 1.2, pal.blood);
    // 重装：头盔 + 防暴盾
    if (pal.key === 'armored') {
      r(headX - 1, -32, 10, 4, metal);
      r(headX - 1.5, -29, 10, 1.6, clothD);
      r(-17, -23, 6, 18, metal);
      r(-16, -22, 4, 16, clothD);
      r(-15, -17, 2, 7, metal);
    }
    if (pal.key === 'boss') {
      // BOSS：巨型肩甲 + 骨刺 + 发光眼
      r(-9, -25, 6, 5, metal);
      r(4, -25, 6, 5, metal);
      r(-2, -35, 2, 5, '#d9c9a8');
      r(3, -35, 2, 5, '#d9c9a8');
      if (!flash) {
        r(headX + 4.2, -27, 2.2, 2.2, '#ff4a2e');
        r(headX + 0.5, -27, 1.6, 1.6, '#ff4a2e');
      }
      // 胸口裂口
      r(-2, -19, 5, 1.5, '#ff8a4a');
      if (!flash) r(-1, -17, 3, 2, '#241210');
    }
    if (pal.key === 'runner') {
      // 前倾 + 张口
      r(headX + 1, -31, 8, 8, skin);
      if (!flash) r(headX + 5, -24, 3, 2, '#2a1a1a');
    }
  }

  // 头顶微型血条
  const hp = Math.max(0, enemy.hp || 0);
  const maxHp = Math.max(1, enemy.maxHp || 1);
  const pct = clamp(hp / maxHp, 0, 1);
  const bw = (layout.boss ? 36 : 20);
  const bx = zx - bw / 2;
  const by = yy - (layout.boss ? 44 : 34) - 7;
  px(bx - 1, by - 1, bw + 2, 5, 'rgba(8,8,8,0.78)');
  px(bx, by, bw * pct, 3, layout.boss ? '#ff6b3d' : flash ? '#fff2c9' : '#d94f3a');
  px(bx, by, bw, 1, 'rgba(255,255,255,0.18)');
}

function drawHorde(state, layout, t, now) {
  for (let i = layout.length - 1; i >= 0; i--) drawZombie(layout[i], t, now);
  // 击杀散落尘烟
  for (let k = smokePuffs.length - 1; k >= 0; k--) {
    const p = smokePuffs[k];
    p.age += 1 / 60;
    const f = clamp(p.age / p.max, 0, 1);
    ctx.globalAlpha = (1 - f) * 0.55;
    px(p.x + Math.sin(f * 5 + k) * 4, p.y - f * 16, 5 * (1 - f * 0.4), 5 * (1 - f * 0.4), '#c8c2ae');
    ctx.globalAlpha = 1;
    if (f >= 1) smokePuffs.splice(k, 1);
  }
  void state;
}

// ===== 事件 → 视觉特效 =====
function pushFloater(text, x, y, color = '#f2efe2', life = 0.9, size = 11) {
  floaters.push({ text, x: clamp(x, 20, W - 20), y: clamp(y, 12, groundY), vy: -22, life, max: life, color, size });
  if (floaters.length > 28) floaters.shift();
}

function pushTracer(x1, y1, x2, y2, color, life = 0.12) {
  tracers.push({ x1, y1, x2, y2, color, life, max: life });
  if (tracers.length > 20) tracers.shift();
}

function shooterOf(evt, squadLayout) {
  let hit = squadLayout.find(s => s.member && s.member.id === evt.memberId);
  if (!hit && evt.cls) hit = squadLayout.find(s => s.cls === evt.cls);
  if (!hit) hit = squadLayout[squadLayout.length - 1];
  return hit || { x: W * 0.3, y: groundY };
}

function processEvents(state, events, squadLayout, enemyLayout, now, t) {
  const enemies = (state.combat && state.combat.mode === 'fight' ? state.combat.enemies : []) || [];
  for (const evt of events) {
    debug.events++;
    debug.lastEventType = evt.type;
    debug.lastEventAt = Date.now();
    if (evt.type === 'engage') {
      const key = `${evt.zone || ''}:${evt.floor || ''}:${evt.count || 0}:${evt.boss ? 1 : 0}`;
      if (key !== lastEngageKey) { lastEngageKey = key; enemyFx = []; smokePuffs = []; }
    } else if (evt.type === 'bossSpawn') {
      bossBanner = { text: `⚠ BOSS · ${evt.name || '变异暴君'}`, until: now + 2600 };
      pushFloater('BOSS 登场!', W * 0.72, groundY - 52, '#ff6b4a', 1.3, 14);
    } else if (evt.type === 'attack') {
      const shooter = shooterOf(evt, squadLayout);
      const ti = evt.target;
      const tgt = enemyLayout[ti] || enemyLayout.find(e => e.enemy && e.enemy.hp > 0);
      if (shooter.member) shootFx[shooter.member.id] = now + 130;
      const sx = shooter.x + 13, sy = shooter.y - 17;
      const tx = tgt ? tgt.x - 5 * (tgt.scale || 1) : W * 0.7;
      const ty = tgt ? tgt.y - 14 * (tgt.scale || 1) : groundY - 16;
      muzzles.push({ x: sx, y: sy, life: 0.08, max: 0.08, crit: !!evt.crit });
      pushTracer(sx, sy, tx, ty, evt.crit ? '#ffe07a' : '#ffd08a', evt.crit ? 0.16 : 0.11);
      if (tgt) {
        const f = enemyFx[ti] || (enemyFx[ti] = {});
        f.hitUntil = now + 170;
        f.kb = Math.min(1.8, (f.kb || 0) + (evt.crit ? 1.2 : 0.75));
      }
      if (evt.crit) {
        pushFloater(`暴击 -${Math.round(evt.dmg || 0)}`, tx, ty - 8, '#ffd45e', 0.95, 13);
      } else if (evt.dmg >= 1) {
        pushFloater(`-${Math.round(evt.dmg)}`, tx + (evt.seq % 3 - 1) * 5, ty - 4, '#f4efe0', 0.7, 10);
      }
    } else if (evt.type === 'playerTap') {
      debug.tapFx++;
      debug.lastTapDmg = evt.dmg || 0;
      const ti = evt.target;
      const tgt = enemyLayout[ti] || enemyLayout.find(e => e.enemy && e.enemy.hp > 0);
      const shooter = squadLayout[0] || { x: W * 0.3, y: groundY };
      const sx = shooter.x + 10, sy = shooter.y - 18;
      const tx = tgt ? tgt.x - 6 * (tgt.scale || 1) : W * 0.72;
      const ty = tgt ? tgt.y - 16 * (tgt.scale || 1) : groundY - 18;
      muzzles.push({ x: sx, y: sy, life: 0.12, max: 0.12, crit: true });
      pushTracer(sx, sy, tx, ty, '#ffe07a', 0.18);
      if (tgt) {
        const f = enemyFx[ti] || (enemyFx[ti] = {});
        f.hitUntil = now + 190;
        f.kb = Math.min(2.2, (f.kb || 0) + 1.3);
      }
      pushFloater(`补刀 -${evt.dmg}`, tx, ty - 12, '#ffe07a', 0.95, 13);
      if (evt.killed) pushFloater('击杀!', tx, ty - 28, '#ff8a5c', 1.0, 12);
    } else if (evt.type === 'heal') {
      const target = squadLayout.find(s => s.member && s.member.id === evt.targetId) || squadLayout[0];
      if (target) {
        heals.push({ x: target.x, y: target.y - 22, life: 0.65, max: 0.65 });
        pushFloater(`+${Math.round(evt.amount || 0)}`, target.x + 2, target.y - 36, '#7fe08a', 0.8, 11);
      }
    } else if (evt.type === 'kill') {
      killPulseUntil = now + 220;
      const tgt = enemyLayout[0];
      const kx = tgt ? tgt.x : W * 0.74;
      smokePuffs.push({ x: kx, y: groundY - 12, age: 0, max: 0.7 });
      const before = enemies.length;
      void before;
      pushFloater(evt.boss ? 'BOSS 击杀!' : '击杀!', kx, groundY - 46, evt.boss ? '#ffd45e' : '#8fe07a', 1.05, evt.boss ? 14 : 12);
    } else if (evt.type === 'loot') {
      const parts = [];
      const res = evt.res || {};
      for (const k of ['scrap', 'food', 'water', 'parts', 'data', 'chips', 'power']) {
        if (res[k] > 0.5) parts.push(LOOT_LABEL[k] || k);
      }
      if (parts.length) {
        // 每 2 次击杀飘一次，避免刷屏
        if ((evt.seq || 0) % 2 === 0) pushFloater(`+${parts.slice(0, 3).join(' ')}`, W * 0.24, groundY - 40, '#b9e08a', 0.95, 10);
      }
    } else if (evt.type === 'rareDrop') {
      const q = evt.quality | 0;
      dropFx.push({ x: W * (0.62 + ((evt.seq || 0) % 3) * 0.07), y: groundY - 8, q, life: 2.2, max: 2.2, name: evt.name || '' });
      if (dropFx.length > 6) dropFx.shift();
      pushFloater(q >= 4 ? '★ 金色装备!' : q >= 3 ? '★ 紫色装备!' : '★ 蓝色装备!', W * 0.7, groundY - 44, qualityColor(q), 1.3, 12);
    } else if (evt.type === 'wipe') {
      pushFloater('全员倒地 · 撤回休整', W * 0.23, groundY - 42, '#ff8a6a', 1.4, 12);
      smokePuffs.push({ x: W * 0.35, y: groundY - 10, age: 0, max: 0.8 });
    } else if (evt.type === 'sortie') {
      pushFloater('小队再出击!', W * 0.24, groundY - 40, '#8fe07a', 1.2, 12);
    } else if (evt.type === 'airdropSpawn') {
      crateVisualY = -30;
      pushFloater('空投补给箱!', W * 0.67, H * 0.22, '#ffe07a', 1.3, 12);
    } else if (evt.type === 'airdropClaimed') {
      debug.claims++;
      const g = evt.gains || {};
      const parts = [];
      for (const k of ['scrap', 'food', 'water', 'chips']) if (g[k] > 0) parts.push(`${LOOT_LABEL[k] || k}+${g[k]}`);
      if (parts.length) pushFloater(parts.join(' '), W * 0.67, H * 0.36, '#ffe07a', 1.5, 11);
    }
  }
  void t;
}

const LOOT_LABEL = { scrap: '废料', food: '食物', water: '净水', power: '电力', parts: '零件', data: '数据', chips: '芯片' };
function qualityColor(q) {
  return q >= 4 ? '#f6c84a' : q >= 3 ? '#b18cff' : '#5ec8ff';
}

// ===== 空投箱几何 =====
function getCrateBox(airdrop, t) {
  const cx = W * 0.67;
  const targetY = H * 0.48;
  const age = airdrop ? airdrop.age : 0;
  const p = clamp(age / 1.1, 0, 1);
  const ease = 1 - (1 - p) * (1 - p);
  const settledY = lerp(-6, targetY, ease);
  const bob = p >= 1 ? Math.sin(t * 2.2) * 2 : 0;
  return { cx, cy: settledY + bob, w: 26, h: 22, landed: p >= 1 };
}

function drawAirdrop(airdrop, t, now) {
  if (!airdrop || !airdrop.active) {
    hitTestCrate.valid = false;
    crateVisualY = -30;
    lastAirdropActive = false;
    return;
  }
  lastAirdropActive = true;
  const box = getCrateBox(airdrop, t);
  if (crateVisualY < -20) crateVisualY = box.cy;
  else crateVisualY = lerp(crateVisualY, box.cy, reducedMotion ? 1 : 0.35);
  const cy = crateVisualY;
  const cx = box.cx;
  hitTestCrate = { x: cx, y: cy + 6, r: 28, valid: true };

  const urgent = airdrop.remaining < 6;
  const blink = urgent ? (Math.sin(now / 90) > 0 ? 1 : 0.3) : 0.65 + 0.35 * Math.sin(now / 240);
  // 落点光圈
  ctx.globalAlpha = 0.35 * blink;
  ctx.strokeStyle = '#ffe07a';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.ellipse(cx, groundY + 2, 24, 6, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 1;

  // 降落伞（刚出现时展开）
  if (!box.landed || (cy < H * 0.49 && airdrop.age < 1.4)) {
    ctx.fillStyle = '#c9c2a8';
    ctx.beginPath();
    ctx.ellipse(cx, Math.max(4, cy - 30), 20, 10, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8f8a76';
    ctx.beginPath();
    ctx.ellipse(cx, Math.max(4, cy - 30), 20, 10, 0, Math.PI, Math.PI * 1.5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(230,224,200,0.75)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 15, cy - 24); ctx.lineTo(cx - 8, cy - 8);
    ctx.moveTo(cx + 15, cy - 24); ctx.lineTo(cx + 8, cy - 8);
    ctx.stroke();
  }

  // 箱体
  const bw = 26, bh = 20;
  const bx = cx - bw / 2, by = cy - bh / 2;
  px(bx - 2, by - 2, bw + 4, bh + 4, 'rgba(0,0,0,0.4)');
  px(bx, by, bw, bh, '#6f5a34');
  px(bx, by, bw, 4, '#8a7243');
  px(bx, by + bh - 4, bw, 4, '#4d3d22');
  px(bx, by + 2, 3, bh - 4, '#c9a14a');
  px(bx + bw - 3, by + 2, 3, bh - 4, '#c9a14a');
  px(bx + bw / 2 - 2, by + 6, 4, 4, `rgba(255,224,122,${blink})`);
  // 提示箭头
  if (box.landed) {
    const ay = cy - bh / 2 - 12 + Math.sin(now / 180) * 2;
    px(cx - 4, ay, 8, 2, '#ffe07a');
    px(cx - 2, ay + 2, 4, 2, '#ffe07a');
    px(cx - 1, ay + 4, 2, 2, '#ffe07a');
    ctx.fillStyle = 'rgba(10,9,7,0.72)';
    ctx.fillRect(cx - 17, cy - bh / 2 - 28, 34, 12);
    ctx.fillStyle = '#ffe07a';
    ctx.font = 'bold 9px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('空投补给', cx, cy - bh / 2 - 21.5);
  }
  if (urgent) {
    ctx.fillStyle = '#ff8a6a';
    ctx.font = 'bold 9px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.max(0, airdrop.remaining).toFixed(0)}s`, cx, cy + bh / 2 + 8);
  }
}

// ===== Layer 3：特效 =====
function drawEffects(dt, now) {
  // 枪口火光
  for (let i = muzzles.length - 1; i >= 0; i--) {
    const m = muzzles[i];
    m.life -= dt;
    if (m.life <= 0) { muzzles.splice(i, 1); continue; }
    const a = clamp(m.life / m.max, 0, 1);
    ctx.globalAlpha = a;
    const r = m.crit ? 6 : 4;
    px(m.x, m.y - r / 2, r + 2, r, m.crit ? '#fff2b0' : '#ffd27a');
    px(m.x + 2, m.y - 1, r + 4, 2, '#ff9c3d');
    if (m.crit) px(m.x + 3, m.y - r / 2 - 2, 2, r + 4, '#ffe9a8');
    ctx.globalAlpha = 1;
  }
  // 弹道
  for (let i = tracers.length - 1; i >= 0; i--) {
    const tr = tracers[i];
    tr.life -= dt;
    if (tr.life <= 0) { tracers.splice(i, 1); continue; }
    const a = clamp(tr.life / tr.max, 0, 1);
    ctx.globalAlpha = a * 0.85;
    ctx.strokeStyle = tr.color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(tr.x1, tr.y1);
    ctx.lineTo(tr.x2, tr.y2);
    ctx.stroke();
    // 命中火花
    px(tr.x2 - 1, tr.y2 - 2, 2, 2, '#fff2c9');
    px(tr.x2 + 1, tr.y2, 1.4, 1.4, '#ffb648');
    ctx.globalAlpha = 1;
  }
  // 治疗绿十字
  for (let i = heals.length - 1; i >= 0; i--) {
    const h = heals[i];
    h.life -= dt;
    if (h.life <= 0) { heals.splice(i, 1); continue; }
    const p = 1 - h.life / h.max;
    const a = clamp(h.life / h.max, 0, 1) * (reducedMotion ? 0.9 : 1);
    const yy = h.y - p * 14;
    ctx.globalAlpha = a;
    px(h.x - 1, yy - 5, 3, 11, '#67d67c');
    px(h.x - 5, yy - 1, 11, 3, '#67d67c');
    ctx.globalAlpha = 1;
  }
  // 稀有掉落发光箱
  for (let i = dropFx.length - 1; i >= 0; i--) {
    const d = dropFx[i];
    d.life -= dt;
    if (d.life <= 0) { dropFx.splice(i, 1); continue; }
    const col = qualityColor(d.q);
    const pulse = 0.55 + 0.45 * Math.sin(now / 160 + i);
    const a = clamp(d.life / d.max, 0, 1);
    ctx.globalAlpha = a * (0.35 + pulse * 0.3);
    const g = ctx.createRadialGradient(d.x, d.y - 5, 1, d.x, d.y - 5, 18);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(d.x - 20, d.y - 25, 40, 40);
    ctx.globalAlpha = a;
    px(d.x - 6, d.y - 9, 12, 9, '#3a3328');
    px(d.x - 6, d.y - 9, 12, 2, col);
    px(d.x - 1, d.y - 7, 2, 4, col);
    px(d.x - 7, d.y - 10, 14, 1.5, col);
    ctx.globalAlpha = 1;
  }
  // 飘字
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i];
    f.life -= dt;
    if (f.life <= 0) { floaters.splice(i, 1); continue; }
    const p = 1 - f.life / f.max;
    const a = clamp(f.life / f.max * 1.6, 0, 1);
    const yy = f.y - p * 18;
    ctx.globalAlpha = a;
    ctx.font = `bold ${f.size}px ui-monospace, "Microsoft YaHei", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(6,6,8,0.85)';
    ctx.strokeText(f.text, f.x, yy);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, yy);
    ctx.globalAlpha = 1;
  }
  // 受击击退衰减 / 旧特效清理
  for (const k of Object.keys(enemyFx)) {
    const f = enemyFx[k];
    if (f.kb) f.kb = Math.max(0, f.kb - dt * 6);
  }
  // BOSS 横幅
  if (bossBanner.until > now && bossBanner.text) {
    const w = Math.min(W - 24, 156);
    const x = (W - w) / 2, y = 30;
    const alpha = clamp((bossBanner.until - now) / 500, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(24,8,8,0.84)';
    ctx.fillRect(x, y, w, 18);
    ctx.strokeStyle = 'rgba(255,96,72,0.85)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 17);
    ctx.fillStyle = '#ff8a6a';
    ctx.font = 'bold 11px ui-monospace, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(bossBanner.text, W / 2, y + 9.5);
    ctx.globalAlpha = 1;
  }
  void killPulseUntil;
}

// ===== 主渲染 =====
function resizeIfNeeded() {
  const cw = Math.max(1, Math.round(canvas.clientWidth || W));
  const ch = Math.max(1, Math.round(canvas.clientHeight || H));
  const nextDpr = Math.max(1, Math.min(3, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
  if (cw !== W || ch !== H || nextDpr !== dpr) {
    W = cw; H = ch; dpr = nextDpr;
    groundY = Math.round(H * STAGE_DESIGN.groundRatio);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    debug.canvasW = canvas.width; debug.canvasH = canvas.height; debug.dpr = dpr;
  }
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

let lastFrameMs = 0;
let elapsed = 0;

function renderFrame(ts) {
  if (!running || !canvas || !ctx) return;
  rafId = requestAnimationFrame(renderFrame);
  const now = typeof ts === 'number' ? ts : nowMs();
  const dt = lastFrameMs ? clamp((now - lastFrameMs) / 1000, 0, 0.1) : 0.016;
  lastFrameMs = now;
  elapsed += dt;
  const state = opts && opts.getState ? opts.getState() : null;
  const t = elapsed;

  resizeIfNeeded();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  const atmo = getAtmosphere(state);
  const tier = state ? getCampTier(state) : 1;

  // Layer 0：底图
  drawAssetLayer(tier, atmo);

  // 布局
  const squadLayout = computeSquadLayout(state);
  const enemyLayout = computeEnemyLayout(state);

  // 事件消费（在绘制精灵前消费，保证本帧命中反馈立即可见）
  const events = consumeStageEvents();
  if (events.length) processEvents(state, events, squadLayout, enemyLayout, now, t);

  // Layer 2：精灵（先画环境工人/篝火在底图之上，小队与丧尸在天气半透明层之前更清晰）
  if (state) {
    const mods = getMods(state);
    const mode = state.combat?.mode || 'search';
    const resting = mode === 'rest';
    // 后台营地工人 1~2 名
    const surv = state.survivors | 0;
    const showWorkers = surv >= 2 ? (surv >= 6 ? 2 : 1) : 0;
    for (let i = 0; i < showWorkers; i++) {
      const range = W * 0.26;
      const cx = W * 0.215;
      const wx = cx + Math.sin(t * 0.35 + i * 2.1) * range * 0.45;
      const wy = groundY - 1;
      drawWorker(wx, wy, t, i, atmo);
    }
    // 小队（面向右）
    for (const pos of squadLayout) drawSquadMember(pos, state, mods, t);
    // 右侧尸潮
    if (mode === 'fight') drawHorde(state, enemyLayout, t, now);
    else smokePuffsCleanup(dt);
    void resting;
  }

  // Layer 1：昼夜/天气氛围（半透明叠在精灵上，弱化但保持可读）
  drawWeather(atmo, t);

  // Layer 3：空投箱 + 特效
  const airdrop = state ? getAirdropView(state) : null;
  drawAirdrop(airdrop, t, now);
  drawEffects(dt, now);

  // 非战斗时的柔和提示
  if (state && state.combat?.mode === 'search') {
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = '#d9d2bd';
    ctx.font = 'bold 9px ui-monospace, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('搜刮中…', W - 8, groundY - 8);
    ctx.globalAlpha = 1;
  }

  debug.frames++;
  debug.lastFrameAt = Date.now();
  debug.reducedMotion = reducedMotion;
}

function smokePuffsCleanup(dt) {
  for (let k = smokePuffs.length - 1; k >= 0; k--) {
    const p = smokePuffs[k];
    p.age += dt;
    if (p.age >= p.max) smokePuffs.splice(k, 1);
  }
}

// ===== 交互 =====
function onPointerDown(ev) {
  if (!canvas || !opts) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = (ev.clientX - rect.left) * (W / rect.width);
  const y = (ev.clientY - rect.top) * (H / rect.height);
  debug.clicks++;
  const state = opts.getState ? opts.getState() : null;
  // 1) 优先命中空投箱
  const airdrop = state ? getAirdropView(state) : null;
  if (airdrop && airdrop.active) {
    const box = getCrateBox(airdrop, elapsed);
    const cx = box.cx, cy = crateVisualY > -20 ? crateVisualY : box.cy;
    const hit = hitTestCrate.valid ? hitTestCrate : { x: cx, y: cy + 6, r: 28 };
    const dx = x - (hit.x || cx), dy = y - (hit.y || cy + 6);
    if (Math.hypot(dx, dy) <= (hit.r || 28) + 6) {
      if (opts.onClaimAirdrop) opts.onClaimAirdrop();
      return;
    }
  }
  // 2) 点击右侧丧尸区 → 补刀
  if (x >= W * 0.46) {
    if (opts.onTapZombie) {
      const r = opts.onTapZombie();
      if (r && r.ok) {
        debug.tapAck++;
        debug.lastTapReason = '';
      } else if (r) {
        debug.lastTapReason = r.reason || '';
        if (r.reason === '冷却中') pushFloater('稍候…', x, Math.max(18, y - 6), '#cfc9b8', 0.5, 10);
      }
    }
  }
}

export function initStageCanvas(options = {}) {
  opts = options;
  canvas = document.getElementById('stage-canvas');
  if (!canvas) return false;
  ctx = canvas.getContext('2d');
  if (!ctx) return false;
  try {
    motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    reducedMotion = !!(motionQuery && motionQuery.matches);
    if (motionQuery && motionQuery.addEventListener) {
      motionQuery.addEventListener('change', (e) => { reducedMotion = !!e.matches; debug.reducedMotion = reducedMotion; });
    }
  } catch (e) { reducedMotion = false; }
  debug.reducedMotion = reducedMotion;
  // 重置视觉状态（不触碰任何 DOM 子节点）
  floaters = []; tracers = []; muzzles = []; heals = []; dropFx = []; enemyFx = []; smokePuffs = [];
  shootFx = {}; bossBanner = { text: '', until: 0 }; lastEngageKey = ''; lastEnemyMode = '';
  lastFrameMs = 0; elapsed = 0; crateVisualY = -30; lastAirdropActive = false;
  debug.frames = 0; debug.events = 0; debug.clicks = 0; debug.tapAck = 0; debug.tapFx = 0; debug.claims = 0;
  debug.lastEventType = ''; debug.lastEventAt = 0; debug.lastTapDmg = 0; debug.lastTapReason = '';
  debug.assetMode = SCENE_ASSETS.enabled ? 'webp-pending' : 'fallback';
  debug.assetReady = {};
  assetMode = 'fallback';
  assetCache.clear();
  if (!canvas.__stageBound) {
    canvas.__stageBound = true;
    canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
  }
  resizeIfNeeded();
  running = true;
  if (!rafId) rafId = requestAnimationFrame(renderFrame);
  return true;
}

export function stopStageCanvas() {
  running = false;
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
}

export function getStageDebug() {
  let state = null;
  try { state = opts && opts.getState ? opts.getState() : null; } catch (e) { state = null; }
  const airdrop = state ? getAirdropView(state) : null;
  return {
    ...debug,
    hasCanvas: !!canvas,
    running,
    w: W,
    h: H,
    groundY,
    airdropActive: !!(airdrop && airdrop.active),
    airdropRemaining: airdrop ? airdrop.remaining : 0,
    crate: { x: hitTestCrate.x, y: hitTestCrate.y, r: hitTestCrate.r, valid: hitTestCrate.valid },
    enemyVisuals: enemyFx.length,
    floaters: floaters.length,
    engine: !!state,
  };
}