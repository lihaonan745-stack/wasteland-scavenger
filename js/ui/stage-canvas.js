// v4.0 Phase 2：横版侧视 Canvas 2D 活体丧尸防线舞台（精绘底图 + 暗黑末日手绘风精灵）
// 分层：Layer 0 精绘 WebP 底图（cover 铺满，失败静默回退程序兜底）→ Layer 1 通透昼夜/天气氛围
//      → Layer 2 小队 / 工人 / 尸潮精灵 → Layer 3 特效 & 空投互动
// 画风：暗墨粗描边（#14110f）+ 分层剪影着色 + 顶部受光边缘 + 接地阴影 + 多关节动态循环，
//      与老板的 960×420 粗描边暗黑末日插画底图浑然一体。
// 交互：点击右侧丧尸区 → onTapZombie()（引擎节流补刀）；点击降落空投箱 → onClaimAirdrop()
// 约束：初始化后不改动 #scene 任何 DOM 子节点（仅逐帧重绘 canvas 像素），严格满足 MutationObserver childList = 0。

import { SCENE_ASSETS, getSceneAssetUrl } from '../config/scene-assets.js';
import {
  getAirdropView, consumeStageEvents, getFocusEnemyIndex, getFocusTargetIndex, getCampDefenses,
} from '../engine/stage.js';
import { getMemberStats } from '../engine/combat.js';
import { getMods, getCampTier } from '../engine/economy.js';
import { getHordeView, MOLOTOV_X0, MOLOTOV_X1 } from '../engine/horde.js';
import { getHeroicsView } from '../engine/heroics.js';
import { sfx } from './audio.js';

// groundRatio：脚底基准线。5 张底图底部柏油公路带位于 74%~95%（路缘石线 y≈73%、双黄线 y≈83~84%），
// 取 0.875 让小队与丧尸稳稳踩在公路带上，不漂浮在路障或天空上。
export const STAGE_DESIGN = { width: 390, height: 172, groundRatio: 0.875 };

let canvas = null;
let ctx = null;
let opts = null;
let rafId = 0;
let running = false;
let W = 366;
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
// Phase 2 新增特效池
let sparks = [];
let casings = [];
let slashes = [];
let crosshairs = [];
let crateBurst = { until: 0, x: 0, y: 0 };
let lastTapPoint = null;
let bossPulse = 0;
// v4.1 三线融合：切区/切层转场、营地施工反馈、自动机炮塔视觉状态（全部纯内存）
let transitionFx = { active: false, start: -Infinity, duration: 450, bannerUntil: -Infinity, text: '', isBoss: false };
let lastTransitionAt = -Infinity;
let buildingGlowUntil = -Infinity;
let buildingGlowAt = { x: 0, y: 0 };
let turretTimer = 0;
let turretFlashUntil = -Infinity;
let turretLastMs = -Infinity;
let turretPos = { active: false, x: 0, y: 0, mx: 0, my: 0 };

// v4.2：血月守城 / 支援技能 / 职业大招视觉状态（全部纯内存）
let hordeVisual = { active: false, lastActive: false, lastMolotovLeft: 0, lastFlareLeft: 0, startAt: -Infinity, endBanner: null };
let molotovFx = { start: -Infinity, duration: 4000, x: 0.62 };
let flareFx = { start: -Infinity, duration: 6000 };
let ultFx = [];          // { cls, name, start, duration, x, y }
let shockwaves = [];     // 护卫 · 震地重盾
let laserBeams = [];     // 游侠 · 穿甲连狙
let healPulses = [];     // 医官 · 战地强心剂
let grenades = [];       // 技师 · 集束手雷（抛射体 + 爆炸）
let explosions = [];     // 橙红爆炸烟火
let heroViewCache = null;
let hordeViewCache = null;
let lastHordeSpawnCount = 0;
let lastShotSfxAt = -Infinity;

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
  assetNaturalWidth: {},
  canvasW: 0,
  canvasH: 0,
  dpr: 1,
  reducedMotion: false,
  lastTransition: null,
  lastBuildingFx: null,
  turretShots: 0,
  turretLastShotAt: 0,
  focusEnemyIndex: -1,
  focusTargetIndex: -1,
  transitionActive: false,
  // v4.2 调试计数
  weaponQualities: {},
  ultCount: 0,
  ultLast: null,
  ultByCls: {},
  molotovShots: 0,
  flareShots: 0,
  hordeStarts: 0,
  hordeEnds: 0,
  hordeZombiesDrawn: 0,
  hordeMoonDrawn: false,
  hordeFlameActive: false,
  hordeFlareActive: false,
};

// ===== 工具 =====
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, f) => a + (b - a) * f;
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const FONT = (px) => `bold ${px}px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif`;
const INK = '#14110f';

function px(x, y, w, h, c) {
  ctx.fillStyle = c;
  ctx.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));
}

// ===== 手绘笔触基础 =====
function setInk(lw = 1.3) {
  ctx.lineWidth = lw;
  ctx.strokeStyle = INK;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
}

function paint(fill, lw = 1.3) {
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (lw) { setInk(lw); ctx.stroke(); }
}

function rr(x, y, w, h, r) {
  const q = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + q, y);
  ctx.lineTo(x + w - q, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + q);
  ctx.lineTo(x + w, y + h - q);
  ctx.quadraticCurveTo(x + w, y + h, x + w - q, y + h);
  ctx.lineTo(x + q, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - q);
  ctx.lineTo(x, y + q);
  ctx.quadraticCurveTo(x, y, x + q, y);
  ctx.closePath();
}

function poly(pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.closePath();
}

// 多关节肢体：先整体描暗墨边，再整体铺色（关节处不出现墨缝）
function limb(pts, w, fill, lw = 1.2) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.lineWidth = w + lw * 2;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.lineWidth = w;
  ctx.strokeStyle = fill;
  ctx.stroke();
}

function disc(x, y, r, fill, lw = 1.2) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  paint(fill, lw);
}

// 接地阴影：外圈淡、内圈深，模拟柔和投影
function shadow(x, y, rx, ry, a = 0.34) {
  ctx.save();
  ctx.fillStyle = '#060504';
  ctx.globalAlpha = a * 0.5;
  ctx.beginPath(); ctx.ellipse(x, y, rx * 1.32, ry * 1.4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = a;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// 顶部受光边缘
function rimLight(cx, cy, r, a0, a1, color, lw = 1) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.78;
  ctx.beginPath();
  ctx.arc(cx, cy, r, a0, a1);
  ctx.stroke();
  ctx.restore();
}

function softGlow(x, y, r, color, a) {
  if (a <= 0.004) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color.replace('ALPHA', String(a)));
  g.addColorStop(1, color.replace('ALPHA', '0'));
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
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

// ===== Layer 0：精绘底图（WebP 热插槽 / 程序兜底） =====
function ensureAsset(tier) {
  if (!SCENE_ASSETS.enabled) return null;
  let rec = assetCache.get(tier);
  if (!rec) {
    const url = getSceneAssetUrl(tier);
    if (!url) return null;
    const img = new Image();
    rec = { img, ready: false, failed: false };
    img.onload = () => {
      rec.ready = true;
      debug.assetReady[tier] = true;
      debug.assetNaturalWidth[tier] = img.naturalWidth;
    };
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
    // cover：等比铺满无变形；底图比舞台更宽时左右各裁一点，垂直方向贴底（保住底部公路带）
    const scale = Math.max(W / iw, H / ih);
    const dw = iw * scale, dh = ih * scale;
    const dx = (W - dw) / 2;
    const dy = Math.min(0, H - dh);
    // 5 张底图是 960×420 锐利粗描边插画（非像素风）：开启高质量平滑，Retina 屏上如主机插画般清晰
    ctx.imageSmoothingEnabled = !SCENE_ASSETS.pixelated;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(rec.img, dx, dy, dw, dh);
    return;
  }
  if (assetMode !== 'fallback') { assetMode = 'fallback'; debug.assetMode = 'fallback'; }
  drawFallbackScenery(tier, atmo);
}

// 程序兜底背景（仅在底图加载失败时出现，保证画布始终不透明）
function drawFallbackScenery(tier, atmo) {
  const sky = ctx.createLinearGradient(0, 0, 0, groundY);
  sky.addColorStop(0, `rgb(${atmo.top.join(',')})`);
  sky.addColorStop(0.56, `rgb(${atmo.mid.join(',')})`);
  sky.addColorStop(1, `rgb(${atmo.bot.join(',')})`);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  const dark1 = `rgb(${atmo.top.map(v => Math.round(v * 0.45 + 6)).join(',')})`;
  const dark2 = `rgb(${atmo.top.map(v => Math.round(v * 0.32 + 4)).join(',')})`;
  ctx.fillStyle = dark1;
  const ruins = [[0.02, 0.44, 0.09], [0.10, 0.52, 0.07], [0.29, 0.48, 0.08], [0.44, 0.42, 0.06], [0.66, 0.47, 0.07], [0.74, 0.40, 0.09], [0.85, 0.50, 0.06]];
  for (let i = 0; i < ruins.length; i++) {
    const [rx, rh, rw] = ruins[i];
    ctx.fillRect(rx * W, groundY - rh * groundY, rw * W, rh * groundY);
  }
  // 安全屋剪影（随阶数变高）
  const sh = 26 + (tier || 1) * 5;
  ctx.fillStyle = dark2;
  ctx.fillRect(W * 0.03, groundY - sh, W * 0.16, sh);
  ctx.fillRect(W * 0.03 - 3, groundY - sh - 4, W * 0.16 + 6, 5);
  // 公路带（74%~95%）
  const gy = H * 0.74;
  const gg = ctx.createLinearGradient(0, gy, 0, H);
  gg.addColorStop(0, 'rgb(58,60,66)');
  gg.addColorStop(1, 'rgb(30,31,35)');
  ctx.fillStyle = gg;
  ctx.fillRect(0, gy, W, H - gy);
  ctx.fillStyle = 'rgba(206,178,84,0.55)';
  ctx.fillRect(0, H * 0.83, W, 2);
  ctx.fillRect(0, H * 0.845, W, 2);
  ctx.fillStyle = 'rgba(230,228,220,0.45)';
  ctx.fillRect(0, H * 0.95, W, 1.5);
}

// ===== Layer 1：通透昼夜 & 天气氛围（10%~24% 柔光，绝不糊黑底图） =====
function drawWeather(atmo, t, tier) {
  // 低空漂移薄雾（极淡）
  if (atmo.fog > 0.02) {
    const bands = reducedMotion ? 1 : 3;
    for (let i = 0; i < bands; i++) {
      const drift = Math.sin(t * 0.2 + i * 1.7) * W * 0.06;
      const fx = W * (0.16 + i * 0.32) + drift;
      const a = clamp(0.11 * atmo.fog, 0, 0.1);
      const g = ctx.createRadialGradient(fx, groundY - 20 - i * 9, 2, fx, groundY - 20 - i * 9, W * 0.28);
      g.addColorStop(0, `rgba(214,220,220,${a})`);
      g.addColorStop(1, 'rgba(214,220,220,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, groundY - 70, W, 90);
    }
  }
  // 夜色压暗（封顶 24%，保住底图细节）
  if (atmo.night > 0.02) {
    ctx.fillStyle = `rgba(6,9,20,${clamp(atmo.night * 0.38, 0, 0.24)})`;
    ctx.fillRect(0, 0, W, H);
  }
  // 安全屋篝火 / 窗户 / 探照灯呼吸暖光晕
  const breathe = 0.72 + 0.28 * Math.sin(t * 2.1);
  const fxp = W * (SCENE_ASSETS.focalX?.[tier] ?? 0.2);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  softGlow(fxp, groundY - 26, 58, 'rgba(255,170,78,ALPHA)', clamp(0.1 + atmo.fire * 0.12, 0, 0.22) * breathe);
  softGlow(W * 0.5, groundY - 44, 46, 'rgba(255,206,120,ALPHA)', clamp(0.05 + atmo.fire * 0.07, 0, 0.12) * (0.6 + 0.4 * Math.sin(t * 1.3 + 1)));
  ctx.restore();
  // 柔和斜细雨丝
  if (atmo.rain > 0.05) {
    const n = reducedMotion ? 8 : 34;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = `rgba(190,212,226,${clamp(0.2 * atmo.rain, 0, 0.16)})`;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const sp = 0.7 + (i % 5) * 0.14;
      const rx = ((i * 0.137 + t * 0.03) % 1.08) * W;
      const ry = ((i * 0.271 + t * 0.62 * sp) % 1) * (H + 14) - 12;
      const len = 7 + (i % 4) * 2.5;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - len * 0.42, ry + len);
    }
    ctx.stroke();
    ctx.restore();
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
    // 脚底前后微错位（0.85H~0.91H 之间），避免一排齐平
    const depth = ((i * 37) % 7) / 6;
    return { enemy: e, i, x: nx * W, y: groundY + Math.round((depth - 0.5) * H * 0.05), boss, scale: boss ? 1.45 : 1 };
  });
}

// ===== Layer 2：小队（暗墨粗描边 + 分层着色 + 受光边 + 接地阴影） =====
const SQUAD_PAL = {
  tank: { coat: '#4a5870', coatD: '#2e3848', coatL: '#7789a6', pants: '#2a303b', boot: '#171a20', skin: '#d2a67c', skinL: '#f0cda6', hat: '#3b475c', accent: '#c9a14a' },
  ranger: { coat: '#5d6b3f', coatD: '#394526', coatL: '#86955e', pants: '#2f3629', boot: '#1a1e17', skin: '#d2a67c', skinL: '#f0cda6', hat: '#6c7a4c', accent: '#d9b45a' },
  medic: { coat: '#cdc7b8', coatD: '#938d7c', coatL: '#f0ebde', pants: '#3d4038', boot: '#1e201c', skin: '#d9b08a', skinL: '#f4d4b0', hat: '#e6e1d2', accent: '#e65b4c' },
  scavenger: { coat: '#7a5a33', coatD: '#50381d', coatL: '#a68049', pants: '#35302a', boot: '#1b1815', skin: '#c79f78', skinL: '#e6c39c', hat: '#3a342c', accent: '#c9a14a' },
};

// v4.2 模块 B：武器稀有度外观与弹道进化（common / uncommon / rare / epic / legendary）
const WEAPON_STYLE = {
  0: { tier: 'common', blade: '#c9c9c0', edge: '#e8e8e2', stock: '#6b4a2a', barrel: '#272420', accent: '#c0392b', shield: '#6f7d8f', shieldHi: '#93a2b4', tracer: '#ffd08a', muzzleA: '#ff9c3d', muzzleB: '#fff4d2', glow: '#ffb648', spark: '#ffd45e', width: 1.6 },
  1: { tier: 'uncommon', blade: '#c9d6b8', edge: '#eef5e2', stock: '#5e5a32', barrel: '#262a21', accent: '#7ec850', shield: '#6f7d6f', shieldHi: '#9aab93', tracer: '#ffe09a', muzzleA: '#ffb64a', muzzleB: '#fff6dc', glow: '#a6e070', spark: '#d8f0a8', width: 1.6 },
  2: { tier: 'rare', blade: '#a8dcff', edge: '#eaf8ff', stock: '#34536b', barrel: '#1f3c52', accent: '#3d8bd4', shield: '#4f6e85', shieldHi: '#8fc0de', tracer: '#7fd8ff', muzzleA: '#4fb8ff', muzzleB: '#e6f8ff', glow: '#5ec8ff', spark: '#bfeaff', width: 1.9 },
  3: { tier: 'epic', blade: '#c99cff', edge: '#f4e4ff', stock: '#463064', barrel: '#2f1d45', accent: '#b07cf0', shield: '#584070', shieldHi: '#a98cd0', tracer: '#cf92ff', muzzleA: '#a35cff', muzzleB: '#f4e4ff', glow: '#b07cf0', spark: '#e2c4ff', width: 2.2 },
  4: { tier: 'legendary', blade: '#ffd45e', edge: '#fff6d6', stock: '#6a2a18', barrel: '#3a1810', accent: '#ff6a3c', shield: '#6d3320', shieldHi: '#ffb25c', tracer: '#ffd45e', muzzleA: '#ff7a3c', muzzleB: '#fff6d2', glow: '#ff9a3c', spark: '#ff8a4a', width: 2.5 },
};
function weaponQualityOf(member) {
  const w = member && member.gear && member.gear.weapon;
  return w ? Math.max(0, Math.min(4, w.quality | 0)) : 0;
}
function weaponStyleOf(q) {
  return WEAPON_STYLE[Math.max(0, Math.min(4, q | 0))] || WEAPON_STYLE[0];
}
function q3Color(q) { return q >= 4 ? '#fff2c9' : '#d9b4ff'; }

// 高级武器光环：蓝=冷钢锐光 / 紫=电弧脉冲 / 金=熔岩金红爆裂光环
function drawWeaponAura(bx, by, cls, q, t) {
  if (q < 2) return;
  const pal = weaponStyleOf(q);
  let wx = bx + 12, wy = by - 21;
  if (cls === 'tank') { wx = bx + 10.5; wy = by - 20; }
  else if (cls === 'ranger') { wx = bx + 17; wy = by - 20.4; }
  else if (cls === 'medic') { wx = bx + 12.5; wy = by - 20.6; }
  else if (cls === 'scavenger') { wx = bx + 14.5; wy = by - 20.4; }
  const pulse = 0.68 + 0.32 * Math.sin(t * 5.2 + bx * 0.1);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const gr = q === 2 ? 11 : q === 3 ? 14 : 19;
  softGlow(wx, wy, gr, (q === 2 ? 'rgba(94,200,255,ALPHA)' : q === 3 ? 'rgba(176,124,240,ALPHA)' : 'rgba(255,140,64,ALPHA)'), 0.4 * pulse);
  if (q === 4) {
    // 金红爆裂光环：双层脉冲环 + 火星
    const rr0 = 9 + Math.sin(t * 4.4) * 2.2;
    ctx.strokeStyle = 'rgba(255,214,108,0.85)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(wx, wy, rr0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,106,60,0.65)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(wx, wy, rr0 + 4, 0, Math.PI * 2); ctx.stroke();
    for (let k = 0; k < 4; k++) {
      const a = t * 3.1 + k * 1.57;
      ctx.fillStyle = k % 2 ? '#fff2c9' : '#ff8a4a';
      ctx.beginPath(); ctx.arc(wx + Math.cos(a) * (rr0 + 3), wy + Math.sin(a) * (rr0 + 3), 1.1, 0, Math.PI * 2); ctx.fill();
    }
  } else if (q === 3) {
    // 紫电裂弧：武器周围跳动电弧
    ctx.strokeStyle = 'rgba(220,180,255,0.85)';
    ctx.lineWidth = 1;
    for (let k = 0; k < 2; k++) {
      const seed = Math.sin(t * 17 + k * 3.7 + bx) * 2.4;
      ctx.beginPath();
      ctx.moveTo(wx - 4, wy - 4);
      ctx.lineTo(wx - 1 + seed, wy - 1.4);
      ctx.lineTo(wx + 1.5 - seed, wy + 1.2);
      ctx.lineTo(wx + 4, wy + 4);
      ctx.stroke();
    }
  } else {
    // 蓝：锐利冷光十字
    ctx.strokeStyle = 'rgba(190,234,255,0.9)';
    ctx.lineWidth = 1;
    const l = 6 + pulse * 2;
    ctx.beginPath();
    ctx.moveTo(wx - l, wy); ctx.lineTo(wx + l, wy);
    ctx.moveTo(wx, wy - l); ctx.lineTo(wx, wy + l);
    ctx.stroke();
  }
  ctx.restore();
}

