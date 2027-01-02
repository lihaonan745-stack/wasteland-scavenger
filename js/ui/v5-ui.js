// v5 管理抽屉：仅展示与分发 engine 动作，所有数值由原配置/公式给出。
import { BUILDINGS, PHASE2_SCRAPYARD_LEVEL, PHASE3_PARTS_FACTORY_LEVEL } from '../config/buildings.js';
import { WONDERS } from '../config/wonders.js';
import { TECHS, TECH_BRANCHES } from '../config/tech.js';
import { ZONES } from '../config/zones.js';
import { RESOURCES } from '../config/resources.js';
import { CLASSES, SLOTS, STAT_LABELS, itemScore, getItemStats } from '../config/gear.js';
import { TALENTS } from '../config/prestige.js';
import { JOBS, JOB_META, getMaxSurvivors } from '../engine/state.js';
import { quoteBuilding, quoteWonder, idleSurvivors, getRates, getRecruitCost, getPhase, hasAuto, totalAssigned, addJobCount, SCRAP_REFINE_COST, SCRAP_REFINE_YIELD, CHIP_CONVERT_FOOD, CHIP_CONVERT_WATER, CHIP_CONVERT_YIELD } from '../engine/economy.js';
import { getGoalView, GOAL_STATUS } from './goal-state.js';
import { checkPrestige, calcDustGain, getTechTreeState, getArkCoreStateList, getTalentStateList } from '../engine/game.js';
import { canChooseEvent } from '../engine/events.js';
import { BUILDING_SITES, BUILDING_LABEL_ANCHORS, addTownUpgrade, setTownSelection, getBuildingFacadeRects, cycleWeatherMode, getWeatherDebug, WEATHER_MODE_LABEL } from './town-canvas.js';
import { getBuildingUnlockState } from './unlock-state.js';
import { itemName } from '../engine/loot.js';

const NAMES = { food: '食物', water: '净水', scrap: '废料', power: '电力', parts: '零件', data: '数据', chips: '芯片', dust: '辐尘' };
// v5.8 营地时代文案：与 18 步新手引导的「目标 N/18」彻底区分，英文 Phase 在展示层全面清零。
// 时代名称与解锁条件全部对齐 js/config/buildings.js 的 computePhase（PHASE2_SCRAPYARD_LEVEL / PHASE3_PARTS_FACTORY_LEVEL）。
const ERA_NAMES = { 1: '荒野篝火', 2: '铁皮前哨', 3: '地下掩体', 4: '末日方舟' };
const eraName = n => ERA_NAMES[n] || '未知时代';
const eraLabel = n => `营地时代 ${n}（${eraName(n)}）`;
const eraCondition = n => {
  if (n === 2) return `废料拆解场升至 Lv.${PHASE2_SCRAPYARD_LEVEL} 进入「${eraName(2)}」后解锁`;
  if (n === 3) return `在「${eraName(2)}」基础上建成零件加工厂 Lv.${PHASE3_PARTS_FACTORY_LEVEL} / 科研观测站 Lv.1 / 战术整备室 Lv.1 进入「${eraName(3)}」后解锁`;
  if (n === 4) return `建成方舟奇观 Lv.1 进入「${eraName(4)}」后解锁`;
  return '';
};
const eraUnlockText = n => `${eraLabel(n)} · ${eraCondition(n)}`;
const fmtInt = n => Math.floor(Number(n) || 0).toLocaleString('zh-CN');
// v5.8 真实兑换比例：数字 100% 取自 js/engine/economy.js 的常量（SCRAP_REFINE_COST/YIELD、CHIP_CONVERT_*），绝不手写
const REFINE_RATIO = `每批：废料 ${fmtInt(SCRAP_REFINE_COST)} → 零件 ${fmtInt(SCRAP_REFINE_YIELD)}`;
const CHIP_RATIO = `每批：食物 ${fmtInt(CHIP_CONVERT_FOOD)} + 净水 ${fmtInt(CHIP_CONVERT_WATER)} → 芯片 ${fmtInt(CHIP_CONVERT_YIELD)}`;
// 岗位说明：engine/state.js 的 JOB_META.technician.desc 含英文阶段词（红线文件不可改），展示层改写为营地时代口径
const JOB_DESC_CN = {
  technician: `营地时代 2（铁皮前哨）起加工零件，营地时代 3（地下掩体）起解析科研数据。`,
};
const jobDesc = j => JOB_DESC_CN[j] || JOB_META[j].desc;
// 科技卡文案消歧：不改 js/config/tech.js，仅展示层覆写「自动均衡人力」说明
const TECH_DESC_CN = {
  auto_balance: '招募新幸存者或资源失衡时自动动态调配岗位（默认已支持手动一键均衡）。',
};
const techDesc = t => TECH_DESC_CN[t.id] || t.desc;
// v5.7 装备界面彻底中文化：槽位与词条一律走中文名，绝不漏出 weapon / armor / trinket / chip 等英文 key
const SLOT_NAME_CN = { weapon: '武器', armor: '防具', trinket: '饰品', chip: '芯片' };
function statTextCn(stats) {
  return Object.entries(stats || {}).filter(([, v]) => v).map(([k, v]) => {
    const meta = STAT_LABELS[k];
    if (!meta) return null;
    const val = meta.fmt === 'pct' ? `${(v * 100).toFixed(1)}%` : `${Math.round(v * 100) / 100}`;
    return `${meta.name} +${val}`;
  }).filter(Boolean).join(' · ') || '无词条';
}
// 奇观配置的 icon 是主题 key（water / bolt / satellite），直接渲染会泄漏英文，这里统一换成像素风图标。
const ICON_FIX = { water: '💧', bolt: '⚡', satellite: '📡', power: '⚡', data: '📡', food: '🌾', scrap: '⚙️' };
const iconOf = def => ICON_FIX[def?.icon] || def?.icon || '📦';

/* ───────── 战术暗色小图标（内联 SVG，crispEdges）：统一废土工业色板 ───────── */
const PAL = { '#': '#d9dfe6', h: '#e09f3e', s: '#cfd6de', c: '#6ba368', b: '#5b8fa8', w: '#eef2f6', r: '#d65a4f', d: '#9c7853', g: '#6ba368', y: '#e09f3e', o: '#d97b3e', q: '#8e99a4', k: '#4d5763', x: '#5ea8c4', t: '#8ec07c' };
const ICONS = {
  worker: ['....####....', '...#hhhh#...', '..#hhhhhh#..', '..#hhhhhh#..', '..#ssssss#..', '..#s#ss#s#..', '..#ssssss#..', '...#cccc#...', '..#cccccc#..', '..#c#cc#c#..', '...#bbbb#...', '....####....'],
  goal: ['..########..', '.#wwwwwwww#.', '.#w######w#.', '.#wwwwwwww#.', '.#w#wwww#w#.', '.#ww#ww#ww#.', '.#www##www#.', '.#wwwwwwww#.', '.#w######w#.', '.#wwwwwwww#.', '.#wwwwwwww#.', '..########..'],
  combat: ['##........##', '#w#......#w#', '.#w#....#w#.', '..#w#..#w#..', '...#w##w#...', '....#ww#....', '...#w##w#...', '..#w#..#w#..', '.#y#....#y#.', '#y#......#y#', '##........##', '............'],
  build: ['.....##.....', '....#rr#....', '...#rrrr#...', '..#rrrrrr#..', '.#rrrrrrrr#.', '#rrrrrrrrrr#', '#wwwwwwwwww#', '#w##wwww##w#', '#w##wwww##w#', '#wwwddddwww#', '#wwwddddwww#', '############'],
  tech: ['....####....', '....#ww#....', '....#ww#....', '...#wwww#...', '..#wwwwww#..', '..#wggggw#..', '.#wwggggww#.', '.#wggggggw#.', '.#wggggggw#.', '.#wwggggww#.', '..#wwwwww#..', '...######...'],
  people: ['..###.......', '.#sss#..###.', '.#s#s#.#sss#', '.#sss#.#s#s#', '..###..#sss#', '.#ccc#..###.', '#ccccc##ccc#', '#ccccc##ccc#', '#ccccc##ccc#', '.#bbb#.#bbb#', '............', '............'],
  scrap: ['....####....', '..##ssss##..', '.#ssssssss#.', '.#ss####ss#.', '#ss#....#ss#', '#ss#....#ss#', '#ss#....#ss#', '.#ss####ss#.', '.#ssssssss#.', '..##ssss##..', '....####....', '............'],
  wheat: ['.....##.....', '....#yy#....', '...#yyyy#...', '...#yyyy#...', '....#yy#....', '...#yyyy#...', '...#yyyy#...', '....#yy#....', '.....##.....', '.....#g#....', '.....#g#....', '.....##.....'],
  water: ['.....##.....', '....#ww#....', '....#ww#....', '...#wwww#...', '..#wwwwww#..', '.#wwwxxwww#.', '.#wwxxxxww#.', '.#wwxxxxww#.', '.#wwwxxwww#.', '..#wwwwww#..', '...######...', '............'],
  power: ['......###...', '.....#yy#...', '....#yyy#...', '...#yyy#....', '..#yyyy###..', '..####yyy#..', '.....#yy#...', '....#yy#....', '...#yy#.....', '..#yy#......', '..###.......', '............'],
  sun: ['.....##.....', '.#...##...#.', '..#......#..', '...######...', '..#yyyyyy#..', '..#yyyyyy#..', '..#yyyyyy#..', '..#yyyyyy#..', '...######...', '..#......#..', '.#...##...#.', '.....##.....'],
  dusk: ['............', '............', '...######...', '..#oooooo#..', '.#oooooooo#.', '#oooooooooo#', '############', '............', '.#..#..#..#.', '..#..#..#...', '............', '............'],
  moon: ['....####....', '..##wwww##..', '.#wwww###...', '.#www##.....', '#wwww#......', '#wwww#......', '#wwww#......', '.#www##.....', '.#wwww###...', '..##wwww##..', '....####....', '............'],
  full: ['###......###', '#..........#', '#..........#', '............', '............', '............', '............', '............', '............', '#..........#', '#..........#', '###......###'],
  transparent: ['............', '.##.##.##.#.', '.##.##.##.#.', '............', '.##.##.##.#.', '.##.##.##.#.', '............', '.##.##.##.#.', '.##.##.##.#.', '............', '............', '............'],
  label: ['............', '............', '.##########.', '#wwwwwwwwww#', '#w######www#', '#wwwwwwwwww#', '#w####wwwww#', '#wwwwwwwwww#', '.##########.', '............', '............', '............'],
  eye: ['............', '..########..', '.#wwwwwwww#.', '#www####www#', '#ww#yy##www#', '#ww#yy##www#', '#www####www#', '.#wwwwwwww#.', '..########..', '............', '............', '............'],
  // v6.0 自动昼夜：像素时钟（深色钟面 + 亮白指针）
  clock: ['...######...', '..#kkkkkk#..', '.#kkkwkkkk#.', '#kkkkwkkkkk#', '#kkkkwkkkkk#', '#kkkkwwwwwk#', '#kkkkkkkkkk#', '#kkkkkkkkkk#', '.#kkkkkkkk#.', '..#kkkkkk#..', '...######...', '............'],
  // v6.0 废土天气：像素云 + 斜落雨点
  weather: ['............', '....####....', '...#qqqq#...', '..#qqqqqq##.', '.#qqqqqqqqq#', '#qqqqqqqqqq#', '#qqqqqqqqqq#', '.##########.', '............', '..b..b..b...', '.b..b..b....', '............'],
};
function iconSvg(rows, px = 2) {
  const n = rows[0].length; let out = '';
  rows.forEach((row, y) => { let x = 0; while (x < row.length) { const c = row[x]; if (c === '.') { x++; continue; } let w = 1; while (x + w < row.length && row[x + w] === c) w++; out += `<rect x="${x}" y="${y}" width="${w}" height="1" fill="${PAL[c] || '#2a1f18'}"/>`; x += w; } });
  return `<svg class="px-icon" viewBox="0 0 ${n} ${rows.length}" width="${n * px}" height="${rows.length * px}" shape-rendering="crispEdges" aria-hidden="true">${out}</svg>`;
}
function paintIcons() { document.querySelectorAll('[data-icon]').forEach(el => { const k = el.dataset.icon; if (ICONS[k]) el.innerHTML = iconSvg(ICONS[k]); }); }
const LABEL_STORAGE_KEY = 'wasteland_v5_building_labels';

