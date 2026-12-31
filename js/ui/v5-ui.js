// v5 管理抽屉：仅展示与分发 engine 动作，所有数值由原配置/公式给出。
import { BUILDINGS } from '../config/buildings.js';
import { WONDERS } from '../config/wonders.js';
import { TECHS, TECH_BRANCHES } from '../config/tech.js';
import { ZONES } from '../config/zones.js';
import { RESOURCES } from '../config/resources.js';
import { GOALS, goalDone } from '../config/goals.js';
import { CLASSES, SLOTS, itemScore, getItemStats } from '../config/gear.js';
import { TALENTS } from '../config/prestige.js';
import { JOBS, JOB_META, getMaxSurvivors } from '../engine/state.js';
import { quoteBuilding, quoteWonder, idleSurvivors, getRates, getRecruitCost, getPhase, hasAuto } from '../engine/economy.js';
import { checkPrestige, calcDustGain, getTechTreeState, getArkCoreStateList, getTalentStateList } from '../engine/game.js';
import { canChooseEvent } from '../engine/events.js';
import { BUILDING_SITES, BUILDING_LABEL_ANCHORS, addTownUpgrade, setTownSelection } from './town-canvas.js';
import { getBuildingUnlockState } from './unlock-state.js';
import { itemName } from '../engine/loot.js';

const NAMES = { food: '食物', water: '净水', scrap: '废料', power: '电力', parts: '零件', data: '数据', chips: '芯片', dust: '辐尘' };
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