function drawWorker(x, y, t, i, atmo) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(0.84, 0.84);
  const step = Math.sin(t * 3.0 + i * 2.1);
  shadow(0, 0, 6.4, 2.0, 0.3);
  limb([-1.8, -11, -2.3 - step * 0.8, -1.4], 3.6, '#2a3024', 1.2);
  limb([1.8, -11, 2.3 + step * 0.8, -1.4], 3.6, '#2a3024', 1.2);
  rr(-5.4, -3.2, 6.0, 3.2, 1.2); paint('#191b16', 1.0);
  rr(0.0, -3.2, 6.0, 3.2, 1.2); paint('#191b16', 1.0);
  poly([-4.8, -21.4, 4.8, -21.4, 4.2, -10.2, -4.2, -10.2]); paint('#4f5c33', 1.3);
  poly([1.0, -21.4, 4.8, -21.4, 4.2, -10.2, 0.8, -10.2]); paint('#37422a', 0);
  ctx.fillStyle = '#d8d2a8';
  ctx.fillRect(-4.4, -16.6, 8.8, 1.5);
  ctx.fillRect(-4.2, -13.4, 8.4, 1.2);
  disc(0.6, -25.4, 3.9, '#c79f78', 1.2);
  ctx.fillStyle = INK;
  ctx.fillRect(2.0, -26.0, 1.2, 1.3);
  // 安全帽
  ctx.beginPath();
  ctx.moveTo(-5.0, -26.4);
  ctx.quadraticCurveTo(-4.6, -32.0, 0.6, -31.8);
  ctx.quadraticCurveTo(5.6, -31.6, 5.4, -26.4);
  ctx.closePath();
  paint('#e0b23c', 1.3);
  rr(-5.8, -27.4, 12.0, 1.9, 0.8); paint('#c99a26', 1.0);
  rimLight(0.6, -28.6, 3.4, -2.4, -1.1, '#fbe08a', 1);
  // 头灯（夜间）
  if (atmo.night > 0.3) {
    ctx.globalCompositeOperation = 'lighter';
    softGlow(5.0, -28.4, 12, 'rgba(255,224,150,ALPHA)', 0.32);
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}