// v5.2 营地建筑常驻铭牌与用途说明（严格对齐 js/config/buildings.js 与 js/config/wonders.js 真实效果）
const BUILDING_LABEL_META = {
  greenhouse: {
    name: '温室菜棚',
    unbuiltName: '待建 · 温室菜棚',
    role: '产食物',
    color: '#7ec883',
    purpose: '种植变异前老种子，持续产出食物；升级提高产量。',
    kind: 'building',
  },
  water_tower: {
    name: '净水循环塔',
    unbuiltName: '待建 · 净水塔',
    role: '食物净水+',
    color: '#62c3e8',
    purpose: '奇观：每阶提升食物与净水产出 +25%，并提升离线效率 +2%。',
    kind: 'wonder',
  },
  well: {
    name: '深井水站',
    unbuiltName: '待建 · 深井水站',
    role: '产净水',
    color: '#62c3e8',
    purpose: '钻取并过滤地下水，持续产出净水；升级提高产量。',
    kind: 'building',
  },
  scrapyard: {
    name: '废料拆解场',
    unbuiltName: '待建 · 拆解场',
    role: '产废料',
    color: '#e09f3e',
    purpose: '拆解残骸持续产出废料；Lv.4 进化营地至铁皮前哨。',
    kind: 'building',
  },
  warehouse: {
    name: '物资仓库',
    role: '存物资',
    color: '#b6c2cf',
    purpose: '全镇物资汇集枢纽，幸存者搬运的补给都会送回这里。',
    kind: 'info',
  },
  barracks: {
    name: '集装箱营房',
    role: '住人·休整',
    color: '#d4be92',
    purpose: '幸存者居住与休整营房，点击可管理人力与岗位分配。',
    kind: 'info',
    drawer: 'workforce',
    cta: '管理人力与岗位',
  },
  fusion_grid: {
    name: '聚变矩阵',
    unbuiltName: '待建 · 聚变矩阵',
    role: '供电·产出+',
    color: '#f0c45c',
    purpose: '奇观：每阶电力/废料/零件产出 +30%，小队攻击 +12%。',
    kind: 'wonder',
  },
  partsFactory: {
    name: '零件加工厂',
    unbuiltName: '待建 · 加工厂',
    role: '造零件',
    color: '#8cb4e0',
    purpose: '消耗电力将废料加工为精密零件；Lv.2 进化为地下掩体。',
    kind: 'building',
  },
  research: {
    name: '科研观测站',
    unbuiltName: '待建 · 观测站',
    role: '研数据',
    color: '#b695e8',
    purpose: '消耗电力解算旧世界终端，持续产出科研数据。',
    kind: 'building',
  },
  tactical: {
    name: '战术整备室',
    unbuiltName: '待建 · 整备室',
    role: '战力·芯片',
    color: '#e68a63',
    purpose: '消耗电力，每级提升全队攻血 +8% 并缓慢产出强化芯片。',
    kind: 'building',
  },
  ark: {
    name: '方舟奇观',
    unbuiltName: '待建 · 方舟奇观',
    role: '全局产出+',
    color: '#f0c45c',
    purpose: '末日方舟：每级全局营地与小队产出 +25%，迁徙辐尘 +15%。',
    kind: 'building',
  },
  orbital_beacon: {
    name: '轨道信标塔',
    unbuiltName: '待建 · 信标塔',
    role: '数据·掉率+',
    color: '#b695e8',
    purpose: '奇观：每阶科研数据 +25%、装备掉率 +25%、迁徙辐尘 +15%。',
    kind: 'wonder',
  },
  defense: {
    name: '哨塔防线',
    role: '自动射杀丧尸',
    color: '#e68a63',
    purpose: '哨塔探照灯与自动机炮台协同守卫，自动射杀来袭丧尸。',
    kind: 'info',
    drawer: 'combat',
    cta: '查看战况与血月',
  },
};

const LABEL_ORDER = [
  'greenhouse',
  'water_tower',
  'well',
  'scrapyard',
  'warehouse',
  'barracks',
  'fusion_grid',
  'partsFactory',
  'research',
  'tactical',
  'ark',
  'orbital_beacon',
  'defense',
];

// v5.8 兜底：任何来自 config / engine 的残留英文阶段词一律换成「营地时代 N（名称）」，绝不退回含糊的「阶段 N」
const zhText = s => String(s).replace(/PHASE\s*(\d)/gi, (_, n) => eraLabel(Number(n))).replace(/Phase\s*(\d)/gi, (_, n) => eraLabel(Number(n)));
const TEXT_ATTRS = new Set(['title', 'aria-label', 'placeholder']);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = zhText(v);
    else if (k === 'onclick' || k === 'oninput' || k === 'onchange') el.addEventListener(k.slice(2), v);
    else if (k === 'disabled' || k === 'checked') el[k] = !!v;
    else el.setAttribute(k, TEXT_ATTRS.has(k) ? zhText(v) : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(zhText(c)));
  return el;
}
let ctx = null, openName = null, activeTab = {}, bubbleId = null, hoveredId = null;
let labelsEnabled = true;
/* v5.7 抽屉重绘防吞点击：指针按下期间 / 点击后 300ms 内不整块重建 DOM */
let drawerPointerDown = false;
let drawerLastInteract = 0;
let drawerInGesture = false;
let drawerPending = false;
let drawerFlushTimer = 0;
let lastDrawerSig = '';
/* v5.7「尚未解锁」展开态：模块级持久，跨 tick 重绘不再被重置 */
let lockedSectionExpanded = false;
/* v5.7 人力面板：最近一次 +/− 被拒绝的大白话原因 */
let jobBlockReason = { job: null, text: '' };
const ZOOM_STORAGE_KEY = 'wasteland_v5_zoom_scale';
const WATCH_STORAGE_KEY = 'wasteland_v5_watch_mode';
let zoomScale = 1;
let watchMode = false;

/* ───────── v6.0 昼夜第 4 档「自动同步现实时间」 ─────────
   映射规则：本机 06:00–16:59 → day、17:00–19:59 → dusk、20:00–05:59 → night（night 即既有 dark 纯暗桌面档）。
   偏好持久化到 localStorage；点击任意手动档立即切回手动模式；每 60 秒自动校对一次当前小时。 */
