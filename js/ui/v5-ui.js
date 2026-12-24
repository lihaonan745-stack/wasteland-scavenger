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
import { BUILDING_SITES, addTownUpgrade, setTownSelection } from './town-canvas.js';
import { itemName } from '../engine/loot.js';

const NAMES = { food: '食物', water: '净水', scrap: '废料', power: '电力', parts: '零件', data: '数据', chips: '芯片', dust: '辐尘' };
// 奇观配置的 icon 是主题 key（water / bolt / satellite），直接渲染会泄漏英文，这里统一换成像素风图标。
const ICON_FIX = { water: '💧', bolt: '⚡', satellite: '📡', power: '⚡', data: '📡', food: '🌾', scrap: '⚙️' };
const iconOf = def => ICON_FIX[def?.icon] || def?.icon || '📦';

/* ───────── 像素小图标（内联 SVG，crispEdges）：木牌 / 铭牌 / 主题胶囊统一像素源 ───────── */
const PAL = { '#': '#2a1f18', h: '#f2c94a', s: '#f0c79c', c: '#5c8f4a', b: '#4f5f7a', w: '#fff7e0', r: '#cf5148', d: '#8a5a3a', g: '#6aa844', y: '#f8c94a', o: '#f08a34', q: '#8d9499', k: '#5a6470', x: '#57bfe2', t: '#b9e27c' };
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
};
function iconSvg(rows, px = 2) {
  const n = rows[0].length; let out = '';
  rows.forEach((row, y) => { let x = 0; while (x < row.length) { const c = row[x]; if (c === '.') { x++; continue; } let w = 1; while (x + w < row.length && row[x + w] === c) w++; out += `<rect x="${x}" y="${y}" width="${w}" height="1" fill="${PAL[c] || '#2a1f18'}"/>`; x += w; } });
  return `<svg class="px-icon" viewBox="0 0 ${n} ${rows.length}" width="${n * px}" height="${rows.length * px}" shape-rendering="crispEdges" aria-hidden="true">${out}</svg>`;
}
function paintIcons() { document.querySelectorAll('[data-icon]').forEach(el => { const k = el.dataset.icon; if (ICONS[k]) el.innerHTML = iconSvg(ICONS[k]); }); }
let ctx = null, openName = null, activeTab = {}, bubbleId = null;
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
export function initV5UI(context) { ctx = context; paintIcons(); bind(); }
function bind() {
  document.querySelectorAll('[data-drawer]').forEach(b => b.addEventListener('click', () => openDrawer(b.dataset.drawer)));
  document.querySelectorAll('[data-pan]').forEach(b => b.addEventListener('click', () => ctx.pan(b.dataset.pan)));
  document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.getElementById('btn-transparent').addEventListener('click', () => setTransparent(document.body.dataset.transparent !== 'true'));
  document.getElementById('resource-plaque').addEventListener('click', () => {
    const pop = document.getElementById('resource-popover'); pop.hidden = !pop.hidden; if (!pop.hidden) renderResourcePopover();
  });
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('.drawer') && !e.target.closest('[data-drawer]')) closeDrawer();
    if (!e.target.closest('#resource-popover') && !e.target.closest('#resource-plaque')) document.getElementById('resource-popover').hidden = true;
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeDrawer(); closeBubble(); document.getElementById('resource-popover').hidden = true; } });
}
export function setMode(mode) { if (!['day', 'dusk', 'dark', 'full'].includes(mode)) return; document.body.dataset.mode = mode; document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === mode)); ctx.refreshCanvas(); }
export function setTransparent(v) { document.body.dataset.transparent = String(!!v); const b = document.getElementById('btn-transparent'); b.dataset.transparent = String(!!v); b.setAttribute('aria-pressed', String(!!v)); }
export function openDrawer(name) { openName = name; document.body.classList.add('drawer-open'); const host = document.getElementById('drawer-host'); host.textContent = ''; const titles = { workforce: '👷 人力与营地运转', goals: '📋 目标与物资转化', combat: '⚔ 战况与血月', build: '🏠 建造与奇观', tech: '🔬 科技与迁徙' }; const d = h('section', { class: 'drawer', 'data-drawer-panel': name, role: 'dialog', 'aria-modal': 'false', 'aria-label': titles[name] }); d.append(h('header', { class: 'drawer-head' }, h('h2', { text: titles[name] }), h('button', { class: 'drawer-close', type: 'button', 'aria-label': '关闭抽屉', onclick: closeDrawer }, '✕')), h('div', { class: 'drawer-body' })); host.append(d); renderDrawer(); }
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
  root.append(h('div', { class: 'row' }, h('span', { class: 'hint', text: '也可直接点击小镇建筑/施工牌；升级即时扣料并触发像素火花。' }), h('span', {}, '购买数量：'), ...['x1', 'x10', 'max'].map(m => btn(m === 'max' ? 'MAX' : `×${m.slice(1)}`, 'setBuyMode', { mode: m }, 'btn' + (s.settings.buyAmount === m ? ' primary' : 'ghost')))));
  const grid = h('div', { class: 'grid', style: 'margin-top:10px' });
  for (const def of BUILDINGS) {
    const lv = s.buildings[def.id] || 0, q = quoteBuilding(s, def.id, s.settings.buyAmount || 'x1'), site = BUILDING_SITES[def.id];
    grid.append(h('article', { class: 'card', 'data-building-card': def.id }, h('h3', {}, `${def.icon} ${def.name}`, h('span', { class: 'hint', text: lv ? `Lv.${lv}` : '未建造' })), h('p', { text: def.desc }), q.available ? costs(q.total) : h('p', { class: 'hint', text: `Phase ${def.phase} 解锁` }), h('div', { class: 'actions' }, btn(`${lv ? '升级' : '建造'}${q.count > 1 ? ` ×${q.count}` : ''}`, 'buyBuilding', { id: def.id }, 'btn primary'), btn('地图定位', 'focusBuilding', { id: def.id }, 'btn ghost'))));
  }
  for (const def of WONDERS) {
    const q = quoteWonder(s, def.id), lv = q.lv;
    grid.append(h('article', { class: 'card', 'data-wonder-card': def.id }, h('h3', {}, `${iconOf(def)} ${def.name}`, h('span', { class: 'hint', text: `${lv}/${def.maxLv} 阶` })), h('p', { text: def.desc }), h('p', { class: 'hint', text: q.currentText }), q.maxed ? null : q.available ? costs(q.cost) : h('p', { class: 'hint', text: `Phase ${def.phase} 解锁` }), h('div', { class: 'actions' }, btn(q.maxed ? '已满阶' : lv ? '升阶' : '建成', 'buyWonder', { id: def.id }, 'btn primary'), btn('地图定位', 'focusBuilding', { id: def.id }, 'btn ghost'))));
  }
  root.append(grid);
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
  if (openName) renderDrawer(); if (!document.getElementById('resource-popover').hidden) renderResourcePopover();
  if (bubbleId) renderBubble();
}
export function openBuildingBubble(id) {
  bubbleId = id; const b = document.getElementById('building-bubble'); b.hidden = !id; setTownSelection(id); if (id) { renderBubble(); positionBubble(); }
}
export function closeBubble() { bubbleId = null; setTownSelection(null); document.getElementById('building-bubble').hidden = true; }
function positionBubble() {
  const b = document.getElementById('building-bubble'), site = BUILDING_SITES[bubbleId], d = ctx.canvasDebug(); if (!site || !b || b.hidden) return;
  const x = (site.x + site.w / 2) * d.zoom - d.offset * d.zoom, y = site.y * d.zoom;
  b.style.left = Math.max(8, Math.min(window.innerWidth - b.offsetWidth - 8, x - b.offsetWidth / 2)) + 'px'; b.style.top = Math.max(50, Math.min(b.parentElement.clientHeight - b.offsetHeight - 60, y + 8)) + 'px';
}
function renderBubble() {
  const s = ctx.getState(), b = document.getElementById('building-bubble'); if (!bubbleId) return; b.textContent = '';
  const isWonder = ['water_tower', 'fusion_grid', 'orbital_beacon'].includes(bubbleId), def = isWonder ? WONDERS.find(w => w.id === bubbleId) : BUILDINGS.find(x => x.id === bubbleId) || { name: '物资仓库', desc: '全镇资源在这里汇集，小人头顶货物沿路送回。', phase: 1 };
  const lv = isWonder ? s.wonders[bubbleId] || 0 : bubbleId === 'warehouse' ? 1 : s.buildings[bubbleId] || 0;
  const q = isWonder ? quoteWonder(s, bubbleId) : bubbleId === 'warehouse' ? null : quoteBuilding(s, bubbleId, 'x1');
  b.append(h('div', { class: 'bubble-title' }, h('span', { text: `${isWonder ? iconOf(def) : (def.icon || '📦')} ${def.name}` }), h('span', { class: 'bubble-level', text: lv ? isWonder ? `${lv}/${def.maxLv} 阶` : `Lv.${lv}` : '未建造' })), h('div', { text: def.desc || '物资仓库' }), q ? (q.available || isWonder && q.available ? costs(q.cost) : h('div', { class: 'hint', text: `Phase ${def.phase} 解锁` })) : null, h('button', { type: 'button', class: 'bubble-btn', disabled: bubbleId === 'warehouse' || q && (!q.available || !q.affordable || q.maxed), onclick: () => { const r = ctx.action(isWonder ? 'buyWonder' : 'buyBuilding', { id: bubbleId }); if (r?.ok) addTownUpgrade(bubbleId, r.level || r.lv); } }, bubbleId === 'warehouse' ? '仓库运转中' : q?.maxed ? '已满阶' : lv ? '▲ 升级建筑' : '🔨 建造建筑'));
  b.onclick = e => e.stopPropagation();
}
export { positionBubble };