function drawSquadRest(pos, pal, t, downed, cls) {
  const { x, y } = pos;
  const br = Math.sin(t * 1.8 + x * 0.07);
  const by = y - br * 0.5;
  shadow(x, y, 9, 2.6, 0.36);
  // 蹲坐：腿折叠
  limb([x - 1.4, by - 8.2, x + 4.8, by - 5.6, x + 2.8, y - 1.8], 4.2, pal.pants, 1.2);
  rr(x + 0.2, y - 3.4, 6.8, 3.4, 1.3); paint(pal.boot, 1.1);
  // 躯干（前倾喘息）
  poly([x - 5.8, by - 19.6 + br * 0.4, x + 3.6, by - 20.6, x + 4.4, by - 8.4, x - 5.0, by - 7.6]);
  paint(pal.coat, 1.4);
  poly([x - 5.8, by - 19.6, x - 1.6, by - 20.1, x - 1.0, by - 8.0, x - 5.0, by - 7.6]);
  paint(pal.coatD, 0);
  // 头
  const hx = x + 1.8, hy = by - 24.8 + br * 0.3;
  disc(hx, hy, 4.5, pal.skin, 1.3);
  rimLight(hx, hy, 3.9, -2.5, -1.2, pal.skinL, 1);
  ctx.fillStyle = INK;
  ctx.fillRect(hx + 1.3, hy - 0.3, 1.2, 1.3);
  if (cls === 'medic') {
    rr(x - 10.2, by - 20.4, 5.4, 9.6, 1.6); paint('#4c5b36', 1.3);
    ctx.fillStyle = '#e65b4c';
    ctx.fillRect(x - 8.4, by - 17.4, 1.3, 3.8);
    ctx.fillRect(x - 9.4, by - 16.2, 3.4, 1.3);
  } else if (cls === 'tank') {
    ctx.beginPath();
    ctx.moveTo(hx - 5.4, hy - 0.6);
    ctx.quadraticCurveTo(hx - 5.2, hy - 7.2, hx + 0.4, hy - 7.0);
    ctx.quadraticCurveTo(hx + 6.0, hy - 6.6, hx + 5.6, hy - 0.6);
    ctx.closePath();
    paint(pal.hat, 1.3);
  } else if (cls === 'ranger') {
    ctx.beginPath();
    ctx.moveTo(hx - 5.4, hy + 3.2);
    ctx.quadraticCurveTo(hx - 6.4, hy - 6.2, hx + 0.6, hy - 6.4);
    ctx.quadraticCurveTo(hx + 5.8, hy - 5.6, hx + 4.8, hy - 2.2);
    ctx.quadraticCurveTo(hx + 0.8, hy - 4.0, hx - 1.8, hy - 0.8);
    ctx.quadraticCurveTo(hx - 2.6, hy + 2.4, hx - 5.4, hy + 3.2);
    ctx.closePath();
    paint(pal.hat, 1.3);
  }
  // 包扎：前臂 + 绷带卷
  limb([x + 1.4, by - 16.8, x + 6.0, by - 12.4], 3.2, pal.coat, 1.2);
  rr(x + 4.8, by - 13.0, 4.8, 3.8, 1.0); paint('#e9e4d5', 1.1);
  ctx.fillStyle = '#d9534a';
  ctx.fillRect(x + 6.7, by - 12.2, 1.0, 2.4);
  ctx.fillRect(x + 6.0, by - 11.5, 2.4, 1.0);
  if (downed) {
    ctx.fillStyle = 'rgba(230,90,76,0.85)';
    ctx.fillRect(x - 2, by - 34, 4, 1.2);
    ctx.fillRect(x - 0.6, by - 35.4, 1.2, 4);
  }
  // 头顶轻柔淡绿恢复呼吸点（零冗长文字）
  for (let i = 0; i < 3; i++) {
    const p = (t * 0.5 + i * 0.33) % 1;
    ctx.globalAlpha = Math.sin(p * Math.PI) * 0.72;
    ctx.fillStyle = '#a6ecb2';
    ctx.beginPath();
    ctx.arc(hx - 3.2 + i * 3.2, hy - 9 - p * 7, 1.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawSquadMember(pos, state, mods, t) {
  const { x, y, cls, member, resting } = pos;
  const st = getMemberStats(state, member, mods);
  const hpRaw = state.combat?.hp?.[member?.id];
  const hp = hpRaw === undefined ? st.maxHp : hpRaw;
  const downed = !resting && hp <= 0;
  const firing = (shootFx[member?.id] || 0) > nowMs();
  const pal = SQUAD_PAL[cls] || SQUAD_PAL.ranger;
  const wq = weaponQualityOf(member);
  const ws = weaponStyleOf(wq);
  if (member && member.id) debug.weaponQualities[member.id] = wq;

  if (resting || downed) { drawSquadRest(pos, pal, t, downed, cls); return; }

  const ph = t * 2.4 + x * 0.05;
  const breathe = Math.sin(ph) * 0.6;
  // 铁壁前冲 / 枪手后坐
  const lunge = firing ? (cls === 'tank' ? 3.4 : cls === 'ranger' ? -1.6 : -0.8) : 0;
  const bx = x + lunge;
  const by = y + breathe * 0.35;
  const stride = Math.sin(ph * 0.85) * 0.9;

  shadow(bx, y, 8.6, 2.6, 0.4);

  // 腿（前后分色）
  limb([bx - 2.2, by - 14, bx - 3.0 - stride, by - 7, bx - 3.6 - stride * 1.4, y - 1.8], 4.2, pal.pants, 1.2);
  limb([bx + 2.2, by - 14, bx + 3.0 + stride, by - 7, bx + 3.8 + stride * 1.4, y - 1.8], 4.4, pal.pants, 1.2);
  rr(bx - 6.4 - stride * 1.4, y - 3.4, 6.6, 3.4, 1.3); paint(pal.boot, 1.1);
  rr(bx + 1.0 + stride * 1.4, y - 3.4, 6.8, 3.4, 1.3); paint(pal.boot, 1.1);

  const sh = by - 25.6, hip = by - 13.4;
  const hx = bx + 1.0, hy = by - 30.6;

  // 躯干
  poly([bx - 5.2, sh, bx + 5.4, sh - 0.8, bx + 4.6, hip, bx - 4.6, hip]);
  paint(pal.coat, 1.4);
  poly([bx - 5.2, sh, bx - 1.2, sh - 0.2, bx - 0.8, hip, bx - 4.6, hip]);
  paint(pal.coatD, 0);
  // 肩部受光
  ctx.save();
  ctx.globalAlpha = 0.7;
  ctx.strokeStyle = pal.coatL;
  ctx.lineWidth = 1;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(bx - 4.2, sh + 0.9); ctx.lineTo(bx + 4.6, sh + 0.2); ctx.stroke();
  ctx.restore();

  // 头
  disc(hx, hy, 4.7, pal.skin, 1.3);
  rimLight(hx, hy, 4.0, -2.5, -1.2, pal.skinL, 1);
  ctx.fillStyle = INK;
  ctx.fillRect(hx + 1.5, hy - 0.6, 1.3, 1.5);

  if (cls === 'tank') {
    // 圆顶防暴盔 + 面罩
    ctx.beginPath();
    ctx.moveTo(hx - 5.8, hy - 0.4);
    ctx.quadraticCurveTo(hx - 5.6, hy - 7.8, hx + 0.4, hy - 7.6);
    ctx.quadraticCurveTo(hx + 6.4, hy - 7.2, hx + 6.0, hy - 0.4);
    ctx.closePath();
    paint(pal.hat, 1.4);
    rimLight(hx + 0.4, hy - 2.6, 5.2, -2.6, -1.2, pal.coatL, 1.1);
    poly([hx + 0.4, hy - 3.4, hx + 5.8, hy - 3.0, hx + 5.6, hy + 1.6, hx + 0.6, hy + 1.4]);
    paint('#8fa6c2', 1.1);
    poly([hx + 1.4, hy - 1.9, hx + 5.2, hy - 1.6, hx + 5.1, hy - 0.2, hx + 1.5, hy - 0.4]);
    paint('#18202c', 0);
    // 肩甲
    rr(bx - 7.0, sh - 1.6, 5.6, 4.6, 1.6); paint(pal.hat, 1.2);
    // 消防斧（背负）—— 稀有度外观：冷钢 / 高频电弧 / 熔岩重斧
    limb([bx - 6.0, by - 11.5, bx - 8.8, by - 31], 2.0, ws.stock, 1.1);
    poly([bx - 13.0, by - 34.0, bx - 6.8, by - 35.0, bx - 6.4, by - 29.8, bx - 12.2, by - 28.6]);
    paint(ws.blade, 1.2);
    poly([bx - 13.0, by - 34.0, bx - 11.0, by - 34.4, bx - 10.6, by - 29.1, bx - 12.2, by - 28.6]);
    paint(wq >= 2 ? ws.accent : '#c0392b', 0);
    if (wq >= 3) {
      ctx.save();
      ctx.strokeStyle = q3Color(wq);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(bx - 11.6, by - 33.2); ctx.lineTo(bx - 7.4, by - 33.6); ctx.lineTo(bx - 7.0, by - 30.6);
      ctx.stroke();
      ctx.restore();
    }
    // 持盾臂
    limb([bx + 2.6, sh + 2.6, bx + 7.6, by - 17.4], 3.6, pal.coat, 1.2);
    // 厚重防爆盾（史诗紫钢 / 传说熔岩裂纹）
    rr(bx + 6.6, by - 27.6, 9.0, 23.6, 2.4); paint(wq >= 2 ? ws.shield : '#6f7d8f', 1.5);
    rr(bx + 8.0, by - 25.6, 6.2, 19.6, 1.5); paint(wq >= 2 ? ws.shieldHi : '#93a2b4', 0);
    if (wq >= 4) {
      // 熔岩裂纹
      ctx.save();
      ctx.strokeStyle = '#ff7a3c';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(bx + 9.0, by - 24.6); ctx.lineTo(bx + 11.2, by - 19.4); ctx.lineTo(bx + 9.4, by - 14.2); ctx.lineTo(bx + 12.0, by - 9.6);
      ctx.stroke();
      ctx.restore();
    } else if (wq === 3) {
      ctx.save();
      ctx.strokeStyle = '#d9b4ff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bx + 9.2, by - 22.4); ctx.lineTo(bx + 11.6, by - 18.2); ctx.lineTo(bx + 9.6, by - 15.4);
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = wq >= 4 ? '#ffe2b8' : wq === 3 ? '#efe0ff' : wq === 2 ? '#e2f4ff' : '#e2ecf6';
    poly([bx + 8.6, by - 25.0, bx + 11.0, by - 25.0, bx + 9.4, by - 15.0, bx + 8.2, by - 15.0]);
    ctx.fill();
    ctx.restore();
    rr(bx + 8.8, by - 23.2, 4.6, 2.8, 0.8); paint('#18202c', 0.9);
    rr(bx + 8.4, by - 9.4, 5.4, 2.2, 0.8); paint(wq >= 2 ? ws.barrel : '#4c5869', 0);
  } else if (cls === 'ranger') {
    // 战术兜帽
    ctx.beginPath();
    ctx.moveTo(hx - 5.6, hy + 3.4);
    ctx.quadraticCurveTo(hx - 6.8, hy - 6.6, hx + 0.6, hy - 6.8);
    ctx.quadraticCurveTo(hx + 6.2, hy - 6.0, hx + 5.2, hy - 2.4);
    ctx.quadraticCurveTo(hx + 1.0, hy - 4.4, hx - 1.6, hy - 1.0);
    ctx.quadraticCurveTo(hx - 2.8, hy + 2.6, hx - 5.6, hy + 3.4);
    ctx.closePath();
    paint(pal.hat, 1.4);
    rimLight(hx, hy - 1.4, 5.6, -2.5, -1.3, pal.coatL, 1);
    // 风衣下摆
    poly([bx - 5.4, hip - 2.4, bx + 5.0, hip - 2.4, bx + 6.4, by - 6.2, bx - 7.0, by - 5.2]);
    paint(pal.coatD, 1.3);
    // 长管猎枪 / 战术步枪 / 脉冲步枪 / 轨道重炮（架枪瞄准）
    const rc = firing ? 1.8 : 0;
    const rx = bx + 1.2 - rc, ry = by - 19.6 - rc * 0.3;
    const barrelLen = wq === 4 ? 21.5 : wq === 3 ? 19.2 : 18.0;
    limb([rx - 4.0, ry + 1.6, rx + 6.4, ry], 2.8, ws.stock, 1.1);
    limb([rx + 6.4, ry, rx + barrelLen, ry - 0.8], wq === 4 ? 2.7 : wq === 3 ? 2.2 : 1.9, ws.barrel, 1.1);
    rr(rx + 3.2, ry - 3.6, 4.8, 2.1, 0.8); paint(wq >= 2 ? ws.accent : '#4b463d', 1.0);
    if (wq === 2) {
      // 冷钢战术枪管 + 瞄准镜
      rr(rx + 9.6, ry - 2.4, 5.4, 2.2, 0.8); paint(ws.blade, 0.9);
    } else if (wq === 3) {
      // 脉冲步枪：紫色线圈
      for (let k = 0; k < 3; k++) { ctx.fillStyle = k % 2 ? '#f0dcff' : '#c99cff'; ctx.fillRect(rx + 9.4 + k * 3.0, ry - 2.8, 1.7, 2.6); }
    } else if (wq === 4) {
      // 轨道重炮：金红双轨 + 充能环
      rr(rx + 8.2, ry - 3.0, 9.6, 2.0, 0.8); paint('#ffd45e', 0.9);
      rr(rx + 8.2, ry + 0.4, 9.6, 1.8, 0.8); paint('#ff6a3c', 0.9);
      rr(rx + 15.6, ry - 2.6, 4.2, 3.8, 1.0); paint('#fff2c9', 0.9);
    }
    limb([bx + 2.6, sh + 2.6, rx + 5.4, ry + 1.6], 3.2, pal.coat, 1.2);
    limb([bx - 2.4, sh + 3.0, rx - 1.6, ry + 2.2], 3.0, pal.coatD, 1.2);
    disc(rx + 5.6, ry + 1.8, 1.7, pal.skin, 1.0);
  } else if (cls === 'medic') {
    // 军绿急救背包
    rr(bx - 10.6, by - 24.8, 6.4, 11.8, 1.8); paint('#4c5b36', 1.4);
    rr(bx - 9.8, by - 23.6, 4.8, 2.3, 0.8); paint('#62744a', 0);
    ctx.fillStyle = '#e65b4c';
    ctx.fillRect(bx - 8.4, by - 20.4, 1.5, 4.4);
    ctx.fillRect(bx - 9.8, by - 18.9, 4.4, 1.5);
    // 头盔
    ctx.beginPath();
    ctx.moveTo(hx - 5.4, hy - 1.2);
    ctx.quadraticCurveTo(hx - 5.0, hy - 7.4, hx + 0.4, hy - 7.2);
    ctx.quadraticCurveTo(hx + 6.0, hy - 6.8, hx + 5.8, hy - 1.2);
    ctx.closePath();
    paint(pal.hat, 1.3);
    rimLight(hx + 0.4, hy - 3.0, 4.8, -2.5, -1.2, '#ffffff', 1);
    ctx.fillStyle = '#e65b4c';
    ctx.fillRect(hx + 0.4, hy - 5.6, 1.4, 3.2);
    ctx.fillRect(hx - 0.5, hy - 4.7, 3.2, 1.4);
    // 持枪臂 + 红十字臂章
    limb([bx + 2.4, sh + 2.6, bx + 7.2, by - 19.6], 3.3, pal.coat, 1.2);
    rr(bx + 2.6, sh + 3.2, 3.8, 2.8, 0.8); paint('#f2eee2', 1.0);
    ctx.fillStyle = '#e65b4c';
    ctx.fillRect(bx + 4.0, sh + 3.8, 1.0, 1.7);
    ctx.fillRect(bx + 3.7, sh + 4.1, 1.7, 1.0);
    // 手枪 / 战术副武器（随稀有度变色 + 能量纹）
    rr(bx + 6.4, by - 21.6, 6.6, 2.5, 0.8); paint(wq >= 2 ? ws.barrel : '#2e2c2a', 1.1);
    rr(bx + 6.6, by - 19.6, 2.5, 3.3, 0.6); paint(wq >= 2 ? ws.stock : '#2e2c2a', 1.0);
    if (wq >= 2) {
      ctx.fillStyle = ws.tracer;
      ctx.fillRect(bx + 10.6, by - 21.4, 2.2, 1.2);
      if (wq >= 4) { ctx.fillStyle = '#fff2c9'; ctx.fillRect(bx + 11.8, by - 21.2, 1.4, 0.8); }
    }
  } else {
    // 防毒面具
    disc(hx + 1.0, hy + 0.4, 4.5, '#2f2b27', 1.2);
    disc(hx + 2.4, hy - 0.9, 2.0, '#e0a63c', 1.0);
    rr(hx + 2.8, hy + 1.4, 3.8, 3.0, 1.0); paint('#55504a', 1.1);
    // 兜帽 / 头巾
    ctx.beginPath();
    ctx.moveTo(hx - 5.2, hy + 2.6);
    ctx.quadraticCurveTo(hx - 6.2, hy - 6.2, hx + 0.4, hy - 6.2);
    ctx.quadraticCurveTo(hx + 4.6, hy - 5.8, hx + 4.2, hy - 3.6);
    ctx.quadraticCurveTo(hx - 1.4, hy - 4.6, hx - 3.0, hy - 0.4);
    ctx.quadraticCurveTo(hx - 3.4, hy + 1.8, hx - 5.2, hy + 2.6);
    ctx.closePath();
    paint(pal.hat, 1.3);
    // 工装背带
    limb([bx - 3.6, sh + 0.8, bx + 1.4, hip - 1.0], 1.9, pal.accent, 1.0);
    // 灵动前倾 + 微型冲锋枪 / 能量冲锋枪（稀有度变色）
    limb([bx + 2.4, sh + 2.6, bx + 6.0, by - 19.8], 3.2, pal.coat, 1.2);
    rr(bx + 4.2, by - 21.6, 9.0, 2.9, 0.8); paint(wq >= 2 ? ws.barrel : '#2e2c2a', 1.2);
    rr(bx + 7.6, by - 18.9, 2.3, 4.8, 0.6); paint(wq >= 2 ? ws.stock : '#2e2c2a', 1.0);
    rr(bx + 11.6, by - 20.6, 3.0, 1.6, 0.5); paint(wq >= 2 ? ws.accent : '#4b463d', 0.9);
    if (wq >= 3) {
      ctx.fillStyle = wq >= 4 ? '#fff2c9' : '#efdfff';
      ctx.fillRect(bx + 8.0, by - 20.6, 5.0, 1.0);
    }
  }

  // 高级武器光环（蓝/紫/金）
  drawWeaponAura(bx, by, cls, wq, t);

  // 头顶微型血条（受伤或战斗中显示）+ 2px 琥珀怒气细线
  const inFight = state.combat?.mode === 'fight';
  if (hp < st.maxHp - 0.5 || inFight) {
    const bw = 15, bxx = x - bw / 2, byy = by - 37.5;
    rr(bxx - 1.2, byy - 1.2, bw + 2.4, 4.6, 1.2); paint('rgba(8,8,8,0.82)', 0);
    const pct = clamp(st.maxHp > 0 ? hp / st.maxHp : 0, 0, 1);
    px(bxx, byy, bw * pct, 2.2, pct > 0.5 ? '#7fd06a' : pct > 0.25 ? '#e8b84a' : '#e0553d');
    if (inFight) {
      const rage = (heroViewCache && heroViewCache.rage && heroViewCache.rage[member?.id]) || 0;
      const ry = byy + 3.6;
      rr(bxx - 1.0, ry - 0.8, bw + 2.0, 3.4, 1.0); paint('rgba(8,8,8,0.74)', 0);
      const rp = clamp(rage / 100, 0, 1);
      if (rp > 0.01) px(bxx, ry, bw * rp, 2.0, rp >= 0.999 ? '#fff0b0' : '#f0b93d');
    }
  }
}

// ===== Layer 2：活体丧尸（8 类变体 + BOSS，暗墨描边 + 病态灰绿朽肤 + 破烂衣裤 + 佝偻摇摆步态） =====
const ZPAL = {
  walker: { skin: '#8aa05c', skinD: '#5f7340', skinL: '#b9c98f', cloth: '#5a5248', clothD: '#3a342d', metal: '#7c8087', eye: '#f2d24b', blood: '#8f2f2f' },
  crawler: { skin: '#8aa05c', skinD: '#5f7340', skinL: '#b9c98f', cloth: '#5a5248', clothD: '#3a342d', metal: '#7c8087', eye: '#f2d24b', blood: '#8f2f2f' },
  runner: { skin: '#93ab63', skinD: '#657c42', skinL: '#c2d39a', cloth: '#5d4a3c', clothD: '#3a2e25', metal: '#7c8087', eye: '#ffb347', blood: '#952e2e' },
  armored: { skin: '#7d9256', skinD: '#566a3a', skinL: '#aebd8a', cloth: '#2f3b52', clothD: '#1c2434', metal: '#8b96a3', eye: '#ffdf6b', blood: '#8f2f2f' },
  hospital: { skin: '#93a870', skinD: '#667a4b', skinL: '#c1cf9c', cloth: '#cfcab9', clothD: '#969181', metal: '#b5a94e', eye: '#f2d24b', blood: '#9a3a3a' },
  industrial: { skin: '#86985a', skinD: '#5a6b3b', skinL: '#b4c48c', cloth: '#c98a1e', clothD: '#8c5c12', metal: '#9aa0a6', eye: '#f2d24b', blood: '#8f2f2f' },
  deep: { skin: '#7d8c7a', skinD: '#4d5a4d', skinL: '#a9b8a6', cloth: '#4a3558', clothD: '#2c1f36', metal: '#7f7a90', eye: '#e06bff', blood: '#6d2350' },
  boss: { skin: '#6f8450', skinD: '#46572f', skinL: '#9fb07c', cloth: '#4a2a25', clothD: '#2a1613', metal: '#8a5a3a', eye: '#ff5a3c', blood: '#a52c2c' },
};

function zombiePalette(enemy) {
  const name = enemy.name || '';
  let key = 'walker';
  if (enemy.boss) key = 'boss';
  else if (/爬行|爬尸/.test(name)) key = 'crawler';
  else if (/防暴|防弹|重甲|铁甲|黑甲|重装|装甲|禁卫|铁盔|盾尸|武装/.test(name)) key = 'armored';
  else if (/病号|防化|白骨|毒雾|脓包|缝合/.test(name)) key = 'hospital';
  else if (/焊工|工装|搬运|管道|焦黑|强酸/.test(name)) key = 'industrial';
  else if (/变异|深层|潜行|狂暴|暗影|夜魔|原体/.test(name)) key = 'deep';
  else if (/狂奔|猎杀|疾跑|追猎|利爪/.test(name)) key = 'runner';
  return { key, ...ZPAL[key] };
}

function drawCrawlerBody(pal, lurch, C, flash, t, i) {
  // 低伏爬行：躯干贴地拖行
  poly([-9.0, -8.4, 8.6, -9.6, 9.4, -2.6, -8.4, -2.2]);
  paint(C(pal.cloth), 1.4);
  poly([2.4, -9.2, 8.6, -9.6, 9.4, -2.6, 3.2, -2.4]);
  paint(C(pal.clothD), 0);
  // 拖在身后的腿
  limb([6.4, -4.6, 11.4 + lurch * 1.2, -2.2, 15.0 + lurch * 1.8, -1.4], 3.0, C(pal.clothD), 1.1);
  // 前伸的手臂
  const reach = 6.4 + lurch * 1.6;
  limb([-8.2, -6.8, -8.2 - reach * 0.6, -3.6, -8.2 - reach, -2.0], 3.0, C(pal.skin), 1.1);
  disc(-8.2 - reach - 1.0, -2.0, 1.9, C(pal.skinD), 1.0);
  // 头（抬起）
  const hx = -11.4 + lurch * 0.6, hy = -9.8;
  disc(hx, hy, 4.4, C(pal.skin), 1.3);
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, hy, 4.4, Math.PI * 1.08, Math.PI * 1.92); ctx.closePath();
  ctx.fillStyle = C(pal.skinD); ctx.fill();
  ctx.restore();
  rimLight(hx, hy, 3.7, -2.4, -1.2, C(pal.skinL), 1);
  disc(hx - 2.1, hy - 0.2, 1.5, INK, 0);
  ctx.fillStyle = flash ? '#333333' : pal.eye;
  ctx.beginPath(); ctx.arc(hx - 2.1, hy - 0.2, 1.05, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = C(pal.blood);
  ctx.fillRect(hx - 4.2, hy + 1.6, 3.0, 1.2);
  // 血迹拖痕
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = pal.blood;
  ctx.fillRect(6, -1.6, 8, 1.4);
  ctx.restore();
  void t; void i;
}

function drawZombieBody(pal, key, lurch, C, flash, t, i) {
  const lean = key === 'runner' ? -7.2 : key === 'armored' ? -2.2 : key === 'deep' ? -2.4 : key === 'boss' ? -2.8 : -3.4;
  const bulk = key === 'boss' ? 2.2 : key === 'deep' ? 1.6 : key === 'armored' ? 0.8 : 0;
  const stride = key === 'runner' ? 3.6 : 1.4;
  const sw = lurch * stride;
  const shx = lean + lurch * 0.5;
  const sh = -24.8, hip = -13.2;

  // 腿（拖步）
  limb([2.0, hip, 2.8 + sw, -7, 2.4 + sw * 1.5, -1.8], 4.0, C(pal.clothD), 1.2);
  limb([-2.0, hip, -3.0 - sw, -7, -3.4 - sw * 1.5, -1.8], 4.2, C(pal.clothD), 1.2);
  rr(-6.6 - sw * 1.5, -3.3, 6.4, 3.3, 1.2); paint(C('#2a2420'), 1.0);
  rr(0.0 + sw * 1.5, -3.3, 6.4, 3.3, 1.2); paint(C('#2a2420'), 1.0);

  // 躯干（佝偻前倾）
  poly([shx - 5.4 - bulk, sh + 0.8, shx + 5.8 + bulk, sh, 4.6 + bulk * 0.6, hip, -4.6 - bulk * 0.6, hip]);
  paint(C(pal.cloth), 1.4);
  poly([shx + 1.4, sh + 0.2, shx + 5.8 + bulk, sh, 4.6 + bulk * 0.6, hip, 0.8, hip]);
  paint(C(pal.clothD), 0);
  // 破烂下摆
  poly([-4.8 - bulk * 0.6, hip, 4.8 + bulk * 0.6, hip, 5.2 + bulk * 0.6, hip + 3.2, 2.6, hip + 1.2, 0.4, hip + 3.6, -2.0, hip + 1.4, -5.0 - bulk * 0.6, hip + 3.0]);
  paint(C(pal.cloth), 1.2);
  // 破口血迹
  ctx.fillStyle = C(pal.blood);
  ctx.fillRect(shx - 2.0, sh + 6.0, 3.4, 1.8);

  // 手臂
  const armY = -21.4 + lurch * 0.9;
  const reach = key === 'boss' ? 14.5 : key === 'runner' ? 9.5 : 11.5;
  if (key === 'runner') {
    // 极速前倾奔跑：前后摆臂
    limb([shx - 3.0, sh + 2.4, shx - 8.5, sh + 6.5 + lurch * 2, shx - 12.5, sh + 4.5 + lurch * 3], 3.2, C(pal.cloth), 1.2);
    limb([shx + 3.0, sh + 2.6, shx + 6.5, sh + 7.5 - lurch * 2, shx + 9.5, sh + 11.0 - lurch * 3], 3.0, C(pal.clothD), 1.2);
    disc(shx - 13.4, sh + 4.0 + lurch * 3, 2.0, C(pal.skin), 1.0);
  } else {
    limb([shx - 3.4, sh + 2.6, shx - 3.4 - reach * 0.55, armY - 0.8, shx - 3.4 - reach, armY + 1.4], 3.4, C(pal.cloth), 1.2);
    disc(shx - 3.4 - reach - 1.3, armY + 1.8, 2.1, C(pal.skin), 1.1);
  }

  // 头
  const hx = shx - 3.0 + lurch * 0.5, hy = sh - 5.0 + (key === 'runner' ? 1.8 : 0);
  disc(hx, hy, 4.8, C(pal.skin), 1.3);
  ctx.save();
  ctx.beginPath(); ctx.arc(hx, hy, 4.8, Math.PI * 1.06, Math.PI * 1.94); ctx.closePath();
  ctx.fillStyle = C(pal.skinD); ctx.fill();
  ctx.restore();
  rimLight(hx, hy, 4.1, -2.4, -1.2, C(pal.skinL), 1);
  disc(hx - 2.3, hy - 0.4, 1.6, INK, 0);
  ctx.fillStyle = flash ? '#333333' : pal.eye;
  ctx.beginPath(); ctx.arc(hx - 2.3, hy - 0.4, 1.1, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = C(pal.blood);
  ctx.fillRect(hx - 4.6, hy + 1.7, 3.4, 1.4);
  if (key === 'runner') {
    // 张口
    ctx.fillStyle = C('#2a1a1a');
    ctx.fillRect(hx - 4.8, hy + 1.2, 3.8, 2.4);
  }

  // ===== 变体特征 =====
  if (key === 'armored') {
    // SWAT 防暴盔 + 面甲 + 肩甲 + 残破防暴盾
    ctx.beginPath();
    ctx.moveTo(hx - 5.6, hy + 0.4);
    ctx.quadraticCurveTo(hx - 5.6, hy - 7.4, hx + 0.2, hy - 7.2);
    ctx.quadraticCurveTo(hx + 6.0, hy - 6.8, hx + 5.8, hy + 0.4);
    ctx.closePath();
    paint(C(pal.metal), 1.4);
    poly([hx - 5.4, hy - 2.6, hx + 1.2, hy - 3.0, hx + 1.0, hy + 2.4, hx - 5.2, hy + 2.2]);
    paint(C('#2a3446'), 1.1);
    ctx.save();
    ctx.globalAlpha = 0.75; ctx.strokeStyle = C('#e6eef8'); ctx.lineWidth = 1.1; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(hx - 3.6, hy - 5.2); ctx.lineTo(hx + 1.8, hy - 5.6); ctx.stroke();
    ctx.restore();
    rr(shx - 8.6, sh - 1.8, 6.6, 5.4, 1.6); paint(C(pal.metal), 1.3);
    rr(shx + 2.2, sh - 1.8, 6.6, 5.4, 1.6); paint(C(pal.metal), 1.3);
    rr(shx - 4.8, sh + 5.0, 9.6, 6.6, 1.4); paint(C('#3d4a63'), 1.2);
    poly([shx - 15.6, sh - 1.2, shx - 9.4, sh - 1.8, shx - 9.0, sh + 14.2, shx - 14.8, sh + 13.2]);
    paint(C(pal.metal), 1.4);
    poly([shx - 14.6, sh + 0.8, shx - 10.4, sh + 0.4, shx - 10.2, sh + 11.8, shx - 14.0, sh + 11.2]);
    paint(C('#566275'), 0);
    ctx.save();
    ctx.globalAlpha = 0.6; ctx.fillStyle = C('#e6eef8');
    poly([shx - 14.2, sh + 1.2, shx - 12.4, sh + 1.0, shx - 13.4, sh + 9.0, shx - 14.2, sh + 9.0]);
    ctx.fill();
    ctx.restore();
  } else if (key === 'hospital') {
    // 破损白大褂 + 微弱毒绿雾
    poly([shx - 5.6, sh + 0.6, shx + 5.8, sh, 6.2, hip + 6.6, 3.0, hip + 4.2, 0.2, hip + 7.2, -2.6, hip + 4.4, -5.8, hip + 6.8]);
    paint(C(pal.cloth), 1.3);
    poly([shx + 1.4, sh + 0.2, shx + 5.8, sh, 6.2, hip + 6.6, 2.2, hip + 5.2]);
    paint(C(pal.clothD), 0);
    ctx.fillStyle = C(pal.blood);
    ctx.fillRect(shx - 1.6, sh + 7.4, 3.8, 2.2);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    softGlow(shx - 2, sh + 7, 15, 'rgba(140,232,120,ALPHA)', 0.15 + 0.06 * Math.sin(t * 2.4 + i));
    ctx.restore();
  } else if (key === 'industrial') {
    // 破损黄防化服（连体兜帽）+ 扳手
    ctx.beginPath();
    ctx.moveTo(hx - 5.4, hy + 3.0);
    ctx.quadraticCurveTo(hx - 6.4, hy - 6.4, hx + 0.2, hy - 6.4);
    ctx.quadraticCurveTo(hx + 6.0, hy - 6.0, hx + 5.6, hy + 2.6);
    ctx.quadraticCurveTo(hx + 1.0, hy + 4.2, hx - 5.4, hy + 3.0);
    ctx.closePath();
    paint(C(pal.cloth), 1.4);
    poly([hx - 5.0, hy - 2.6, hx + 1.4, hy - 3.0, hx + 1.2, hy + 1.6, hx - 4.8, hy + 1.4]);
    paint(C('#3a352c'), 1.1);
    limb([shx - 15.6, armY + 2.6, shx - 18.4, armY - 8.6], 2.0, C(pal.metal), 1.1);
    poly([shx - 20.6, armY - 11.4, shx - 16.2, armY - 12.2, shx - 16.6, armY - 8.2, shx - 19.8, armY - 7.4]);
    paint(C(pal.metal), 1.1);
  } else if (key === 'deep') {
    // 高大异变重壳体：背甲 + 骨刺
    poly([shx - 2.0, sh - 3.2, shx + 8.8, sh - 1.0, shx + 10.6, sh + 7.6, shx + 6.8, sh + 14.4, shx + 1.0, sh + 12.8]);
    paint(C(pal.metal), 1.4);
    poly([shx + 2.4, sh - 1.2, shx + 8.8, sh - 1.0, shx + 9.8, sh + 5.0, shx + 3.6, sh + 5.6]);
    paint(C('#9b95b0'), 0);
    limb([shx + 3.0, sh - 2.6, shx + 5.6, sh - 8.6], 1.8, C('#d9c9a8'), 1.0);
    limb([shx + 6.8, sh - 1.6, shx + 10.4, sh - 6.8], 1.6, C('#d9c9a8'), 1.0);
  } else if (key === 'boss') {
    // 巨型尸王：肩甲 + 骨刺 + 胸口裂口 + 发光眼
    rr(shx - 9.8, sh - 3.2, 7.8, 6.6, 2.0); paint(C(pal.metal), 1.4);
    rr(shx + 2.4, sh - 3.2, 7.8, 6.6, 2.0); paint(C(pal.metal), 1.4);
    limb([shx - 6.4, sh - 3.0, shx - 8.6, sh - 10.6], 2.0, C('#d9c9a8'), 1.1);
    limb([shx + 6.4, sh - 3.0, shx + 8.8, sh - 10.6], 2.0, C('#d9c9a8'), 1.1);
    ctx.fillStyle = C('#ff8a4a');
    ctx.fillRect(shx - 2.6, sh + 5.2, 5.6, 1.8);
    ctx.fillStyle = C('#241210');
    ctx.fillRect(shx - 1.6, sh + 7.0, 3.4, 2.4);
    ctx.fillStyle = flash ? '#333333' : '#ff4a2e';
    ctx.beginPath(); ctx.arc(hx - 2.4, hy - 0.4, 1.7, 0, Math.PI * 2); ctx.fill();
  }
}


// ===== v4.1：丧尸精简短名（≤5 字，便于顶部舞台识别） =====
const ZOMBIE_SHORT = {
  '行尸': '行尸', '疯咬丧尸': '疯咬尸', '疾跑丧尸': '疾跑尸', '腐烂胖尸': '腐胖尸',
  '爬行丧尸': '爬行尸', '听声猎尸': '听声尸', '尖叫丧尸': '尖叫尸', '巨臂丧尸': '巨臂尸',
  '白骨瘦尸': '白骨尸', '毒雾丧尸': '毒雾尸', '利爪丧尸': '利爪尸', '脓包胖尸': '脓包尸',
  '焦黑焚尸': '焦黑尸', '强酸丧尸': '强酸尸', '铁甲巨汉尸': '铁甲尸', '熔渣爬尸': '熔渣尸',
  '防暴盾尸': '防暴尸', '防弹武装尸': '武装尸', '辐射猎杀尸': '辐射尸', '夜行追猎尸': '追猎尸',
  '暗影夜魔': '夜魔', '血红狂暴尸': '狂暴尸', '黑甲禁卫尸': '黑甲尸', '变异原体': '变异原体',
  '巨力暴走尸': '巨力尸王', '重装碾压尸': '重装尸王', '缝合巨尸': '缝合巨尸', '熔炉巨兽': '熔炉巨兽',
  '装甲尸王': '装甲尸王', '零号尸王': '零号尸王',
};
function shortZombieName(name, boss) {
  const n = String(name || '丧尸');
  if (ZOMBIE_SHORT[n]) return ZOMBIE_SHORT[n];
  if (boss) return n.length > 5 ? n.slice(-5) : n;
  let out = n.replace(/感染者$/, '').replace(/行尸$/, '尸').replace(/丧尸$/, '尸');
  out = out.replace(/^(疯咬|疾跑|腐烂|爬行|听声|尖叫|巨臂|白骨|毒雾|利爪|脓包|焦黑|强酸|铁甲|熔渣|防暴|防弹|辐射|夜行|暗影|血红|黑甲|变异|缝合|巨力|重装|熔炉|零号)/, '');
  if (!out) out = n;
  return out.slice(0, 5);
}

// ===== v4.1 方案 B：营地建设 ↔ 顶部活体防线实景（暗墨粗描边手绘风） =====
function drawCampDefenses(def, state, t, now) {
  turretPos.active = false;
  if (!def) return;
  const baseY = groundY;

  // 1) 沙袋与铁丝网防线（总建筑等级 >= 3 解锁，随等级加厚加固）
  if (def.sandbag.active) {
    const tier = Math.max(1, Math.min(3, def.sandbag.tier || 1));
    const rows = Math.min(3, 1 + tier);
    const sackH = 5.4;
    const x0 = W * 0.018, x1 = W * 0.425;
    const baseline = baseY + 4;
    // 铁丝网立柱
    const posts = 5;
    const wireTop = baseline - rows * sackH - 10 - (tier >= 2 ? 2 : 0);
    ctx.save();
    for (let i = 0; i < posts; i++) {
      const px0 = x0 + 7 + i * ((x1 - x0 - 14) / (posts - 1));
      ctx.strokeStyle = INK; ctx.lineWidth = 2.3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(px0, baseline - 2); ctx.lineTo(px0 + 1.5, wireTop); ctx.stroke();
      ctx.strokeStyle = '#8c9189'; ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.moveTo(px0 + 0.4, baseline - 3); ctx.lineTo(px0 + 1.8, wireTop + 1.5); ctx.stroke();
    }
    // 两道带刺绞线
    for (let line = 0; line < 2; line++) {
      const wy = wireTop + 3 + line * 5;
      ctx.strokeStyle = INK; ctx.lineWidth = 2.0; ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i <= 10; i++) {
        const xx = x0 + 7 + (i / 10) * (x1 - x0 - 14);
        const yy = wy + (i % 2 ? -1.6 : 1.6);
        if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(190,196,190,0.55)'; ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (let i = 0; i <= 10; i++) {
        const xx = x0 + 7 + (i / 10) * (x1 - x0 - 14);
        const yy = wy + (i % 2 ? -1.6 : 1.6);
        if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
      }
      ctx.stroke();
    }
    // 沙袋层（由下往上，交错码放）
    const sackW = 12.6;
    const n = Math.max(4, Math.round((x1 - x0) / sackW));
    for (let r = 0; r < rows; r++) {
      const yy = baseline - (r + 1) * sackH + 1;
      const off = (r % 2) * sackW * 0.45;
      for (let i = 0; i < n; i++) {
        const xx = x0 + i * ((x1 - x0) / n) + off - 2;
        if (xx > x1 - 4) continue;
        rr(xx, yy, sackW - 1, sackH, 2.1);
        ctx.fillStyle = (i + r) % 2 ? '#8a7c58' : '#7c6f4e';
        ctx.fill();
        ctx.fillStyle = 'rgba(255,240,205,0.13)';
        ctx.fillRect(xx + 1.2, yy + 0.7, sackW - 3.4, 1.1);
        ctx.strokeStyle = INK; ctx.lineWidth = 1.1; ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 2) 探照灯塔与扫射暖光柱（风能电站 Lv >= 1 解锁）
  if (def.searchlight.active) {
    const lv = Math.min(4, def.searchlight.level || 1);
    const tx = W * 0.058;
    const base = baseY + 3;
    const topY = base - (47 + lv * 2.4);
    ctx.save();
    // 三脚架
    ctx.strokeStyle = INK; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tx, topY + 8); ctx.lineTo(tx - 7, base);
    ctx.moveTo(tx, topY + 8); ctx.lineTo(tx + 7, base);
    ctx.moveTo(tx, topY + 8); ctx.lineTo(tx, base);
    ctx.stroke();
    ctx.strokeStyle = '#646a6c'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tx, topY + 8); ctx.lineTo(tx - 7, base);
    ctx.moveTo(tx, topY + 8); ctx.lineTo(tx + 7, base);
    ctx.moveTo(tx, topY + 8); ctx.lineTo(tx, base);
    ctx.stroke();
    // 灯头
    rr(tx - 5.5, topY - 2.5, 11, 8, 2); paint('#3d4449', 1.2);
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath(); ctx.ellipse(tx + 5.6, topY + 1.5, 2.5, 3.3, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.stroke();
    // 暖光柱缓慢扫过右侧尸潮公路（加法混合，不压暗底图）
    const lx = tx + 5.6, ly = topY + 1.5;
    const ang = 0.17 + Math.sin(t * 0.55) * 0.14;
    const len = W * 0.68;
    const spread = 0.105;
    const ex1 = lx + Math.cos(ang - spread) * len, ey1 = ly + Math.sin(ang - spread) * len;
    const ex2 = lx + Math.cos(ang + spread) * len, ey2 = ly + Math.sin(ang + spread) * len;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createLinearGradient(lx, ly, lx + Math.cos(ang) * len, ly + Math.sin(ang) * len);
    g.addColorStop(0, 'rgba(255,234,168,0.30)');
    g.addColorStop(0.45, 'rgba(255,214,128,0.13)');
    g.addColorStop(1, 'rgba(255,214,128,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(ex1, ey1); ctx.lineTo(ex2, ey2); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,244,208,0.22)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + Math.cos(ang) * len * 0.74, ly + Math.sin(ang) * len * 0.74); ctx.stroke();
    ctx.restore();
    softGlow(lx, ly, 9, 'rgba(255,224,150,ALPHA)', 0.5);
    ctx.restore();
  }

  // 3) 自动防御机炮塔（废料拆解场 Lv >= 3 或零件加工厂 Lv >= 1 解锁）
  if (def.turret.active) {
    const lv = Math.min(4, def.turret.level || 1);
    const tx = W * 0.388;
    const base = baseY - 3;
    const bodyY = base - 13;
    ctx.save();
    // 掩体基座沙袋
    rr(tx - 13, base - 4, 26, 8, 2.2); paint('#7b6f4f', 1.2);
    ctx.strokeStyle = 'rgba(20,16,10,0.5)'; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(tx - 3, base - 4); ctx.lineTo(tx - 3, base + 4); ctx.moveTo(tx + 5, base - 4); ctx.lineTo(tx + 5, base + 4); ctx.stroke();
    // 支架
    ctx.strokeStyle = INK; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tx, bodyY + 3); ctx.lineTo(tx - 8, base - 2);
    ctx.moveTo(tx, bodyY + 3); ctx.lineTo(tx + 8, base - 2);
    ctx.moveTo(tx, bodyY + 3); ctx.lineTo(tx, base - 1);
    ctx.stroke();
    ctx.strokeStyle = '#5a6268'; ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(tx, bodyY + 3); ctx.lineTo(tx - 8, base - 2);
    ctx.moveTo(tx, bodyY + 3); ctx.lineTo(tx + 8, base - 2);
    ctx.stroke();
    // 弹药箱 + 炮身
    rr(tx - 10, bodyY - 1, 5.5, 6.5, 1); paint('#3c4a38', 1.0);
    rr(tx - 7.5, bodyY - 7, 15, 9.5, 2); paint(lv >= 2 ? '#5b666e' : '#4b545a', 1.2);
    ctx.fillStyle = 'rgba(220,235,245,0.16)';
    ctx.fillRect(tx - 5.5, bodyY - 5.6, 11, 1.4);
    // 双联炮管（朝右上方尸潮方向）
    ctx.strokeStyle = INK; ctx.lineWidth = 3.3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(tx + 5.5, bodyY - 2); ctx.lineTo(tx + 21, bodyY - 6.4); ctx.stroke();
    ctx.strokeStyle = '#879198'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(tx + 5.5, bodyY - 2.2); ctx.lineTo(tx + 21, bodyY - 6.6); ctx.stroke();
    // 蓝金枪口焰（开火瞬间）
    const mx = tx + 21, my = bodyY - 6.4;
    if (turretFlashUntil > now) {
      const fa = clamp((turretFlashUntil - now) / 260, 0, 1);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      starFlash(mx, my, 7.5, '#4f9cff', fa * 0.9);
      starFlash(mx + 1, my, 4.2, '#ffe07a', fa);
      ctx.restore();
    }
    ctx.restore();
    turretPos = { active: true, x: tx, y: bodyY, mx, my };
  }

  // 4) 战地医疗补给箱堆叠（温室菜棚 + 深井水站总等级 >= 2）
  if (def.medical.active) {
    const n = Math.max(1, Math.min(3, def.medical.crates || 2));
    const bx = W * 0.018, by = baseY + 1;
    for (let i = 0; i < n; i++) {
      const cx = bx + i * 12.5 + (i === 2 ? -5 : 0);
      const cy = by - (i === 2 ? 9.5 : 0);
      rr(cx - 5.6, cy - 9.2, 11.2, 9.2, 1.5);
      paint(i % 2 ? '#4b5d3e' : '#556949', 1.15);
      ctx.fillStyle = 'rgba(255,240,205,0.12)';
      ctx.fillRect(cx - 4.4, cy - 8.4, 8.8, 1.1);
      ctx.strokeStyle = 'rgba(20,16,10,0.55)'; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.moveTo(cx - 5, cy - 4.6); ctx.lineTo(cx + 5, cy - 4.6); ctx.stroke();
      // 医疗十字
      ctx.fillStyle = '#e9e3cf';
      ctx.fillRect(cx - 0.9, cy - 6.8, 1.8, 4.4);
      ctx.fillRect(cx - 2.2, cy - 5.5, 4.4, 1.8);
    }
  }

  // 5) 建筑升级瞬间：安全屋暖金施工光晕
  if (buildingGlowUntil > now) {
    const a = clamp((buildingGlowUntil - now) / 1400, 0, 1) * 0.55;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    softGlow(buildingGlowAt.x, buildingGlowAt.y, 34, 'rgba(255,196,96,ALPHA)', a);
    ctx.restore();
  }
}

// 休整期间：安全屋前柔和翠绿恢复波纹
function drawRestAura(t) {
  const cx = W * 0.21, cy = groundY - 1;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const rings = reducedMotion ? 2 : 3;
  for (let i = 0; i < rings; i++) {
    const p = ((t * 0.5 + i / rings) % 1);
    const a = (1 - p) * 0.34;
    ctx.strokeStyle = `rgba(126,224,140,${a.toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(cx, cy, 16 + p * 46, 4 + p * 11, 0, 0, Math.PI * 2); ctx.stroke();
  }
  const g = ctx.createRadialGradient(cx, cy - 16, 2, cx, cy - 16, 48);
  g.addColorStop(0, 'rgba(126,224,140,0.17)');
  g.addColorStop(1, 'rgba(126,224,140,0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - 50, cy - 64, 100, 80);
  ctx.restore();
}

// 切区/切层：0.45s 暖金/微红扫描光幕 + 1.6s 顶部紧凑居中推进横幅
function drawTransition(now) {
  const active = now < transitionFx.bannerUntil;
  debug.transitionActive = active;
  if (!active) return;
  const since = now - transitionFx.start;
  if (since >= 0 && since < transitionFx.duration) {
    const p = clamp(since / transitionFx.duration, 0, 1);
    const x = -70 + p * (W + 140);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createLinearGradient(x - 70, 0, x + 70, 0);
    g.addColorStop(0, 'rgba(255,196,90,0)');
    g.addColorStop(0.42, 'rgba(255,170,70,0.20)');
    g.addColorStop(0.5, 'rgba(255,236,186,0.58)');
    g.addColorStop(0.56, 'rgba(255,90,60,0.20)');
    g.addColorStop(1, 'rgba(255,196,90,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 70, 0, 140, H);
    ctx.globalAlpha = (1 - p) * 0.55;
    ctx.strokeStyle = '#ffd45e';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x - 12, H); ctx.stroke();
    ctx.restore();
  }
  // BOSS 横幅激活期间隐藏普通推进横幅，避免双条叠加蹭到尸王短名（lastTransition 记录与 0.45s 扫光保持不变）
  const bossBannerActive = bossBanner.until > now && !!bossBanner.text;
  if (now < transitionFx.bannerUntil && !bossBannerActive) {
    const left = transitionFx.bannerUntil - now;
    const p = 1 - left / 1600;
    const alpha = clamp(left / 280, 0, 1) * clamp(p / 0.08, 0, 1);
    const text = transitionFx.text;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = FONT(11);
    const tw = ctx.measureText(text).width;
    const bw = Math.min(W - 14, tw + 24), bh = 20;
    const bx = (W - bw) / 2, by = 28;
    rr(bx, by, bw, bh, 4);
    ctx.fillStyle = 'rgba(22,14,8,0.88)'; ctx.fill();
    ctx.strokeStyle = transitionFx.isBoss ? 'rgba(255,96,72,0.95)' : 'rgba(255,196,90,0.92)';
    ctx.lineWidth = 1.2; ctx.stroke();
    // 侧翼斜切小饰条
    ctx.fillStyle = transitionFx.isBoss ? 'rgba(255,104,78,0.9)' : 'rgba(255,200,110,0.9)';
    ctx.fillRect(bx + 4, by + bh / 2 - 1, 4, 2);
    ctx.fillRect(bx + bw - 8, by + bh / 2 - 1, 4, 2);
    ctx.fillStyle = transitionFx.isBoss ? '#ffd4c4' : '#ffe7b0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, W / 2, by + bh / 2 + 0.5);
    ctx.restore();
  }
}

function fireTurretShot(enemyLayout, now, focusIdx) {
  if (!turretPos.active) return false;
  const alive = enemyLayout.filter(l => l.enemy && l.enemy.hp > 0);
  if (!alive.length) return false;
  const focused = focusIdx >= 0 && enemyLayout[focusIdx] && enemyLayout[focusIdx].enemy && enemyLayout[focusIdx].enemy.hp > 0
    ? enemyLayout[focusIdx] : null;
  const target = focused || alive[(debug.turretShots || 0) % alive.length];
  const tx = target.x - 3 * (target.scale || 1);
  const ty = target.y - 15 * (target.scale || 1);
  pushTracer(turretPos.mx, turretPos.my, tx, ty, '#8fd0ff', 0.50, 3.0);
  pushTracer(turretPos.mx, turretPos.my, tx, ty, '#ffd45e', 0.32, 1.8);
  muzzles.push({ x: turretPos.mx, y: turretPos.my, life: 0.22, max: 0.22, crit: false, support: true });
  if (muzzles.length > 16) muzzles.shift();
  pushCasing(turretPos.mx - 3, turretPos.my + 2);
  pushSparks(tx, ty, 3, ['#bfe4ff', '#ffd45e'], 34);
  debug.turretShots = (debug.turretShots || 0) + 1;
  debug.turretLastShotAt = Date.now();
  turretFlashUntil = now + 260;
  turretLastMs = now;
  return true;
}

function drawZombie(layout, t, now, isFocus = false) {
  const { enemy, i, x, y, scale } = layout;
  const fx = enemyFx[i] || {};
  const flash = (fx.hitUntil || 0) > now;
  const pal = zombiePalette(enemy);
  const key = pal.key;
  const kb = fx.kb || 0;
  const s = scale * (key === 'armored' ? 1.06 : key === 'deep' ? 1.16 : 1);
  const lurch = Math.sin(t * (key === 'runner' ? 8.6 : key === 'crawler' ? 5.2 : 3.6) + i * 1.7);
  // 切层推进转场：新波次丧尸从右侧快速滑入（0.42s ease-out）
  const enterElapsed = now - lastTransitionAt;
  const enterSlide = enterElapsed >= 0 && enterElapsed < 420 ? Math.pow(1 - enterElapsed / 420, 2) * 58 : 0;
  const zx = x + kb * 13 + lurch * (key === 'crawler' ? 1.2 : 1.5) + enterSlide;
  const bob = key === 'crawler' ? 0 : Math.abs(lurch) * 1.1 * s;
  const C = (c) => (flash ? '#ffffff' : c);

  // BOSS 脚底暗红扩散警戒光环
  if (layout.boss) {
    const p = (t * 0.55) % 1;
    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = '#7a120e';
    ctx.beginPath(); ctx.ellipse(zx, y + 1, 18, 4.8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = (1 - p) * 0.6;
    ctx.strokeStyle = '#c8261c';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.ellipse(zx, y + 1, 16 + p * 24, 4 + p * 6.5, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(zx, y);
  ctx.scale(s, s);
  shadow(0, 0, key === 'crawler' ? 11 : 8.6, key === 'crawler' ? 2.2 : 2.5, 0.4);
  ctx.translate(0, -bob / s);
  if (key === 'crawler') drawCrawlerBody(pal, lurch, C, flash, t, i);
  else drawZombieBody(pal, key, lurch, C, flash, t, i);
  ctx.restore();

  // 头顶血条 + v4.1 精简短名（暗墨粗描边，多只上下微错开避免打架）
  const hp = Math.max(0, enemy.hp || 0);
  const maxHp = Math.max(1, enemy.maxHp || 1);
  const pct = clamp(hp / maxHp, 0, 1);
  let barTop;
  if (layout.boss) {
    // 紧凑暗红带金框血条
    const bw = 46, bh = 5.2;
    const bxx = zx - bw / 2, byy = y - 37 * s - 13;
    barTop = byy;
    rr(bxx - 1.8, byy - 1.8, bw + 3.6, bh + 3.6, 2.2);
    ctx.fillStyle = '#2c0c0a'; ctx.fill();
    ctx.strokeStyle = '#d9b45a'; ctx.lineWidth = 1.1; ctx.stroke();
    px(bxx, byy, bw * pct, bh, '#c8281e');
    px(bxx, byy, bw * pct, 1.6, '#ff7a5c');
  } else {
    const bw = 20, bxx = zx - bw / 2, byy = y - 34 * s - 7;
    barTop = byy;
    rr(bxx - 1.1, byy - 1.1, bw + 2.2, 4.4, 1.1);
    ctx.fillStyle = 'rgba(8,8,8,0.82)'; ctx.fill();
    px(bxx, byy, bw * pct, 2.2, flash ? '#fff2c9' : '#d94f3a');
    px(bxx, byy, bw, 0.9, 'rgba(255,255,255,0.18)');
  }
  // 头部短名（最多 5 字，暗墨粗描边在 5 张底图上均清晰）
  const label = shortZombieName(enemy.name, layout.boss);
  const stagger = (i % 2) * 8;
  const nx = clamp(zx, 22, W - 22);
  const ny = clamp(barTop - 8 - stagger, 9, H - 8);
  ctx.save();
  ctx.font = FONT(layout.boss ? 11 : 10.5);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(8,7,9,0.96)';
  ctx.strokeText(label, nx, ny);
  ctx.fillStyle = layout.boss ? '#ffd45e' : '#f4efe0';
  ctx.fillText(label, nx, ny);
  ctx.restore();

  // v4.1 集火目标：红色战术准星框 + 底部集火标记
  if (isFocus) {
    const pulse = 0.78 + 0.22 * Math.sin(t * 8.5);
    const bodyH = (key === 'crawler' ? 18 : 34) * s;
    const halfW = ((key === 'crawler' ? 13 : 11) * s) + (layout.boss ? 5 : 0);
    const x0 = zx - halfW, x1 = zx + halfW;
    const y0 = Math.max(3, y - bodyH), y1 = Math.min(H - 4, y + 3);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `rgba(255,70,48,${(0.34 * pulse).toFixed(3)})`;
    ctx.lineWidth = 4.5;
    ctx.beginPath(); ctx.ellipse(zx, y + 2, halfW + 5, 4.2, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = '#ff4632';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'square';
    const L = 7;
    ctx.beginPath();
    ctx.moveTo(x0, y0 + L); ctx.lineTo(x0, y0); ctx.lineTo(x0 + L, y0);
    ctx.moveTo(x1 - L, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + L);
    ctx.moveTo(x0, y1 - L); ctx.lineTo(x0, y1); ctx.lineTo(x0 + L, y1);
    ctx.moveTo(x1 - L, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - L);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,212,150,0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(zx, y0 - 4); ctx.lineTo(zx, y0 + 3);
    ctx.moveTo(zx - 4, y0 - 1); ctx.lineTo(zx + 4, y0 - 1);
    ctx.stroke();
    const lx = clamp(zx, 26, W - 26);
    const ly = clamp(y + 10, 10, H - 7);
    ctx.font = FONT(10.5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8,7,9,0.92)';
    ctx.strokeText('◎ 集火', lx, ly);
    ctx.fillStyle = '#ff8a6a';
    ctx.fillText('◎ 集火', lx, ly);
    ctx.restore();
  }
}

function drawHorde(state, layout, t, now, focusIdx = -1) {
  // 由远及近绘制（y 小者靠后）
  const order = layout.slice().sort((a, b) => a.y - b.y);
  for (const l of order) drawZombie(l, t, now, focusIdx >= 0 && l.i === focusIdx);
  // 击杀散落尘烟
  for (let k = smokePuffs.length - 1; k >= 0; k--) {
    const p = smokePuffs[k];
    p.age += 1 / 60;
    const f = clamp(p.age / p.max, 0, 1);
    ctx.save();
    ctx.globalAlpha = (1 - f) * 0.5;
    ctx.fillStyle = '#c8c2ae';
    ctx.beginPath(); ctx.arc(p.x + Math.sin(f * 5 + k) * 4, p.y - f * 16, 3.2 * (1 - f * 0.4), 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (f >= 1) smokePuffs.splice(k, 1);
  }
  void state;
}

// ===== 事件 → 视觉特效 =====
function pushFloater(text, x, y, color = '#f2efe2', life = 0.9, size = 11) {
  floaters.push({ text, x: clamp(x, 22, W - 22), y: clamp(y, 14, groundY), vy: -22, life, max: life, color, size: Math.max(10.5, size) });
  if (floaters.length > 28) floaters.shift();
}

function pushTracer(x1, y1, x2, y2, color, life = 0.12, width = 1.6, q = 0) {
  tracers.push({ x1, y1, x2, y2, color, life, max: life, width, q });
  if (tracers.length > 24) tracers.shift();
}

function pushSparks(x, y, n, colors, speed = 46) {
  for (let i = 0; i < n; i++) {
    const a = -Math.PI * (0.12 + Math.random() * 0.76);
    const v = speed * (0.45 + Math.random() * 0.75);
    sparks.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      life: 0.3 + Math.random() * 0.24, max: 0.54,
      color: colors[i % colors.length], r: 0.9 + Math.random() * 1.1,
    });
  }
  if (sparks.length > 90) sparks.splice(0, sparks.length - 90);
}

function pushCasing(x, y) {
  casings.push({ x, y, vx: -16 - Math.random() * 14, vy: -38 - Math.random() * 16, rot: Math.random() * 6, life: 0.55, max: 0.55 });
  if (casings.length > 24) casings.shift();
}

function shooterOf(evt, squadLayout) {
  let hit = squadLayout.find(s => s.member && s.member.id === evt.memberId);
  if (!hit && evt.cls) hit = squadLayout.find(s => s.cls === evt.cls);
  if (!hit) hit = squadLayout[squadLayout.length - 1];
  return hit || { x: W * 0.3, y: groundY };
}

const LOOT_LABEL = { scrap: '废料', food: '食物', water: '净水', power: '电力', parts: '零件', data: '数据', chips: '芯片' };
function qualityColor(q) {
  return q >= 4 ? '#f6c84a' : q >= 3 ? '#b18cff' : '#5ec8ff';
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
      bossBanner = { text: `⚠ BOSS · ${evt.name || '变异暴君'}`, until: now + 2500 };
      pushFloater('BOSS 登场!', W * 0.58, groundY - 44, '#ff6b4a', 1.3, 14);
    } else if (evt.type === 'attack') {
      // 枪声 / 暴击闷响（80ms 节流；静音或未解锁 audio 时 sfx 自动静默）
      if (now - lastShotSfxAt > 80) {
        lastShotSfxAt = now;
        sfx(evt.crit ? 'crit' : 'shot');
      }
      const shooter = shooterOf(evt, squadLayout);
      const ti = evt.target;
      const tgt = enemyLayout[ti] || enemyLayout.find(e => e.enemy && e.enemy.hp > 0);
      const scls = shooter.cls || '';
      if (shooter.member) shootFx[shooter.member.id] = now + 130;
      const wq = weaponQualityOf(shooter.member);
      const ws = weaponStyleOf(wq);
      const sx = shooter.x + (scls === 'tank' ? 12 : 14), sy = shooter.y - 19;
      const tx = tgt ? tgt.x - 6 * (tgt.scale || 1) : W * 0.7;
      const ty = tgt ? tgt.y - 15 * (tgt.scale || 1) : groundY - 16;
      if (scls === 'tank') {
        // 铁壁：前冲 + 弧形劈砍拖尾（随武器稀有度变色）
        slashes.push({ x: shooter.x + 14, y: shooter.y - 16, life: 0.2, max: 0.2, q: wq });
        if (slashes.length > 6) slashes.shift();
      } else {
        muzzles.push({ x: sx, y: sy, life: 0.09, max: 0.09, crit: !!evt.crit, q: wq });
        if (muzzles.length > 12) muzzles.shift();
        pushTracer(sx, sy, tx, ty, evt.crit ? '#fff2c9' : ws.tracer, evt.crit ? 0.18 : 0.12, evt.crit ? ws.width + 0.5 : ws.width, wq);
        if (scls === 'ranger') pushCasing(shooter.x + 6, shooter.y - 19);
      }
      if (tgt) {
        const f = enemyFx[ti] || (enemyFx[ti] = {});
        f.hitUntil = now + 120;
        f.kb = Math.min(1.8, (f.kb || 0) + (evt.crit ? 1.2 : 0.75));
        pushSparks(tx, ty, evt.crit ? 6 : 4, ['#8f2f2f', '#6f8450', '#a52c2c'], 44);
      }
      if (evt.crit) {
        pushFloater(`暴击 -${Math.round(evt.dmg || 0)}`, tx, ty - 9, '#ffd45e', 0.95, 13);
      } else if (evt.dmg >= 1) {
        pushFloater(`-${Math.round(evt.dmg)}`, tx + (evt.seq % 3 - 1) * 5, ty - 5, '#f4efe0', 0.7, 11);
      }
    } else if (evt.type === 'playerTap') {
      debug.tapFx++;
      debug.lastTapDmg = evt.dmg || 0;
      const ti = evt.target;
      const tgt = enemyLayout[ti] || enemyLayout.find(e => e.enemy && e.enemy.hp > 0);
      const shooter = squadLayout[0] || { x: W * 0.3, y: groundY };
      const sx = shooter.x + 12, sy = shooter.y - 19;
      const tx = tgt ? tgt.x - 6 * (tgt.scale || 1) : W * 0.72;
      const ty = tgt ? tgt.y - 16 * (tgt.scale || 1) : groundY - 18;
      // 落点：高辨识度红橙准星十字闪光 + 弹道线 + 大号暴击数字
      const cx = lastTapPoint ? clamp(lastTapPoint.x, W * 0.46, W - 8) : tx;
      const cy = lastTapPoint ? clamp(lastTapPoint.y, 14, H - 8) : ty;
      crosshairs.push({ x: cx, y: cy, life: 0.34, max: 0.34 });
      if (crosshairs.length > 6) crosshairs.shift();
      muzzles.push({ x: sx, y: sy, life: 0.13, max: 0.13, crit: true, q: weaponQualityOf(shooter.member) });
      pushTracer(sx, sy, cx, cy, '#ffe07a', 0.2, 1.9, weaponQualityOf(shooter.member));
      if (tgt) {
        const f = enemyFx[ti] || (enemyFx[ti] = {});
        f.hitUntil = now + 120;
        f.kb = Math.min(2.2, (f.kb || 0) + 1.3);
        pushSparks(tx, ty, 9, ['#8f2f2f', '#a52c2c', '#ff8a5c'], 60);
      }
      pushFloater(`补刀 -${evt.dmg}`, tx, ty - 13, '#ffe07a', 1.0, 14);
      if (evt.killed) pushFloater('击杀!', tx, ty - 30, '#ff8a5c', 1.0, 12);
    } else if (evt.type === 'heal') {
      const target = squadLayout.find(s => s.member && s.member.id === evt.targetId) || squadLayout[0];
      if (target) {
        heals.push({ x: target.x, y: target.y - 22, life: 0.7, max: 0.7 });
        pushFloater(`+HP ${Math.round(evt.amount || 0)}`, target.x + 2, target.y - 38, '#8ff0a4', 0.85, 11);
      }
    } else if (evt.type === 'kill') {
      killPulseUntil = now + 220;
      const tgt = enemyLayout[0];
      const kx = tgt ? tgt.x : W * 0.74;
      smokePuffs.push({ x: kx, y: groundY - 12, age: 0, max: 0.7 });
      pushFloater(evt.boss ? 'BOSS 击杀!' : '击杀!', kx, groundY - 48, evt.boss ? '#ffd45e' : '#8fe07a', 1.05, evt.boss ? 14 : 12);
    } else if (evt.type === 'loot') {
      const parts = [];
      const res = evt.res || {};
      for (const k of ['scrap', 'food', 'water', 'parts', 'data', 'chips', 'power']) {
        if (res[k] > 0.5) parts.push(LOOT_LABEL[k] || k);
      }
      if (parts.length && (evt.seq || 0) % 2 === 0) {
        pushFloater(`+${parts.slice(0, 3).join(' ')}`, W * 0.24, groundY - 42, '#b9e08a', 0.95, 11);
      }
    } else if (evt.type === 'rareDrop') {
      const q = evt.quality | 0;
      dropFx.push({ x: W * (0.62 + ((evt.seq || 0) % 3) * 0.07), y: groundY - 8, q, life: 2.2, max: 2.2, name: evt.name || '' });
      if (dropFx.length > 6) dropFx.shift();
      pushFloater(q >= 4 ? '★ 金色装备!' : q >= 3 ? '★ 紫色装备!' : '★ 蓝色装备!', W * 0.7, groundY - 46, qualityColor(q), 1.3, 12);
    } else if (evt.type === 'zoneTransition') {
      const isBoss = !!evt.isBoss;
      const tierTxt = evt.tier ? `T${evt.tier} ` : '';
      const text = isBoss
        ? `▶ 进入 ${tierTxt}${evt.zoneName || ''} · 第 ${evt.floor || 10} 层 · 尸王 BOSS`
        : `▶ 进入 ${tierTxt}${evt.zoneName || ''} · 第 ${evt.floor || 1} 层`;
      transitionFx = { active: true, start: now, duration: 450, bannerUntil: now + 1600, text, isBoss };
      lastTransitionAt = now;
      enemyFx = [];
      smokePuffs = [];
      lastEngageKey = '';
      debug.lastTransition = {
        zoneId: evt.zoneId || '', zoneName: evt.zoneName || '', floor: evt.floor || 1,
        isBoss, text, at: Date.now(),
      };
    } else if (evt.type === 'buildingUpgrade') {
      debug.lastBuildingFx = {
        id: evt.id || '', name: evt.name || '', level: evt.level || 0, count: evt.count || 1, at: Date.now(),
      };
      const sx = W * 0.16, sy = groundY - 24;
      buildingGlowUntil = now + 1400;
      buildingGlowAt = { x: W * 0.17, y: groundY - 22 };
      pushSparks(sx, sy, 20, ['#ffd45e', '#ff9c3d', '#fff2c9', '#ffb648'], 64);
      pushSparks(W * 0.1, groundY - 14, 8, ['#ffd45e', '#ffe7a8'], 48);
      pushFloater(`▲ ${evt.name || '建筑'} Lv.${evt.level || 1}`, sx, groundY - 48, '#ffd45e', 1.4, 13);
    } else if (evt.type === 'wipe') {
      pushFloater('全员倒地 · 撤回休整', W * 0.23, groundY - 44, '#ff8a6a', 1.4, 12);
      smokePuffs.push({ x: W * 0.35, y: groundY - 10, age: 0, max: 0.8 });
    } else if (evt.type === 'sortie') {
      pushFloater('小队再出击!', W * 0.24, groundY - 42, '#8fe07a', 1.2, 12);
    } else if (evt.type === 'airdropSpawn') {
      crateVisualY = -30;
      pushFloater('空投补给箱!', W * 0.67, H * 0.22, '#ffe07a', 1.3, 12);
    } else if (evt.type === 'airdropClaimed') {
      debug.claims++;
      // 箱盖弹开 + 金光粒子 + 飘出 +废料/+芯片
      crateBurst = { x: W * 0.67, y: crateVisualY > -20 ? crateVisualY : H * 0.48, until: now + 950 };
      const g = evt.gains || {};
      const parts = [];
      for (const k of ['scrap', 'food', 'water', 'chips']) if (g[k] > 0) parts.push(`${LOOT_LABEL[k] || k}+${g[k]}`);
      if (parts.length) pushFloater(parts.slice(0, 3).join(' '), W * 0.67, H * 0.34, '#ffe07a', 1.6, 12);
    } else if (evt.type === 'hordeStart') {
      debug.hordeStarts++;
      hordeVisual.endBanner = null;
      hordeVisual.startAt = now;
      pushFloater('🩸 血月升起！', W * 0.5, groundY - 38, '#ff8a7a', 1.5, 14);
      pushSparks(W * 0.86, 24, 10, ['#ff6a5a', '#ffb08a'], 34);
    } else if (evt.type === 'hordeSpawn') {
      const gy = groundY + (((evt.lane | 0) - 1) * 5);
      smokePuffs.push({ x: clamp((evt.x || 1) * W, 20, W - 8), y: gy - 8, age: 0, max: 0.45 });
    } else if (evt.type === 'hordeKill') {
      const kx = clamp((evt.x || 0.7) * W, 18, W - 8);
      pushSparks(kx, groundY - 13, evt.byFlame ? 8 : 5,
        evt.byFlame ? ['#ffb648', '#ff7a3c', '#fff2c9'] : ['#a52c2c', '#6f8450', '#d8b8a0'], 52);
    } else if (evt.type === 'molotov') {
      debug.molotovShots++;
      molotovFx = { start: now, duration: (evt.duration || 4) * 1000, x: evt.x || 0.62 };
      pushFloater('🔥 燃烧瓶!', W * 0.3, groundY - 46, '#ffb648', 1.05, 12);
    } else if (evt.type === 'flare') {
      debug.flareShots++;
      flareFx = { start: now, duration: (evt.duration || 6) * 1000 };
      pushFloater('✨ 照明弹升空!', W * 0.64, groundY - 50, '#fff2c9', 1.15, 12);
    } else if (evt.type === 'hordeEnd') {
      debug.hordeEnds++;
      const victory = evt.result === 'victory';
      hordeVisual.endBanner = {
        text: victory ? `🩸 守城胜利！击杀 ${evt.kills || 0}` : '🌒 防线失守 · 安全撤回',
        sub: victory && evt.reward && evt.reward.item ? `★ ${evt.reward.item.name} + 废料 +${evt.reward.scrap} + 芯片 +${evt.reward.chips}` : '',
        result: evt.result || 'defeat', until: now + 3000,
      };
      if (victory) pushFloater('★ 守城奖励!', W * 0.5, groundY - 52, '#ffd45e', 1.5, 14);
    } else if (evt.type === 'ultimate') {
      debug.ultCount++;
      debug.ultByCls[evt.cls] = (debug.ultByCls[evt.cls] || 0) + 1;
      debug.ultLast = { cls: evt.cls, name: evt.name || '', memberId: evt.memberId, at: Date.now() };
      const shooter = squadLayout.find(s => s.member && s.member.id === evt.memberId)
        || squadLayout.find(s => s.cls === evt.cls) || squadLayout[0] || { x: W * 0.28, y: groundY };
      const sx = shooter.x;
      const sy = shooter.y;
      // 同职业只保留最新一条大招名演出，避免连续释放时招式名重叠
      ultFx = ultFx.filter(x => x.cls !== evt.cls);
      ultFx.push({ cls: evt.cls, name: evt.name || '', start: now, duration: 1550, x: sx, y: sy });
      if (ultFx.length > 6) ultFx.shift();
      if (evt.cls === 'tank') {
        // 护卫 · 震地重盾：盾击地面橙金冲击波横扫前排并击退
        shockwaves.push({ start: now, duration: 900, x: sx + 8, y: sy });
        pushSparks(sx + 10, groundY - 2, 18, ['#ffd45e', '#ff9c3d', '#fff2c9'], 78);
        for (const k of Object.keys(enemyFx)) {
          const f = enemyFx[k];
          if (f) f.kb = Math.min(3.2, (f.kb || 0) + 2.4);
        }
      } else if (evt.cls === 'ranger') {
        // 游侠 · 穿甲连狙：贯穿整条公路的亮青/金激光弹道
        laserBeams.push({ start: now, duration: 760, x1: sx + 14, y1: sy - 19, x2: W + 10, y2: sy - 19 });
        muzzles.push({ x: sx + 16, y: sy - 19, life: 0.22, max: 0.22, crit: true, q: 4, ult: true });
        pushSparks(sx + 18, sy - 19, 10, ['#8ff2ff', '#fff2c9', '#ffd45e'], 64);
      } else if (evt.cls === 'medic') {
        // 医官 · 战地强心剂：翠绿治疗光柱 + 脉冲环扫过全队 + 飘 +HP
        healPulses.push({ start: now, duration: 1250, x: sx, y: sy });
        for (const s of squadLayout) {
          if (!s.member) continue;
          heals.push({ x: s.x, y: s.y - 22, life: 0.8, max: 0.8 });
          pushFloater('+HP', s.x + 2, s.y - 38, '#8ff0a4', 1.0, 11);
        }
      } else {
        // 技师 · 集束手雷：抛物线投出 3 枚手雷在尸群中连环爆出橙红烟火
        for (let k = 0; k < 3; k++) {
          grenades.push({
            start: now + k * 170, flight: 520,
            x0: sx + 8, y0: sy - 20,
            x1: W * (0.6 + k * 0.12), y1: groundY - 5 - (k % 2) * 4,
            exploded: false,
          });
        }
      }
    }
  }
  void t; void enemies;
}

// ===== 空投箱几何 =====
function getCrateBox(airdrop, t) {
  const cx = W * 0.67;
  const targetY = H * 0.48;
  const age = airdrop ? airdrop.age : 0;
  const p = clamp(age / 1.1, 0, 1);
  const ease = 1 - (1 - p) * (1 - p);
  const settledY = lerp(-6, targetY, ease);
  // 落地轻弹
  const bounce = p >= 1 ? Math.sin(t * 2.2) * 1.6 : 0;
  const landSquash = p >= 1 && age < 1.5 ? Math.sin((age - 1.1) * 14) * Math.max(0, 1 - (age - 1.1) / 0.4) * 2.4 : 0;
  return { cx, cy: settledY + bounce + landSquash, w: 26, h: 22, landed: p >= 1 };
}

function drawCrateBody(cx, cy, open, blink) {
  const bw = 26, bh = 20;
  const bx = cx - bw / 2, by = cy - bh / 2;
  shadow(cx, cy + bh / 2 + 1, 14, 3, 0.3);
  // 箱体（军绿）
  rr(bx, by, bw, bh, 2.4); paint('#4a5a34', 1.5);
  rr(bx + 1.4, by + 1.4, bw - 2.8, 4.2, 1.2); paint('#5f7244', 0);
  rr(bx + 1.4, by + bh - 5.2, bw - 2.8, 3.8, 1.2); paint('#36421f', 0);
  // 橙色扣带
  rr(bx + 2.6, by + 0.6, 3.2, bh - 1.2, 1.0); paint('#e07b2c', 1.0);
  rr(bx + bw - 5.8, by + 0.6, 3.2, bh - 1.2, 1.0); paint('#e07b2c', 1.0);
  // 中心信标
  rr(cx - 2.6, by + 6.4, 5.2, 5.2, 1.2); paint(`rgba(255,224,122,${blink})`, 1.0);
  // 箱盖
  if (open) {
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(-0.95);
    rr(0, -4.6, bw, 4.6, 1.4); paint('#5f7244', 1.4);
    ctx.restore();
  } else {
    rr(bx - 1.2, by - 3.6, bw + 2.4, 4.8, 1.6); paint('#5f7244', 1.4);
  }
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

  // 柔和琥珀信标光束
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const beam = ctx.createLinearGradient(0, cy - 46, 0, cy + 16);
  beam.addColorStop(0, 'rgba(255,196,96,0)');
  beam.addColorStop(0.55, `rgba(255,196,96,${0.14 + 0.06 * blink})`);
  beam.addColorStop(1, 'rgba(255,196,96,0)');
  ctx.fillStyle = beam;
  ctx.fillRect(cx - 9, cy - 46, 18, 62);
  ctx.restore();
  // 落点光圈
  ctx.save();
  ctx.globalAlpha = 0.34 * blink;
  ctx.strokeStyle = '#ffe07a';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.ellipse(cx, groundY + 2, 24, 6, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();

  // 白色降落伞（左右摇曳）
  const sway = Math.sin(t * 2.6) * (box.landed ? 1.2 : 4.5);
  const chuteOn = !box.landed || (cy < H * 0.49 && airdrop.age < 1.4);
  if (chuteOn) {
    const chx = cx + sway, chy = Math.max(6, cy - 32);
    ctx.save();
    ctx.strokeStyle = 'rgba(238,234,220,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(chx - 16, chy + 6); ctx.lineTo(cx - 8, cy - 10);
    ctx.moveTo(chx + 16, chy + 6); ctx.lineTo(cx + 8, cy - 10);
    ctx.moveTo(chx, chy + 8); ctx.lineTo(cx, cy - 10);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(chx - 19, chy + 6);
    ctx.quadraticCurveTo(chx - 18, chy - 12, chx, chy - 12);
    ctx.quadraticCurveTo(chx + 18, chy - 12, chx + 19, chy + 6);
    ctx.quadraticCurveTo(chx + 10, chy + 2, chx + 6, chy + 7);
    ctx.quadraticCurveTo(chx, chy + 2, chx - 6, chy + 7);
    ctx.quadraticCurveTo(chx - 10, chy + 2, chx - 19, chy + 6);
    ctx.closePath();
    paint('#f1ede0', 1.4);
    poly([chx - 6, chy + 7, chx + 6, chy + 7, chx + 3, chy - 11, chx - 3, chy - 11]);
    paint('#d6d0bd', 0);
    ctx.restore();
  }

  drawCrateBody(cx, cy, false, blink);

  // 极简紧凑「空投」呼吸胶囊
  if (box.landed) {
    const ay = cy - 22 + Math.sin(now / 180) * 1.6;
    ctx.save();
    ctx.globalAlpha = 0.72 + 0.28 * Math.sin(now / 240);
    rr(cx - 17, ay - 6.5, 34, 13, 6.5);
    ctx.fillStyle = 'rgba(20,16,10,0.78)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,214,120,0.85)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#ffe07a';
    ctx.font = FONT(10.5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('空投', cx, ay + 0.5);
    ctx.restore();
  }
  if (urgent) {
    ctx.fillStyle = '#ff8a6a';
    ctx.font = FONT(10.5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.max(0, airdrop.remaining).toFixed(0)}s`, cx, cy + 18);
  }
}

// ===== Layer 3：特效 =====
function starFlash(x, y, r, color, a) {
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let k = 0; k < 8; k++) {
    const ang = (k / 8) * Math.PI * 2;
    const rad = k % 2 === 0 ? r : r * 0.34;
    const sx = x + Math.cos(ang) * rad * 1.6, sy = y + Math.sin(ang) * rad;
    if (k === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawEffects(dt, now) {
  // 铁壁冷白弧形劈砍拖尾
  for (let i = slashes.length - 1; i >= 0; i--) {
    const s = slashes[i];
    s.life -= dt;
    if (s.life <= 0) { slashes.splice(i, 1); continue; }
    const a = clamp(s.life / s.max, 0, 1);
    const sweep = -0.85 + (1 - a) * 0.5;
    const sp = weaponStyleOf(s.q || 0);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.globalAlpha = a * 0.45;
    ctx.strokeStyle = sp.tracer;
    ctx.lineWidth = 6.5;
    ctx.beginPath(); ctx.arc(s.x - 8, s.y + 3, 21, -0.9, sweep); ctx.stroke();
    ctx.globalAlpha = a;
    ctx.strokeStyle = sp.muzzleB;
    ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.arc(s.x - 8, s.y + 3, 21, -0.9, sweep); ctx.stroke();
    if ((s.q || 0) >= 3) {
      ctx.globalAlpha = a * 0.8;
      ctx.strokeStyle = sp.accent;
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(s.x - 8, s.y + 3, 24 + (1 - a) * 4, -0.9, sweep); ctx.stroke();
    }
    ctx.restore();
  }
  // 弹道（随武器稀有度进化：暖黄 / 冰蓝锐利 / 紫电裂弧 / 金红爆裂尾迹）
  for (let i = tracers.length - 1; i >= 0; i--) {
    const tr = tracers[i];
    tr.life -= dt;
    if (tr.life <= 0) { tracers.splice(i, 1); continue; }
    const a = clamp(tr.life / tr.max, 0, 1);
    const q = tr.q || 0;
    const wp = weaponStyleOf(q);
    ctx.save();
    ctx.globalAlpha = a * 0.9;
    const g = ctx.createLinearGradient(tr.x1, tr.y1, tr.x2, tr.y2);
    g.addColorStop(0, q >= 2 ? 'rgba(180,230,255,0.04)' : 'rgba(255,220,150,0.05)');
    g.addColorStop(1, tr.color);
    ctx.strokeStyle = g;
    ctx.lineWidth = tr.width || 1.6;
    ctx.lineCap = 'round';
    if (q >= 3) {
      // 高级弹道外发光
      ctx.save();
      ctx.globalAlpha = a * 0.35;
      ctx.strokeStyle = wp.glow;
      ctx.lineWidth = (tr.width || 1.6) + 3.2;
      ctx.beginPath(); ctx.moveTo(tr.x1, tr.y1); ctx.lineTo(tr.x2, tr.y2); ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath(); ctx.moveTo(tr.x1, tr.y1); ctx.lineTo(tr.x2, tr.y2); ctx.stroke();
    if (q === 3) {
      // 紫电裂弧
      ctx.strokeStyle = '#f2dcff';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      const steps = 5;
      const dx = (tr.x2 - tr.x1) / steps, dy = (tr.y2 - tr.y1) / steps;
      ctx.moveTo(tr.x1, tr.y1);
      for (let k = 1; k < steps; k++) {
        const jitter = (k % 2 ? 1 : -1) * (2.4 + (k % 3));
        ctx.lineTo(tr.x1 + dx * k + jitter * 0.4, tr.y1 + dy * k + jitter);
      }
      ctx.lineTo(tr.x2, tr.y2);
      ctx.stroke();
    } else if (q === 4) {
      // 金红爆裂尾迹
      ctx.fillStyle = '#ffd45e';
      for (let k = 1; k <= 4; k++) {
        const f = k / 5;
        ctx.globalAlpha = a * (0.75 - k * 0.12);
        ctx.beginPath();
        ctx.arc(lerp(tr.x2, tr.x1, f), lerp(tr.y2, tr.y1, f) + Math.sin(k * 2.4) * 1.4, 2.1 - k * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = a;
      ctx.strokeStyle = 'rgba(255,106,60,0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(tr.x2, tr.y2, 5.5 + (1 - a) * 4, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = q >= 2 ? wp.muzzleB : '#fff2c9';
    ctx.beginPath(); ctx.arc(tr.x2, tr.y2, q >= 4 ? 2.3 : 1.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // 枪口火光：随武器稀有度变色（普通暖黄 / 蓝冰 / 紫电 / 金红）
  for (let i = muzzles.length - 1; i >= 0; i--) {
    const m = muzzles[i];
    m.life -= dt;
    if (m.life <= 0) { muzzles.splice(i, 1); continue; }
    const a = clamp(m.life / m.max, 0, 1);
    const r = m.crit ? 6.5 : 5;
    if (m.support) {
      starFlash(m.x, m.y, r * 1.7, '#4f9cff', a * 0.9);
      starFlash(m.x + 1.2, m.y, r, '#ffe07a', a);
    } else {
      const mp = weaponStyleOf(m.q || 0);
      const scale = m.ult ? 2.2 : (m.q || 0) >= 3 ? 1.3 : 1;
      starFlash(m.x, m.y, r * 1.5 * scale, mp.muzzleA, a * 0.85);
      starFlash(m.x + 1.2, m.y, r * scale, mp.muzzleB, a);
      if ((m.q || 0) >= 4) {
        starFlash(m.x - 1, m.y, r * 2.5, '#ff6a3c', a * 0.55);
      }
    }
  }
  // 飞出金色微弹壳
  for (let i = casings.length - 1; i >= 0; i--) {
    const c = casings[i];
    c.life -= dt;
    if (c.life <= 0) { casings.splice(i, 1); continue; }
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.vy += 150 * dt;
    const a = clamp(c.life / c.max, 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot + c.life * 14);
    ctx.fillStyle = '#e9b949';
    ctx.fillRect(-1.6, -0.8, 3.2, 1.6);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.6;
    ctx.strokeRect(-1.6, -0.8, 3.2, 1.6);
    ctx.restore();
  }
  // 暗红 / 灰绿微溅粒子
  for (let i = sparks.length - 1; i >= 0; i--) {
    const p = sparks[i];
    p.life -= dt;
    if (p.life <= 0) { sparks.splice(i, 1); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 130 * dt;
    ctx.save();
    ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // 治疗：柔翠脉冲光环 + 十字
  for (let i = heals.length - 1; i >= 0; i--) {
    const h = heals[i];
    h.life -= dt;
    if (h.life <= 0) { heals.splice(i, 1); continue; }
    const p = 1 - h.life / h.max;
    const a = clamp(h.life / h.max, 0, 1) * (reducedMotion ? 0.9 : 1);
    const yy = h.y - p * 14;
    ctx.save();
    ctx.globalAlpha = a * 0.8;
    ctx.strokeStyle = '#7fe89a';
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.ellipse(h.x, h.y + 12, 9 + p * 13, 13 + p * 15, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = a;
    ctx.fillStyle = '#8ff0a4';
    ctx.fillRect(h.x - 1.2, yy - 5, 2.4, 10);
    ctx.fillRect(h.x - 5, yy - 1.2, 10, 2.4);
    ctx.restore();
  }
  // 补刀落点：红橙准星十字闪光
  for (let i = crosshairs.length - 1; i >= 0; i--) {
    const c = crosshairs[i];
    c.life -= dt;
    if (c.life <= 0) { crosshairs.splice(i, 1); continue; }
    const p = 1 - c.life / c.max;
    const r = 6.5 + p * 6;
    ctx.save();
    ctx.globalAlpha = 1 - p * 0.75;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ff5a2e';
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#ffd27a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(c.x - r - 6, c.y); ctx.lineTo(c.x - r + 3, c.y);
    ctx.moveTo(c.x + r - 3, c.y); ctx.lineTo(c.x + r + 6, c.y);
    ctx.moveTo(c.x, c.y - r - 6); ctx.lineTo(c.x, c.y - r + 3);
    ctx.moveTo(c.x, c.y + r - 3); ctx.lineTo(c.x, c.y + r + 6);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(c.x, c.y, 1.7, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // 稀有掉落发光箱
  for (let i = dropFx.length - 1; i >= 0; i--) {
    const d = dropFx[i];
    d.life -= dt;
    if (d.life <= 0) { dropFx.splice(i, 1); continue; }
    const col = qualityColor(d.q);
    const pulse = 0.55 + 0.45 * Math.sin(now / 160 + i);
    const a = clamp(d.life / d.max, 0, 1);
    ctx.save();
    ctx.globalAlpha = a * (0.3 + pulse * 0.3);
    const g = ctx.createRadialGradient(d.x, d.y - 5, 1, d.x, d.y - 5, 18);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(d.x - 20, d.y - 25, 40, 40);
    ctx.globalAlpha = a;
    rr(d.x - 6.5, d.y - 9.5, 13, 10, 1.6); paint('#3a3328', 1.3);
    rr(d.x - 6.5, d.y - 9.5, 13, 2.4, 1.0); paint(col, 0);
    ctx.fillStyle = col;
    ctx.fillRect(d.x - 1, d.y - 6.4, 2, 4.4);
    ctx.restore();
  }
  // 领取瞬间：箱盖弹开 + 金光粒子迸发
  if (crateBurst.until > now) {
    const p = clamp(1 - (crateBurst.until - now) / 950, 0, 1);
    const a = clamp(1 - p, 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    drawCrateBody(crateBurst.x, crateBurst.y, true, 1);
    ctx.restore();
    for (let k = 0; k < 14; k++) {
      const ang = -Math.PI * (0.08 + (k / 14) * 0.84);
      const d = 9 + p * 36 * (0.55 + (k % 3) * 0.22);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = k % 2 ? '#ffd45e' : '#fff2c9';
      ctx.beginPath();
      ctx.arc(crateBurst.x + Math.cos(ang) * d, crateBurst.y - 6 + Math.sin(ang) * d + p * p * 16, 1.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  // 飘字（粗描边高对比）
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i];
    f.life -= dt;
    if (f.life <= 0) { floaters.splice(i, 1); continue; }
    const p = 1 - f.life / f.max;
    const a = clamp(f.life / f.max * 1.7, 0, 1);
    const yy = f.y - p * 18;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = FONT(f.size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8,7,9,0.92)';
    ctx.strokeText(f.text, f.x, yy);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, yy);
    ctx.restore();
  }
  // 受击击退衰减
  for (const k of Object.keys(enemyFx)) {
    const f = enemyFx[k];
    if (f.kb) f.kb = Math.max(0, f.kb - dt * 6);
  }
  // BOSS 登场：2.5s 电影级斜切暗红警示条（贴顶不挡视野）
  if (bossBanner.until > now && bossBanner.text) {
    const left = bossBanner.until - now;
    const p = 1 - left / 2500;
    const alpha = clamp(left / 420, 0, 1) * clamp(p / 0.1, 0, 1);
    // 单条高位斜切横幅（普通推进横幅在 BOSS 期间隐藏），与尸王头部短名保持充足净空
    const bw = Math.min(W - 20, 248), bh = 18, by = 27;
    ctx.save();
    ctx.globalAlpha = alpha * 0.94;
    ctx.translate(W / 2, by + bh / 2);
    ctx.rotate(-0.03);
    poly([-bw / 2, -bh / 2, bw / 2 - 12, -bh / 2, bw / 2, bh / 2, -bw / 2 + 12, bh / 2]);
    ctx.fillStyle = 'rgba(44,8,8,0.88)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,96,72,0.92)'; ctx.lineWidth = 1.1; ctx.stroke();
    ctx.fillStyle = 'rgba(255,120,84,0.9)';
    for (let k = 0; k < 17; k++) {
      const sx = -bw / 2 + 14 + k * 14;
      poly([sx, -bh / 2 + 0.8, sx + 6, -bh / 2 + 0.8, sx + 4, -bh / 2 + 3.2, sx - 2, -bh / 2 + 3.2]);
      ctx.fill();
      poly([sx, bh / 2 - 3.2, sx + 6, bh / 2 - 3.2, sx + 4, bh / 2 - 0.8, sx - 2, bh / 2 - 0.8]);
      ctx.fill();
    }
    ctx.fillStyle = '#ffd9c9';
    ctx.font = FONT(11);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(bossBanner.text, 0, 0.5);
    ctx.restore();
  }
  void killPulseUntil; void bossPulse;
}

// ===== v4.2 血月尸潮 / 支援技能 / 职业大招演出 =====
function drawHordeSky(hv, atmo, t, now) {
  if (!hv || !hv.active) { debug.hordeMoonDrawn = false; return; }
  const pulse = 0.78 + 0.22 * Math.sin(now / 420);
  ctx.save();
  // 通透暗红血月滤镜（保留底图细节，不糊黑）
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, `rgba(96, 8, 14, ${0.44 * pulse})`);
  sky.addColorStop(0.55, `rgba(132, 20, 18, ${0.28 * pulse})`);
  sky.addColorStop(1, `rgba(56, 8, 8, ${0.38})`);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  // 右上血红圆月 + 环形山
  const mx = W - 42, my = 36, mr = 19;
  ctx.globalCompositeOperation = 'lighter';
  const mg = ctx.createRadialGradient(mx, my, mr * 0.3, mx, my, mr * 3.3);
  mg.addColorStop(0, `rgba(255, 76, 56, ${0.52 * pulse})`);
  mg.addColorStop(0.45, `rgba(205, 30, 28, ${0.26 * pulse})`);
  mg.addColorStop(1, 'rgba(120, 0, 0, 0)');
  ctx.fillStyle = mg;
  ctx.fillRect(mx - mr * 3.5, 0, mr * 7, mr * 7);
  ctx.globalCompositeOperation = 'source-over';
  disc(mx, my, mr, '#c81e1a', 1.6);
  disc(mx - 3, my - 2, mr * 0.8, '#e83a2a', 0);
  ctx.fillStyle = 'rgba(120, 16, 16, 0.55)';
  for (const [dx, dy, r] of [[-6, -4, 4.2], [5, 2, 3.2], [-1, 7, 2.6], [7, -7, 2.1]]) {
    ctx.beginPath(); ctx.arc(mx + dx, my + dy, r, 0, Math.PI * 2); ctx.fill();
  }
  rimLight(mx, my, mr - 1.4, -2.7, -0.9, '#ff9a7a', 1.3);
  // 防空红灯脉动
  const bp = (now % 920) / 920;
  for (const [bx, by] of [[W * 0.08, 16], [W * 0.24, 11], [W * 0.91, 22], [W * 0.5, 7]]) {
    const a = clamp(1 - bp, 0, 1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    softGlow(bx, by, 13 + bp * 15, 'rgba(255,60,48,ALPHA)', 0.5 * a);
    ctx.restore();
    ctx.fillStyle = `rgba(255,92,72,${0.5 + 0.5 * a})`;
    ctx.beginPath(); ctx.arc(bx, by, 1.8, 0, Math.PI * 2); ctx.fill();
  }
  // 细雨
  ctx.strokeStyle = 'rgba(232,152,142,0.26)';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  const n = reducedMotion ? 10 : 42;
  for (let i = 0; i < n; i++) {
    const sp = 0.8 + (i % 5) * 0.14;
    const rx = ((i * 0.137 + t * 0.05) % 1.08) * W;
    const ry = ((i * 0.271 + t * 0.72 * sp) % 1) * (H + 14) - 12;
    const len = 8 + (i % 4) * 2.6;
    ctx.moveTo(rx, ry);
    ctx.lineTo(rx - len * 0.4, ry + len);
  }
  ctx.stroke();
  ctx.restore();
  debug.hordeMoonDrawn = true;
  void atmo;
}

function drawHordeZombies(hv, t, now) {
  if (!hv || !hv.active) { debug.hordeZombiesDrawn = 0; return; }
  let drawn = 0;
  const list = hv.zombies || [];
  for (const z of list) {
    const x = clamp(z.x * W, 12, W - 4);
    const y = groundY + (((z.lane | 0) - 1) * 5) + 2;
    const lurch = Math.sin(t * 6.4 + z.id * 1.3) * 1.2;
    const hit = z.hit;
    shadow(x, y, 7, 2, 0.32);
    const body = z.kind === 'armored' ? '#6a5642' : z.kind === 'runner' ? '#7a403a' : '#4e6040';
    limb([x - 2, y - 10, x - 2.6 + lurch, y - 2], 3.2, '#241d1a', 1.1);
    limb([x + 2, y - 10, x + 2.6 - lurch, y - 2], 3.2, '#2c2320', 1.1);
    poly([x - 4.8, y - 20, x + 4.4, y - 21, x + 4.0, y - 9, x - 4.4, y - 9]);
    paint(hit ? '#ffc2b2' : body, 1.3);
    if (z.kind === 'armored') {
      rr(x - 4.4, y - 19.4, 7.6, 6.2, 1.2); paint('#6d7480', 0.9);
    }
    disc(x + 3.0 + lurch * 0.5, y - 24.2, 3.8, hit ? '#ffe0d4' : '#8aa05c', 1.2);
    ctx.fillStyle = '#ff4a3a';
    ctx.fillRect(x + 4.0 + lurch * 0.5, y - 25.2, 1.5, 1.2);
    limb([x + 2, y - 18, x + 8.6 + lurch, y - 16], 2.2, hit ? '#ffc2b2' : body, 1.0);
    const pct = z.maxHp > 0 ? clamp(z.hp / z.maxHp, 0, 1) : 0;
    if (pct < 0.999) {
      rr(x - 7, y - 33, 14, 3, 1); paint('rgba(8,8,8,0.72)', 0);
      px(x - 6, y - 32, 12 * pct, 1.8, '#ff6a5a');
    }
    drawn++;
  }
  debug.hordeZombiesDrawn = drawn;
  void now;
}

function drawHordeStatus(hv, now) {
  if (!hv || !hv.active) return;
  const text = `🩸 血月守城 ${Math.ceil(hv.timeLeft)}s · 击杀 ${hv.kills} · 防线 ${Math.round(hv.defensePct)}%`;
  ctx.save();
  ctx.font = FONT(10.5);
  const tw = ctx.measureText(text).width;
  const bw = Math.min(W - 16, Math.max(190, tw + 20));
  const bh = 22, bx = (W - bw) / 2, by = 28;
  rr(bx, by, bw, bh, 7);
  ctx.fillStyle = 'rgba(46,8,10,0.88)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,96,74,0.92)'; ctx.lineWidth = 1.1; ctx.stroke();
  ctx.fillStyle = '#ffdcd0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, W / 2, by + 9.5);
  // 防线耐久细条（3px）
  const barW = bw - 16, bx0 = bx + 8, by0 = by + bh - 5.5;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(bx0, by0, barW, 2.6);
  const pct = clamp(hv.defensePct / 100, 0, 1);
  ctx.fillStyle = pct > 0.55 ? '#ffd45e' : pct > 0.28 ? '#ff9c3d' : '#ff5a4a';
  ctx.fillRect(bx0, by0, barW * pct, 2.6);
  // 左上角迷你守城时间脉冲（强化临场感）
  const pulse = 0.55 + 0.45 * Math.sin(now / 160);
  ctx.globalAlpha = pulse;
  ctx.fillStyle = '#ff6a5a';
  ctx.beginPath(); ctx.arc(bx + 7, by + 9.5, 1.8, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawV42Effects(dt, now, hv, t) {
  // ── 燃烧瓶火焰带 + 抛物线 ──
  const flameActive = (hv && hv.molotovLeft > 0) || (now < molotovFx.start + molotovFx.duration);
  if (flameActive) {
    const x0 = MOLOTOV_X0 * W, x1 = MOLOTOV_X1 * W;
    const yBase = groundY + 5;
    const h = Math.max(14, H * 0.12);
    ctx.save();
    const grad = ctx.createLinearGradient(0, yBase - h, 0, yBase + 9);
    grad.addColorStop(0, 'rgba(255,120,40,0)');
    grad.addColorStop(0.58, 'rgba(255,110,30,0.34)');
    grad.addColorStop(1, 'rgba(255,200,90,0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(x0, yBase - h, x1 - x0, h + 9);
    const n = reducedMotion ? 8 : 18;
    for (let i = 0; i < n; i++) {
      const fx = x0 + ((i + 0.5) / n) * (x1 - x0) + Math.sin(t * 5 + i * 1.7) * 4;
      const fh = (11 + (i % 4) * 4.5) * (0.55 + 0.45 * Math.sin(t * 9 + i));
      const fw = 5 + (i % 3);
      ctx.fillStyle = i % 3 === 0 ? 'rgba(255,242,176,0.9)' : i % 3 === 1 ? 'rgba(255,170,60,0.86)' : 'rgba(255,96,30,0.82)';
      ctx.beginPath();
      ctx.moveTo(fx - fw, yBase + 2);
      ctx.quadraticCurveTo(fx - fw * 0.6, yBase - fh * 0.5, fx + Math.sin(t * 8 + i) * 2.5, yBase - fh);
      ctx.quadraticCurveTo(fx + fw * 0.6, yBase - fh * 0.5, fx + fw, yBase + 2);
      ctx.closePath();
      ctx.fill();
    }
    for (let i = 0; i < 10; i++) {
      const p = (t * 0.9 + i * 0.31) % 1;
      ctx.globalAlpha = (1 - p) * 0.9;
      ctx.fillStyle = '#ffd45e';
      ctx.beginPath();
      ctx.arc(x0 + ((i * 0.37) % 1) * (x1 - x0), yBase - p * 28, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // 抛掷弧线（0.42s）
    const p = clamp((now - molotovFx.start) / 420, 0, 1);
    if (p < 1) {
      const sx = W * 0.28, sy = groundY - 22, tx = molotovFx.x * W, ty = groundY + 2;
      const gx = lerp(sx, tx, p), gy = lerp(sy, ty, p) - Math.sin(p * Math.PI) * 34;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      softGlow(gx, gy, 10, 'rgba(255,150,60,ALPHA)', 0.6);
      ctx.restore();
      disc(gx, gy, 3.2, '#ffcf5a', 1.1);
      ctx.fillStyle = '#fff2c9';
      ctx.fillRect(gx + Math.cos(p * 3) * 3, gy - 3 - p * 2, 1.4, 2.4);
    }
  }
  const flameOn = !!(flameActive && hv && hv.molotovLeft > 0);
  debug.hordeFlameActive = flameActive;

  // ── 照明弹：升空拖尾 + 强光照亮整条柏油路 ──
  const flareWindow = now < flareFx.start + flareFx.duration + 380;
  const flareVisible = (hv && hv.flareLeft > 0) || flareWindow;
  if (flareVisible) {
    const p = clamp((now - flareFx.start) / 820, 0, 1);
    const fx = W * 0.62;
    const fy = lerp(groundY - 6, 26, p);
    const remain = hv && hv.flareLeft > 0 ? 1 : clamp(1 - (now - (flareFx.start + flareFx.duration)) / 380, 0, 1);
    const pulse = 0.78 + 0.22 * Math.sin(now / 110);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    softGlow(fx, Math.max(24, fy), W * 0.72, 'rgba(255,244,214,ALPHA)', 0.30 * pulse * remain);
    const rg = ctx.createLinearGradient(0, groundY - 14, 0, H);
    rg.addColorStop(0, `rgba(255,240,190,${0.17 * remain})`);
    rg.addColorStop(1, `rgba(255,220,150,${0.05 * remain})`);
    ctx.fillStyle = rg;
    ctx.fillRect(0, groundY - 14, W, H - groundY + 14);
    ctx.restore();
    if (p < 1) {
      for (let k = 0; k < 8; k++) {
        const q = clamp(p - k * 0.06, 0, 1);
        const yy = lerp(groundY - 6, 26, q);
        ctx.fillStyle = `rgba(255,240,200,${0.7 * (1 - k / 8)})`;
        ctx.beginPath();
        ctx.arc(fx + Math.sin(q * 18) * 2, yy, 2.4 - k * 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    disc(fx, Math.max(20, fy), 4.2, '#fff8e0', 1.2);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    softGlow(fx, Math.max(20, fy), 28, 'rgba(255,246,210,ALPHA)', 0.8 * remain);
    ctx.restore();
  }
  debug.hordeFlareActive = flareVisible;
  void flameOn;

  // ── 护卫 · 震地重盾：橙金冲击波横扫前排 ──
  for (let i = shockwaves.length - 1; i >= 0; i--) {
    const s = shockwaves[i];
    const p = (now - s.start) / s.duration;
    if (p >= 1) { shockwaves.splice(i, 1); continue; }
    const a = 1 - p;
    ctx.save();
    ctx.globalAlpha = a * 0.9;
    ctx.lineCap = 'round';
    const cx = s.x + p * W * 0.46;
    const cy = s.y + 1;
    ctx.strokeStyle = '#ff9c3d';
    ctx.lineWidth = 5.5 * (1 - p * 0.5);
    ctx.beginPath(); ctx.ellipse(cx, cy, 16 + p * 68, 7 + p * 28, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#ffe7a8';
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.ellipse(cx, cy, 10 + p * 54, 4 + p * 20, 0, 0, Math.PI * 2); ctx.stroke();
    // 地面碎裂金屑
    for (let k = 0; k < 5; k++) {
      ctx.fillStyle = k % 2 ? '#ffd45e' : '#fff2c9';
      ctx.beginPath();
      ctx.arc(cx + Math.cos(k * 1.3 + p * 4) * (20 + p * 44), cy - 4 - p * 16 * ((k % 3) + 1) * 0.4, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ── 游侠 · 穿甲连狙：贯穿整条公路的亮青/金激光 ──
  for (let i = laserBeams.length - 1; i >= 0; i--) {
    const b = laserBeams[i];
    const p = (now - b.start) / b.duration;
    if (p >= 1) { laserBeams.splice(i, 1); continue; }
    const a = clamp(1 - p, 0, 1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a * 0.5;
    ctx.strokeStyle = '#5ec8ff';
    ctx.lineWidth = 7.5 * (1 - p * 0.4);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); ctx.stroke();
    ctx.globalAlpha = a;
    ctx.strokeStyle = '#ffe07a';
    ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); ctx.stroke();
    ctx.restore();
    // 穿透爆点
    const hx = clamp(b.x1 + (b.x2 - b.x1) * Math.min(1, p * 2.2), 0, W);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    softGlow(hx, b.y1, 18, 'rgba(150,232,255,ALPHA)', 0.75 * a);
    ctx.restore();
  }

  // ── 医官 · 战地强心剂：翠绿治疗光柱 + 脉冲环扫过全队 ──
  for (let i = healPulses.length - 1; i >= 0; i--) {
    const h = healPulses[i];
    const p = (now - h.start) / h.duration;
    if (p >= 1) { healPulses.splice(i, 1); continue; }
    const a = clamp(1 - p, 0, 1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // 横向扫过全队的脉冲环
    for (let k = 0; k < 3; k++) {
      const kp = clamp(p * 1.4 - k * 0.16, 0, 1);
      if (kp <= 0) continue;
      const cx = W * 0.09 + kp * W * 0.34;
      ctx.globalAlpha = (1 - kp) * 0.75 * a + 0.15;
      ctx.strokeStyle = '#8ff0a4';
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(cx, h.y + 2, 12 + kp * 20, 5 + kp * 11, 0, 0, Math.PI * 2); ctx.stroke();
    }
    // 翠绿治疗光柱
    ctx.globalAlpha = a * 0.55;
    const col = ctx.createLinearGradient(0, h.y - 58, 0, h.y);
    col.addColorStop(0, 'rgba(143,240,164,0)');
    col.addColorStop(0.55, 'rgba(143,240,164,0.55)');
    col.addColorStop(1, 'rgba(220,255,228,0.8)');
    ctx.fillStyle = col;
    for (const sxr of [0.15, 0.205, 0.268, 0.335]) {
      ctx.fillRect(W * sxr - 5, h.y - 58, 10, 58);
    }
    ctx.restore();
  }

  // ── 技师 · 集束手雷：3 枚手雷抛物线 + 连环橙红爆炸 ──
  for (let i = grenades.length - 1; i >= 0; i--) {
    const gr = grenades[i];
    if (now < gr.start) continue;
    const p = clamp((now - gr.start) / gr.flight, 0, 1);
    if (p < 1) {
      const gx = lerp(gr.x0, gr.x1, p);
      const gy = lerp(gr.y0, gr.y1, p) - Math.sin(p * Math.PI) * 46;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      softGlow(gx, gy, 8, 'rgba(255,150,80,ALPHA)', 0.55);
      ctx.restore();
      disc(gx, gy, 2.8, '#3a3a30', 1.0);
      ctx.fillStyle = '#ffb648';
      ctx.beginPath(); ctx.arc(gx, gy - 3.4, 1.2, 0, Math.PI * 2); ctx.fill();
    } else {
      explosions.push({ start: now, x: gr.x1, y: gr.y1, dur: 640, r: 24 });
      pushSparks(gr.x1, gr.y1 - 4, 12, ['#ffd45e', '#ff7a3c', '#fff2c9', '#ff5a3c'], 74);
      grenades.splice(i, 1);
    }
  }
  for (let i = explosions.length - 1; i >= 0; i--) {
    const e = explosions[i];
    const p = (now - e.start) / e.dur;
    if (p >= 1) { explosions.splice(i, 1); continue; }
    const a = clamp(1 - p, 0, 1);
    const rr0 = 4 + p * e.r;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const eg = ctx.createRadialGradient(e.x, e.y - 4, 1, e.x, e.y - 4, rr0);
    eg.addColorStop(0, `rgba(255,244,190,${0.95 * a})`);
    eg.addColorStop(0.35, `rgba(255,140,60,${0.8 * a})`);
    eg.addColorStop(1, 'rgba(180,30,10,0)');
    ctx.fillStyle = eg;
    ctx.fillRect(e.x - rr0, e.y - 4 - rr0, rr0 * 2, rr0 * 2);
    ctx.restore();
    starFlash(e.x, e.y - 4, rr0 * 0.72, '#ffd45e', a * 0.85);
    starFlash(e.x, e.y - 4, rr0 * 0.42, '#fff6d6', a);
  }

  // ── 职业大招招式名（暗墨描边高对比，舞台上部居中成排弹出，互不重叠） ──
  for (let i = ultFx.length - 1; i >= 0; i--) {
    const u = ultFx[i];
    if ((now - u.start) / u.duration >= 1) ultFx.splice(i, 1);
  }
  if (ultFx.length) {
    const active = ultFx.slice(0, 4);
    const n = active.length;
    const topY = (hv && hv.active) ? 66 : 58;
    ctx.save();
    ctx.font = FONT(13);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const spacing = Math.min(80, (W - 28) / n);
    for (let k = 0; k < n; k++) {
      const u = active[k];
      const p = (now - u.start) / u.duration;
      const a = clamp(Math.min(p / 0.1, (1 - p) / 0.26), 0, 1);
      const color = u.cls === 'tank' ? '#ffd45e' : u.cls === 'ranger' ? '#a8f0ff' : u.cls === 'medic' ? '#8ff0a4' : '#ffb07a';
      const tx = W / 2 + (k - (n - 1) / 2) * spacing;
      const ty = topY - p * 4;
      ctx.globalAlpha = a;
      ctx.lineWidth = 4.2;
      ctx.strokeStyle = 'rgba(10,8,9,0.95)';
      ctx.strokeText(u.name, tx, ty);
      ctx.fillStyle = color;
      ctx.fillText(u.name, tx, ty);
    }
    ctx.restore();
  }

  // ── 血月守城结算横幅 ──
  if (hordeVisual.endBanner && now < hordeVisual.endBanner.until) {
    const b = hordeVisual.endBanner;
    const remain = b.until - now;
    const a = clamp(Math.min(remain / 400, 1), 0, 1);
    const bw = Math.min(W - 24, 260), bh = b.sub ? 38 : 26, bx = (W - bw) / 2, by = H * 0.38;
    ctx.save();
    ctx.globalAlpha = a;
    rr(bx, by, bw, bh, 5);
    ctx.fillStyle = b.result === 'victory' ? 'rgba(34,22,8,0.92)' : 'rgba(26,12,12,0.9)'; ctx.fill();
    ctx.strokeStyle = b.result === 'victory' ? 'rgba(255,214,108,0.92)' : 'rgba(200,100,90,0.8)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = FONT(12);
    ctx.fillStyle = b.result === 'victory' ? '#ffe2a0' : '#e8c8c2';
    ctx.fillText(b.text, W / 2, by + (b.sub ? 13 : bh / 2));
    if (b.sub) {
      ctx.font = FONT(10.5);
      ctx.fillStyle = '#ffd45e';
      ctx.fillText(b.sub, W / 2, by + 28);
    }
    ctx.restore();
  }
  void dt;
}

// ===== 主渲染 =====
function resizeIfNeeded() {
  const cw = Math.max(1, Math.round(canvas.clientWidth || W));
  const ch = Math.max(1, Math.round(canvas.clientHeight || H));
  // 高 DPI：按物理像素渲染，封顶 2 倍（避免高分屏发糊，同时不过度消耗填充率）
  const nextDpr = Math.max(1, Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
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
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  const atmo = getAtmosphere(state);
  const tier = state ? getCampTier(state) : 1;
  // v4.2：每帧读取纯内存怒气 / 血月视图（供精灵武器、怒气线、血月夜空与技能特效）
  heroViewCache = state ? getHeroicsView(state) : null;
  hordeViewCache = state ? getHordeView(state) : null;
  const hv = hordeViewCache;
  const hordeActive = !!(hv && hv.active);
  hordeVisual.active = hordeActive;
  if (hv) {
    if (hv.molotovLeft > 0 && hordeVisual.lastMolotovLeft <= 0) molotovFx.start = now;
    if (hv.flareLeft > 0 && hordeVisual.lastFlareLeft <= 0) flareFx.start = now;
    hordeVisual.lastMolotovLeft = hv.molotovLeft;
    hordeVisual.lastFlareLeft = hv.flareLeft;
  }

  // Layer 0：底图（血月期间先叠通透暗红血月滤镜 + 血红圆月 + 防空红灯 + 细雨，再画精灵）
  drawAssetLayer(tier, atmo);
  if (hordeActive) drawHordeSky(hv, atmo, t, now);

  // 布局
  const squadLayout = computeSquadLayout(state);
  const enemyLayout = computeEnemyLayout(state);

  // 事件消费（在绘制精灵前消费，保证本帧命中反馈立即可见）
  const events = consumeStageEvents();
  if (events.length) processEvents(state, events, squadLayout, enemyLayout, now, t);
  const squadFired = events.some(e => e.type === 'attack' || e.type === 'playerTap');

  // v4.1 营地建设 → 顶部活体防线实时映射
  const defenses = state ? getCampDefenses(state) : null;
  const focusRaw = state ? getFocusEnemyIndex(state) : -1;
  const focusAlive = state ? getFocusTargetIndex(state) : -1;
  debug.focusEnemyIndex = focusRaw;
  debug.focusTargetIndex = focusAlive;

  // Layer 2：精灵
  if (state) {
    const mods = getMods(state);
    const mode = state.combat?.mode || 'search';
    drawCampDefenses(defenses, state, t, now);
    // 安全屋门前路障后侧的工人点缀（靠后、略小，不抢小队风头）
    const surv = state.survivors | 0;
    const showWorkers = surv >= 2 ? (surv >= 6 ? 2 : 1) : 0;
    const workerSlots = [0.072, 0.108];
    for (let i = 0; i < showWorkers; i++) {
      const wx = W * workerSlots[i] + Math.sin(t * 0.4 + i * 2.1) * 2.2;
      drawWorker(wx, groundY - 6, t, i, atmo);
    }
    // 小队（面向右）
    for (const pos of squadLayout) drawSquadMember(pos, state, mods, t);
    // 右侧尸潮（带集火红框与切层入场滑入）
    if (mode === 'fight') drawHorde(state, enemyLayout, t, now, focusAlive);
    else smokePuffsCleanup(dt);
    // 自动防御机炮塔视觉支援曳光弹（纯视觉，不改引擎 DPS）
    if (mode === 'fight' && defenses && defenses.turret.active) {
      turretTimer -= dt;
      if (turretTimer <= 0) {
        turretTimer = 2.2;
        fireTurretShot(enemyLayout, now, focusAlive);
      } else if (squadFired && now - turretLastMs > 650) {
        fireTurretShot(enemyLayout, now, focusAlive);
      }
    } else if (mode === 'fight' && (!defenses || !defenses.turret.active)) {
      turretTimer = Math.min(turretTimer, 0.5);
    }
    // v4.2 血月尸潮：向防线推进的混合丧尸
    if (hordeActive) drawHordeZombies(hv, t, now);
    else debug.hordeZombiesDrawn = 0;
    void mods;
  }

  // Layer 1：通透昼夜/天气氛围（极淡叠在精灵上）
  drawWeather(atmo, t, tier);

  // 休整期间：医疗设施恢复波纹
  if (state && defenses && defenses.restAura) drawRestAura(t);

  // Layer 3：空投箱 + 特效 + 切区/切层推进转场
  const airdrop = state ? getAirdropView(state) : null;
  drawAirdrop(airdrop, t, now);
  drawEffects(dt, now);
  drawV42Effects(dt, now, hv, t);
  drawHordeStatus(hv, now);
  drawTransition(now);

  // 非战斗时的柔和提示
  if (state && state.combat?.mode === 'search') {
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.font = FONT(10.5);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = 'rgba(8,7,9,0.85)';
    ctx.strokeText('搜刮中…', W - 8, groundY - 9);
    ctx.fillStyle = '#e6dfca';
    ctx.fillText('搜刮中…', W - 8, groundY - 9);
    ctx.restore();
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
    lastTapPoint = { x, y };
    if (opts.onTapZombie) {
      const r = opts.onTapZombie();
      if (r && r.ok) {
        debug.tapAck++;
        debug.lastTapReason = '';
      } else if (r) {
        debug.lastTapReason = r.reason || '';
        if (r.reason === '冷却中') pushFloater('稍候…', x, Math.max(18, y - 6), '#cfc9b8', 0.5, 10.5);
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
  sparks = []; casings = []; slashes = []; crosshairs = [];
  shootFx = {}; bossBanner = { text: '', until: 0 }; lastEngageKey = ''; lastEnemyMode = '';
  lastFrameMs = 0; elapsed = 0; crateVisualY = -30; lastAirdropActive = false;
  crateBurst = { until: 0, x: 0, y: 0 }; lastTapPoint = null;
  transitionFx = { active: false, start: -Infinity, duration: 450, bannerUntil: -Infinity, text: '', isBoss: false };
  lastTransitionAt = -Infinity; buildingGlowUntil = -Infinity; buildingGlowAt = { x: 0, y: 0 };
  turretTimer = 0.6; turretFlashUntil = -Infinity; turretLastMs = -Infinity;
  turretPos = { active: false, x: 0, y: 0, mx: 0, my: 0 };
  // v4.2 视觉状态重置
  hordeVisual = { active: false, lastActive: false, lastMolotovLeft: 0, lastFlareLeft: 0, startAt: -Infinity, endBanner: null };
  molotovFx = { start: -Infinity, duration: 4000, x: 0.62 };
  flareFx = { start: -Infinity, duration: 6000 };
  ultFx = []; shockwaves = []; laserBeams = []; healPulses = []; grenades = []; explosions = [];
  heroViewCache = null; hordeViewCache = null; lastHordeSpawnCount = 0; lastShotSfxAt = -Infinity;
  debug.weaponQualities = {}; debug.ultCount = 0; debug.ultLast = null; debug.ultByCls = {};
  debug.molotovShots = 0; debug.flareShots = 0; debug.hordeStarts = 0; debug.hordeEnds = 0;
  debug.hordeZombiesDrawn = 0; debug.hordeMoonDrawn = false; debug.hordeFlameActive = false; debug.hordeFlareActive = false;
  debug.frames = 0; debug.events = 0; debug.clicks = 0; debug.tapAck = 0; debug.tapFx = 0; debug.claims = 0;
  debug.lastEventType = ''; debug.lastEventAt = 0; debug.lastTapDmg = 0; debug.lastTapReason = '';
  debug.lastTransition = null; debug.lastBuildingFx = null; debug.turretShots = 0; debug.turretLastShotAt = 0;
  debug.focusEnemyIndex = -1; debug.focusTargetIndex = -1; debug.transitionActive = false;
  debug.assetMode = SCENE_ASSETS.enabled ? 'webp-pending' : 'fallback';
  debug.assetReady = {};
  debug.assetNaturalWidth = {};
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
    sparks: sparks.length,
    engine: !!state,
    campDefenses: state ? getCampDefenses(state) : null,
    lastTransition: debug.lastTransition,
    lastBuildingFx: debug.lastBuildingFx,
    v41: {
      focusEnemyIndex: state ? getFocusEnemyIndex(state) : -1,
      focusTargetIndex: state ? getFocusTargetIndex(state) : -1,
      campDefenses: state ? getCampDefenses(state) : null,
      lastTransition: debug.lastTransition,
      lastBuildingFx: debug.lastBuildingFx,
      turretShots: debug.turretShots || 0,
      turretLastShotAt: debug.turretLastShotAt || 0,
      transitionActive: transitionFx.bannerUntil > nowMs(),
    },
    v42: {
      horde: state ? getHordeView(state) : null,
      heroics: state ? getHeroicsView(state) : null,
      weaponQualities: { ...debug.weaponQualities },
      ultCount: debug.ultCount || 0,
      ultLast: debug.ultLast,
      ultByCls: { ...debug.ultByCls },
      molotovShots: debug.molotovShots || 0,
      flareShots: debug.flareShots || 0,
      molotovActive: molotovFx.start + molotovFx.duration > nowMs(),
      flareActive: flareFx.start + flareFx.duration > nowMs(),
      hordeStarts: debug.hordeStarts || 0,
      hordeEnds: debug.hordeEnds || 0,
      hordeZombiesDrawn: debug.hordeZombiesDrawn || 0,
      hordeMoonDrawn: !!debug.hordeMoonDrawn,
      hordeFlameActive: !!debug.hordeFlameActive,
      hordeFlareActive: !!debug.hordeFlareActive,
    },
  };
}