const AUTO_CLOCK_KEY = 'wasteland_v6_auto_clock';
export const AUTO_CLOCK_TITLE = '自动昼夜：跟随现实时间切换白昼 / 黄昏 / 黑夜';
let autoClock = false;
let autoClockHourOverride = null;
export const modeForHour = h => (h >= 6 && h <= 16 ? 'day' : (h >= 17 && h <= 19 ? 'dusk' : 'dark'));
const currentHour = () => (Number.isInteger(autoClockHourOverride) ? autoClockHourOverride : new Date().getHours());
function applyAutoClock() {
  if (!autoClock) return;
  const mode = modeForHour(currentHour());
  if (document.body.dataset.mode !== mode) setMode(mode);
}
export function setAutoClock(v, persist = true) {
  autoClock = !!v;
  document.body.dataset.autoClock = String(autoClock);
  const b = document.getElementById('btn-auto-clock');
  if (b) {
    b.dataset.auto = String(autoClock);
    b.setAttribute('aria-pressed', String(autoClock));
    b.title = AUTO_CLOCK_TITLE;
    b.setAttribute('aria-label', AUTO_CLOCK_TITLE);
    b.classList.toggle('on', autoClock);
  }
  if (persist) { try { localStorage.setItem(AUTO_CLOCK_KEY, autoClock ? '1' : '0'); } catch { /* 忽略 */ } }
  if (autoClock) applyAutoClock();
  return autoClock;
}
/** QA 确定性钩子：覆盖「当前小时」并立即套用自动昼夜（传 null 恢复真实本机时间）。 */
export function setAutoClockHourForTest(hour) {
  autoClockHourOverride = (hour === null || hour === undefined || hour === '') ? null : Math.max(0, Math.min(23, Math.floor(Number(hour) || 0)));
  applyAutoClock();
  return getAutoClockState();
}
export function getAutoClockState() {
  return {
    auto: autoClock,
    hour: currentHour(),
    override: autoClockHourOverride,
    mode: document.body.dataset.mode,
    expected: modeForHour(currentHour()),
    title: AUTO_CLOCK_TITLE,
  };
}
// v6.0 返修：按钮上的可见短文字（盲审目视即可辨识当前档位，不再只是纯图标）
const WEATHER_SHORT_LABEL = { auto: '天气', rain: '细雨', dust: '尘埃', off: '关闭' };
function syncWeatherButton() {
  const b = document.getElementById('btn-weather');
  if (!b) return;
  const d = getWeatherDebug();
  const label = WEATHER_MODE_LABEL[d.mode] || WEATHER_MODE_LABEL.auto;
  if (b.dataset.weather !== d.mode) b.dataset.weather = d.mode;
  if (b.title !== label) { b.title = label; b.setAttribute('aria-label', label); }
  b.setAttribute('aria-pressed', String(d.mode !== 'off'));
  const lbl = document.getElementById('btn-weather-lbl');
  const short = WEATHER_SHORT_LABEL[d.mode] || '天气';
  if (lbl && lbl.textContent !== short) lbl.textContent = short;
}
const labelNodes = new Map();
let lastLabelTextKey = '';
let lastFacadeKey = '';
let facadeWorld = [];
// v5.7 资源数字统一向下取整：屏幕上显示够 = 一定能立刻建造/升级（与引擎 canAfford 的 1e-9 容差完全同向）
// 53.6 → 53；54.0 → 54；12,345 → 12.3k（同样向下截断，绝不向上进位）
export const fmtHold = n => {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0;
  const a = Math.abs(v);
  let s;
  if (a >= 1e9) s = (Math.floor(a / 1e8 + 1e-9) / 10).toFixed(1) + 'B';
  else if (a >= 1e6) s = (Math.floor(a / 1e5 + 1e-9) / 10).toFixed(1) + 'M';
  else if (a >= 1e4) s = (Math.floor(a / 1e3 + 1e-9) / 10).toFixed(1) + 'k';
  else s = Math.floor(a + 1e-9).toLocaleString('zh-CN');
  return (v < 0 ? '-' : '') + s;
};
// 造价 / 缺口一律用精确向下取整整数（不做 k/M 缩写），彻底杜绝「看起来够其实不够」
export const fmtExact = n => {
  const v = Number.isFinite(Number(n)) ? Number(n) : 0;
  return (v < 0 ? '-' : '') + Math.floor(Math.abs(v) + 1e-9).toLocaleString('zh-CN');
};
const fmt = fmtHold;
const costs = (cost = {}) => h('div', { class: 'costs' }, Object.entries(cost).map(([k, n]) => {
  const lack = Math.max(0, n - (ctx.getState().resources[k] || 0));
  return h('span', { class: `cost-chip res-${k}${lack > 0 ? ' insufficient' : ''}`, title: lack ? `缺 ${fmtExact(lack)}` : '资源充足' }, `${NAMES[k] || k} ${fmtExact(n)}${lack > 0 ? ` · 缺 ${fmtExact(lack)}` : ''}`);
}));
// v5.7：按钮动作执行后立即强制重绘一次抽屉（点击已发生，不会再吞事件）
const btn = (label, action, payload = {}, cls = 'btn') => h('button', { type: 'button', class: cls, onclick: () => { const r = ctx.action(action, payload); renderDrawer(true); return r; } }, label);
export function initV5UI(context) {
  ctx = context;
  paintIcons();
  try {
    const saved = localStorage.getItem(LABEL_STORAGE_KEY);
    labelsEnabled = saved === null ? true : saved !== '0';
  } catch { labelsEnabled = true; }
  setLabelsVisible(labelsEnabled, false);
  bind();
  let z = 1, w = false;
  try { z = Number(localStorage.getItem(ZOOM_STORAGE_KEY)) === 1.5 ? 1.5 : 1; w = localStorage.getItem(WATCH_STORAGE_KEY) === '1'; } catch {}
  setZoomScale(z, false);
  setWatchMode(w, false);
  let auto = false;
  try { auto = localStorage.getItem(AUTO_CLOCK_KEY) === '1'; } catch { auto = false; }
  setAutoClock(auto, false);
  setInterval(applyAutoClock, 60000);
  syncWeatherButton();
  syncBuildingLabels();
}
function bind() {
  document.querySelectorAll('[data-drawer]').forEach(b => b.addEventListener('click', () => openDrawer(b.dataset.drawer)));
  document.querySelectorAll('[data-pan]').forEach(b => b.addEventListener('click', () => ctx.pan(b.dataset.pan)));
  document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { setAutoClock(false); setMode(b.dataset.mode); }));
  document.getElementById('btn-auto-clock')?.addEventListener('click', () => setAutoClock(!autoClock));
  document.getElementById('btn-weather')?.addEventListener('click', () => { cycleWeatherMode(); syncWeatherButton(); });
  document.getElementById('btn-transparent').addEventListener('click', () => setTransparent(document.body.dataset.transparent !== 'true'));
  document.getElementById('btn-labels')?.addEventListener('click', () => setLabelsVisible(!labelsEnabled, true));
  document.getElementById('btn-zoom')?.addEventListener('click', () => setZoomScale(zoomScale === 1.5 ? 1 : 1.5));
  document.getElementById('btn-watch')?.addEventListener('click', () => setWatchMode(!watchMode));
  // v5.7 抽屉防吞点击：指针按下期间 / 点击后 300ms 内不整块重建 DOM
  document.addEventListener('pointerdown', e => { if (e.target?.closest?.('.drawer')) drawerPointerDown = true; }, true);
  const release = () => { if (drawerPointerDown) { drawerPointerDown = false; drawerLastInteract = performance.now(); scheduleDrawerFlush(); } };
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  document.addEventListener('click', e => {
    if (!e.target?.closest?.('.drawer')) return;
    drawerLastInteract = performance.now();
    // 点击手势内的同步重绘一律放行（不会吞掉正在派发的这次点击）；手势结束后再恢复 300ms 保护窗口
    drawerInGesture = true;
    setTimeout(() => { drawerInGesture = false; scheduleDrawerFlush(); }, 0);
  }, true);
  // v5.7 电力为 0 的轻提示（悬停 / 点击电力数值）
  const powerEl = document.querySelector('#resource-plaque .res-power');
  const tip = document.getElementById('power-tip');
  const showPowerTip = () => {
    if (!tip || !powerEl) return;
    if (powerEl.dataset.zero !== 'true') { tip.hidden = true; return; }
    tip.textContent = '电力为 0 · 建造风能电站后开始供电';
    tip.hidden = false;
  };
  const hidePowerTip = () => { if (tip) tip.hidden = true; };
  powerEl?.addEventListener('pointerenter', showPowerTip);
  powerEl?.addEventListener('pointerleave', hidePowerTip);
  powerEl?.addEventListener('click', e => { e.stopPropagation(); if (tip && !tip.hidden) hidePowerTip(); else showPowerTip(); });
  // v5.7 极简观赏模式：H 键切换 + 鼠标移入屏幕最底部边缘平滑展开操作栏
  document.addEventListener('keydown', e => {
    if (e.key === 'h' || e.key === 'H') {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      setWatchMode(!watchMode);
    }
  });
  document.addEventListener('pointermove', e => {
    if (!watchMode) return;
    const nearBottom = e.clientY >= window.innerHeight - 44;
    const inBar = !!e.target?.closest?.('.bottom-ui');
    document.body.classList.toggle('watch-peek', nearBottom || inBar);
  }, { passive: true });
  document.querySelectorAll('[data-dskill]').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const skill = b.dataset.dskill;
    if (skill === 'molotov') ctx.action('useMolotov');
    else if (skill === 'flare') ctx.action('useFlare');
    else if (skill === 'ult') {
      const hero = ctx.getHeroics?.();
      const members = ctx.getState().squad?.members || [];
      let bestIdx = 0, bestRage = -1;
      members.forEach((m, i) => {
        const r = hero?.rage?.[m.id] || 0;
        if (r > bestRage) { bestRage = r; bestIdx = i; }
      });
      ctx.action('triggerUltimate', { target: bestIdx });
    }
    syncDefenseSkillBar();
  }));
  document.getElementById('resource-plaque').addEventListener('click', () => {
    const pop = document.getElementById('resource-popover'); pop.hidden = !pop.hidden; if (!pop.hidden) renderResourcePopover();
  });
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('.drawer') && !e.target.closest('[data-drawer]')) closeDrawer();
    if (!e.target.closest('#resource-popover') && !e.target.closest('#resource-plaque')) document.getElementById('resource-popover').hidden = true;
    if (!e.target.closest('#building-bubble') && !e.target.closest('#town-canvas') && !e.target.closest('.b-label')) closeBubble();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeDrawer(); closeBubble(); setHoveredBuilding(null); document.getElementById('resource-popover').hidden = true; } });
  window.addEventListener('resize', () => { syncDrawerSafeTop(); syncBuildingLabels(); positionBubble(); positionHoverTip(); });
  // v5.6 返修：视口变化后清掉小人名牌的钉住/悬停状态，避免名牌指向画面外的小人
  window.addEventListener('resize', () => { villagerPinInfo = null; villagerHoverInfo = null; villagerGreet = ''; syncVillagerTip(); });
}
export function setLabelsVisible(v, persist = true) {
  labelsEnabled = !!v;
  document.body.dataset.labels = String(labelsEnabled);
  const b = document.getElementById('btn-labels');
  if (b) {
    b.dataset.labels = String(labelsEnabled);
    b.setAttribute('aria-pressed', String(labelsEnabled));
  }
  if (persist) {
    try { localStorage.setItem(LABEL_STORAGE_KEY, labelsEnabled ? '1' : '0'); } catch {}
  }
  if (labelsEnabled) syncBuildingLabels();
}
export function getLabelsVisible() { return labelsEnabled; }
export function setMode(mode) { if (!['day', 'dusk', 'dark', 'full'].includes(mode)) return; document.body.dataset.mode = mode; document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === mode)); syncDrawerSafeTop(); ctx.refreshCanvas(); }
export function setTransparent(v) { document.body.dataset.transparent = String(!!v); const b = document.getElementById('btn-transparent'); b.dataset.transparent = String(!!v); b.setAttribute('aria-pressed', String(!!v)); }
export function openDrawer(name) { openName = name; lockedSectionExpanded = false; jobBlockReason = { job: null, text: '' }; lastDrawerSig = ''; document.body.classList.add('drawer-open'); const host = document.getElementById('drawer-host'); host.textContent = ''; const titles = { workforce: '人力与营地运转', goals: '目标与物资转化', combat: '战况与血月', build: '建造与奇观', tech: '科技与迁徙' }; const d = h('section', { class: 'drawer', 'data-drawer-panel': name, role: 'dialog', 'aria-modal': 'false', 'aria-label': titles[name] }); d.append(h('header', { class: 'drawer-head' }, h('h2', { text: titles[name] }), h('button', { class: 'drawer-close', type: 'button', 'aria-label': '关闭抽屉', onclick: closeDrawer }, '×')), h('div', { class: 'drawer-body' })); host.append(d); syncDrawerSafeTop(); renderDrawer(true); }
/* v5.8 抽屉安全顶距：抽屉外框与右上角 × 必须与全局顶部工具栏（.mode-capsule / .town-title）
   在屏幕空间零交集、净间距 ≥ 8px。按渲染后的真实包围盒实测，绝不用模拟态坐标。 */
const DRAWER_TOP_GAP = 12;
export function syncDrawerSafeTop() {
  const host = document.getElementById('drawer-host');
  if (!host) return 0;
  const hostRect = host.getBoundingClientRect();
  let bottom = 0;
  for (const sel of ['.mode-capsule', '.town-title']) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) bottom = Math.max(bottom, r.bottom);
  }
  const top = Math.max(8, Math.ceil(bottom - hostRect.top + DRAWER_TOP_GAP));
  host.style.setProperty('--drawer-top', `${top}px`);
  return top;
}
export function closeDrawer() { openName = null; drawerPending = false; document.body.classList.remove('drawer-open'); document.getElementById('drawer-host').textContent = ''; }
export function getOpenDrawer() { return openName; }
function tabs(names, current, set) { return h('div', { class: 'drawer-tabs' }, names.map(([id, text]) => h('button', { type: 'button', class: id === current ? 'on' : '', onclick: () => { activeTab[openName] = id; set(id); } }, text))); }