let ctx = null, openName = null, activeTab = {}, bubbleId = null, hoveredId = null;
let labelsEnabled = true;
const labelNodes = new Map();
let lastLabelTextKey = '';
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v;
    else if (k === 'onclick' || k === 'oninput' || k === 'onchange') el.addEventListener(k.slice(2), v);
    else if (k === 'disabled' || k === 'checked') el[k] = !!v; else el.setAttribute(k, String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const fmt = n => n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : Math.floor(n).toLocaleString('zh-CN');
const costs = (cost = {}) => h('div', { class: 'costs' }, Object.entries(cost).map(([k, n]) => {
  const lack = Math.max(0, n - (ctx.getState().resources[k] || 0));
  return h('span', { class: `cost-chip res-${k}${lack > 0 ? ' insufficient' : ''}`, title: lack ? `缺 ${fmt(lack)}` : '' }, `${NAMES[k] || k} ${fmt(n)}${lack > 0 ? ` · 缺 ${fmt(lack)}` : ''}`);
}));
const btn = (label, action, payload = {}, cls = 'btn') => h('button', { type: 'button', class: cls, onclick: () => ctx.action(action, payload) }, label);
export function initV5UI(context) {
  ctx = context;
  paintIcons();
  try {
    const saved = localStorage.getItem(LABEL_STORAGE_KEY);
    labelsEnabled = saved === null ? true : saved !== '0';
  } catch { labelsEnabled = true; }
  setLabelsVisible(labelsEnabled, false);
  bind();
  syncBuildingLabels();
}
function bind() {
  document.querySelectorAll('[data-drawer]').forEach(b => b.addEventListener('click', () => openDrawer(b.dataset.drawer)));
  document.querySelectorAll('[data-pan]').forEach(b => b.addEventListener('click', () => ctx.pan(b.dataset.pan)));
  document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.getElementById('btn-transparent').addEventListener('click', () => setTransparent(document.body.dataset.transparent !== 'true'));
  document.getElementById('btn-labels')?.addEventListener('click', () => setLabelsVisible(!labelsEnabled, true));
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
  window.addEventListener('resize', () => { syncBuildingLabels(); positionBubble(); positionHoverTip(); });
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
export function setMode(mode) { if (!['day', 'dusk', 'dark', 'full'].includes(mode)) return; document.body.dataset.mode = mode; document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === mode)); ctx.refreshCanvas(); }
export function setTransparent(v) { document.body.dataset.transparent = String(!!v); const b = document.getElementById('btn-transparent'); b.dataset.transparent = String(!!v); b.setAttribute('aria-pressed', String(!!v)); }
export function openDrawer(name) { openName = name; document.body.classList.add('drawer-open'); const host = document.getElementById('drawer-host'); host.textContent = ''; const titles = { workforce: '人力与营地运转', goals: '目标与物资转化', combat: '战况与血月', build: '建造与奇观', tech: '科技与迁徙' }; const d = h('section', { class: 'drawer', 'data-drawer-panel': name, role: 'dialog', 'aria-modal': 'false', 'aria-label': titles[name] }); d.append(h('header', { class: 'drawer-head' }, h('h2', { text: titles[name] }), h('button', { class: 'drawer-close', type: 'button', 'aria-label': '关闭抽屉', onclick: closeDrawer }, '×')), h('div', { class: 'drawer-body' })); host.append(d); renderDrawer(); }
export function closeDrawer() { openName = null; document.body.classList.remove('drawer-open'); document.getElementById('drawer-host').textContent = ''; }
export function getOpenDrawer() { return openName; }
function tabs(names, current, set) { return h('div', { class: 'drawer-tabs' }, names.map(([id, text]) => h('button', { type: 'button', class: id === current ? 'on' : '', onclick: () => { activeTab[openName] = id; set(id); } }, text))); }
function renderDrawer() { const host = document.querySelector('.drawer-body'); if (!host || !openName) return; host.textContent = ''; if (openName === 'workforce') renderWorkforce(host); if (openName === 'goals') renderGoals(host); if (openName === 'combat') renderCombat(host); if (openName === 'build') renderBuild(host); if (openName === 'tech') renderTech(host); }
function renderWorkforce(root) {
  const s = ctx.getState(), idle = idleSurvivors(s);
  root.append(h('div', { class: 'row' }, h('strong', { text: `人口 ${s.survivors}/${getMaxSurvivors(s)} · 闲置 ${idle}` }), btn('广播招募 +1', 'recruitSurvivor'), h('span', { class: 'hint' }, `消耗 ${getRecruitCost(s)} 食物；动态扩编随营地阶段与奇观提升`), btn('一键均衡', 'autoBalance')));
  const grid = h('div', { class: 'grid', style: 'margin-top:12px' });
  for (const j of JOBS) grid.append(h('article', { class: 'card' }, h('h3', {}, `${JOB_META[j].icon} ${JOB_META[j].name}`, h('b', { text: s.jobs[j] || 0 })), h('p', { text: JOB_META[j].desc }), h('div', { class: 'actions' }, btn('−', 'jobDelta', { job: j, delta: -1 }, 'btn mini-btn'), btn('+', 'jobDelta', { job: j, delta: 1 }, 'btn mini-btn'), h('span', { class: 'hint' }, '点击加减即时分配'))));
  root.append(grid, h('h3', { text: '营地运转策略' }), h('div', { class: 'row' }, [['normal', '标准 · 产出/消耗 100%'], ['overdrive', '超频 · 产出 +35% / 消耗 +25%'], ['eco', '节能 · 产出 −15% / 消耗 −30%']].map(([id, t]) => btn(t, 'setCampMode', { mode: id }, 'btn' + (s.campMode === id ? ' primary' : '')))));
  const tree = getTechTreeState(s); const auto = Object.values(tree).flat().filter(t => ['auto_farm', 'auto_balance', 'auto_advance', 'auto_dismantle', 'radio_ai'].includes(t.def.id));
  root.append(h('h3', { text: '自动化总控' }), h('div', { class: 'grid' }, auto.map(t => h('div', { class: 'card' }, h('h3', {}, t.def.name), h('p', { text: t.researched ? '已研究并生效' : '在「科技与迁徙」研究后解锁' })))));
}
function renderGoals(root) {
  const s = ctx.getState(), i = Math.min(GOALS.length - 1, s.goals.current || 0), g = GOALS[i];
  root.append(h('div', { class: 'card' }, h('h3', {}, `阶段 ${i + 1}/${GOALS.length} · ${g?.name || '全部目标完成'}`), h('p', { text: g?.desc || '营地已经步入正轨，继续发展并准备大迁徙。' }), g ? h('div', { class: 'row' }, btn(goalDone(g, s) ? '领取目标奖励' : '目标尚未达成', 'claimGoal', {}, 'btn primary'), h('span', { class: 'hint' }, `奖励：${fmt(g.reward?.amount || 0)} ${NAMES[g.reward?.key] || ''}`)) : null));
  root.append(h('h3', { text: '物资精炼转化', style: 'margin-top:14px' }), h('p', { class: 'hint' }, getPhase(s) < 2 ? 'Phase 2 解锁物资精炼转化' : '500 废料 → 20 零件；2,000 食物 + 2,000 净水 → 2 芯片。'), h('div', { class: 'grid' },
    h('article', { class: 'card' }, h('h3', {}, '⚙️ 废料精炼'), btn('精炼 ×1', 'refineScrap', { times: 1 }), ' ', btn('精炼 ×10', 'refineScrap', { times: 10 }), h('label', {}, h('input', { type: 'checkbox', checked: !!s.converter.autoScrap, onchange: e => ctx.action('setConverterAuto', { key: 'autoScrap', enabled: e.target.checked }) }), ' 自动转化')),
    h('article', { class: 'card' }, h('h3', {}, '💠 补给换芯片'), btn('转化 ×1', 'convertChips', { times: 1 }), ' ', btn('转化 ×10', 'convertChips', { times: 10 }), h('label', {}, h('input', { type: 'checkbox', checked: !!s.converter.autoChips, onchange: e => ctx.action('setConverterAuto', { key: 'autoChips', enabled: e.target.checked }) }), ' 自动转化'))));
}
function renderCombat(root) {
  const s = ctx.getState(), hv = ctx.getHorde(), hero = ctx.getHeroics();
  const tab = activeTab.combat || 'battle';
  root.append(tabs([['battle', '区域与防线'], ['squad', '小队与装备']], tab, () => renderDrawer()));
  if (tab === 'battle') {
    root.append(h('div', { class: 'zone-grid' }, ZONES.map((z, i) => h('button', { type: 'button', class: i === s.progress.zone ? 'on' : '', disabled: i >= s.progress.unlockedZones, onclick: () => ctx.action('selectZone', { zone: i }) }, `T${i + 1} ${z.name}`))), h('div', { class: 'floor-grid' }, Array.from({ length: 10 }, (_, i) => h('button', { type: 'button', class: i + 1 === s.progress.floor ? 'on' : '', onclick: () => ctx.action('selectFloor', { floor: i + 1 }) }, `第 ${i + 1} 层`))), h('div', { class: 'row', style: 'margin:9px 0' }, h('label', {}, h('input', { type: 'checkbox', checked: !!s.settings.autoAdvance, disabled: !hasAuto(s, 'advance'), onchange: e => ctx.action('setAutoAdvance', { value: e.target.checked }) }), ' 自动推进'), btn('定位右侧防线', 'panDefense'), h('span', { class: 'hint' }, `当前战力 · 点击地图丧尸可手动补刀`)));
    root.append(h('div', { class: 'card' }, h('h3', {}, '🩸 血月守城', h('span', { class: 'hint', text: hv?.active ? `剩余 ${Math.ceil(hv.timeLeft)}s` : hv?.charge >= 180 ? '充能完毕' : `充能 ${Math.floor(hv?.charge || 0)}/180` })), h('div', { class: 'meter' }, h('i', { style: `width:${Math.min(100, (hv?.charge || 0) / 180 * 100)}%` })), h('div', { class: 'row' }, btn(hv?.active ? '血月进行中' : '拉响警报 · 开始血月', 'startHorde', {}, 'btn primary'), btn('🔥 燃烧瓶', 'useMolotov'), btn('✨ 照明弹', 'useFlare'))));
    if (s.combat.enemies?.length) root.append(h('h3', { text: '目标集火' }), h('div', { class: 'row' }, s.combat.enemies.map((e, i) => btn(`${e.boss ? '👑 ' : ''}${e.name} ${Math.ceil(e.hp)}/${e.maxHp}`, 'focusTarget', { index: i }, 'btn ghost'))));
  } else {
    const mods = ctx.getMods();
    root.append(h('div', { class: 'row', style: 'margin-bottom:9px' }, btn('一键穿戴最强', 'equipBest', {}, 'btn primary'), btn('分解次品', 'dismantleJunk'), h('span', { class: 'hint' }, '点击背包装备穿戴到最合适队员；绿色为提升，红色为下降')));
    root.append(h('div', { class: 'grid' }, s.squad.members.map(m => {
      const c = CLASSES[m.cls];
      return h('article', { class: 'card member-card' }, h('h3', {}, `${c.icon} ${m.name}`, h('span', { class: 'hint', text: c.name })), h('p', { text: `怒气 ${Math.floor(hero?.rage?.[m.id] || 0)}/100` }), btn('释放大招', 'triggerUltimate', { target: s.squad.members.indexOf(m) }), ...SLOTS.map(slot => {
        const it = m.gear[slot]; return h('div', { class: 'gear-line' }, h('span', { text: slot }), h('span', { text: it ? `${itemName(it)} +${it.enh}` : '未装备' }));
      }), ...['ranger', 'tank', 'medic', 'scavenger'].map(cls => btn(CLASSES[cls].name, 'changeClass', { memberId: m.id, cls }, 'btn ghost mini-btn')));
    })));
    root.append(h('h3', { text: `背包 ${s.inventory.length}/60` }), h('div', { class: 'grid' }, s.inventory.map(it => {
      let best = s.squad.members.map(mm => { const cur = mm.gear[it.slot]; return { mm, gain: itemScore(it, mm.cls, mods.enhancePowerMult) - (cur ? itemScore(cur, mm.cls, mods.enhancePowerMult) : 0) }; }).sort((a, b) => b.gain - a.gain)[0];
      return h('button', { type: 'button', class: 'card inventory-item', onclick: () => ctx.action('equipItem', { itemId: it.id }) }, h('h3', {}, itemName(it), h('span', { class: 'hint', text: `+${it.enh}` })), h('div', { class: `gear-compare${best.gain < 0 ? ' neg' : ''}`, text: `${best.mm.name} ${best.gain >= 0 ? '提升' : '下降'} ${Math.round(best.gain)} 分` }), h('p', { text: Object.entries(getItemStats(it)).filter(([, v]) => v).map(([k, v]) => `${k} +${Math.round(v)}`).join(' · ') }));
    })));
  }
}
function renderBuild(root) {
  const s = ctx.getState();
  const prevDetails = root.querySelector('.locked-disclosure');
  const keepOpen = prevDetails ? prevDetails.open : false;
  root.append(h('div', { class: 'row' }, h('span', { class: 'hint', text: '也可直接点击小镇建筑/施工基座；升级即时扣料并触发焊接火花。' }), h('span', {}, '购买数量：'), ...['x1', 'x10', 'max'].map(m => btn(m === 'max' ? 'MAX' : `×${m.slice(1)}`, 'setBuyMode', { mode: m }, 'btn' + (s.settings.buyAmount === m ? ' primary' : 'ghost')))));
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
    grid.append(h('article', { class: `card${lv <= 0 ? ' is-foundation' : ''}`, 'data-building-card': def.id }, h('h3', {}, `${def.icon} ${def.name}`, h('span', { class: 'hint', text: badgeText })), h('p', { text: def.desc }), q.available ? costs(q.total) : h('p', { class: 'hint', text: `Phase ${def.phase} 可开工` }), h('div', { class: 'actions' }, btn(`${lv ? '升级' : '建造'}${q.count > 1 ? ` ×${q.count}` : ''}`, 'buyBuilding', { id: def.id }, 'btn primary'), site ? btn('地图定位', 'focusBuilding', { id: def.id }, 'btn ghost') : null)));
  }
  for (const def of WONDERS) {
    const u = getBuildingUnlockState(s, def.id);
    if (!u.unlocked) {
      lockedItems.push({ kind: 'wonder', def, u });
      continue;
    }
    const q = quoteWonder(s, def.id), lv = q.lv;
    const badgeText = lv > 0 ? `${lv}/${def.maxLv} 阶` : '待建基座';
    grid.append(h('article', { class: `card${lv <= 0 ? ' is-foundation' : ''}`, 'data-wonder-card': def.id }, h('h3', {}, `${iconOf(def)} ${def.name}`, h('span', { class: 'hint', text: badgeText })), h('p', { text: def.desc }), h('p', { class: 'hint', text: q.currentText }), q.maxed ? null : q.available ? costs(q.cost) : h('p', { class: 'hint', text: `Phase ${def.phase} 可开工` }), h('div', { class: 'actions' }, btn(q.maxed ? '已满阶' : lv ? '升阶' : '建成', 'buyWonder', { id: def.id }, 'btn primary'), btn('地图定位', 'focusBuilding', { id: def.id }, 'btn ghost'))));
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
    const details = h('details', { class: 'locked-disclosure' },
      h('summary', { class: 'locked-summary', text: `尚未解锁（${lockedItems.length} 项）· 达成前置条件后自动开放` }),
      list
    );
    if (keepOpen) details.open = true;
    root.append(details);
  }
}
function renderTech(root) {
  const s = ctx.getState(), tab = activeTab.tech || 'tech';
  root.append(tabs([['tech', '24 项科技'], ['migration', '大迁徙与方舟'], ['radio', '电台与设置'], ['guide', '？玩法指南']], tab, () => renderDrawer()));
  if (tab === 'tech') {
    for (const br of TECH_BRANCHES) root.append(h('h3', { text: `${br.icon} ${br.name}` }), h('div', { class: 'grid' }, TECHS.filter(t => t.branch === br.id).map(t => {
      const researched = s.techs.includes(t.id), req = (t.req || []).every(r => s.techs.includes(r));
      return h('article', { class: 'card', 'data-tech-card': t.id }, h('h3', {}, `${t.icon} ${t.name}`, t.permanentAcrossRuns ? h('span', { class: 'badge-perm', text: '✦ 跨轮永久' }) : h('span', { class: 'hint', text: researched ? '已掌握' : req ? '可研究' : '前置未满足' })), h('p', { text: t.desc }), researched ? null : costs(t.cost), btn(researched ? '研究完成' : '研究', 'researchTech', { id: t.id }, 'btn primary'));
    })));
  } else if (tab === 'migration') {
    const p = checkPrestige(s);
    root.append(h('div', { class: 'card' }, h('h3', {}, `第 ${p.round} 轮 · 目标 ${p.targetLabel}`, h('span', { class: 'hint', text: `+${calcDustGain(s)} ☢` })), ...p.items.map(it => h('div', { class: 'statline' }, `${it.ok ? '✅' : '⬜'} ${it.label} · ${fmt(it.have)}/${fmt(it.need)}`)), btn('启动大迁徙', 'prestigeRequest', {}, 'btn primary')), h('h3', { text: '方舟核心强化 · 永久保留' }), h('div', { class: 'grid' }, getArkCoreStateList(s).map(a => h('article', { class: 'card', 'data-ark-core': a.key }, h('h3', {}, a.def.name, h('span', { class: 'hint', text: `Lv.${a.lv}` })), h('p', { text: a.nextDesc }), btn(`强化 · ${a.cost} 辐尘`, 'buyArkCore', { key: a.key }, 'btn primary')))), h('h3', { text: '车队天赋树' }), h('div', { class: 'grid' }, getTalentStateList(s).map(t => h('article', { class: 'card' }, h('h3', {}, t.def.name, h('span', { class: 'hint', text: `Lv.${t.lv}/${t.def.maxLv}` })), h('p', { text: t.nextDesc || t.desc }), btn(t.maxed ? '已满级' : `升级 · ${t.cost} 辐尘`, 'buyTalent', { id: t.def.id }, 'btn primary')))));
  } else if (tab === 'radio') {
    root.append(h('div', { class: 'row' }, btn('📻 无线电收件箱', 'openInbox'), btn(s.settings.sound ? '🔊 声音开启' : '🔇 声音关闭', 'toggleSound'), btn('⚙ 存档与设置', 'openSettings'), btn('导入存档', 'openSettings')), h('h3', { text: '无线电协议' }), h('div', { class: 'row' }, [['safe', '稳健'], ['balanced', '均衡'], ['bold', '进取']].map(([id, t]) => btn(t, 'setProtocol', { protocol: id }, 'btn' + (s.settings.radioProtocol === id ? ' primary' : 'ghost')))), h('p', { class: 'hint', text: '研究无线电自动协议后，新电报按所选策略自动结算。' }), h('h3', { text: '营地日志' }), h('div', {}, ...s.log.slice(-12).reverse().map(l => h('p', { class: 'hint', text: l.text }))));
  } else { root.append(h('div', { class: 'guide-list' }, h('ol', {}, h('li', {}, '拖动小镇或滚轮横向浏览；点击农田/施工牌可建造升级。'), h('li', {}, '农夫、取水员、拾荒工与技术员沿道路工作、搬运；每个小人对应一名真实幸存者。'), h('li', {}, '右侧是小队自动防线，点击丧尸补刀、点击空投箱领取物资。'), h('li', {}, '血月守城持续 30 秒，燃烧瓶灼烧公路，照明弹强化全队。'), h('li', {}, '建造 Phase 2 工坊后可精炼物资；研究 24 项科技并完成里程碑启动大迁徙。'), h('li', {}, '存档每 5 秒自动写入，离线收益与旧版存档完全沿用原引擎。'))), btn('关闭指南', 'closeDrawer', {}, 'btn primary')); }
}
function renderResourcePopover() {
  const s = ctx.getState(), rates = getRates(s), pop = document.getElementById('resource-popover'); pop.textContent = '';
  pop.append(h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:7px' }, h('strong', { text: `全镇资源 · 补给效率 ${Math.round(rates.eff * 100)}%` }), h('span', { class: 'hint', text: rates.tiers.newbieShield ? '新手储备保底生效中' : '补给按真实产销结算' })));
  const grid = h('div', { class: 'resource-detail-grid' });
  for (const [k, meta] of Object.entries(RESOURCES)) { if (meta.isCount) continue; const net = rates.net[k] || 0; grid.append(h('div', { class: `card res-${k}${k === 'food' || k === 'water' ? (rates.tiers[k] < 1 ? ' shortage' : '') : ''}` }, h('span', {}, meta.icon || '•', ' ', meta.name), h('b', { text: fmt(s.resources[k] || 0) }), h('small', { text: `${net >= 0 ? '+' : ''}${net.toFixed(2)}/s` }))); }
  pop.append(grid, h('p', { class: 'hint', style: 'margin:8px 0 0' }, `人口 ${s.survivors}/${getMaxSurvivors(s)} · 闲置 ${idleSurvivors(s)} · 阶段 Phase ${rates.phase} · 点击铭牌可收起`));
}
export function renderPlaque() {
  const s = ctx.getState(), set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
  set('day-line', Math.floor(s.runStats.playSec / 300) + 1); set('plaque-pop', `${s.survivors}/${getMaxSurvivors(s)}`); set('idle-badge', idleSurvivors(s));
  for (const k of ['scrap', 'food', 'water', 'power']) set(`plaque-${k}`, fmt(s.resources[k] || 0));
  const g = GOALS[Math.min(GOALS.length - 1, s.goals.current || 0)]; set('goal-badge', g ? `${goalDone(g, s) ? '✓' : s.goals.current + 1}/${GOALS.length}` : '✓');
  const rates = getRates(s);
  for (const k of ['food', 'water', 'power']) document.querySelector(`#resource-plaque .res-${k}`)?.classList.toggle('shortage', rates.tiers[k] < 1);
  const hv = ctx.getHorde(); document.body.classList.toggle('horde-active', !!hv?.active); const banner = document.getElementById('horde-banner'); banner.hidden = !hv?.active; if (hv?.active) { set('horde-time', Math.ceil(hv.timeLeft)); set('horde-defense', Math.max(0, Math.round(hv.defense / hv.defenseMax * 100))); }
  syncDefenseSkillBar();
  if (openName) renderDrawer(); if (!document.getElementById('resource-popover').hidden) renderResourcePopover();
  if (bubbleId) renderBubble();
  syncBuildingLabels();
  if (hoveredId) renderHoverTip();
}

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
    stat = q?.currentText || (lv > 0 ? `当前 ${lv} 阶生效中` : `Phase ${def?.phase || 2} 解锁建造`);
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
      stat = `Phase ${def.phase} 可建造 · 基础产出 ${(Object.entries(def.output || {}).map(([k]) => NAMES[k] || k).join('/')) || '全局加成'}`;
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
      node.nameText.textContent = info.name;
      node.lvText.textContent = info.lvText;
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
  const stripRect = strip.getBoundingClientRect();
  for (const el of [nav, hordeBanner, skillBar]) {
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

    let chosen = null;
    const xOffsets = [0, -14, 14, -28, 28, -42, 42];
    const yStep = it.h + gapY;

    outer:
    for (let tier = 0; tier < 6; tier++) {
      const cy = idealY - tier * yStep;
      if (cy < minTop) continue;
      for (const dx of xOffsets) {
        const cx = Math.max(4, Math.min(stripW - it.w - 4, idealX + dx));
        const rect = { x: cx, y: cy, w: it.w, h: it.h };
        if (obstacles.some(o => rectOverlap(rect, o, 4, 4))) continue;
        if (placed.some(p => rectOverlap(rect, p, gapX, gapY))) continue;
        chosen = rect;
        break outer;
      }
    }

    // 兜底：若上方已满，向下一层安全空位找
    if (!chosen) {
      for (let cy = minTop; cy <= maxLabelBottom - it.h; cy += 4) {
        for (const dx of [0, -18, 18, -36, 36, -54, 54, -72, 72]) {
          const cx = Math.max(4, Math.min(stripW - it.w - 4, idealX + dx));
          const rect = { x: cx, y: cy, w: it.w, h: it.h };
          if (obstacles.some(o => rectOverlap(rect, o, 3, 3))) continue;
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

/* ───────── v5.6 营地小人极简暗色名牌（悬停 / 点击挥手回应） ───────── */
let villagerHoverInfo = null;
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
    q ? ((q.available || (isWonder && q.available)) ? costs(q.cost || q.total) : h('div', { class: 'hint', text: `Phase ${def.phase} 解锁` })) : null,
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
    stageEl.textContent = hv?.active ? `血月 T${z}·${f}层` : `T${z}·${f}层`;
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