/* v5.7 抽屉状态签名：只有真正影响当前抽屉内容的数据变了才重建 DOM */
function drawerSignature() {
  const s = ctx.getState();
  const res = Object.keys(s.resources || {}).map(k => `${k}:${fmtHold(s.resources[k])}`).join(',');
  const gv = getGoalView(s);
  const goalSig = `${gv.status}|${gv.index}|${gv.conditions.map(c => `${c.text}:${c.cur}/${c.need}`).join(',')}`;
  // v5.8 血月冷却 / 剩余秒数纳入签名：面板内的燃烧瓶 / 照明弹 / 血月进行中按钮实时同步右下角防线快捷栏
  const hv = ctx.getHorde?.();
  const hordeSig = hv ? `${hv.active ? 1 : 0}|${Math.ceil(hv.timeLeft || 0)}|${Math.ceil(hv.molotovCd || 0)}|${Math.ceil(hv.flareCd || 0)}|${Math.floor(hv.charge || 0)}` : '';
  const base = [
    openName, activeTab[openName] || '', lockedSectionExpanded ? 'L1' : 'L0', goalSig,
    s.survivors, JSON.stringify(s.jobs), s.campMode, s.settings?.buyAmount, s.settings?.autoAdvance,
    (s.techs || []).length, JSON.stringify(s.buildings), JSON.stringify(s.wonders),
    JSON.stringify(s.converter), JSON.stringify(s.goals), JSON.stringify(s.arkCore), JSON.stringify(s.meta?.talents || {}),
    s.progress?.zone, s.progress?.floor, s.progress?.unlockedZones, JSON.stringify(s.progress?.bossCleared || []),
    (s.inventory || []).length, (s.squad?.members || []).length, s.squad?.nextId,
    JSON.stringify((s.squad?.members || []).map(m => [m.id, m.cls, JSON.stringify(m.gear || {})])),
    (s.combat?.enemies || []).map(e => `${e.id}:${Math.ceil(e.hp)}`).join(','),
    (s.events?.inbox || []).length, (s.log || []).length, JSON.stringify(s.settings || {}), hordeSig,
  ].join('|');
  // 只有建造 / 科技抽屉会把资源数字画进卡片，其余抽屉的签名不含资源，避免无谓重绘
  return openName === 'build' || openName === 'tech' ? `${base}|${res}` : base;
}
function scheduleDrawerFlush() {
  if (drawerFlushTimer) return;
  drawerFlushTimer = setTimeout(() => { drawerFlushTimer = 0; if (drawerPending) renderDrawer(true); }, 320);
}
function renderDrawer(force = false) {
  const host = document.querySelector('.drawer-body');
  if (!host || !openName) return;
  if (!force && !drawerInGesture) {
    if (drawerPointerDown || performance.now() - drawerLastInteract < 300) { drawerPending = true; scheduleDrawerFlush(); return; }
    const sig = drawerSignature();
    if (sig === lastDrawerSig) { drawerPending = false; return; }
    lastDrawerSig = sig;
  } else {
    lastDrawerSig = drawerSignature();
  }
  drawerPending = false;
  const keepScroll = host.scrollTop;
  host.textContent = '';
  if (openName === 'workforce') renderWorkforce(host);
  if (openName === 'goals') renderGoals(host);
  if (openName === 'combat') renderCombat(host);
  if (openName === 'build') renderBuild(host);
  if (openName === 'tech') renderTech(host);
  host.scrollTop = keepScroll;
}
function renderWorkforce(root) {
  const s = ctx.getState(), idle = idleSurvivors(s), assigned = totalAssigned(s), max = getMaxSurvivors(s);
  root.append(h('div', { class: 'row' },
    h('strong', { text: `人口 ${s.survivors}/${max} · 已分配 ${assigned} · 闲置 ${idle}` }),
    btn('广播招募 +1', 'recruitSurvivor'),
    h('span', { class: 'hint' }, `消耗 ${getRecruitCost(s)} 食物；动态扩编随营地阶段与奇观提升`),
    h('button', { type: 'button', class: 'btn', 'data-action': 'manual-balance', onclick: () => { ctx.action('manualBalance'); renderDrawer(true); } }, '一键均衡'),
    h('span', { class: 'hint' }, hasAuto(s, 'balance') ? '自动均衡已生效 · 仍可手动一键均衡' : '手动一键均衡 · 科技可解锁自动'),
  ));
  root.append(h('p', { class: 'hint', style: 'margin:6px 0 0' }, `岗位总人数永远不会超过当前总人口：已分配 ${assigned} 人 ≤ 人口 ${s.survivors} 人。`));
  const grid = h('div', { class: 'grid', style: 'margin-top:10px' });
  for (const j of JOBS) {
    const count = s.jobs[j] || 0;
    const plusBlocked = idle <= 0;
    const minusBlocked = count <= 0;
    const plusReason = plusBlocked ? '没有闲置人口，先招募幸存者' : '';
    const minusReason = minusBlocked ? '该岗位已无人可减' : '';
    const blocked = jobBlockReason.job === j ? jobBlockReason.text : '';
    grid.append(h('article', { class: 'card job-card', 'data-job-card': j },
      h('h3', {}, `${JOB_META[j].icon} ${JOB_META[j].name}`, h('b', { text: `${count}/${count + idle} 人` })),
      h('p', { text: jobDesc(j) }),
      h('p', { class: 'hint', text: j === 'technician' ? `上限来源：营地闲置人口（${eraLabel(2)}起才有产出）` : '上限来源：营地闲置人口' }),
      h('div', { class: 'actions' },
        h('button', {
          type: 'button', class: 'btn mini-btn' + (minusBlocked ? ' is-off' : ''), 'aria-disabled': String(minusBlocked), title: minusReason || '减少 1 人',
          onclick: () => { if (minusBlocked) { jobBlockReason = { job: j, text: minusReason }; renderDrawer(true); return; } jobBlockReason = { job: null, text: '' }; ctx.action('jobDelta', { job: j, delta: -1 }); renderDrawer(true); },
        }, '−'),
        h('button', {
          type: 'button', class: 'btn mini-btn' + (plusBlocked ? ' is-off' : ''), 'aria-disabled': String(plusBlocked), title: plusReason || '增加 1 人',
          onclick: () => { if (plusBlocked) { jobBlockReason = { job: j, text: plusReason }; renderDrawer(true); return; } jobBlockReason = { job: null, text: '' }; ctx.action('jobDelta', { job: j, delta: 1 }); renderDrawer(true); },
        }, '+'),
        h('span', { class: 'hint' }, blocked || (plusBlocked ? plusReason : '点击加减即时分配')),
      )));
  }
  root.append(grid, h('h3', { text: '营地运转策略' }), h('div', { class: 'row' }, [['normal', '标准 · 产出/消耗 100%'], ['overdrive', '超频 · 产出 +35% / 消耗 +25%'], ['eco', '节能 · 产出 −15% / 消耗 −30%']].map(([id, t]) => btn(t, 'setCampMode', { mode: id }, 'btn' + (s.campMode === id ? ' primary' : '')))));
  const tree = getTechTreeState(s); const auto = Object.values(tree).flat().filter(t => ['auto_farm', 'auto_balance', 'auto_advance', 'auto_dismantle', 'radio_ai'].includes(t.def.id));
  root.append(h('h3', { text: '自动化总控' }), h('div', { class: 'grid' }, auto.map(t => h('div', { class: 'card' }, h('h3', {}, t.def.name), h('p', { text: t.researched ? '已研究并生效' : '在「科技与迁徙」研究后解锁' })))));
}
function renderGoals(root) {
  const s = ctx.getState();
  const view = getGoalView(s);
  const list = h('ul', { class: 'goal-list' }, view.conditions.map(c => h('li', { class: c.done ? 'is-done' : 'is-pending', 'data-goal-cond': 'true' },
    h('span', { class: 'goal-mark', text: c.done ? '✓' : '·' }),
    h('span', { class: 'goal-text', text: c.text }),
    h('span', { class: 'goal-prog', text: `${c.cur}/${c.need}` }),
  )));
  const card = h('div', { class: 'card goal-card', 'data-goal-status': view.status },
    h('h3', {}, `目标 ${view.stageNo}/${view.total} · ${view.title}`, h('span', { class: 'hint', text: `${view.status === GOAL_STATUS.ALL_DONE ? '已全部完成' : view.status === GOAL_STATUS.READY_TO_CLAIM ? '可领取' : `还差 ${view.pending} 项`} · 新手引导阶段 ${view.stageNo}/${view.total}` })),
    view.conditions.length ? list : h('p', { text: '全部 18 个阶段目标均已完成，营地已经步入正轨，继续发展并准备大迁徙。' }),
    h('div', { class: 'row', style: 'margin-top:8px' },
      h('button', {
        type: 'button', class: 'btn primary goal-claim-btn', 'data-goal-claim': 'true', 'aria-disabled': String(!view.buttonEnabled),
        onclick: () => { if (!view.buttonEnabled) { ctx.toast?.(view.buttonText, 'bad'); return; } ctx.action('claimGoal'); renderDrawer(true); },
      }, view.buttonText),
      view.reward ? h('span', { class: 'hint', text: `奖励：${fmtExact(view.reward.amount)} ${NAMES[view.reward.key] || ''}` }) : null,
    ),
    view.nextTitle ? h('p', { class: 'hint goal-next', text: `下一阶段预告：${view.nextTitle}` }) : h('p', { class: 'hint goal-next', text: '已是最后一个阶段' }),
  );
  root.append(card);
  // v5.8 物资精炼转化：解锁条件写明营地时代口径，卡片内单行标明真实兑换比例（常量取自 engine/economy.js）
  const phase = getPhase(s);
  const convertLocked = phase < 2;
  const convertCard = (key, title, ratio, action, label, autoKey) => h('article', { class: 'card', 'data-convert-card': key },
    h('h3', {}, title),
    h('p', { class: 'hint ratio-line', 'data-ratio': key }, ratio),
    convertLocked ? h('p', { class: 'hint lock-line' }, `未开放 · ${eraUnlockText(2)}`) : null,
    btn(`${label} ×1`, action, { times: 1 }), ' ', btn(`${label} ×10`, action, { times: 10 }),
    h('label', {}, h('input', { type: 'checkbox', checked: !!s.converter[autoKey], onchange: e => ctx.action('setConverterAuto', { key: autoKey, enabled: e.target.checked }) }), ' 自动转化'));
  root.append(h('h3', { text: '物资精炼转化', style: 'margin-top:14px' }),
    h('p', { class: 'hint', 'data-convert-lock': convertLocked ? 'locked' : 'open' }, convertLocked ? eraUnlockText(2) : `${eraLabel(phase)} · 兑换比例见下方卡片`),
    h('div', { class: 'grid' },
      convertCard('scrap', '⚙️ 废料精炼', REFINE_RATIO, 'refineScrap', '精炼', 'autoScrap'),
      convertCard('chips', '💠 补给换芯片', CHIP_RATIO, 'convertChips', '转化', 'autoChips')));
}
function renderCombat(root) {
  const s = ctx.getState(), hv = ctx.getHorde(), hero = ctx.getHeroics();
  const tab = activeTab.combat || 'battle';
  root.append(tabs([['battle', '区域与防线'], ['squad', '小队与装备']], tab, () => renderDrawer()));
  if (tab === 'battle') {
    // v5.8：未研究「自动推进」时强制未勾选 + 禁用，并写明解锁条件（绝不显示「已勾选 + 置灰」的误导态）
    const advanceUnlocked = hasAuto(s, 'advance');
    root.append(h('div', { class: 'zone-grid' }, ZONES.map((z, i) => h('button', { type: 'button', class: i === s.progress.zone ? 'on' : '', disabled: i >= s.progress.unlockedZones, onclick: () => ctx.action('selectZone', { zone: i }) }, `T${i + 1} ${z.name}`))), h('div', { class: 'floor-grid' }, Array.from({ length: 10 }, (_, i) => h('button', { type: 'button', class: i + 1 === s.progress.floor ? 'on' : '', onclick: () => ctx.action('selectFloor', { floor: i + 1 }) }, `第 ${i + 1} 层`))), h('div', { class: 'row', style: 'margin:9px 0' }, h('label', { class: advanceUnlocked ? '' : 'is-locked' }, h('input', { type: 'checkbox', 'data-auto-advance': 'true', checked: advanceUnlocked && !!s.settings.autoAdvance, disabled: !advanceUnlocked, onchange: e => ctx.action('setAutoAdvance', { value: e.target.checked }) }), ' 自动推进'), btn('定位右侧防线', 'panDefense'), h('span', { class: 'hint', 'data-auto-advance-hint': 'true' }, advanceUnlocked ? '已研究科技「自动推进」· 可随时开关' : '需研究科技「自动推进」解锁'), h('span', { class: 'hint' }, '当前战力 · 点击地图丧尸可手动补刀')));
    // v5.8：面板内技能按钮与右下角防线快捷栏同源显示实时冷却秒数，冷却中置灰禁用；血月进行中按钮禁用 + 暗红进行中样式
    const hvActive = !!hv?.active;
    const skillBtn = (icon, label, action, cd) => h('button', {
      type: 'button', class: 'btn' + (cd > 0 ? ' is-cooling' : ''), disabled: cd > 0, 'data-panel-skill': action,
      onclick: () => { const r = ctx.action(action); renderDrawer(true); return r; },
    }, cd > 0 ? `${icon} ${label} (${cd}s)` : `${icon} ${label}`);
    root.append(h('div', { class: 'card', 'data-horde-card': 'true' }, h('h3', {}, '🩸 血月守城', h('span', { class: 'hint', text: hvActive ? `剩余 ${Math.ceil(hv.timeLeft)}s` : hv?.charge >= 180 ? '充能完毕' : `充能 ${Math.floor(hv?.charge || 0)}/180` })), h('div', { class: 'meter' }, h('i', { style: `width:${Math.min(100, (hv?.charge || 0) / 180 * 100)}%` })), h('div', { class: 'row' },
      h('button', {
        type: 'button', class: 'btn' + (hvActive ? ' is-running' : ' primary'), disabled: hvActive, 'data-horde-btn': 'true',
        onclick: () => { if (hvActive) return null; const r = ctx.action('startHorde'); renderDrawer(true); return r; },
      }, hvActive ? `血月进行中 (${Math.ceil(hv.timeLeft)}s)` : '拉响警报 · 开始血月'),
      skillBtn('🔥', '燃烧瓶', 'useMolotov', Math.ceil(hv?.molotovCd || 0)),
      skillBtn('✨', '照明弹', 'useFlare', Math.ceil(hv?.flareCd || 0)))));
    // v5.8：同名同血量的集火目标按钮补上序号短标签，避免两个「行尸 55/55」外观完全一样无法区分
    if (s.combat.enemies?.length) root.append(h('h3', { text: '目标集火' }), h('div', { class: 'row' }, s.combat.enemies.map((e, i) => h('button', {
      type: 'button', class: 'btn ghost', 'data-focus-index': String(i + 1), title: `集火第 ${i + 1} 个目标：${e.name}`,
      onclick: () => { const r = ctx.action('focusTarget', { index: i }); renderDrawer(true); return r; },
    }, `#${i + 1} ${e.boss ? '👑 ' : ''}${e.name} ${Math.ceil(e.hp)}/${e.maxHp}`))));
  } else {
    const mods = ctx.getMods();
    root.append(h('div', { class: 'row', style: 'margin-bottom:9px' }, btn('一键穿戴最强', 'equipBest', {}, 'btn primary'), btn('分解次品', 'dismantleJunk'), h('span', { class: 'hint' }, '点击背包装备穿戴到最合适队员；绿色为提升，红色为下降。同名装备词条随机浮动，评分按最合适队员计算')));
    root.append(h('div', { class: 'grid' }, s.squad.members.map(m => {
      const c = CLASSES[m.cls];
      return h('article', { class: 'card member-card' }, h('h3', {}, `${c.icon} ${m.name}`, h('span', { class: 'hint', text: c.name })), h('p', { text: `怒气 ${Math.floor(hero?.rage?.[m.id] || 0)}/100` }),
        h('div', { class: 'actions' }, btn('释放怒气爆发', 'triggerUltimate', { target: s.squad.members.indexOf(m) })),
        ...SLOTS.map(slot => {
          const it = m.gear[slot];
          return h('div', { class: 'gear-line' }, h('span', { class: 'gear-slot', text: SLOT_NAME_CN[slot] || slot }), h('span', { text: it ? `${itemName(it)} +${it.enh}` : '未装备' }));
        }),
        h('div', { class: 'actions' }, ['ranger', 'tank', 'medic', 'scavenger'].map(cls => h('button', {
          type: 'button',
          class: 'btn ghost' + (m.cls === cls ? ' on' : ''),
          'aria-pressed': String(m.cls === cls),
          'data-class-btn': cls,
          onclick: () => { ctx.action('changeClass', { memberId: m.id, cls }); renderDrawer(true); },
        }, CLASSES[cls].name))));
    })));
    root.append(h('h3', { text: `背包 ${s.inventory.length}/60` }), h('div', { class: 'grid' }, s.inventory.map(it => {
      let best = s.squad.members.map(mm => { const cur = mm.gear[it.slot]; return { mm, gain: itemScore(it, mm.cls, mods.enhancePowerMult) - (cur ? itemScore(cur, mm.cls, mods.enhancePowerMult) : 0) }; }).sort((a, b) => b.gain - a.gain)[0];
      return h('button', { type: 'button', class: 'card inventory-item', onclick: () => { ctx.action('equipItem', { itemId: it.id }); renderDrawer(true); } }, h('h3', {}, itemName(it), h('span', { class: 'hint', text: `+${it.enh}` })), h('div', { class: `gear-compare${best.gain < 0 ? ' neg' : ''}`, text: `${best.mm.name} ${best.gain >= 0 ? '提升' : '下降'} ${Math.round(best.gain)} 分` }), h('p', { text: statTextCn(getItemStats(it)) }));
    })));
  }
}
function renderBuild(root) {
  const s = ctx.getState();
  root.append(h('div', { class: 'row' }, h('span', { class: 'hint', text: '也可直接点击小镇建筑/施工基座；升级即时扣料并触发焊接火花。' }), h('span', {}, '购买数量：'), ...['x1', 'x10', 'max'].map(m => btn(m === 'max' ? '最大' : `×${m.slice(1)}`, 'setBuyMode', { mode: m }, 'btn' + (s.settings.buyAmount === m ? ' primary' : 'ghost')))));
  const grid = h('div', { class: 'grid', style: 'margin-top:10px' });
  const lockedItems = [];

  for (const def of BUILDINGS) {
    const u = getBuildingUnlockState(s, def.id);
    if (!u.unlocked) {
      lockedItems.push({ kind: 'building', def, u });
      continue;
    }
    const lv = s.buildings[def.id] || 0, q = quoteBuilding(s, def.id, s.settings.buyAmount || 'x1');
    const site = BUILDING_SITES[def.id];
    const badgeText = lv ? `Lv.${lv}` : '待建基座';
    grid.append(h('article', { class: `card${lv <= 0 ? ' is-foundation' : ''}`, 'data-building-card': def.id }, h('h3', {}, `${def.icon} ${def.name}`, h('span', { class: 'hint', text: badgeText })), h('p', { text: def.desc }), q.available ? costs(q.total) : h('p', { class: 'hint', text: `${eraLabel(def.phase)} 可开工` }), h('div', { class: 'actions' }, btn(`${lv ? '升级' : '建造'}${q.count > 1 ? ` ×${q.count}` : ''}`, 'buyBuilding', { id: def.id }, 'btn primary'), site ? btn('地图定位', 'focusBuilding', { id: def.id }, 'btn ghost') : null)));
  }
  for (const def of WONDERS) {
    const u = getBuildingUnlockState(s, def.id);
    if (!u.unlocked) {
      lockedItems.push({ kind: 'wonder', def, u });
      continue;
    }
    const q = quoteWonder(s, def.id), lv = q.lv;
    const badgeText = lv > 0 ? `${lv}/${def.maxLv} 阶` : '待建基座';
    grid.append(h('article', { class: `card${lv <= 0 ? ' is-foundation' : ''}`, 'data-wonder-card': def.id }, h('h3', {}, `${iconOf(def)} ${def.name}`, h('span', { class: 'hint', text: badgeText })), h('p', { text: def.desc }), h('p', { class: 'hint', text: q.currentText }), q.maxed ? null : q.available ? costs(q.cost) : h('p', { class: 'hint', text: `${eraLabel(def.phase)} 可开工` }), h('div', { class: 'actions' }, btn(q.maxed ? '已满阶' : lv ? '升阶' : '建成', 'buyWonder', { id: def.id }, 'btn primary'), btn('地图定位', 'focusBuilding', { id: def.id }, 'btn ghost'))));
  }
  root.append(grid);

  if (lockedItems.length) {
    const list = h('div', { class: 'locked-list' });
    for (const item of lockedItems) {
      const attrs = item.kind === 'wonder'
        ? { class: 'locked-row', 'data-wonder-card': item.def.id, 'data-locked': 'true' }
        : { class: 'locked-row', 'data-building-card': item.def.id, 'data-locked': 'true' };
      list.append(h('div', attrs,
        h('span', { class: 'locked-name', text: `${item.kind === 'wonder' ? iconOf(item.def) : item.def.icon} ${item.def.name}` }),
        h('span', { class: 'locked-reason', text: item.u.reason })
      ));
    }
    // v5.7：展开态存模块级 lockedSectionExpanded，跨 tick 重绘不再被重置；点击立即切换
    const summary = h('summary', { class: 'locked-summary' },
      h('span', { text: `尚未解锁（${lockedItems.length} 项）· 达成前置条件后自动开放` }),
      h('span', { class: 'locked-toggle', text: lockedSectionExpanded ? '收起' : '展开' }),
    );
    const details = h('details', { class: 'locked-disclosure' }, summary, list);
    details.open = lockedSectionExpanded;
    summary.addEventListener('click', e => {
      e.preventDefault();
      lockedSectionExpanded = !lockedSectionExpanded;
      renderDrawer(true);
    });
    root.append(details);
  }
}
function renderTech(root) {
  const s = ctx.getState(), tab = activeTab.tech || 'tech';
  root.append(tabs([['tech', '24 项科技'], ['migration', '大迁徙与方舟'], ['radio', '电台与设置'], ['guide', '？玩法指南']], tab, () => renderDrawer()));
  if (tab === 'tech') {
    for (const br of TECH_BRANCHES) root.append(h('h3', { text: `${br.icon} ${br.name}` }), h('div', { class: 'grid' }, TECHS.filter(t => t.branch === br.id).map(t => {
      const researched = s.techs.includes(t.id), req = (t.req || []).every(r => s.techs.includes(r));
      return h('article', { class: 'card', 'data-tech-card': t.id }, h('h3', {}, `${t.icon} ${t.name}`, t.permanentAcrossRuns ? h('span', { class: 'badge-perm', text: '✦ 跨轮永久' }) : h('span', { class: 'hint', text: researched ? '已掌握' : req ? '可研究' : '前置未满足' })), h('p', { text: techDesc(t) }), researched ? null : costs(t.cost), btn(researched ? '研究完成' : '研究', 'researchTech', { id: t.id }, 'btn primary'));
    })));
  } else if (tab === 'migration') {
    const p = checkPrestige(s);
    root.append(h('div', { class: 'card' }, h('h3', {}, `第 ${p.round} 轮 · 目标 ${p.targetLabel}`, h('span', { class: 'hint', text: `+${calcDustGain(s)} ☢` })), ...p.items.map(it => h('div', { class: 'statline' }, `${it.ok ? '✅' : '⬜'} ${it.label} · ${fmt(it.have)}/${fmt(it.need)}`)), btn('启动大迁徙', 'prestigeRequest', {}, 'btn primary')), h('h3', { text: '方舟核心强化 · 永久保留' }), h('div', { class: 'grid' }, getArkCoreStateList(s).map(a => h('article', { class: 'card', 'data-ark-core': a.key }, h('h3', {}, a.def.name, h('span', { class: 'hint', text: `Lv.${a.lv}` })), h('p', { text: a.nextDesc }), btn(`强化 · ${a.cost} 辐尘`, 'buyArkCore', { key: a.key }, 'btn primary')))), h('h3', { text: '车队天赋树' }), h('div', { class: 'grid' }, getTalentStateList(s).map(t => h('article', { class: 'card' }, h('h3', {}, t.def.name, h('span', { class: 'hint', text: `Lv.${t.lv}/${t.def.maxLv}` })), h('p', { text: t.nextDesc || t.desc }), btn(t.maxed ? '已满级' : `升级 · ${t.cost} 辐尘`, 'buyTalent', { id: t.def.id }, 'btn primary')))));
  } else if (tab === 'radio') {
    root.append(h('div', { class: 'row' }, btn('📻 无线电收件箱', 'openInbox'), btn(s.settings.sound ? '🔊 声音开启' : '🔇 声音关闭', 'toggleSound'), btn('⚙ 存档与设置', 'openSettings'), btn('导入存档', 'openSettings')), h('h3', { text: '无线电协议' }), h('div', { class: 'row' }, [['safe', '稳健'], ['balanced', '均衡'], ['bold', '进取']].map(([id, t]) => btn(t, 'setProtocol', { protocol: id }, 'btn' + (s.settings.radioProtocol === id ? ' primary' : 'ghost')))), h('p', { class: 'hint', text: '研究无线电自动协议后，新电报按所选策略自动结算。' }), h('h3', { text: '营地日志' }), h('div', {}, ...s.log.slice(-12).reverse().map(l => h('p', { class: 'hint', text: l.text }))));
  } else { root.append(h('div', { class: 'guide-list' }, h('ol', {}, h('li', {}, '拖动小镇或滚轮横向浏览；点击农田/施工牌可建造升级。'), h('li', {}, '农夫、取水员、拾荒工与技术员沿道路工作、搬运；每个小人对应一名真实幸存者。'), h('li', {}, '右侧是小队自动防线，点击丧尸补刀、点击空投箱领取物资。'), h('li', {}, '血月守城持续 30 秒，燃烧瓶灼烧公路，照明弹强化全队。'), h('li', {}, `进入${eraLabel(2)}后可精炼物资；研究 24 项科技并完成里程碑启动大迁徙。`), h('li', {}, '存档每 5 秒自动写入，离线收益与旧版存档完全沿用原引擎。'))), btn('关闭指南', 'closeDrawer', {}, 'btn primary')); }
}
function renderResourcePopover() {
  const s = ctx.getState(), rates = getRates(s), pop = document.getElementById('resource-popover'); pop.textContent = '';
  pop.append(h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:7px' }, h('strong', { text: `全镇资源 · 补给效率 ${Math.round(rates.eff * 100)}%` }), h('span', { class: 'hint', text: rates.tiers.newbieShield ? '新手储备保底生效中' : '补给按真实产销结算' })));
  const grid = h('div', { class: 'resource-detail-grid' });
  for (const [k, meta] of Object.entries(RESOURCES)) { if (meta.isCount) continue; const net = rates.net[k] || 0; grid.append(h('div', { class: `card res-${k}${k === 'food' || k === 'water' ? (rates.tiers[k] < 1 ? ' shortage' : '') : ''}` }, h('span', {}, meta.icon || '•', ' ', meta.name), h('b', { text: fmt(s.resources[k] || 0) }), h('small', { text: `${net >= 0 ? '+' : ''}${net.toFixed(2)}/s` }))); }
  pop.append(grid, h('p', { class: 'hint', style: 'margin:8px 0 0' }, `人口 ${s.survivors}/${getMaxSurvivors(s)} · 闲置 ${idleSurvivors(s)} · ${eraLabel(rates.phase)} · 点击铭牌可收起`));
}
/* v5.7 血月倒计时（极简三态：进行中红标 / 就绪 / 倒计时；「天」沿用底栏第 N 天的同一 300 秒口径） */
export function bloodMoonInfo(hv) {
  if (!hv) return null;
  if (hv.active) return { state: 'active', text: `血月 ${Math.ceil(hv.timeLeft)}s`, tone: 'active', secondsLeft: 0 };
  const remain = Math.max(0, (hv.chargeMax || 180) - (hv.charge || 0));
  if (remain <= 0.05) return { state: 'ready', text: '今晚血月', tone: 'ready', secondsLeft: 0 };
  const DAY = 300;
  if (remain >= DAY) return { state: 'count', text: `距血月 ${Math.ceil(remain / DAY)}天`, tone: 'count', secondsLeft: Math.ceil(remain) };
  return { state: 'count', text: `距血月 ${Math.max(1, Math.ceil(remain / 60))}分`, tone: 'count', secondsLeft: Math.ceil(remain) };
}

/* v5.7 展示层兜底：任何来源导致的岗位总数越界都在渲染前用合法引擎动作回收，绝不让界面显示「已分配 > 人口」 */
function reconcileJobs(s) {
  let guard = 0;
  while (totalAssigned(s) > s.survivors && guard++ < 64) {
    const j = ['technician', 'scavenger', 'water', 'farmer'].find(k => (s.jobs[k] || 0) > 0);
    if (!j) break;
    addJobCount(s, j, -1);
  }
}

export function renderPlaque() {
  const s = ctx.getState(), set = (id, text) => { const el = document.getElementById(id); if (el && el.textContent !== text) el.textContent = text; };
  reconcileJobs(s);
  set('day-line', String(Math.floor(s.runStats.playSec / 300) + 1)); set('plaque-pop', `${s.survivors}/${getMaxSurvivors(s)}`);
  // v6.0 闲置人力：0 人低存在感灰显，> 0 立刻高亮提醒
  const idle = idleSurvivors(s);
  set('idle-badge', String(idle));
  const idleBadge = document.getElementById('idle-badge');
  if (idleBadge) idleBadge.dataset.tone = idle > 0 ? 'idle-alert' : 'idle-zero';
  document.getElementById('btn-workforce')?.setAttribute('data-idle', idle > 0 ? 'alert' : 'zero');
  for (const k of ['scrap', 'food', 'water', 'power']) {
    const el = document.getElementById(`plaque-${k}`);
    if (el) { el.textContent = fmt(s.resources[k] || 0); el.title = `${NAMES[k]} ${fmtExact(s.resources[k] || 0)}`; }
  }
  // 目标角标：与面板 / 主按钮 100% 同源（getGoalView）
  const gv = getGoalView(s);
  const badge = document.getElementById('goal-badge');
  if (badge) { badge.textContent = gv.badgeText; badge.dataset.tone = gv.badgeTone; badge.title = zhText(gv.status === GOAL_STATUS.ALL_DONE ? '全部阶段已完成' : gv.status === GOAL_STATUS.READY_TO_CLAIM ? '阶段奖励可领取' : `当前阶段 ${gv.stageNo}/${gv.total}：${gv.title}`); }
  const rates = getRates(s);
  for (const k of ['food', 'water', 'power']) document.querySelector(`#resource-plaque .res-${k}`)?.classList.toggle('shortage', rates.tiers[k] < 1);
  // v5.7 电力为 0 的轻提示（悬停 / 点击电力数值即可看到）
  const powerZero = (s.resources.power || 0) < 0.5;
  const powerEl = document.querySelector('#resource-plaque .res-power');
  if (powerEl) { powerEl.dataset.zero = String(powerZero); powerEl.title = powerZero ? '电力为 0 · 建造风能电站后开始供电' : `电力 ${fmtExact(s.resources.power || 0)}`; }
  if (!powerZero) { const tip = document.getElementById('power-tip'); if (tip && !tip.hidden) tip.hidden = true; }
  // v6.0 资源栏 5 项补完整悬停与无障碍说明（人口 / 废料 / 食物 / 净水 / 电力）
  {
    const popEl = document.querySelector('#resource-plaque .pop');
    if (popEl) {
      const t = `人口 ${s.survivors}/${getMaxSurvivors(s)}（幸存者总数 / 营房上限）`;
      popEl.title = t;
      popEl.setAttribute('aria-label', t);
    }
    for (const k of ['scrap', 'food', 'water', 'power']) {
      const span = document.querySelector(`#resource-plaque .res-${k}`);
      if (!span) continue;
      const val = s.resources[k] || 0;
      const t = k === 'power' && val < 0.5 ? '电力 0（建造聚变矩阵后供电）' : `${NAMES[k]} ${fmt(val)}`;
      span.title = t;
      span.setAttribute('aria-label', t);
    }
  }
  syncWeatherButton();
  const hv = ctx.getHorde(); document.body.classList.toggle('horde-active', !!hv?.active);
  // v5.8：血月进行中左侧只保留一条最清晰醒目的状态条（moon-pill），原 horde-banner 重复倒计时永久合并隐藏
  const banner = document.getElementById('horde-banner'); if (banner) banner.hidden = true;
  const defensePct = hv?.active && hv.defenseMax > 0 ? Math.max(0, Math.round(hv.defense / hv.defenseMax * 100)) : null;
  // v5.7 血月倒计时（顶部栏极简胶囊）
  const moon = bloodMoonInfo(hv);
  const pill = document.getElementById('moon-pill');
  if (pill) {
    pill.hidden = !moon;
    if (moon) {
      pill.textContent = moon.text;
      pill.dataset.tone = moon.tone;
      pill.title = moon.state === 'active' ? `血月守城进行中 · 防线 ${defensePct ?? 100}%` : moon.state === 'ready' ? '血月已充能完毕，可在「战况与血月」拉响警报' : `约 ${moon.secondsLeft} 秒后血月充能完毕`;
      // 防线百分比走 ::after 伪元素（不进 textContent），与倒计时合并为同一条状态条
      if (defensePct !== null) pill.dataset.defense = ` · 防线 ${defensePct}%`; else delete pill.dataset.defense;
    }
  }
  // v5.7 怒气大招满充能：右侧防线导航 + 快捷条大招按钮加克制琥珀呼吸
  const hero = ctx.getHeroics?.();
  let maxRage = 0;
  for (const m of s.squad?.members || []) maxRage = Math.max(maxRage, hero?.rage?.[m.id] || 0);
  const ultReady = maxRage >= (hero?.rageMax || 100) - 0.1;
  document.querySelector('[data-pan="defense"]')?.classList.toggle('is-ult-ready', ultReady);
  document.getElementById('dsb-ult')?.classList.toggle('is-ult-ready', ultReady);
  syncDefenseSkillBar();
  syncMicroBar(s, moon);
  if (openName) renderDrawer(); if (!document.getElementById('resource-popover').hidden) renderResourcePopover();
  if (bubbleId) renderBubble();
  syncBuildingLabels();
  if (hoveredId) renderHoverTip();
}

/* ───────── v5.7 桌面陪伴：1× / 1.5× 拉近缩放 + 极简观赏模式 ───────── */
function syncMicroBar(s, moon) {
  const bar = document.getElementById('micro-bar');
  if (!bar) return;
  bar.hidden = !watchMode;
  if (!watchMode) return;
  const parts = [
    `人口 ${s.survivors}/${getMaxSurvivors(s)}`,
    `废料 ${fmt(s.resources.scrap || 0)}`,
    `食物 ${fmt(s.resources.food || 0)}`,
    `净水 ${fmt(s.resources.water || 0)}`,
    `电力 ${fmt(s.resources.power || 0)}`,
  ];
  if (moon) parts.push(moon.text);
  const key = parts.join('|');
  if (bar.dataset.key === key) return;
  bar.dataset.key = key;
  bar.textContent = '';
  for (const p of parts) bar.append(h('span', { text: p }));
}
export function setZoomScale(v, persist = true) {
  zoomScale = v === 1.5 ? 1.5 : 1;
  document.body.dataset.zoom = String(zoomScale);
  const b = document.getElementById('btn-zoom');
  if (b) {
    b.textContent = zoomScale === 1.5 ? '1.5×' : '1×';
    b.setAttribute('aria-pressed', String(zoomScale === 1.5));
    b.dataset.zoom = String(zoomScale);
    // v6.0：明确「画面缩放」而非游戏倍速
    const tip = zoomScale === 1.5 ? '画面缩放：当前 1.5× 近景（点击切换 1× 全景）' : '画面缩放：当前 1× 全景（点击切换 1.5× 近景）';
    b.title = tip;
    b.setAttribute('aria-label', tip);
  }
  if (persist) { try { localStorage.setItem(ZOOM_STORAGE_KEY, String(zoomScale)); } catch {} }
  syncDrawerSafeTop();
  ctx?.refreshCanvas?.();
}
export function getZoomScale() { return zoomScale; }
export function setWatchMode(v, persist = true) {
  watchMode = !!v;
  document.body.classList.toggle('watch-mode', watchMode);
  if (!watchMode) document.body.classList.remove('watch-peek');
  const b = document.getElementById('btn-watch');
  if (b) { b.setAttribute('aria-pressed', String(watchMode)); b.dataset.watch = String(watchMode); }
  if (persist) { try { localStorage.setItem(WATCH_STORAGE_KEY, watchMode ? '1' : '0'); } catch {} }
  syncDrawerSafeTop();
  if (ctx) { syncMicroBar(ctx.getState(), bloodMoonInfo(ctx.getHorde?.())); syncBuildingLabels(); }
}
export function getWatchMode() { return watchMode; }

function getBuildingSummary(id, s) {
  const meta = BUILDING_LABEL_META[id];
  if (!meta) return { name: id, lvText: '', role: '', color: '#95a0ad', purpose: '', stat: '', unbuilt: false };
  const isWonder = meta.kind === 'wonder';
  const isBuilding = meta.kind === 'building';
  const lv = isWonder ? (s.wonders?.[id] || 0) : isBuilding ? (s.buildings?.[id] || 0) : -1;
  const unbuilt = (isWonder || isBuilding) && lv <= 0;
  const def = isWonder ? WONDERS.find(w => w.id === id) : isBuilding ? BUILDINGS.find(x => x.id === id) : null;
  const lvText = isWonder ? (lv > 0 ? `${lv}/${def?.maxLv || 5}阶` : '') : isBuilding ? (lv > 0 ? `Lv.${lv}` : '') : '';

  let stat = '';
  if (isWonder) {
    const q = quoteWonder(s, id);
    stat = q?.currentText || (lv > 0 ? `当前 ${lv} 阶生效中` : `${eraLabel(def?.phase || 2)} 解锁建造`);
  } else if (id === 'ark') {
    stat = lv > 0 ? `当前：全局产出 +${lv * 25}% · 迁徙辐尘 +${lv * 15}%` : '未建造：建成后全局产出 +25%';
  } else if (id === 'tactical') {
    const out = lv > 0 ? `芯片 +${((def?.output?.chips || 0.002) * lv).toFixed(3)}/s` : '未建造';
    stat = lv > 0 ? `当前：全队攻血 +${lv * 8}% · ${out}` : '建成后每级全队攻血 +8%';
  } else if (isBuilding && def) {
    const outEntries = Object.entries(def.output || {});
    if (outEntries.length && lv > 0) {
      const rates = getRates(s);
      stat = '当前：' + outEntries.map(([k, base]) => {
        const net = rates.net?.[k];
        const est = Number.isFinite(net) ? `${net >= 0 ? '+' : ''}${net.toFixed(2)}/s` : `+${(base * lv).toFixed(2)}/s`;
        return `${NAMES[k] || k}净值 ${est}`;
      }).join(' · ');
    } else if (lv <= 0) {
      stat = `${eraLabel(def.phase)} 可建造 · 基础产出 ${(Object.entries(def.output || {}).map(([k]) => NAMES[k] || k).join('/')) || '全局加成'}`;
    }
  } else if (id === 'warehouse') {
    stat = `当前人口 ${s.survivors}/${getMaxSurvivors(s)} · 汇总全镇物资`;
  } else if (id === 'barracks') {
    stat = `居住人数 ${s.survivors}/${getMaxSurvivors(s)} · 闲置 ${idleSurvivors(s)}`;
  } else if (id === 'defense') {
    const hv = ctx.getHorde?.();
    stat = hv?.active ? `血月守城中 · 防线 ${Math.max(0, Math.round(hv.defense / hv.defenseMax * 100))}%` : `驻守小队 ${s.squad?.members?.length || 0} 人 · 自动机炮就绪`;
  }

  return {
    id,
    name: unbuilt && meta.unbuiltName ? meta.unbuiltName : meta.name,
    fullName: meta.name,
    lv,
    lvText,
    role: meta.role,
    color: meta.color,
    purpose: meta.purpose,
    stat,
    unbuilt,
    kind: meta.kind,
    drawer: meta.drawer,
    cta: meta.cta,
  };
}

function ensureLabelNodes() {
  const host = document.getElementById('building-labels');
  if (!host) return null;
  if (labelNodes.size === LABEL_ORDER.length) return host;
  host.textContent = '';
  for (const id of LABEL_ORDER) {
    const meta = BUILDING_LABEL_META[id];
    const stem = document.createElement('i');
    stem.className = 'b-stem';
    stem.dataset.stemFor = id;
    stem.hidden = true;

    const btnEl = document.createElement('button');
    btnEl.type = 'button';
    btnEl.className = 'b-label';
    btnEl.dataset.buildingLabel = id;
    btnEl.style.setProperty('--role-color', meta.color);
    btnEl.setAttribute('aria-label', `${meta.name}：${meta.role}`);

    const nameRow = document.createElement('span');
    nameRow.className = 'b-label-name';
    const nameText = document.createElement('span');
    nameText.className = 'b-label-title';
    const lvText = document.createElement('span');
    lvText.className = 'b-label-lv';
    nameRow.append(nameText, lvText);

    const roleRow = document.createElement('span');
    roleRow.className = 'b-label-role';
    roleRow.textContent = meta.role;

    btnEl.append(nameRow, roleRow);
    btnEl.addEventListener('click', e => {
      e.stopPropagation();
      openBuildingBubble(id);
    });
    btnEl.addEventListener('pointerenter', () => setHoveredBuilding(id));
    btnEl.addEventListener('pointerleave', () => { if (hoveredId === id) setHoveredBuilding(null); });
    btnEl.addEventListener('focus', () => setHoveredBuilding(id));
    btnEl.addEventListener('blur', () => { if (hoveredId === id) setHoveredBuilding(null); });

    host.append(stem, btnEl);
    labelNodes.set(id, { btnEl, stem, nameText, lvText, w: 72, h: 30 });
  }
  return host;
}

const rectOverlap = (a, b, gx = 6, gy = 4) =>
  a.x - gx < b.x + b.w && a.x + a.w + gx > b.x && a.y - gy < b.y + b.h && a.y + a.h + gy > b.y;

export function syncBuildingLabels() {
  if (!ctx || !labelsEnabled) return;
  const host = ensureLabelNodes();
  if (!host) return;
  const s = ctx.getState();
  const d = ctx.canvasDebug?.();
  if (!d || !d.width || !d.zoom) return;

  const strip = host.parentElement;
  const stripW = d.width;
  const stripH = d.height || strip.clientHeight || 320;
  const z = d.zoom;
  const off = d.offset;

  // 1) 文本变更时更新 DOM 并测量真实宽高（避免每帧 layout thrash）
  const textKey = LABEL_ORDER.map(id => {
    const u = getBuildingUnlockState(s, id);
    return `${id}:${u.state}:${u.visualTier}:${s.buildings?.[id] || 0}:${s.wonders?.[id] || 0}`;
  }).join('|') + `|${stripW < 500 ? 'm' : 'd'}`;
  const needMeasure = textKey !== lastLabelTextKey;
  if (needMeasure) {
    lastLabelTextKey = textKey;
    for (const id of LABEL_ORDER) {
      const node = labelNodes.get(id);
      const u = getBuildingUnlockState(s, id);
      if (u.state === 'locked') {
        node.btnEl.hidden = true;
        node.stem.hidden = true;
        continue;
      }
      const info = getBuildingSummary(id, s);
      node.nameText.textContent = zhText(info.name);
      node.lvText.textContent = zhText(info.lvText);
      node.lvText.hidden = !info.lvText;
      node.btnEl.classList.toggle('is-unbuilt', !!info.unbuilt);
      node.btnEl.setAttribute('aria-label', `${info.fullName}${info.lvText ? ' ' + info.lvText : ''}：${info.role}`);
    }
    for (const id of LABEL_ORDER) {
      const node = labelNodes.get(id);
      const u = getBuildingUnlockState(s, id);
      if (u.state === 'locked') continue;
      node.btnEl.hidden = false;
      const r = node.btnEl.getBoundingClientRect();
      if (r.width > 0) {
        node.w = Math.ceil(r.width);
        node.h = Math.ceil(r.height);
      }
    }
  }

  // 2) 计算左上快捷定位条 / 血月横幅避让区，以及底部操作栏安全上沿
  const obstacles = [];
  const nav = document.querySelector('.town-nav');
  const hordeBanner = document.getElementById('horde-banner');
  const skillBar = document.getElementById('defense-skill-bar');
  const moonPill = document.getElementById('moon-pill');
  const microBar = document.getElementById('micro-bar');
  const stripRect = strip.getBoundingClientRect();
  for (const el of [nav, hordeBanner, skillBar, moonPill, microBar]) {
    if (!el || el.hidden) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      obstacles.push({ x: r.left - stripRect.left, y: r.top - stripRect.top, w: r.width, h: r.height });
    }
  }

  const bottomSafe = stripW <= 760 ? stripH - 92 : stripH - 64;
  const maxLabelBottom = Math.min(bottomSafe, Math.round(152 * z) - 24);
  const minTop = 8;

  // 2b) 建筑立面避让区（屏幕空间）：铭牌不得压住「其它建筑」的立面（营房压仓库这类穿帮）
  // 世界坐标立面按状态签名缓存，避免每帧重复计算解锁态
  if (textKey !== lastFacadeKey) {
    lastFacadeKey = textKey;
    facadeWorld = getBuildingFacadeRects(s);
  }
  const facades = facadeWorld.map(f => ({
    id: f.id,
    x: (f.x - off) * z,
    y: f.y * z,
    w: f.w * z,
    h: f.h * z,
  }));

  // 3) 收集当前视口内的可见建筑锚点（未解锁地块不挂铭牌）
  const items = [];
  for (const id of LABEL_ORDER) {
    const node = labelNodes.get(id);
    const u = getBuildingUnlockState(s, id);
    if (u.state === 'locked') {
      node.btnEl.hidden = true;
      node.stem.hidden = true;
      continue;
    }
    node.btnEl.classList.toggle('is-active', bubbleId === id || hoveredId === id);
    const anchorFn = BUILDING_LABEL_ANCHORS[id];
    if (!anchorFn) { node.btnEl.hidden = true; node.stem.hidden = true; continue; }
    const pt = anchorFn(s);
    const ax = (pt.x - off) * z;
    const ay = pt.y * z;
    if (ax < -10 || ax > stripW + 10) {
      node.btnEl.hidden = true;
      node.stem.hidden = true;
      continue;
    }
    items.push({ id, node, ax, ay, w: node.w, h: node.h });
  }

  // 4) 贪心错层防碰撞排布：优先紧贴屋顶上方，遇碰撞自动上抬或微幅横向错位，确保 0 重叠
  const placed = [];
  const gapX = stripW <= 500 ? 4 : 6;
  const gapY = 4;

  // 按锚点 X 排序，但屋顶高的建筑（如方舟/净水塔）优先占位
  items.sort((a, b) => a.ax - b.ax || a.ay - b.ay);

  for (const it of items) {
    const stemBase = 10;
    const idealX = Math.max(4, Math.min(stripW - it.w - 4, Math.round(it.ax - it.w / 2)));
    const idealY = Math.max(minTop, Math.min(maxLabelBottom - it.h, Math.round(it.ay - it.h - stemBase)));
    // 自身立面不算障碍（铭牌本来就贴在自家屋顶上方），其它建筑立面一律避让；
    // 先按水平范围粗筛，减少逐候选矩形的比较开销
    const otherFacades = facades.filter(f => f.id !== it.id && f.x < idealX + it.w + 96 && f.x + f.w > idealX - 96);

    let chosen = null;
    const xOffsets = [0, -14, 14, -28, 28, -42, 42, -56, 56, -70, 70];
    const yStep = it.h + gapY;

    outer:
    for (let tier = 0; tier < 10; tier++) {
      const cy = idealY - tier * yStep;
      if (cy < minTop) continue;
      for (const dx of xOffsets) {
        const cx = Math.max(4, Math.min(stripW - it.w - 4, idealX + dx));
        const rect = { x: cx, y: cy, w: it.w, h: it.h };
        if (obstacles.some(o => rectOverlap(rect, o, 4, 4))) continue;
        if (otherFacades.some(f => rectOverlap(rect, f, 2, 2))) continue;
        if (placed.some(p => rectOverlap(rect, p, gapX, gapY))) continue;
        chosen = rect;
        break outer;
      }
    }

    // 兜底：若上方已满，向下一层安全空位找
    if (!chosen) {
      for (let cy = minTop; cy <= maxLabelBottom - it.h; cy += 4) {
        for (const dx of [0, -18, 18, -36, 36, -54, 54, -72, 72, -90, 90]) {
          const cx = Math.max(4, Math.min(stripW - it.w - 4, idealX + dx));
          const rect = { x: cx, y: cy, w: it.w, h: it.h };
          if (obstacles.some(o => rectOverlap(rect, o, 3, 3))) continue;
          if (otherFacades.some(f => rectOverlap(rect, f, 2, 2))) continue;
          if (placed.some(p => rectOverlap(rect, p, 3, 2))) continue;
          chosen = rect;
          break;
        }
        if (chosen) break;
      }
    }

    if (!chosen) {
      // 极窄屏极端拥挤时隐藏超额铭牌，宁可少显也绝不叠字
      it.node.btnEl.hidden = true;
      it.node.stem.hidden = true;
      continue;
    }

    placed.push(chosen);
    it.node.btnEl.hidden = false;
    it.node.btnEl.style.transform = `translate3d(${chosen.x}px, ${chosen.y}px, 0)`;

    const stemX = Math.round(Math.max(chosen.x + 6, Math.min(chosen.x + chosen.w - 6, it.ax)));
    const stemTop = chosen.y + chosen.h;
    const stemH = Math.max(0, Math.round(it.ay - stemTop));
    if (stemH >= 3 && stemH <= 140) {
      it.node.stem.hidden = false;
      it.node.stem.style.transform = `translate3d(${stemX}px, ${stemTop}px, 0)`;
      it.node.stem.style.height = `${stemH}px`;
    } else {
      it.node.stem.hidden = true;
    }
  }
}

/* ───────── v6.1 伴侣鼓舞极简状态胶囊（仅 buff 生效时出现，无 buff 彻底隐藏） ───────── */
let companionPillEl = null;
function companionPill() {
  if (!companionPillEl) {
    const el = document.createElement('span');
    el.id = 'companion-buff-pill';
    el.className = 'companion-buff-pill';
    el.setAttribute('role', 'status');
    el.hidden = true;
    document.querySelector('.town-strip')?.append(el);
    companionPillEl = el;
  }
  return companionPillEl;
}
/** 数值 100% 来自引擎视图：buffMult → 百分比、buffSec → 剩余秒数。 */
export function syncCompanionPill(view) {
  const el = companionPill();
  if (!el) return;
  const sec = Math.ceil(Number(view?.buffSec) || 0);
  if (sec > 0) {
    const pct = Math.round(((Number(view?.buffMult) || 1) - 1) * 100);
    const text = `伴侣鼓舞 +${pct}% · ${sec}s`;
    if (el.textContent !== text) el.textContent = text;
    if (el.hidden) el.hidden = false;
  } else if (!el.hidden) {
    el.hidden = true;
  }
}

/* ───────── v5.6 营地小人极简暗色名牌（悬停 / 点击挥手回应） ───────── */let villagerHoverInfo = null;
let villagerPinInfo = null;
let villagerGreet = '';
let villagerTipKey = '';

function villagerTipEl() {
  let el = document.getElementById('villager-tip');
  if (!el) {
    el = document.createElement('div');
    el.id = 'villager-tip';
    el.className = 'villager-tip';
    el.setAttribute('role', 'status');
    el.hidden = true;
    document.querySelector('.town-strip')?.append(el);
  }
  return el;
}

export function setHoveredVillager(info) {
  villagerHoverInfo = info || null;
  syncVillagerTip();
}

export function clickVillager(info) {
  if (!info) return;
  villagerPinInfo = info;
  villagerGreet = info.greet || '';
  syncVillagerTip();
}

export function anchorVillager(info) {
  if (!info) return;
  if (villagerHoverInfo && villagerHoverInfo.id === info.id) villagerHoverInfo = info;
  if (villagerPinInfo && villagerPinInfo.id === info.id) villagerPinInfo = { ...villagerPinInfo, ...info };
  syncVillagerTip();
}

export function endVillagerPin() {
  villagerPinInfo = null;
  villagerGreet = '';
  syncVillagerTip();
}

function syncVillagerTip() {
  if (!ctx) return;
  const el = villagerTipEl();
  // 点击钉住的小人优先（保证名牌与招呼语指向刚被点击的那位），其次才是悬停
  const info = villagerPinInfo || villagerHoverInfo;
  if (!info) {
    el.hidden = true;
    villagerTipKey = '';
    return;
  }
  const greet = villagerPinInfo && villagerPinInfo.id === info.id ? villagerGreet : '';
  const key = `${info.id}|${info.text}|${greet}`;
  if (key !== villagerTipKey) {
    villagerTipKey = key;
    el.textContent = '';
    el.append(h('span', { class: 'vt-text', text: info.text }));
    if (greet) el.append(h('span', { class: 'vt-greet', text: `「${greet}」` }));
  }
  el.hidden = false;
  positionVillagerTip(el, info);
}

function positionVillagerTip(el, info) {
  const d = ctx.canvasDebug?.();
  if (!d || !d.zoom) return;
  const strip = el.parentElement;
  const stripRect = strip.getBoundingClientRect();
  const w = el.offsetWidth || 168;
  const hgt = el.offsetHeight || 20;
  const x = (info.x - d.offset) * d.zoom;
  const headTop = (info.footY - info.renderH) * d.zoom;
  const left = Math.max(6, Math.min(d.width - w - 6, Math.round(x - w / 2)));
  const labelRects = [...document.querySelectorAll('.b-label')]
    .filter(n => !n.hidden && n.offsetParent !== null)
    .map(n => {
      const r = n.getBoundingClientRect();
      return { x: r.left - stripRect.left, y: r.top - stripRect.top, w: r.width, h: r.height };
    });
  const collides = (y) => labelRects.some(r => left < r.x + r.w && left + w > r.x && y < r.y + r.h && y + hgt > r.y);
  const candidates = [
    Math.round(headTop - hgt - 6),
    Math.round(headTop - hgt - 30),
    Math.round(info.footY * d.zoom + 6),
  ];
  let top = candidates[0];
  for (const c of candidates) {
    if (c < 4 || c + hgt > stripRect.height - 4) continue;
    top = c;
    if (!collides(c)) break;
  }
  el.style.left = `${left}px`;
  el.style.top = `${Math.max(4, Math.min(stripRect.height - hgt - 4, top))}px`;
}

export function setHoveredBuilding(id) {
  if (hoveredId === id) return;
  hoveredId = id || null;
  const tip = document.getElementById('building-hover-tip');
  if (!tip) return;
  if (!hoveredId || bubbleId === hoveredId) {
    tip.hidden = true;
    syncBuildingLabels();
    return;
  }
  renderHoverTip();
  positionHoverTip();
  syncBuildingLabels();
}

function renderHoverTip() {
  const tip = document.getElementById('building-hover-tip');
  if (!tip || !hoveredId || !ctx) return;
  const info = getBuildingSummary(hoveredId, ctx.getState());
  tip.textContent = '';
  tip.style.setProperty('--role-color', info.color);
  tip.append(
    h('div', { class: 'bht-head' },
      h('span', { text: info.fullName }),
      info.lvText ? h('span', { class: 'bht-lv', text: info.lvText }) : null
    ),
    h('div', { class: 'bht-desc', text: info.purpose }),
    info.stat ? h('div', { class: 'bht-stat', text: info.stat }) : null
  );
  tip.hidden = false;
}

function positionHoverTip() {
  const tip = document.getElementById('building-hover-tip');
  if (!tip || tip.hidden || !hoveredId || !ctx) return;
  const anchorFn = BUILDING_LABEL_ANCHORS[hoveredId];
  const d = ctx.canvasDebug?.();
  if (!anchorFn || !d) return;
  const pt = anchorFn(ctx.getState());
  const strip = tip.parentElement;
  const stripW = d.width || strip.clientWidth;
  const stripH = d.height || strip.clientHeight;
  const x = (pt.x - d.offset) * d.zoom;
  const y = pt.y * d.zoom;
  const tw = tip.offsetWidth || 210;
  const th = tip.offsetHeight || 72;
  tip.style.left = Math.max(8, Math.min(stripW - tw - 8, Math.round(x - tw / 2))) + 'px';
  const preferTop = y - th - 14;
  tip.style.top = Math.max(8, Math.min(stripH - th - 66, preferTop < 8 ? Math.round(y + 18) : Math.round(preferTop))) + 'px';
}

export function openBuildingBubble(id) {
  if (id && ctx && getBuildingUnlockState(ctx.getState(), id).state === 'locked') {
    bubbleId = null;
    setTownSelection(null);
    const b = document.getElementById('building-bubble');
    if (b) b.hidden = true;
    syncBuildingLabels();
    return;
  }
  bubbleId = id;
  if (id) setHoveredBuilding(null);
  const b = document.getElementById('building-bubble');
  b.hidden = !id;
  setTownSelection(id);
  if (id) { renderBubble(); positionBubble(); }
  syncBuildingLabels();
}
export function closeBubble() {
  bubbleId = null;
  setTownSelection(null);
  document.getElementById('building-bubble').hidden = true;
  syncBuildingLabels();
}
function positionBubble() {
  const b = document.getElementById('building-bubble'), d = ctx.canvasDebug();
  if (!b || b.hidden || !bubbleId || !d) return;
  const anchorFn = BUILDING_LABEL_ANCHORS[bubbleId];
  const site = BUILDING_SITES[bubbleId];
  const pt = anchorFn ? anchorFn(ctx.getState()) : site ? { x: site.x + site.w / 2, y: site.y } : null;
  if (!pt) return;
  const x = (pt.x - d.offset) * d.zoom;
  const y = pt.y * d.zoom;
  const bw = b.offsetWidth || 256;
  const bh = b.offsetHeight || 120;
  b.style.left = Math.max(8, Math.min(window.innerWidth - bw - 8, Math.round(x - bw / 2))) + 'px';
  const preferTop = y - bh - 14;
  const top = preferTop >= 8 ? preferTop : y + 14;
  b.style.top = Math.max(8, Math.min(b.parentElement.clientHeight - bh - 62, Math.round(top))) + 'px';
}
function renderBubble() {
  const s = ctx.getState(), b = document.getElementById('building-bubble');
  if (!bubbleId) return;
  b.textContent = '';
  const info = getBuildingSummary(bubbleId, s);
  b.style.setProperty('--role-color', info.color);

  const isWonder = info.kind === 'wonder';
  const isBuilding = info.kind === 'building';
  const isInfo = info.kind === 'info';
  const def = isWonder ? WONDERS.find(w => w.id === bubbleId) : isBuilding ? BUILDINGS.find(x => x.id === bubbleId) : null;
  const lv = info.lv;
  const q = isWonder ? quoteWonder(s, bubbleId) : isBuilding ? quoteBuilding(s, bubbleId, 'x1') : null;
  const lvBadge = isWonder ? (lv ? `${lv}/${def?.maxLv || 5} 阶` : '未建造') : isBuilding ? (lv ? `Lv.${lv}` : '未建造') : info.role;

  b.append(
    h('div', { class: 'bubble-title' },
      h('span', { text: info.fullName }),
      h('span', { class: 'bubble-level', text: lvBadge })
    ),
    h('div', { class: 'bubble-purpose', text: info.purpose }),
    info.stat ? h('div', { class: 'bubble-output', text: info.stat }) : null,
    q ? ((q.available || (isWonder && q.available)) ? costs(q.cost || q.total) : h('div', { class: 'hint', text: eraUnlockText(def.phase) })) : null,
    h('button', {
      type: 'button',
      class: 'bubble-btn',
      disabled: isInfo ? !info.drawer : q && (!q.available || !q.affordable || q.maxed),
      onclick: () => {
        if (isInfo) {
          if (info.drawer) { openDrawer(info.drawer); closeBubble(); }
          return;
        }
        const r = ctx.action(isWonder ? 'buyWonder' : 'buyBuilding', { id: bubbleId });
        if (r?.ok) addTownUpgrade(bubbleId, r.level || r.lv);
      },
    }, isInfo ? (info.cta || '仓库运转中') : q?.maxed ? '已满阶' : lv ? '升级建筑' : '建造建筑')
  );
  b.onclick = e => e.stopPropagation();
}
export function syncDefenseSkillBar() {
  const bar = document.getElementById('defense-skill-bar');
  if (!bar || !ctx) return;
  const s = ctx.getState();
  const d = ctx.canvasDebug?.();
  const hv = ctx.getHorde?.();
  const hero = ctx.getHeroics?.();
  // 当防线进入视野（BARRICADE_X 1142 可见）或血月尸潮进行中时显示
  const viewRight = d ? d.offset + d.width / (d.zoom || 1) : 1344;
  const show = !!hv?.active || viewRight >= 1110;
  bar.hidden = !show;
  if (!show) return;

  const stageEl = document.getElementById('dsb-stage');
  if (stageEl) {
    const z = (s.progress?.zone || 0) + 1;
    const f = s.progress?.floor || 1;
    const zoneName = ZONES[z - 1]?.name || '未知战区';
    stageEl.textContent = hv?.active ? `血月 T${z}·${f}层` : `防线 T${z}·${f}层`;
    // v6.0：悬停直接展示完整中文区域名与层数
    const tip = `当前防线战区：T${z} ${zoneName} · 第 ${f} 层`;
    stageEl.title = tip;
    stageEl.setAttribute('aria-label', tip);
  }

  const updateBtn = (btnId, cdId, cdLeft, cdMax, activeLeft, isReady) => {
    const b = document.getElementById(btnId);
    const cd = document.getElementById(cdId);
    if (!b || !cd) return;
    const cooling = cdLeft > 0.05;
    b.classList.toggle('is-active', activeLeft > 0.05);
    b.classList.toggle('is-cooling', cooling);
    b.classList.toggle('is-ready', !cooling && isReady);
    const pct = cooling && cdMax > 0 ? Math.max(0, Math.min(100, (1 - cdLeft / cdMax) * 100)) : (isReady ? 100 : 0);
    b.style.setProperty('--cd-pct', `${pct.toFixed(0)}%`);
    cd.textContent = cooling ? `${Math.ceil(cdLeft)}s` : (activeLeft > 0.05 ? '生效' : '');
  };

  updateBtn('dsb-molotov', 'dsb-molotov-cd', hv?.molotovCd || 0, hv?.molotovCdMax || 12, hv?.molotovLeft || 0, !!hv?.active);
  updateBtn('dsb-flare', 'dsb-flare-cd', hv?.flareCd || 0, hv?.flareCdMax || 15, hv?.flareLeft || 0, !!hv?.active);

  const members = s.squad?.members || [];
  let maxRage = 0;
  for (const m of members) maxRage = Math.max(maxRage, hero?.rage?.[m.id] || 0);
  const ultReady = maxRage >= (hero?.rageMax || 100) - 0.1;
  const ultBtn = document.getElementById('dsb-ult');
  const ultCd = document.getElementById('dsb-ult-cd');
  if (ultBtn && ultCd) {
    ultBtn.classList.toggle('is-ready', ultReady);
    ultBtn.style.setProperty('--cd-pct', `${Math.min(100, maxRage).toFixed(0)}%`);
    ultCd.textContent = ultReady ? '就绪' : `${Math.floor(maxRage)}%`;
  }
}

export { positionBubble };
