// 严格增量 DOM 渲染器：所有静态卡片只创建一次，每帧仅更新 textContent / class / disabled / style
// 绝不使用 innerHTML 重建整块内容，根除 v2.1 每 250ms 全量重建导致手机吞点击的 Bug
// 列表型内容（背包 / 已装备 / 日志）仅在结构签名变化时局部重建，且按钮点击全部走容器事件委托

import { RESOURCE_ORDER, RESOURCES, SUPPLY_LABELS, PHASES } from '../config/resources.js';
import { BUILDINGS, BUILDING_MAP, isBuildingAvailable, getBuildingMilestone } from '../config/buildings.js';
import { ZONES, getEnemyTemplate, COMBAT_TIMING } from '../config/zones.js';
import {
  CLASSES, CLASS_ORDER, SLOTS, SLOT_META, QUALITIES, ENHANCE_MAX,
  getItemStats, itemName, itemScore, chipEnhanceCost,
} from '../config/gear.js';
import { TECH_BRANCHES, TECHS } from '../config/tech.js';
import { RADIO_PROTOCOLS } from '../config/events.js';
import { ACHIEVEMENTS } from '../config/achievements.js';
import { WONDERS, WONDER_MAP, CAMP_MODES, isWonderTabUnlocked } from '../config/wonders.js';
import { JOBS, JOB_META, INVENTORY_CAP, ALL_TABS, getMaxSurvivors, autoUnlockedTabs } from '../engine/state.js';
import { GOALS, goalProgress, goalDone, goalTitle, goalSelector, goalTab, goalSub } from '../config/goals.js';
import {
  getMods, getRates, getPhase, getCampTier, getBuildingDisplayOutput, getJobDisplayOutput,
  quoteBuilding, hasAuto, idleSurvivors, totalAssigned, addResource,
  getRecruitCost, canRecruitSurvivor, getWonderStateList,
  isNewbieShieldActive, SCRAP_REFINE_COST, SCRAP_REFINE_YIELD, SCRAP_AUTO_KEEP,
  CHIP_CONVERT_FOOD, CHIP_CONVERT_WATER, CHIP_CONVERT_YIELD, CHIP_AUTO_TRIGGER, CHIP_AUTO_RESERVE,
} from '../engine/economy.js';
import { getMemberStats, getSquadStats, estimateSquadHourly, ensureHp, getFocusTargetIndex } from '../engine/combat.js';
import { checkPrestige, calcDustGain, getTalentStateList, getTechTreeState, getArkCoreStateList } from '../engine/game.js';
import { getHordeView } from '../engine/horde.js';
import * as fmt from './format.js';
import { icon as svgIcon, setIcon } from './icons.js';

const { fmt: fnum, fmtStock, fmtRate, fmtPct, fmtDuration, fmtCooldown, itemStatsText, slotName } = fmt;

// 科技分支图标（配置里的 Emoji 统一替换为内联 SVG）
const BRANCH_ICON = { logistics: 'crate', industry: 'parts', tactics: 'crosshair', automation: 'scan' };

let handlers = { onAction: () => null, openInbox: () => {}, openSettings: () => {}, toggleSound: () => {}, openGuide: () => {}, onViewChange: () => {} };
let activeTab = 'camp';
let activeSub = { camp: 'camp:build', squad: 'squad:battle' };
let lastState = null;
let goalPulseTimer = 0;
let els = {};
let estCache = null;
let estAt = 0;
let estSig = '';
const refs = { resources: {}, supplies: {}, cards: {}, jobs: {}, buildings: {}, squad: {}, zones: {}, floors: {}, enemies: [], partyHp: [], battleLog: [], hourly: [], tech: {}, prestigeReq: [], talents: [], arkCore: [], achievements: [], autoRows: {}, wonders: {} };
let logLastEntry = null;
let invSig = '';
let memberGearSig = '';
let lastInboxCount = -1;
let wondersSubtabUnlocked = null;
// v4.3.1 升级扣料联动反馈：飘字节点挂在独立全局层，绝不触碰核心容器子节点
const floatNodes = {};
const floatTimers = {};
const FLASH_MS = 450;
const FLOAT_MS = 1100;

// ===== 增量更新基础工具 =====
function setText(el, v) {
  if (!el) return;
  const s = v === null || v === undefined ? '' : String(v);
  if (el.__t !== s) { el.__t = s; el.textContent = s; }
}
// 数字变化轻闪烁（仅切换 class，遵守 prefers-reduced-motion 由 CSS 关闭动画）
function flashNum(el, s) {
  if (!el) return;
  if (el.__t === s) return;
  if (el.__t !== undefined && el.classList) {
    el.classList.remove('num-bump');
    // 强制回流以重启动画（单节点，代价极低）
    void el.offsetWidth;
    el.classList.add('num-bump');
    clearTimeout(el.__fl);
    el.__fl = setTimeout(() => { try { el.classList.remove('num-bump'); } catch (e) { /* ignore */ } }, 320);
  }
  setText(el, s);
}
function setClass(el, cls) {
  if (!el) return;
  if (el.__c !== cls) { el.__c = cls; el.className = cls; }
}
function setDisabled(el, v) {
  if (!el) return;
  v = !!v;
  if (el.__d !== v) { el.__d = v; el.disabled = v; }
}
function setChecked(el, v) {
  if (!el) return;
  v = !!v;
  if (el.__chk !== v) { el.__chk = v; el.checked = v; }
}
function setHidden(el, v) {
  if (!el) return;
  v = !!v;
  if (el.__hid !== v) { el.__hid = v; el.hidden = v; }
}
function setStyle(el, prop, v) {
  if (!el) return;
  const k = '__s_' + prop;
  if (el[k] !== v) { el[k] = v; el.style[prop] = v; }
}
function setTitle(el, v) {
  if (!el) return;
  if (el.__title !== v) { el.__title = v; el.title = v; }
}
function setDataset(el, k, v) {
  if (!el) return;
  const key = '__ds_' + k;
  if (el[key] !== v) { el[key] = v; el.dataset[k] = v; }
}
function setAttr(el, name, v) {
  if (!el) return;
  const k = '__a_' + name;
  if (el[k] !== v) { el[k] = v; el.setAttribute(name, v); }
}
function setAriaSelected(el, on) {
  const v = on ? 'true' : 'false';
  const k = '__ariaSel';
  if (el && el[k] !== v) { el[k] = v; el.setAttribute('aria-selected', v); }
}
function make(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
function resIcons(cost) {
  return Object.keys(cost).map(k => `${RESOURCES[k]?.icon || ''}${fmtNumPlain(cost[k])}`).join(' ');
}
function fmtNumPlain(n) {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
  return String(Math.ceil(n));
}
// 极小速率（<0.005/s）在 fmtRate 下会显示成 0/s，这里保留 3 位小数保证产出与增量可读
function fmtGainRate(n) {
  const s = fmtRate(n);
  return (n > 1e-9 && s === '0/s') ? `+${Number(n).toFixed(3)}/s` : s;
}
function resShortName(key) {
  return RESOURCES[key]?.short || RESOURCES[key]?.name || key;
}
// v4.3.1：消耗行 = 「消耗」前缀 + 每个材料一枚中文语义色胶囊（图标 + 中文名 + 数量）
// 所有节点只创建一次，后续仅增量更新文本 / class，不重建卡片或列表子节点
function buildCostRow(def, extraCls) {
  const row = make('div', `cost-row ${extraCls || ''}`.trim());
  row.appendChild(make('span', 'cost-prefix', '消耗'));
  const parts = {};
  for (const k of Object.keys(def.costBase || {})) {
    const chip = make('span', `cost-chip res-${k} res-color-${k}`);
    chip.dataset.res = k;
    const ico = svgIcon(`res_${k}`, 'cost-ico');
    const name = make('span', 'cost-name', resShortName(k));
    const num = make('b', 'cost-num', '0');
    chip.append(ico, name, num);
    row.appendChild(chip);
    parts[k] = { chip, num, name };
  }
  return { row, parts };
}
function updateCostRow(parts, cost, resources, maxed) {
  const res = resources || {};
  for (const k of Object.keys(parts)) {
    const part = parts[k];
    const need = maxed ? 0 : (cost[k] || 0);
    const have = res[k] || 0;
    const gap = maxed ? 0 : Math.ceil(need - have);
    const lack = gap > 0;
    let txt;
    if (maxed) txt = '—';
    else if (lack) txt = `${fmtNumPlain(need)} · 缺 ${fmtNumPlain(gap)}`;
    else txt = fmtNumPlain(need);
    setText(part.num, txt);
    setClass(part.chip, `cost-chip res-${k} res-color-${k} ${lack ? 'insufficient lack' : 'sufficient have'}`);
  }
}
// 升级成功：卡片短暂暖金高光（450ms，快速连点重置计时不泄漏）
function flashCard(el, ref) {
  if (!el) return;
  el.__flash = true;
  el.classList.remove('upgrade-flash');
  void el.offsetWidth;
  el.classList.add('upgrade-flash');
  el.__c = el.className;
  if (ref) {
    clearTimeout(ref.flashTimer);
    ref.flashTimer = setTimeout(() => {
      el.__flash = false;
      el.classList.remove('upgrade-flash');
      el.__c = el.className;
    }, FLASH_MS);
  }
}
// 升级成功：顶部对应资源格触发约 450ms 扣料脉冲（状态随 render 保留，不被 setClass 冲掉）
function pulseResource(key) {
  const r = refs.resources[key];
  if (!r || !r.cell) return;
  r.pulsing = true;
  r.cell.classList.remove('cost-pulse');
  void r.cell.offsetWidth;
  r.cell.classList.add('cost-pulse');
  r.cell.__c = r.cell.className;
  clearTimeout(r.pulseTimer);
  r.pulseTimer = setTimeout(() => {
    r.pulsing = false;
    r.cell.classList.remove('cost-pulse');
    r.cell.__c = r.cell.className;
  }, FLASH_MS);
}
function getFloatLayer() {
  if (els.upgradeFxLayer && els.upgradeFxLayer.isConnected) return els.upgradeFxLayer;
  let layer = document.getElementById('upgrade-fx-layer');
  if (!layer) {
    layer = make('div', 'upgrade-fx-layer');
    layer.id = 'upgrade-fx-layer';
    layer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layer);
  }
  els.upgradeFxLayer = layer;
  return layer;
}
// 升级成功：卡片右上浮出「▲ 等级 + 扣料明细」飘字（pointer-events:none，1.1s 自动清理）
function spawnUpgradeFloat(cardEl, levelText, costText, info) {
  const layer = getFloatLayer();
  if (!layer || !cardEl) return;
  const key = `${info.type}:${info.id}`;
  const old = floatNodes[key];
  if (old && old.parentNode) old.parentNode.removeChild(old);
  while (layer.childElementCount >= 4) layer.removeChild(layer.firstElementChild);
  const rect = cardEl.getBoundingClientRect();
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 390;
  const vh = (typeof window !== 'undefined' && window.innerHeight) || 844;
  const el = make('div', 'upgrade-float');
  el.dataset.kind = info.type;
  el.dataset.id = info.id;
  const lv = make('div', 'uf-level', levelText);
  const cost = make('div', 'uf-cost', costText);
  el.append(lv, cost);
  // 右上角对齐卡片右缘并钳制在视口内，避免任何横向溢出
  el.style.right = `${Math.round(Math.max(8, vw - rect.right))}px`;
  el.style.top = `${Math.round(Math.max(8, Math.min(vh - 72, rect.top - 6)))}px`;
  layer.appendChild(el);
  floatNodes[key] = el;
  clearTimeout(floatTimers[key]);
  floatTimers[key] = setTimeout(() => {
    if (el.parentNode) el.parentNode.removeChild(el);
    if (floatNodes[key] === el) delete floatNodes[key];
  }, FLOAT_MS);
}
// 供 main.js 在 buyBuilding / buyWonder 成功后调用（仅展示层反馈）
export function notifyPurchaseFeedback(info) {
  if (!info) return;
  let cardEl = null;
  let ref = null;
  let levelText = '';
  if (info.type === 'building') {
    ref = refs.buildings[info.id];
    cardEl = ref && ref.row;
    if (!cardEl) return;
    levelText = `▲ Lv.${info.level}`;
  } else if (info.type === 'wonder') {
    ref = refs.wonders[info.id];
    cardEl = ref && ref.card;
    if (!cardEl) return;
    const def = WONDER_MAP[info.id];
    const maxLv = def ? def.maxLv : 5;
    levelText = `▲ ${info.level}/${maxLv} 阶`;
  } else {
    return;
  }
  flashCard(cardEl, ref);
  const spent = info.spent || {};
  const keys = Object.keys(spent).filter(k => (Number(spent[k]) || 0) > 0);
  const costText = keys.map(k => `-${fmtNumPlain(spent[k])} ${resShortName(k)}`).join(' ');
  for (const k of keys) pulseResource(k);
  spawnUpgradeFloat(cardEl, levelText, costText, info);
}

// 资源解锁/显露：按阶段解锁，已持有则提前显露
function resourceVisible(state, key) {
  const meta = RESOURCES[key];
  if (!meta) return false;
  if (meta.phase <= 1) return true;
  if (key === 'dust') return (state.resources.dust || 0) > 0.01 || (state.meta.dustEarned || 0) > 0 || getPhase(state) >= 4;
  if (key === 'chips') return getPhase(state) >= 3 || (state.resources.chips || 0) >= 0.5;
  if (key === 'parts') return getPhase(state) >= 2 || (state.resources.parts || 0) > 0.01;
  if (key === 'power') return getPhase(state) >= 2 || (state.resources.power || 0) > 0.01;
  return getPhase(state) >= meta.phase || (state.resources[key] || 0) > 0.01;
}

// ===== 初始化 =====
export function initRenderer(h) {
  handlers = { ...handlers, ...h };
  els = {
    clock: document.getElementById('clock-line'),
    btnInbox: document.getElementById('btn-inbox'),
    inboxBadge: document.getElementById('inbox-badge'),
    btnGuide: document.getElementById('btn-guide'),
    btnSound: document.getElementById('btn-sound'),
    soundIco: document.getElementById('sound-ico'),
    btnSettings: document.getElementById('btn-settings'),
    goalBar: document.getElementById('goal-bar'),
    resourceBar: document.getElementById('resource-bar'),
    supplyDetails: document.getElementById('supply-details'),
    supplyLine: document.getElementById('supply-line'),
    campPhaseSub: document.getElementById('camp-phase-sub'),
    supplyCards: document.getElementById('supply-cards'),
    btnAutoBalance: document.getElementById('btn-auto-balance'),
    autoBalanceHint: document.getElementById('auto-balance-hint'),
    jobsSub: document.getElementById('jobs-sub'),
    jobsList: document.getElementById('jobs-list'),
    campProtocolPanel: document.querySelector('[data-subpanel="camp:protocol"]'),
    campWondersPanel: document.querySelector('[data-subpanel="camp:wonders"]'),
    recruitSub: document.getElementById('recruit-sub'),
    recruitBtn: document.getElementById('btn-recruit'),
    recruitHint: document.getElementById('recruit-cost-hint'),
    panelConverter: document.getElementById('panel-converter'),
    converterSub: document.getElementById('converter-sub'),
    convScrapDesc: document.getElementById('conv-scrap-desc'),
    convChipsDesc: document.getElementById('conv-chips-desc'),
    btnRefineScrap1: document.getElementById('btn-refine-scrap-1'),
    btnRefineScrap10: document.getElementById('btn-refine-scrap-10'),
    btnConvertChips1: document.getElementById('btn-convert-chips-1'),
    btnConvertChips10: document.getElementById('btn-convert-chips-10'),
    chkAutoScrap: document.getElementById('chk-auto-scrap'),
    chkAutoChips: document.getElementById('chk-auto-chips'),
    campModeSwitch: document.getElementById('camp-mode-switch'),
    campModeSub: document.getElementById('camp-mode-sub'),
    autoSwitchList: document.getElementById('auto-switch-list'),
    autoSub: document.getElementById('auto-sub'),
    wondersSub: document.getElementById('wonders-sub'),
    wondersList: document.getElementById('wonders-list'),
    wondersSubtabBtn: document.querySelector('.subtab-btn[data-subtab="camp:wonders"]'),
    wondersSubtabLabel: document.getElementById('wonders-subtab-label'),
    buySwitch: document.getElementById('buy-switch'),
    buildingsList: document.getElementById('buildings-list'),
    logList: document.getElementById('log-list'),
    squadSub: document.getElementById('squad-sub'),
    squadMembers: document.getElementById('squad-members'),
    combatModeSub: document.getElementById('combat-mode-sub'),
    zoneList: document.getElementById('zone-list'),
    floorList: document.getElementById('floor-list'),
    chkAutoAdvance: document.getElementById('chk-auto-advance'),
    autoAdvanceHint: document.getElementById('auto-advance-hint'),
    combatStatus: document.getElementById('combat-status'),
    enemyList: document.getElementById('enemy-list'),
    targetHint: document.getElementById('target-hint'),
    partyHp: document.getElementById('party-hp'),
    battleLog: document.getElementById('battle-log'),
    estimateSub: document.getElementById('estimate-sub'),
    hourlyEstimate: document.getElementById('hourly-estimate'),
    hgVal: document.getElementById('hg-val'),
    hgSub: document.getElementById('hg-sub'),
    hgDial: document.getElementById('hg-dial'),
    fxLayer: document.getElementById('fx-layer'),
    gearSub: document.getElementById('gear-sub'),
    btnEquipBest: document.getElementById('btn-equip-best'),
    btnDismantleJunk: document.getElementById('btn-dismantle-junk'),
    autoDismantle: document.getElementById('auto-dismantle'),
    memberGear: document.getElementById('member-gear'),
    inventorySub: document.getElementById('inventory-sub'),
    inventoryList: document.getElementById('inventory-list'),
    techSub: document.getElementById('tech-sub'),
    techBranches: document.getElementById('tech-branches'),
    prestigeSub: document.getElementById('prestige-sub'),
    prestigeTarget: document.getElementById('prestige-target'),
    prestigeReqs: document.getElementById('prestige-reqs'),
    prestigeDust: document.getElementById('prestige-dust'),
    prestigeBonus: document.getElementById('prestige-bonus'),
    btnPrestige: document.getElementById('btn-prestige'),
    btnPrestigeTxt: document.getElementById('btn-prestige-txt'),
    talentsSub: document.getElementById('talents-sub'),
    talentsDustHint: document.getElementById('talents-dust-hint'),
    talentsList: document.getElementById('talents-list'),
    arkCoreList: document.getElementById('ark-core-list'),
    arkCoreSub: document.getElementById('ark-core-sub'),
    achSub: document.getElementById('ach-sub'),
    achievementsList: document.getElementById('achievements-list'),
    tabbar: document.getElementById('tabbar'),
    toastHost: document.getElementById('toast-host'),
    upgradeFxLayer: document.getElementById('upgrade-fx-layer'),
    tacticalBar: document.getElementById('tactical-bar'),
    hordePill: document.getElementById('horde-pill'),
    hordePillTxt: document.getElementById('horde-pill-txt'),
    molotovBtn: document.getElementById('btn-molotov'),
    molotovTxt: document.getElementById('molotov-txt'),
    flareBtn: document.getElementById('btn-flare'),
    flareTxt: document.getElementById('flare-txt'),
  };
  buildResourceBar();
  buildSupplyLine();
  buildCamp();
  buildProtocol();
  buildWonders();
  buildSquad();
  buildGear();
  buildTech();
  buildPrestige();
  buildArkCore();
  els.subtabs = [...document.querySelectorAll('.subtab-btn')];
  els.subpanels = [...document.querySelectorAll('.subpanel')];
  refs.dots = {};
  for (const el of document.querySelectorAll('[data-dot]')) refs.dots[el.dataset.dot] = el;
  buildGoalBar();
  applySubTabs();
  bindEvents();
}

// ===== 资源栏 =====
function buildResourceBar() {
  for (const key of RESOURCE_ORDER) {
    const meta = RESOURCES[key];
    const cell = make('div', `res res-card res-color-${key}`);
    cell.dataset.res = key;
    const head = make('div', 'res-head');
    head.appendChild(svgIcon(`res_${key}`, 'res-ico'));
    // 2 字中文短名常驻（不再因 4~5 格宽度隐藏）；保留 res-lbl 兼容旧样式，新增 res-name 钩子
    head.appendChild(make('span', 'res-lbl res-name', meta.short || meta.name));
    const dot = (key === 'food' || key === 'water' || key === 'power') ? make('span', 'res-dot') : null;
    if (dot) head.appendChild(dot);
    cell.tabIndex = 0;
    cell.setAttribute('role', 'button');
    cell.title = '点击查看补给明细';
    const val = make('div', 'res-val', '0');
    const rate = make('div', 'res-rate', '');
    cell.append(head, val, rate);
    els.resourceBar.appendChild(cell);
    cell.hidden = true;
    refs.resources[key] = { cell, val, rate, dot, visible: false, pulsing: false, pulseTimer: 0 };
  }
}

function buildSupplyLine() {
  // v4.2：移除与卡片右上角重复的 3 枚绿色胶囊，仅保留 1 行简洁汇总
  // v4.3：汇总行内嵌新手 12h 补给保底提示（增量显隐，不重建节点）
  refs.supplies = {};
  refs.supplyNote = make('span', 'supply-note', '');
  refs.supplyNoteTxt = make('span', 'supply-note-txt', '');
  refs.shieldNote = make('span', 'supply-shield-note', '🛡 新手前 12h 补给保底生效中');
  refs.shieldNote.hidden = true;
  refs.supplyNote.append(refs.supplyNoteTxt, refs.shieldNote);
  els.supplyLine.appendChild(refs.supplyNote);
}

function renderResources(state, rates, mods) {
  let visibleCount = 0;
  for (const key of RESOURCE_ORDER) {
    const r = refs.resources[key];
    const meta = RESOURCES[key];
    const vis = resourceVisible(state, key);
    if (vis !== r.visible) {
      r.visible = vis;
      setHidden(r.cell, !vis);
      if (vis) { r.cell.classList.add('res-unlocked'); }
    }
    if (!vis) continue;
    visibleCount++;
    let val, rateTxt = '', rateCls = 'res-rate';
    if (key === 'survivors') {
      val = String(state.survivors);
      rateTxt = `闲置 ${idleSurvivors(state)} 人`;
    } else if (key === 'dust') {
      val = fmtStock(state.resources.dust);
      rateTxt = `全局 +${(mods.dustBonus * 100).toFixed(0)}%`;
    } else {
      val = fmtStock(state.resources[key], key === 'chips');
      const net = rates.net[key] || 0;
      const prod = rates.prod[key] || 0;
      if (key === 'food' || key === 'water' || key === 'power') {
        rateTxt = fmtRate(net);
        if (net > 1e-6) rateCls += ' gain';
        else if (net < -1e-6) rateCls += ' loss';
      } else {
        rateTxt = fmtRate(prod);
        if (prod > 1e-6) rateCls += ' gain';
      }
    }
    flashNum(r.val, val);
    setText(r.rate, rateTxt);
    setClass(r.rate, rateCls);
    let cls = `res res-card res-color-${key}`;
    if (r.pulsing) cls += ' cost-pulse';
    if (meta.meta) cls += ' meta';
    if (key === 'food' || key === 'water' || key === 'power') {
      const powerOn = key !== 'power' || rates.tiers.powerActive;
      const tier = powerOn ? rates.tiers[key] : 1;
      if (tier < 1) cls += ' low';
      if (r.dot) setClass(r.dot, 'res-dot' + (!powerOn ? ' off' : tier >= 1 ? ' full' : tier >= 0.5 ? ' tight' : ' dry'));
    }
    setClass(r.cell, cls);
  }
  // 可见资源数 → 网格列数（无孤儿留白；列数由 CSS 按 data-count 与 @container 决定）
  setDataset(els.resourceBar, 'count', String(visibleCount));
  // 补给档位条：v4.2 仅保留 1 行简洁汇总（卡片右上角已显示各自状态，不再重复绿色胶囊）
  const effPct = Math.round(rates.eff * 100);
  if (rates.eff >= 1) {
    setClass(refs.supplyNote, 'supply-note');
    const restSec = Math.max(2, +(COMBAT_TIMING.restSec * mods.restMult).toFixed(2));
    setText(refs.supplyNoteTxt, `营地补给充足 · 综合效率 ${effPct}% · 小队休整 ${restSec}s`);
  } else {
    setClass(refs.supplyNote, `supply-note ${rates.eff <= 0.3 ? 'danger' : 'warn'}`);
    setText(refs.supplyNoteTxt, `营地降效至 ${effPct}%（不会死人）· 小队休整时间翻倍`);
  }
  setHidden(refs.shieldNote, !isNewbieShieldActive(state));
}
function metaName(key) { return RESOURCES[key]?.name || key; }

// ===== 营地 Tab =====
function buildCamp() {
  // 补给卡片：紧凑横条结构（净速率 / 见底时间 / 产·耗·存），零折行零截断
  for (const key of ['food', 'water', 'power']) {
    const card = make('div', 'supply-card');
    const head = make('div', 'sc-head');
    head.appendChild(svgIcon(`res_${key}`, 'sc-ico'));
    head.appendChild(make('span', 'sc-name', RESOURCES[key].name));
    const stateEl = make('span', 'sc-state', '');
    head.appendChild(stateEl);
    const main = make('div', 'sc-main');
    const net = make('span', 'sc-net', '');
    const sep = make('span', 'sc-sep', '');
    const eta = make('span', 'sc-eta', '');
    main.append(net, sep, eta);
    const sub = make('div', 'sc-sub');
    const mkKv = (label) => {
      const kv = make('span', 'sc-kv');
      kv.appendChild(make('i', '', label));
      const b = make('b', '', '');
      kv.appendChild(b);
      sub.appendChild(kv);
      return b;
    };
    const prodB = mkKv('产');
    const consB = mkKv('耗');
    const stockB = mkKv('存');
    card.append(head, main, sub);
    els.supplyCards.appendChild(card);
    refs.cards[key] = { card, stateEl, main, net, sep, eta, prodB, consB, stockB };
  }
  // 岗位（极简 1 行：图标 + 名称 ×N + 实时产出 + [- 数字 +]）
  for (const job of JOBS) {
    const meta = JOB_META[job];
    const row = make('div', 'job');
    row.title = meta.desc;
    const iconBox = make('div', 'job-icon');
    iconBox.appendChild(svgIcon(`job_${job}`));
    row.appendChild(iconBox);
    const info = make('div', 'job-info');
    const name = make('div', 'job-name');
    name.appendChild(make('span', '', meta.name));
    const cntTag = make('span', 'job-count-tag', '');
    name.appendChild(cntTag);
    const rate = make('div', 'job-rate', '');
    info.append(name, rate);
    const ctrl = make('div', 'job-ctrl');
    const minus = make('button', 'btn', '−');
    minus.type = 'button';
    minus.setAttribute('aria-label', `减少${meta.name}`);
    minus.dataset.action = 'jobDelta';
    minus.dataset.job = job;
    minus.dataset.delta = '-1';
    const num = make('span', 'job-num', '0');
    const plus = make('button', 'btn', '+');
    plus.type = 'button';
    plus.setAttribute('aria-label', `增加${meta.name}`);
    plus.dataset.action = 'jobDelta';
    plus.dataset.job = job;
    plus.dataset.delta = '1';
    ctrl.append(minus, num, plus);
    row.append(info, ctrl);
    els.jobsList.appendChild(row);
    refs.jobs[job] = { row, cntTag, rate, minus, plus, num };
  }
  // 建筑（v4.3.1：独立中文语义色消耗胶囊行 + 主产出主题色）
  for (const def of BUILDINGS) {
    const theme = def.mainTheme || 'scrap';
    const row = make('div', `bld theme-${theme}`);
    row.dataset.building = def.id;
    row.dataset.theme = theme;
    row.hidden = true;
    const icon = make('div', 'bld-icon building-icon');
    icon.appendChild(svgIcon(`bld_${def.id}`));
    row.title = def.desc;
    const main = make('div', 'bld-main');
    const name = make('div', 'bld-name');
    name.appendChild(make('span', '', def.name));
    const lv = make('span', 'bld-level', '未建造');
    const tag = make('span', 'bld-tag', resShortName(theme));
    name.append(lv, tag);
    // v4.2：当前产出 → 升级后新总产出（单行主产出）；耗电 / 整备等次要信息独立单行浅灰副标
    const out = make('div', 'bld-out');
    const outLine = make('div', 'bld-out-line');
    const outCur = make('span', 'bld-out-cur', '');
    const outArrow = make('span', 'bld-out-arrow', '');
    const outGain = make('span', 'bld-gain', '');
    outLine.append(outCur, outArrow, outGain);
    const outSub = make('div', 'bld-out-sub', '');
    out.append(outLine, outSub);
    // 里程碑整行短文 + 2px 细进度条（独立 grid 行，窄屏零截断）
    const mile = make('div', 'bld-mile');
    const mileTxt = make('span', 'bld-mile-txt', '');
    const mileBar = make('span', 'bld-mile-bar');
    const mileFill = make('i', '');
    mileBar.appendChild(mileFill);
    mile.append(mileTxt, mileBar);
    main.append(name, out);
    const side = make('div', 'bld-side');
    const buy = make('button', 'btn bld-buy', '升级');
    buy.type = 'button';
    buy.dataset.action = 'buyBuilding';
    buy.dataset.id = def.id;
    side.append(buy);
    let boost = null, boostGain = null;
    if (def.manualBoost) {
      boost = make('button', 'btn bld-boost', '抢收');
      boost.type = 'button';
      boost.dataset.action = 'boost';
      boost.dataset.id = def.id;
      boostGain = make('span', 'bld-boost', '');
      side.append(boost, boostGain);
    }
    const { row: costRow, parts } = buildCostRow(def, 'bld-cost');
    // v4.4：里程碑独立整行（grid-column: 1/-1）→ 1 行干净短文 + 细进度条，窄屏零截断
    row.append(icon, main, side, mile, costRow);
    els.buildingsList.appendChild(row);
    refs.buildings[def.id] = { row, lv, tag, out, outCur, outArrow, outGain, outSub, mile, mileTxt, mileFill, costRow, parts, buy, boost, boostGain, visible: false, flashTimer: 0 };
  }
  // 空日志占位
  const ph = make('div', '', '营地终端启动中……');
  els.logList.appendChild(ph);
  logLastEntry = null;
}

function renderCamp(state, mods, rates) {
  const phase = getPhase(state);
  const pInfo = PHASES[phase] || PHASES[1];
  setText(els.campPhaseSub, `Phase ${phase} · ${pInfo.name} · 效率 ${Math.round(rates.eff * 100)}%`);
  // 补给卡片
  for (const key of ['food', 'water', 'power']) {
    const ref = refs.cards[key];
    if (key === 'power' && !rates.tiers.powerActive) {
      setClass(ref.card, 'supply-card');
      setText(ref.stateEl, '未启用');
      setText(ref.net, 'Phase 2 建设风能电站后启用');
      setText(ref.sep, '');
      setText(ref.eta, '');
      setText(ref.prodB, '—');
      setText(ref.consB, '—');
      setText(ref.stockB, fmtStock(state.resources.power || 0, false));
      continue;
    }
    const tier = rates.tiers[key];
    const info = SUPPLY_LABELS[tier] || SUPPLY_LABELS[1];
    const tierCls = tier >= 1 ? 'full' : tier >= 0.5 ? 'tight' : 'dry';
    setClass(ref.card, `supply-card ${tierCls}`);
    setText(ref.stateEl, `${info.name} ${Math.round(tier * 100)}%`);
    const prod = rates.base.prod[key] || 0;
    const cons = rates.base.cons[key] || 0;
    const net = rates.prod[key] - cons;
    const stock = state.resources[key] || 0;
    setText(ref.net, `净 ${fmtRate(net)}`);
    if (net < 0) {
      const secs = cons > 0 ? (stock / Math.max(1e-9, cons - rates.prod[key])) : 0;
      setText(ref.sep, ' · ');
      setText(ref.eta, `约 ${secs < 3600 ? Math.max(0, Math.round(secs)) + 's' : (secs / 3600).toFixed(1) + 'h'} 后见底`);
      setClass(ref.eta, 'sc-eta');
    } else {
      setText(ref.sep, net > 1e-6 ? ' · ' : '');
      setText(ref.eta, net > 1e-6 ? '持续盈余' : '');
      setClass(ref.eta, 'sc-eta ok');
    }
    setText(ref.prodB, prod > 1e-9 ? fmtRate(prod) : '0/s');
    setClass(ref.prodB, prod > 1e-9 ? 'pos' : '');
    setText(ref.consB, cons > 1e-9 ? fmtRate(-cons) : '0/s');
    setClass(ref.consB, cons > 1e-9 ? 'neg' : '');
    setText(ref.stockB, fmtStock(stock, false));
  }
  // 自动均衡按钮
  setDisabled(els.btnAutoBalance, !mods.autoBalance);
  setText(els.autoBalanceHint, mods.autoBalance ? '已解锁：按食物/净水需求与技术员瓶颈一键分配' : '需科技「自动均衡人力」（自动化分支）');
  // 岗位（极简 1 行：实时产出短句）
  setText(els.jobsSub, `人口 ${state.survivors} · 在岗 ${totalAssigned(state)} · 闲置 ${idleSurvivors(state)}`);
  for (const job of JOBS) {
    const ref = refs.jobs[job];
    const n = state.jobs[job] || 0;
    const out = getJobDisplayOutput(state, job, { mods, eff: rates.eff });
    const entries = Object.entries(out);
    let rateTxt;
    if (!entries.length) rateTxt = '—';
    else if (entries.length === 1) rateTxt = fmtRate(entries[0][1]);
    else rateTxt = entries.map(([k, v]) => `${(RESOURCES[k]?.name || k).slice(0, 1)}${fmtRate(v)}`).join(' ');
    setText(ref.num, String(n));
    setText(ref.cntTag, `×${n}`);
    setText(ref.rate, rateTxt);
    setDisabled(ref.minus, n <= 0);
    setDisabled(ref.plus, idleSurvivors(state) <= 0);
  }
  // 购买模式切换
  const mode = state.settings.buyAmount || 'x1';
  for (const btn of els.buySwitch.querySelectorAll('button')) {
    const on = btn.dataset.buy === mode;
    if (btn.__on !== on) { btn.__on = on; btn.classList.toggle('on', on); }
  }
  // 建筑
  let anyHiddenLocked = false;
  for (const def of BUILDINGS) {
    const ref = refs.buildings[def.id];
    const available = isBuildingAvailable(def, state);
    if (available !== ref.visible) {
      ref.visible = available;
      setHidden(ref.row, !available);
      if (available) { ref.row.classList.remove('bld-locked'); }
    }
    if (!available) { anyHiddenLocked = true; continue; }
    const lv = state.buildings[def.id] || 0;
    const q = quoteBuilding(state, def.id, mode);
    setClass(ref.lv, lv <= 0 ? 'bld-level unbuilt' : 'bld-level');
    setText(ref.lv, lv <= 0 ? '未建造' : `Lv ${lv}`);
    // 实时产出 → 升级后新总产出预览（当前产出 + 本次点击增量；公式驱动，×1 / ×10 / MAX 实时计算）
    const steps = mode === 'x10' ? 10 : mode === 'max' ? Math.max(1, q.count) : 1;
    const out = lv > 0 ? getBuildingDisplayOutput(state, def, lv, { mods, eff: rates.eff }) : {};
    const nextOut = getBuildingDisplayOutput(state, def, lv + steps, { mods, eff: rates.eff });
    const prodKeys = Object.keys(def.output || {});
    const consumeKeys = Object.keys(def.consume || {});
    const outParts = [];
    const gainParts = [];
    const subParts = [];
    for (const k of prodKeys) {
      const powerOff = k === 'power' && !rates.tiers.powerActive;
      const cur = powerOff ? 0 : (out[k] || 0);
      const nxt = powerOff ? 0 : (nextOut[k] || 0);
      const d = nxt - cur;
      outParts.push(`${RESOURCES[k]?.short || RESOURCES[k]?.name || k} ${cur > 1e-9 ? fmtGainRate(cur) : '0/s'}`);
      // v4.4：箭头右侧显示升级后的新总产出（仅在实际有增量时展示，极小增量保留 3 位小数）
      if (d > 1e-9) gainParts.push(fmtGainRate(nxt));
    }
    if (def.id === 'ark') {
      outParts.length = 0;
      gainParts.length = 0;
      outParts.push(`全局 +${Math.round(25 * lv)}%`);
      gainParts.push(`全局 +${Math.round(25 * (lv + steps))}%`);
      subParts.push(`辐尘 +${Math.round(15 * lv)}%`);
    }
    // 次要信息（耗电 / 整备加成 / 托管）收进单行浅灰副标，主产出行保持单行不折行
    if (consumeKeys.length && lv > 0) {
      subParts.push(consumeKeys.map(k => `${RESOURCES[k]?.short || RESOURCES[k]?.name || k} ${fmtRate(-(def.consume[k] || 0) * lv)}`).join(' '));
    }
    if (def.squadBonusPerLv) {
      subParts.push(`整备 +${Math.round(def.squadBonusPerLv * lv * 100)}%→+${Math.round(def.squadBonusPerLv * (lv + steps) * 100)}%`);
    }
    if (mods.autoFarm && def.manualBoost) subParts.push('托管 ×1.5');
    setText(ref.outCur, outParts.join(' · ') || '—');
    if (gainParts.length) {
      setText(ref.outArrow, '\u00a0→\u00a0');
      setText(ref.outGain, gainParts.join(' · '));
    } else {
      setText(ref.outArrow, '');
      setText(ref.outGain, '');
    }
    setText(ref.outSub, subParts.join(' · '));
    // 里程碑整行短文 + 2px 细进度条
    const ms = getBuildingMilestone(def.id, lv);
    setText(ref.mileTxt, ms.text);
    setStyle(ref.mileFill, 'width', `${Math.round(ms.progress * 100)}%`);
    // 价格：消耗中文语义色胶囊（不足标红 + 缺口），仅增量更新文本/class
    updateCostRow(ref.parts, q.total || {}, state.resources, false);
    let btnLabel;
    if (lv <= 0) {
      if (mode === 'x10') btnLabel = `建造 ×10${q.affordable ? '' : ' ✕'}`;
      else if (mode === 'max') btnLabel = q.count > 0 ? `MAX 建造 +${q.count}` : '建造 ×1';
      else btnLabel = `建造 ×1${q.affordable ? '' : ' ✕'}`;
    } else if (mode === 'x10') btnLabel = `升级 ×10${q.affordable ? '' : ' ✕'}`;
    else if (mode === 'max') btnLabel = q.count > 0 ? `MAX +${q.count}` : 'MAX 买不起';
    else btnLabel = `升级 ×1${q.affordable ? '' : ' ✕'}`;
    setText(ref.buy, btnLabel);
    setDisabled(ref.buy, !q.affordable || q.count <= 0);
    // 手动加速（未建造时不需要展示抢收按钮，卡片保持紧凑）
    if (ref.boost) {
      setHidden(ref.boost, lv <= 0);
      setHidden(ref.boostGain, lv <= 0);
      const cd = state.boostCd[def.id] || 0;
      const resKey = prodKeys[0] || 'food';
      const gain = (out[resKey] || 0) * 10;
      if (mods.autoFarm) {
        setText(ref.boost, '已托管');
        setDisabled(ref.boost, true);
        setText(ref.boostGain, cd > 0 ? `冷却 ${fmtCooldown(cd)}` : '自动中');
        setClass(ref.boostGain, 'bld-boost');
      } else if (lv <= 0) {
        setText(ref.boost, '抢收');
        setDisabled(ref.boost, true);
        setText(ref.boostGain, '');
        setClass(ref.boostGain, 'bld-boost');
      } else if (cd > 0) {
        setText(ref.boost, `冷却 ${fmtCooldown(cd)}`);
        setDisabled(ref.boost, true);
        setText(ref.boostGain, '10s 产量');
        setClass(ref.boostGain, 'bld-boost');
      } else {
        setText(ref.boost, `抢收 +${fnum(gain)}`);
        setDisabled(ref.boost, false);
        setText(ref.boostGain, 'CD 20s');
        setClass(ref.boostGain, 'bld-boost ready');
      }
    }
  }
  renderLog(state);
}

function renderLog(state) {
  const log = state.log || [];
  if (log.length === 0) {
    if (logLastEntry !== null) {
      els.logList.textContent = '';
      els.logList.appendChild(make('div', '', '营地终端启动中……'));
      logLastEntry = null;
    }
    return;
  }
  const last = log[log.length - 1];
  if (last === logLastEntry) return;
  const rebuild = () => {
    els.logList.textContent = '';
    for (const item of log) els.logList.appendChild(make('div', item.cls || '', item.text));
  };
  if (logLastEntry === null) {
    rebuild();
  } else {
    const idx = log.indexOf(logLastEntry);
    if (idx < 0) rebuild();
    else {
      for (let i = idx + 1; i < log.length; i++) {
        els.logList.appendChild(make('div', log[i].cls || '', log[i].text));
      }
    }
  }
  while (els.logList.childNodes.length > 40) els.logList.removeChild(els.logList.firstChild);
  els.logList.scrollTop = els.logList.scrollHeight;
  logLastEntry = last;
}

// ===== v3.3 营地「协议」：广播招募 / 运转策略 / 自动化总控 / 营地日志 =====
const AUTO_ROWS = [
  { id: 'autoFarm', name: '自动抢收', techTag: '温室自动耕种', altTag: '先驱视野' },
  { id: 'autoBalance', name: '自动均衡', techTag: '自动均衡人力', altTag: '先驱视野' },
  { id: 'autoDismantle', name: '装备自动分解', techTag: '自动分解协议' },
  { id: 'autoAdvance', name: '小队自动推进', techTag: '自动推进', altTag: '先驱视野' },
  { id: 'radioAI', name: '无线电 AI 协议', techTag: '无线电自动协议' },
];

function buildProtocol() {
  if (!els.autoSwitchList) return;
  refs.autoRows = {};
  for (const item of AUTO_ROWS) {
    const row = make('div', 'auto-row');
    row.dataset.auto = item.id;
    const name = make('span', 'auto-name', item.name);
    const status = make('span', 'auto-status', '未解锁');
    const tag = make('span', 'auto-tag', '');
    row.append(name, status, tag);
    els.autoSwitchList.appendChild(row);
    refs.autoRows[item.id] = { row, name, status, tag };
  }
}

function popCapNextHint(state, maxPop) {
  if (maxPop >= 24) return '';
  if (maxPop <= 10) return '进入第 2 阶段（废料拆解场 Lv.4）可扩至 14 人';
  if (maxPop <= 14) return '进入第 3 阶段（零件加工厂 Lv.2）可扩至 18 人';
  if (maxPop <= 18) return '进入第 4 阶段（方舟奇观工程 Lv.1）可扩至 22 人';
  const w = state.wonders || {};
  const waterName = WONDER_MAP.water_tower.name;
  const fusionName = WONDER_MAP.fusion_grid.name;
  const lackWater = (Number(w.water_tower) || 0) < 1;
  const lackFusion = (Number(w.fusion_grid) || 0) < 1;
  if (lackWater && lackFusion) return `建成「${waterName}」或「${fusionName}」（各 +1）可扩至 24 人`;
  if (lackWater) return `建成「${waterName}」+1 可扩至 24 人`;
  if (lackFusion) return `建成「${fusionName}」+1 可扩至 24 人`;
  return '';
}

function renderProtocol(state, mods) {
  // 广播招募（v4.3 动态人口上限 10 → 24）
  const cost = getRecruitCost(state);
  const maxPop = getMaxSurvivors(state);
  const pop = state.survivors || 0;
  const maxedPop = pop >= maxPop;
  const affordable = canRecruitSurvivor(state);
  setText(els.recruitSub, `人口 ${pop}/${maxPop}`);
  if (maxedPop) {
    const nextHint = popCapNextHint(state, maxPop);
    setText(els.recruitHint, nextHint
      ? `已达当前上限 ${maxPop} 人 · ${nextHint}`
      : `人口 ${pop}/${maxPop} 已满 · 前往「人力」页调配岗位`);
  } else {
    setText(els.recruitHint, `消耗食物 ${cost} · 立即 +1 名幸存者（人数越多所需食物会小幅增加）`);
  }
  setText(els.recruitBtn, maxedPop ? '人口已满' : `广播招募（食物 ${cost}）`);
  setDisabled(els.recruitBtn, !affordable);
  setDataset(els.recruitBtn, 'cost', String(cost));
  setClass(els.recruitBtn, `btn primary small${affordable ? '' : ' lack'}`);
  renderConverter(state);

  // 运转策略（3 档单选）
  const mode = CAMP_MODES[state.campMode] ? state.campMode : 'normal';
  const modeDef = CAMP_MODES[mode];
  if (els.campModeSwitch) {
    for (const btn of els.campModeSwitch.querySelectorAll('[data-camp-mode]')) {
      const on = btn.dataset.campMode === mode;
      if (btn.__on !== on) {
        btn.__on = on;
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-checked', on ? 'true' : 'false');
      }
    }
  }
  setText(els.campModeSub, `${modeDef.name} · 产出×${modeDef.prod} · 消耗×${modeDef.consume}`);

  // 自动化总控（集中展示 5 项；未解锁显示对应科技短标签）
  let unlockedCount = 0;
  const setRow = (id, unlocked, statusText, tagText) => {
    const ref = refs.autoRows[id];
    if (!ref) return;
    if (unlocked) unlockedCount++;
    setClass(ref.row, 'auto-row' + (unlocked ? ' on' : ' locked'));
    setText(ref.status, unlocked ? statusText : '未解锁');
    setText(ref.tag, unlocked ? '' : tagText);
  };
  const lockedTag = (item) => {
    const tags = [`科技「${item.techTag}」`];
    if (item.altTag) tags.push(`天赋「${item.altTag}」`);
    return tags.join(' / ');
  };
  setRow('autoFarm', !!mods.autoFarm, '已解锁 · 自动托管 ×1.5', lockedTag(AUTO_ROWS[0]));
  setRow('autoBalance', !!mods.autoBalance, '已解锁 · 一键按瓶颈均衡', lockedTag(AUTO_ROWS[1]));
  const adOn = !!(state.settings?.autoDismantle && state.settings.autoDismantle[2]);
  setRow('autoDismantle', !!mods.autoDismantle, `已解锁 · 蓝装自动分解${adOn ? ' 开' : ' 关'}`, lockedTag(AUTO_ROWS[2]));
  const advOn = state.settings?.autoAdvance !== false;
  setRow('autoAdvance', !!mods.autoAdvance, `已解锁 · 自动推进${advOn ? ' 开' : ' 关'}`, lockedTag(AUTO_ROWS[3]));
  const proto = RADIO_PROTOCOLS[state.settings?.radioProtocol] || RADIO_PROTOCOLS.balanced;
  setRow('radioAI', !!mods.radioAI, `已解锁 · ${proto.name}`, lockedTag(AUTO_ROWS[4]));
  if (els.autoSub) setText(els.autoSub, `${unlockedCount}/${AUTO_ROWS.length} 已解锁`);

  // 营地日志增量追加（保持原 #log-list 容器）
  renderLog(state);
}

// v4.3 物资精炼转化卡片状态（Phase 2 解锁；结构静态，仅增量更新）
function renderConverter(state) {
  if (!els.panelConverter) return;
  const phase = getPhase(state);
  const visible = phase >= 2;
  setHidden(els.panelConverter, !visible);
  if (!visible) return;
  const r = state.resources || {};
  const conv = state.converter || {};
  const scrap = Math.floor(r.scrap || 0);
  const food = Math.floor(r.food || 0);
  const water = Math.floor(r.water || 0);
  const autoOn = !!conv.autoScrap || !!conv.autoChips;
  setText(els.converterSub, `Phase ${phase} · 自动转化${autoOn ? '已开启' : '关闭'}`);
  setText(els.convScrapDesc, `持有 ${fmtStock(r.scrap || 0, false)} 废料 · 自动时保留 ${SCRAP_AUTO_KEEP.toLocaleString('en-US')} 废料，仅转化超出部分`);
  setText(els.convChipsDesc, `持有 ${fmtStock(r.food || 0, false)} 食物 / ${fmtStock(r.water || 0, false)} 净水 · 自动仅在食水均 > 20,000 时触发，并保留 15,000 安全储备`);
  setDisabled(els.btnRefineScrap1, scrap < SCRAP_REFINE_COST);
  setDisabled(els.btnRefineScrap10, scrap < SCRAP_REFINE_COST * 10);
  setDisabled(els.btnConvertChips1, food < CHIP_CONVERT_FOOD || water < CHIP_CONVERT_FOOD);
  setDisabled(els.btnConvertChips10, food < CHIP_CONVERT_FOOD * 10 || water < CHIP_CONVERT_FOOD * 10);
  setChecked(els.chkAutoScrap, !!conv.autoScrap);
  setChecked(els.chkAutoChips, !!conv.autoChips);
}

// ===== v3.3 营地「奇观」：3 座 5 阶大型长线工程 =====
function buildWonders() {
  if (!els.wondersList) return;
  refs.wonders = {};
  for (const def of WONDERS) {
    const theme = def.mainTheme || 'data';
    const card = make('div', `wonder-card theme-${theme}`);
    card.dataset.wonder = def.id;
    card.dataset.theme = theme;
    const head = make('div', 'wonder-head');
    const iconBox = make('span', 'wonder-ico');
    iconBox.appendChild(svgIcon(`wonder_${def.id}`));
    const title = make('div', 'wonder-title');
    const name = make('div', 'wonder-name', def.name);
    const lv = make('div', 'wonder-lv', `0 / ${def.maxLv} 阶`);
    title.append(name, lv);
    const tag = make('span', 'wonder-tag', resShortName(theme));
    const phase = make('span', 'wonder-phase', `Phase ${def.phase}`);
    head.append(iconBox, title, tag, phase);
    const bar = make('div', 'wonder-progress');
    const fill = make('i', '');
    bar.appendChild(fill);
    const cur = make('div', 'wonder-cur', '');
    const next = make('div', 'wonder-next', '');
    const foot = make('div', 'wonder-foot');
    const { row: cost, parts } = buildCostRow(def, 'wonder-cost');
    const btn = make('button', 'btn small wonder-buy', '建造');
    btn.type = 'button';
    btn.dataset.action = 'buyWonder';
    btn.dataset.id = def.id;
    foot.append(cost, btn);
    card.append(head, bar, cur, next, foot);
    card.title = def.desc;
    els.wondersList.appendChild(card);
    refs.wonders[def.id] = { card, iconBox, name, lv, tag, phase, fill, cur, next, cost, parts, btn, theme, flashTimer: 0 };
  }
}

function renderWonders(state, mods) {
  if (!els.wondersList) return;
  const list = getWonderStateList(state);
  let built = 0, lvSum = 0, maxSum = 0;
  for (const item of list) {
    const ref = refs.wonders[item.id];
    if (!ref) continue;
    const def = item.def;
    built += item.lv > 0 ? 1 : 0;
    lvSum += item.lv;
    maxSum += item.maxLv;
    let cls = `wonder-card theme-${ref.theme}`;
    if (!item.available) cls += ' locked';
    if (item.maxed) cls += ' maxed';
    if (ref.card.__flash) cls += ' upgrade-flash';
    setClass(ref.card, cls);
    setText(ref.lv, `${item.lv} / ${item.maxLv} 阶`);
    setText(ref.phase, `Phase ${def.phase}`);
    setStyle(ref.fill, 'width', `${item.maxLv > 0 ? Math.round((item.lv / item.maxLv) * 100) : 0}%`);
    setText(ref.cur, item.currentText);
    setText(ref.next, item.nextText);
    // 消耗中文语义色胶囊（满阶显示 —，不足标红 + 缺 N），仅增量更新文本/class
    updateCostRow(ref.parts, item.cost || {}, state.resources, !!item.maxed);
    if (!item.available) {
      setText(ref.btn, `🔒 Phase ${def.phase} 解锁`);
      setDisabled(ref.btn, true);
      setClass(ref.btn, 'btn small wonder-buy locked');
    } else if (item.maxed) {
      setText(ref.btn, '已满阶');
      setDisabled(ref.btn, true);
      setClass(ref.btn, 'btn small wonder-buy maxed');
    } else if (item.affordable) {
      setText(ref.btn, item.lv === 0 ? '建造' : `升至 ${item.lv + 1} 阶`);
      setDisabled(ref.btn, false);
      setClass(ref.btn, 'btn small wonder-buy primary');
    } else {
      setText(ref.btn, '资源不足');
      setDisabled(ref.btn, true);
      setClass(ref.btn, 'btn small wonder-buy');
    }
  }
  setText(els.wondersSub, `已建 ${built}/3 座 · ${lvSum}/${maxSum} 阶`);
  renderLog(state);
}

// ===== 小队 Tab =====
function buildSquad() {
  // 队员卡片（4 槽位常驻，隐藏未解锁）
  for (let i = 0; i < 4; i++) {
    const card = make('div', 'member');
    const head = make('div', 'member-head');
    const avatar = make('div', 'member-avatar');
    const idBox = make('div', 'member-id');
    const nameRow = make('div', 'member-name');
    const name = make('span', '', `队员 ${i + 1}`);
    const clsTag = make('span', 'member-cls', '');
    nameRow.append(name, clsTag);
    idBox.append(nameRow);
    head.append(avatar, idBox);
    const stats = make('div', 'member-stats');
    const stAtk = make('span', 'st-atk'); stAtk.append('攻 ', make('b', '', '0'));
    const stHp = make('span', 'st-hp'); stHp.append('生 ', make('b', '', '0'));
    const stCrit = make('span', 'st-crit'); stCrit.append('暴 ', make('b', '', '0'));
    const stLoot = make('span', 'st-loot'); stLoot.append('掉 ', make('b', '', '0'));
    const stHeal = make('span', 'st-heal'); stHeal.append('疗 ', make('b', '', '0'));
    stats.append(stAtk, stHp, stCrit, stLoot, stHeal);
    const switchRow = make('div', 'class-switch');
    const classBtns = {};
    for (const clsId of CLASS_ORDER) {
      const c = CLASSES[clsId];
      const b = make('button', 'class-btn');
      b.type = 'button';
      b.dataset.action = 'changeClass';
      b.dataset.cls = clsId;
      b.dataset.memberSlot = String(i);
      const icoBox = make('span', 'cb-ico');
      icoBox.appendChild(svgIcon(`cls_${clsId}`));
      b.appendChild(icoBox);
      b.appendChild(make('span', '', c.short || c.name.slice(0, 2)));
      b.title = `${c.name}：${c.desc}`;
      switchRow.appendChild(b);
      classBtns[clsId] = b;
    }
    card.append(head, stats, switchRow);
    els.squadMembers.appendChild(card);
    refs.squad[i] = {
      card, avatar, name, clsTag, stats,
      atk: stAtk.querySelector('b'), hp: stHp.querySelector('b'), crit: stCrit.querySelector('b'),
      loot: stLoot.querySelector('b'), heal: stHeal.querySelector('b'), classBtns,
    };
  }
  // 区域按钮
  ZONES.forEach((z, idx) => {
    const btn = make('button', 'zone-btn');
    btn.type = 'button';
    btn.dataset.action = 'selectZone';
    btn.dataset.zone = String(idx);
    const tier = make('span', 'zb-tier', `T${z.tier}`);
    const name = make('span', 'zb-name');
    name.appendChild(svgIcon(`zone_${z.id}`));
    name.appendChild(document.createTextNode(z.name));
    const status = make('span', 'zb-status', '');
    btn.append(tier, name, status);
    btn.title = `${z.name}（T${z.tier}）：${z.desc}`;
    els.zoneList.appendChild(btn);
    refs.zones[idx] = { btn, status };
  });
  // 层数按钮
  for (let f = 1; f <= 10; f++) {
    const btn = make('button', 'floor-btn', f === 10 ? '10' : String(f));
    btn.type = 'button';
    btn.dataset.action = 'selectFloor';
    btn.dataset.floor = String(f);
    btn.title = f === 10 ? '第 10 层：区域 BOSS' : `第 ${f} 层`;
    els.floorList.appendChild(btn);
    refs.floors[f] = btn;
  }
  // 战斗状态条（文本 + 进度条，仅创建一次）
  els.combatStatus.textContent = '';
  const csText = make('div', 'cs-text', '');
  const csBar = make('span', 'cs-bar');
  const csFill = make('i', '');
  csBar.appendChild(csFill);
  els.combatStatus.append(csText, csBar);
  refs.combatStatus = { text: csText, bar: csBar, fill: csFill };
  // 敌人行（最多 4 个）
  for (let i = 0; i < 4; i++) {
    const row = make('div', 'enemy-row');
    row.hidden = true;
    const iconBox = make('span', 'er-icon');
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-pressed', 'false');
    const nameBox = make('span', 'er-name');
    const tag = make('span', 'er-tag', '');
    const nameTxt = make('span', 'er-name-txt', '');
    const focusTag = make('span', 'er-focus', '◎ 集火');
    nameBox.append(tag, nameTxt, focusTag);
    const barWrap = make('span', 'er-bar');
    const bar = make('span', 'hpbar enemy');
    const fill = make('i', '');
    bar.appendChild(fill);
    const num = make('span', 'hp-num', '');
    barWrap.append(bar, num);
    row.append(iconBox, nameBox, barWrap);
    els.enemyList.appendChild(row);
    refs.enemies.push({ row, icon: iconBox, tag, name: nameTxt, focusTag, fill, num, prevHp: -1, prevMax: -1 });
  }
  // 小队血条
  for (let i = 0; i < 4; i++) {
    const item = make('span', 'ph-item');
    item.hidden = true;
    const ico = make('span', 'ph-ico');
    const nm = make('span', 'ph-name', '');
    const bar = make('span', 'hpbar ally');
    const fill = make('i', '');
    bar.appendChild(fill);
    const num = make('span', 'ph-num', '');
    item.append(ico, nm, bar, num);
    els.partyHp.appendChild(item);
    refs.partyHp.push({ item, ico, nm, fill, num });
  }
  // 每小时预估 6 格（仪器表盘样式）
  const cells = [
    ['击杀/h', 'killsPerHour'], ['废料/h', 'scrapPerHour'], ['芯片/h', 'chipsPerHour'],
    ['零件/h', 'partsPerHour'], ['数据/h', 'dataPerHour'], ['装备/h', 'itemsPerHour'],
  ];
  for (const [lbl, key] of cells) {
    const box = make('div', 'hourly-item');
    box.appendChild(make('div', 'hi-lbl', lbl));
    const val = make('div', 'hi-val', '—');
    const meter = make('span', 'hi-meter');
    const mfill = make('i', '');
    meter.appendChild(mfill);
    box.append(val, meter);
    els.hourlyEstimate.appendChild(box);
    refs.hourly.push({ box, val, mfill, key });
  }
  // v4.1：紧凑最近战报（固定 3 行，逐行更新文本节点，零重建）
  if (els.battleLog) {
    els.battleLog.textContent = '';
    for (let i = 0; i < 3; i++) {
      const row = make('div', 'bl-item', '');
      els.battleLog.appendChild(row);
      refs.battleLog.push(row);
    }
  }
}

function renderSquad(state, mods, rates) {
  const sq = getSquadStats(state, mods);
  const squadBaseAtk = sq.atk || 0;
  setText(els.squadSub, `${state.squad.members.length}/4 人 · 战力 ${fmtNumPlain(sq.power)} · 击杀 ${Math.floor(state.runStats.kills)}`);
  ensureHp(state);
  for (let i = 0; i < 4; i++) {
    const ref = refs.squad[i];
    const member = state.squad.members[i];
    if (!member) {
      setHidden(ref.card, true);
      continue;
    }
    setHidden(ref.card, false);
    const st = getMemberStats(state, member, mods);
    setIcon(ref.avatar, `cls_${st.cls}`);
    setText(ref.name, member.name);
    setText(ref.clsTag, `${st.clsName}`);
    setText(ref.atk, String(st.atk));
    setText(ref.hp, String(st.maxHp));
    setText(ref.crit, fmtPct(st.crit, 0));
    setText(ref.loot, `+${Math.round(st.loot * 100)}%`);
    setText(ref.heal, st.heal > 0 ? String(st.heal) : '—');
    for (const clsId of CLASS_ORDER) {
      const btn = ref.classBtns[clsId];
      const on = member.cls === clsId;
      if (btn.__on !== on) { btn.__on = on; btn.classList.toggle('on', on); }
      setDisabled(btn, false);
      setDataset(btn, 'memberId', member.id);
    }
  }
  // 区域
  const prog = state.progress;
  prog.bossCleared = prog.bossCleared || [];
  for (let z = 0; z < ZONES.length; z++) {
    const zone = ZONES[z];
    const ref = refs.zones[z];
    const unlocked = (prog.maxFloorByZone[z] || 0) >= 1;
    const cleared = !!prog.bossCleared[z];
    let cls = 'zone-btn';
    if (prog.zone === z) cls += ' on';
    if (!unlocked) cls += ' locked';
    if (cleared) cls += ' cleared';
    setClass(ref.btn, cls);
    setDisabled(ref.btn, !unlocked);
    // v3.1 收拢：只显示已解锁区域 + 下一个待解锁区域预览，其余锁定区折叠隐藏
    setHidden(ref.btn, !unlocked && z !== Math.min(6, (prog.unlockedZones || 1)));
    const maxF = prog.maxFloorByZone[z] || 0;
    setText(ref.status, !unlocked ? '未解锁' : cleared ? `已通关 · 最高 ${maxF} 层` : `第 ${maxF}/10 层 ·\u200b挑战\u00a0BOSS`);
    setTitle(ref.btn, `${zone.name}（T${zone.tier}）：${zone.desc}｜解锁条件：${zone.unlockText}`);
  }
  // 层数
  const zoneIdx = prog.zone;
  const maxFloor = prog.maxFloorByZone[zoneIdx] || 1;
  const curFloor = prog.floor || 1;
  for (let f = 1; f <= 10; f++) {
    const btn = refs.floors[f];
    const unlocked = f <= maxFloor;
    const cleared = f === 10 ? !!(prog.bossCleared[zoneIdx]) : f < maxFloor;
    let cls = 'floor-btn';
    if (unlocked) cls += ' unlocked';
    if (cleared) cls += ' cleared';
    if (f === 10) cls += ' boss';
    if (f === curFloor) cls += ' on';
    setClass(btn, cls);
    setDisabled(btn, !unlocked);
  }
  // 自动推进开关
  const autoUnlocked = !!mods.autoAdvance;
  setDisabled(els.chkAutoAdvance, !autoUnlocked);
  setChecked(els.chkAutoAdvance, autoUnlocked && state.settings.autoAdvance !== false);
  if (!autoUnlocked) setText(els.autoAdvanceHint, '需科技「自动推进」');
  else if (state.settings.autoAdvance === false) setText(els.autoAdvanceHint, '已关闭 · 手动选层');
  else setText(els.autoAdvanceHint, '自动清层 · 受挫回退刷装');
  // 战斗状态（文本 + 进度条）
  const c = state.combat;
  const zone = ZONES[zoneIdx];
  const isBoss = c.mode === 'fight' && c.boss || (c.mode === 'search' && curFloor === 10);
  let status = '';
  let progress = 0;
  let modeCls = 'combat-status fight';
  if (c.mode === 'fight') {
    status = `自动战斗 · 第 ${c.round || 0} 回合${c.boss ? ' · BOSS' : ` · 敌 ${c.enemies.length}`}`;
    progress = 0;
  } else if (c.mode === 'rest') {
    const restSec = Math.max(2, +((rates.eff < 1 ? COMBAT_TIMING.restPenaltySec : COMBAT_TIMING.restSec) * mods.restMult).toFixed(2));
    status = `休整 ${Math.max(0, c.timer).toFixed(1)}s · 全员存活`;
    progress = Math.max(0, Math.min(100, (1 - c.timer / restSec) * 100));
    modeCls = 'combat-status rest';
  } else {
    status = `搜刮中 · ${Math.max(0, c.timer).toFixed(1)}s 后遭遇${curFloor === 10 ? ' · BOSS' : ''}`;
    progress = Math.max(0, Math.min(100, (1 - c.timer / COMBAT_TIMING.searchSec) * 100));
    modeCls = 'combat-status search';
  }
  if (prog.blocked) status += ` · 回退刷装备`;
  if (refs.combatStatus) {
    setText(refs.combatStatus.text, status);
    setStyle(refs.combatStatus.fill, 'width', `${progress.toFixed(1)}%`);
    setHidden(refs.combatStatus.bar, c.mode === 'fight');
  }
  setClass(els.combatStatus, modeCls);
  setText(els.combatModeSub, `${zone.name} 第 ${curFloor} 层${curFloor === 10 ? ' · BOSS' : ''} · ${autoUnlocked && state.settings.autoAdvance !== false ? '自动推进' : '手动选层'}`);
  // 敌人（v4.1 紧凑战场目标芯片条：可点击切换顶部舞台集火目标）
  const enemies = c.mode === 'fight' ? (c.enemies || []) : [];
  const focusIdx = c.mode === 'fight' ? getFocusTargetIndex(state) : -1;
  for (let i = 0; i < refs.enemies.length; i++) {
    const ref = refs.enemies[i];
    const e = enemies[i];
    if (!e) {
      setHidden(ref.row, true);
      ref.row.tabIndex = -1;
      ref.prevHp = -1;
      ref.prevMax = -1;
      continue;
    }
    setHidden(ref.row, false);
    ref.row.tabIndex = 0;
    setDataset(ref.row, 'index', String(i));
    const focused = i === focusIdx;
    setClass(ref.row, 'enemy-row' + (e.boss ? ' boss' : '') + (focused ? ' focus' : ''));
    setAttr(ref.row, 'aria-pressed', focused ? 'true' : 'false');
    setTitle(ref.row, focused ? '当前集火目标（点击切换）' : '点击集火该丧尸');
    setIcon(ref.icon, e.boss ? 'crown' : 'skull');
    setText(ref.tag, e.boss ? 'BOSS' : `T${zone.tier}`);
    setText(ref.name, e.name);
    const pct = e.maxHp > 0 ? Math.max(0, Math.min(100, (e.hp / e.maxHp) * 100)) : 0;
    setStyle(ref.fill, 'width', pct.toFixed(1) + '%');
    setText(ref.num, `${fmtNumPlain(Math.max(0, e.hp))}/${fmtNumPlain(e.maxHp)}`);
    // 受击反馈：血量下降 → 闪烁 + 伤害飘字（暴击判定为「本轮伤害超过小队基础攻击总和」）
    if (ref.prevMax === e.maxHp && ref.prevHp > e.hp + 1e-6) {
      const dmg = ref.prevHp - e.hp;
      const crit = dmg > squadBaseAtk * 1.05 && squadBaseAtk > 0;
      flashRow(ref.row);
      spawnFx(`${crit ? '暴击 ' : ''}-${fmtNumPlain(dmg)}`, crit ? 'crit' : '', ref.row);
    }
    ref.prevHp = e.hp;
    ref.prevMax = e.maxHp;
  }
  // 击杀 / 掉落飘字（只在数值变化时触发，不重建任何列表）
  const kills = Math.floor(state.runStats.kills || 0);
  if (lastKillCount >= 0 && kills > lastKillCount) {
    spawnFx(`击杀 +${kills - lastKillCount}`, 'kill', els.enemyList);
  }
  lastKillCount = kills;
  const loot = c.lastLoot;
  if (loot && loot.at !== lastLootAt) {
    if (lastLootAt !== 0) {
      const parts = [];
      for (const k of Object.keys(loot.res || {})) {
        if (loot.res[k] > 0.01) parts.push(`${RESOURCES[k]?.name || k} +${fmtNumPlain(loot.res[k])}`);
      }
      if (loot.items && loot.items.length) parts.push(`装备 ×${loot.items.length}`);
      if (parts.length) spawnFx(parts.slice(0, 2).join(' · '), 'loot', els.partyHp);
    }
    lastLootAt = loot.at;
  }
  // 小队血条
  for (let i = 0; i < refs.partyHp.length; i++) {
    const ref = refs.partyHp[i];
    const member = state.squad.members[i];
    if (!member) { setHidden(ref.item, true); continue; }
    setHidden(ref.item, false);
    const st = getMemberStats(state, member, mods);
    const hp = c.hp[member.id];
    const cur = hp === undefined ? st.maxHp : hp;
    setIcon(ref.ico, `cls_${st.cls}`);
    setText(ref.nm, (CLASSES[member.cls] && CLASSES[member.cls].short) || st.clsName.slice(0, 2));
    setStyle(ref.fill, 'width', `${st.maxHp > 0 ? Math.max(0, Math.min(100, (cur / st.maxHp) * 100)).toFixed(1) : 0}%`);
    setText(ref.num, `${fmtNumPlain(Math.max(0, Math.round(cur)))}/${fmtNumPlain(st.maxHp)}`);
    setClass(ref.item, 'ph-item' + (cur <= 0 ? ' down' : ''));
  }
  // v4.1 最近 3 条紧凑战报（固定行增量更新）
  if (refs.battleLog && refs.battleLog.length) {
    const log = state.log || [];
    const start = Math.max(0, log.length - 3);
    for (let i = 0; i < 3; i++) {
      const row = refs.battleLog[i];
      const item = log[start + i];
      const txt = item ? item.text : (i === 0 && log.length === 0 ? '战报：自动挂机搜刮中……' : '');
      setText(row, txt);
      setClass(row, 'bl-item' + (item && item.cls ? ' ' + item.cls : ''));
    }
  }
  // 每小时预估（每 3 秒重算一次，动作后失效强制重算）
  const sig = squadEstimateSig(state);
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (!estCache || sig !== estSig || now - estAt > 3000) {
    try { estCache = estimateSquadHourly(state, 180); } catch (e) { estCache = null; }
    estAt = now; estSig = sig;
  }
  if (estCache) {
    let maxV = 1;
    for (const cell of refs.hourly) {
      const v = Number(estCache[cell.key]);
      if (Number.isFinite(v) && v > maxV) maxV = v;
    }
    for (const cell of refs.hourly) {
      const v = estCache[cell.key];
      setText(cell.val, cell.key === 'itemsPerHour' ? (Number.isFinite(v) ? v.toFixed(1) : '0') : fmtNumPlain(v));
      const num = Number(v);
      setStyle(cell.mfill, 'width', `${Number.isFinite(num) && num > 0 ? Math.max(4, Math.min(100, (num / maxV) * 100)).toFixed(1) : 0}%`);
    }
    const sustainCls = estCache.sustain === '稳定farm' ? 'ok' : estCache.sustain === '偶有压力' ? 'warn' : 'danger';
    for (const cell of refs.hourly) {
      const isKillOrScrap = cell.key === 'killsPerHour' || cell.key === 'scrapPerHour';
      setClass(cell.val, 'hi-val' + (isKillOrScrap ? ' ' + sustainCls : ''));
    }
    setText(els.estimateSub, '每 3 秒刷新');
    setText(els.hgVal, `${fmtNumPlain(estCache.killsPerHour)}`);
    setText(els.hgSub, `续航 ${estCache.sustain} · 团灭 ${Math.round(estCache.wipesPerHour)}/h`);
    setStyle(els.hgDial, 'transform', `rotate(${estCache.sustain === '稳定farm' ? 0 : estCache.sustain === '偶有压力' ? 55 : 110}deg)`);
  }
}

// ===== 战斗临场感：受击闪烁 + 飘字（独立 fx 层，不重建任何核心列表） =====
let lastKillCount = -1;
let lastLootAt = 0;
const reducedMotion = () => {
  try {
    return typeof window !== 'undefined' && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) { return false; }
};
function flashRow(row) {
  if (!row || reducedMotion()) return;
  row.classList.remove('hit');
  // 强制重排以重启动画（仅在受击瞬间执行，不在常规 tick 中）
  void row.offsetWidth;
  row.classList.add('hit');
}
function spawnFx(text, cls, anchor) {
  const layer = els.fxLayer;
  if (!layer || !anchor || !text) return;
  if (layer.childElementCount >= 6) layer.removeChild(layer.firstElementChild);
  const fx = make('div', `fx ${cls || ''}`.trim(), text);
  const lr = layer.getBoundingClientRect();
  const ar = anchor.getBoundingClientRect();
  const left = Math.max(4, Math.min(lr.width - 70, ar.left - lr.left + ar.width * 0.55));
  fx.style.left = `${left.toFixed(0)}px`;
  fx.style.top = `${Math.max(0, ar.top - lr.top - 12).toFixed(0)}px`;
  layer.appendChild(fx);
  setTimeout(() => { if (fx.parentNode) fx.parentNode.removeChild(fx); }, 950);
}

function squadEstimateSig(state) {
  const p = state.progress;
  const inv = state.inventory.length;
  let gearSig = '';
  for (const m of state.squad.members) {
    gearSig += m.cls;
    for (const s of SLOTS) { const it = m.gear[s]; if (it) gearSig += it.id + ':' + it.enh; }
  }
  return `${p.zone}:${p.floor}:${state.squad.members.length}:${inv}:${gearSig}:${state.progress.blocked ? state.progress.blocked.power : 0}`;
}
export function invalidateEstimate() { estCache = null; estSig = ''; }

// ===== 装备 Tab =====
function buildGear() {
  // 自动分解开关
  const qNames = ['白', '绿', '蓝', '紫', '金'];
  for (let q = 0; q < 5; q++) {
    const qm = QUALITIES[q];
    const label = make('label', 'ad-toggle');
    const cb = make('input');
    cb.type = 'checkbox';
    cb.dataset.action = 'autoDismantle';
    cb.dataset.quality = String(q);
    const dot = make('span', 'ad-dot');
    dot.style.background = qm.color;
    const txt = make('span', '', `${qm.name}(${qNames[q]})`);
    const note = make('span', '', '');
    label.append(cb, dot, txt, note);
    els.autoDismantle.appendChild(label);
    refs.autoDismantle = refs.autoDismantle || {};
    refs.autoDismantle[q] = { label, cb, note, txt };
  }
  // 队员装备栏（4 个槽位卡片）
  refs.memberGear = [];
  for (let i = 0; i < 4; i++) {
    const block = make('div', 'mg-block');
    block.hidden = true;
    els.memberGear.appendChild(block);
    refs.memberGear.push({ block, sig: '' });
  }
  const empty = make('div', 'inv-empty', '背包空空如也。白/绿装备已自动分解为强化芯片；蓝/紫/金装备会保留在这里，点击「一键穿戴最强」自动分配。');
  els.inventoryList.appendChild(empty);
}

function renderGear(state, mods) {
  // 自动分解开关
  const modsOn = mods.autoDismantle;
  for (let q = 0; q < 5; q++) {
    const ref = refs.autoDismantle[q];
    const qm = QUALITIES[q];
    let checked, disabled, note;
    if (q <= 1) { checked = true; disabled = true; note = '自动'; }
    else if (q === 2) { checked = modsOn && !!state.settings.autoDismantle[2]; disabled = !modsOn; note = modsOn ? '可切换' : '科技解锁'; }
    else { checked = false; disabled = true; note = '永远保留'; }
    setChecked(ref.cb, checked);
    setDisabled(ref.cb, disabled);
    setText(ref.note, `· ${note}`);
    setClass(ref.label, 'ad-toggle' + (disabled ? ' locked' : ''));
    setTitle(ref.label, qm.name + '品质：' + (q <= 1 ? '始终自动分解为强化芯片与零件' : q === 2 ? (modsOn ? '可开启自动分解；紫色/金色永远保留' : '研究「自动分解协议」后解锁') : '紫色/金色装备永远保留'));
  }
  // 队员装备栏
  let equippedCount = 0;
  for (let i = 0; i < refs.memberGear.length; i++) {
    const ref = refs.memberGear[i];
    const member = state.squad.members[i];
    if (!member) { setHidden(ref.block, true); ref.sig = ''; continue; }
    setHidden(ref.block, false);
    let sig = member.id + ':' + member.cls + ':' + member.name;
    for (const s of SLOTS) { const it = member.gear[s]; sig += '|' + (it ? `${it.id}:${it.enh}` : 'x'); }
    if (sig !== ref.sig) {
      ref.sig = sig;
      buildMemberGearBlock(ref.block, state, member, mods);
    }
    // 更新已装备芯片的强化按钮状态（不重建）
    const chip = member.gear.chip;
    for (const s of SLOTS) { if (member.gear[s]) equippedCount++; }
    if (chip && ref.block.__chipBtn) {
      const btn = ref.block.__chipBtn;
      const cost = chipEnhanceCost(chip, mods.enhanceCostMult);
      const maxed = chip.enh >= ENHANCE_MAX;
      const can = !maxed && (state.resources.chips || 0) >= cost;
      setDisabled(btn, !can);
      setText(ref.block.__chipTxt, maxed ? '已满 +10' : `强化 +${chip.enh + 1}（${cost}）`);
      setTitle(btn, maxed ? '芯片强化已达上限' : `消耗 ${cost} 强化芯片，芯片基础属性 +${(8 * (1 + (mods.enhancePowerMult - 1))).toFixed(0)}%`);
    }
  }
  setText(els.gearSub, `背包 ${state.inventory.length}/${INVENTORY_CAP} · 已穿戴 ${equippedCount}/16`);
  // 背包
  const sig = state.inventory.map(it => `${it.id}:${it.enh}`).join(',') + `|${membersGearSig(state)}|${state.squad.members.map(m => m.cls).join(',')}`;
  if (sig !== invSig) {
    invSig = sig;
    rebuildInventory(state, mods);
  }
  setText(els.inventorySub, `${state.inventory.length}/${INVENTORY_CAP} 件 · 蓝/紫/金保留`);
}

function membersGearSig(state) {
  let s = '';
  for (const m of state.squad.members) { s += m.id; for (const sl of SLOTS) { const it = m.gear[sl]; if (it) s += it.id + ':' + it.enh + ';'; } s += '|'; }
  return s;
}

function buildMemberGearBlock(block, state, member, mods) {
  block.textContent = '';
  block.__chipBtn = null;
  block.__chipTxt = null;
  const st = getMemberStats(state, member, mods);
  const title = make('div', 'mg-block-title');
  const mbIco = make('span', 'mb-ico');
  mbIco.appendChild(svgIcon(`cls_${st.cls}`));
  title.appendChild(mbIco);
  title.appendChild(document.createTextNode(`${member.name} `));
  title.appendChild(make('span', 'mb-cls', st.clsName));
  block.appendChild(title);
  const grid = make('div', 'mg-slot-grid');
  for (const slot of SLOTS) {
    const it = member.gear[slot];
    const row = make('div', it ? `mg-slot q${it.quality}` : 'mg-slot');
    const iconBox = make('span', 'ms-icon');
    iconBox.appendChild(svgIcon(`slot_${slot}`));
    row.appendChild(iconBox);
    const info = make('div', 'ms-info');
    if (it) {
      const eff = getItemStats(it, mods.enhancePowerMult);
      const nameEl = make('div', `ms-name q${it.quality}`, itemName(it));
      const statsEl = make('div', 'ms-stats', itemStatsText(it, eff));
      info.append(nameEl, statsEl);
    } else {
      info.append(make('div', 'ms-name empty', `${slotName(slot)} · 空`), make('div', 'ms-stats', '点击下方背包中的装备穿戴，或点「一键穿戴最强」'));
    }
    row.appendChild(info);
    const actions = make('div', 'ms-actions');
    if (slot === 'chip' && it) {
      const btn = make('button', 'btn');
      btn.type = 'button';
      btn.dataset.action = 'enhance';
      btn.dataset.itemId = it.id;
      btn.appendChild(svgIcon('res_chips'));
      const txt = make('span', '', '强化');
      btn.appendChild(txt);
      actions.appendChild(btn);
      block.__chipBtn = btn;
      block.__chipTxt = txt;
    }
    row.appendChild(actions);
    grid.appendChild(row);
  }
  block.appendChild(grid);
}

// v4.2 装备对比：把背包物品与「最可能穿戴它的队员」当前同槽位已装备属性逐项做差
const CMP_STATS = [
  { key: 'atk', label: '攻', pct: false },
  { key: 'hp', label: '血', pct: false },
  { key: 'crit', label: '暴', pct: true },
  { key: 'loot', label: '掉', pct: true },
  { key: 'campProd', label: '产', pct: true },
  { key: 'offline', label: '离', pct: true },
  { key: 'power', label: '电', pct: true },
];
function pickCompareBaseline(state, it, mods) {
  const members = state.squad?.members || [];
  let best = null, bestGain = -Infinity;
  for (const m of members) {
    const cur = m.gear && m.gear[it.slot];
    const curScore = cur ? itemScore(cur, m.cls, mods.enhancePowerMult) : 0;
    const gain = itemScore(it, m.cls, mods.enhancePowerMult) - curScore;
    if (gain > bestGain) { bestGain = gain; best = m; }
  }
  if (!best) return { member: null, item: null };
  return { member: best, item: (best.gear && best.gear[it.slot]) || null };
}
function buildCompareRow(state, it, eff, mods) {
  const base = pickCompareBaseline(state, it, mods);
  const baseStats = base.item ? getItemStats(base.item, mods.enhancePowerMult) : {};
  const row = make('div', 'inv-compare');
  row.dataset.base = base.item ? base.item.id : '';
  if (base.member) row.title = `对比 ${base.member.name} 已装备的${base.item ? itemName(base.item) : `空${slotName(it.slot)}位`}`;
  let any = false;
  for (const s of CMP_STATS) {
    const d = (eff[s.key] || 0) - (baseStats[s.key] || 0);
    if (Math.abs(d) < 1e-9) continue;
    any = true;
    const up = d > 0;
    const span = make('span', `cmp ${up ? 'up' : 'down'}`);
    span.dataset.stat = s.key;
    let val;
    if (s.pct) val = `${Math.abs(d * 100).toFixed(1)}%`;
    else val = String(Math.round(Math.abs(d) * 100) / 100);
    span.textContent = `${up ? '▲ +' : '▼ -'}${val} ${s.label}`;
    row.appendChild(span);
  }
  if (!any) row.appendChild(make('span', 'cmp eq', '＝ 与当前装备持平'));
  return row;
}

function rebuildInventory(state, mods) {
  els.inventoryList.textContent = '';
  const inv = state.inventory;
  if (inv.length === 0) {
    els.inventoryList.appendChild(make('div', 'inv-empty', '背包空空如也。白/绿装备已自动分解为强化芯片；蓝/紫/金装备会保留在这里，点击「一键穿戴最强」自动分配。'));
    return;
  }
  for (const it of inv) {
    const eff = getItemStats(it, mods.enhancePowerMult);
    const row = make('div', `inv-item q${it.quality}`);
    const iconBox = make('div', 'inv-ico');
    iconBox.appendChild(svgIcon(`slot_${it.slot}`));
    const main = make('div', 'inv-main');
    const nameRow = make('div', 'inv-name q' + it.quality, itemName(it));
    const stats = make('div', 'inv-stats', itemStatsText(it, eff));
    const compare = buildCompareRow(state, it, eff, mods);
    main.append(nameRow, stats, compare);
    const actions = make('div', 'inv-actions');
    // 判断该装备是否能提升某名队员
    let better = false;
    for (const m of state.squad.members) {
      const cur = m.gear[it.slot];
      if (!cur) { better = true; break; }
      if (it.slot === 'chip' && cur.enh < it.enh && itemScore(it, m.cls, mods.enhancePowerMult) >= itemScore(cur, m.cls, mods.enhancePowerMult)) { better = true; break; }
      if (itemScore(it, m.cls, mods.enhancePowerMult) > itemScore(cur, m.cls, mods.enhancePowerMult) + 1e-9) { better = true; break; }
    }
    if (better) nameRow.appendChild(make('span', 'up', ' ▲'));
    const btnEquip = make('button', 'btn tiny ok', '穿戴');
    btnEquip.type = 'button';
    btnEquip.dataset.action = 'equip';
    btnEquip.dataset.itemId = it.id;
    actions.appendChild(btnEquip);
    if (it.slot === 'chip') {
      const btnEnh = make('button', 'btn tiny');
      btnEnh.type = 'button';
      btnEnh.dataset.action = 'enhance';
      btnEnh.dataset.itemId = it.id;
      btnEnh.appendChild(svgIcon('res_chips'));
      btnEnh.appendChild(make('span', '', `强化+${it.enh + 1}`));
      if (it.enh >= ENHANCE_MAX) { btnEnh.lastChild.textContent = '满级'; btnEnh.disabled = true; }
      actions.appendChild(btnEnh);
    }
    const btnDis = make('button', 'btn tiny danger', '分解');
    btnDis.type = 'button';
    btnDis.dataset.action = 'dismantle';
    btnDis.dataset.itemId = it.id;
    actions.appendChild(btnDis);
    row.append(iconBox, main, actions);
    els.inventoryList.appendChild(row);
  }
}

// ===== 科技 Tab =====
function buildTech() {
  for (const br of TECH_BRANCHES) {
    const sec = make('section', 'tech-branch');
    sec.dataset.branch = br.id;
    const head = make('div', 'tech-branch-head');
    head.style.borderLeftColor = br.color;
    const tbIco = make('span', 'tb-ico');
    tbIco.appendChild(svgIcon(BRANCH_ICON[br.id] || 'tech'));
    tbIco.style.color = br.color;
    const nm = make('span', 'tb-name', br.name);
    nm.style.color = br.color;
    const cnt = make('span', 'tb-cnt', '');
    head.append(tbIco, nm, cnt);
    sec.appendChild(head);
    const list = make('div', 'tech-list');
    sec.appendChild(list);
    els.techBranches.appendChild(sec);
    refs.tech[br.id] = { cnt };
    for (const t of TECHS.filter(x => x.branch === br.id)) {
      const card = make('div', 'tech-card');
      card.dataset.tech = t.id;
      const icon = make('div', 'tc-icon');
      icon.appendChild(svgIcon(BRANCH_ICON[br.id] || 'tech'));
      const main = make('div', 'tc-main');
      const name = make('div', 'tc-name');
      name.appendChild(make('span', 'tc-name-txt', t.name));
      if (t.permanentAcrossRuns) {
        const badge = make('span', 'tc-perm', '✦ 跨轮永久');
        badge.title = '研究 1 次后跨大迁徙永久保留';
        name.appendChild(badge);
      }
      const desc = make('div', 'tc-desc', t.desc);
      card.title = `前置：${t.req.length ? t.req.map(r => TECHS.find(x => x.id === r)?.name || r).join('、') : '无'}`;
      const cost = make('div', 'tc-cost');
      cost.appendChild(document.createTextNode('费用 '));
      const parts = {};
      for (const k of Object.keys(t.cost)) {
        const sp = make('span', `res-color-${k}`);
        sp.dataset.res = k;
        sp.appendChild(svgIcon(`res_${k}`));
        sp.appendChild(document.createTextNode((RESOURCES[k]?.name || k) + ' '));
        const b = make('b', '', String(t.cost[k]));
        sp.appendChild(b);
        cost.appendChild(sp);
        cost.appendChild(document.createTextNode(' '));
        parts[k] = { sp, b };
      }
      main.append(name, desc, cost);
      const btn = make('button', 'btn tc-btn', '研究');
      btn.type = 'button';
      btn.dataset.action = 'researchTech';
      btn.dataset.techId = t.id;
      card.append(icon, main, btn);
      list.appendChild(card);
      refs.tech[t.id] = { card, btn, desc, parts, name };
    }
  }
}

function renderTech(state) {
  const tree = getTechTreeState(state);
  let total = 0;
  setText(els.techSub, `已研究 ${state.techs.length}/${TECHS.length} · 本轮 ${state.runStats.techsResearched} 项`);
  for (const br of TECH_BRANCHES) {
    const list = tree[br.id] || [];
    const done = list.filter(x => x.researched).length;
    setText(refs.tech[br.id].cnt, `${done}/${list.length}`);
    for (const item of list) {
      const ref = refs.tech[item.def.id];
      const def = item.def;
      let cls = 'tech-card';
      if (item.researched) cls += ' done';
      else if (!item.reqMet) cls += ' locked';
      setClass(ref.card, cls);
      for (const k of Object.keys(ref.parts)) {
        const have = state.resources[k] || 0;
        const ok = item.researched || have + 1e-9 >= def.cost[k];
        setClass(ref.parts[k].sp, `res-color-${k}${ok ? '' : ' lack'}`);
      }
      if (item.researched) {
        setText(ref.btn, '✔ 已研究');
        setDisabled(ref.btn, true);
        setClass(ref.btn, 'btn tc-btn ok');
      } else if (!item.reqMet) {
        setText(ref.btn, '未解锁');
        setDisabled(ref.btn, true);
        setClass(ref.btn, 'btn tc-btn');
      } else if (!item.affordable) {
        setText(ref.btn, '资源不足');
        setDisabled(ref.btn, true);
        setClass(ref.btn, 'btn tc-btn');
      } else {
        setText(ref.btn, '研究');
        setDisabled(ref.btn, false);
        setClass(ref.btn, 'btn tc-btn primary');
      }
    }
  }
}

// ===== 大迁徙 Tab =====
function buildPrestige() {
  // 需求行先占位，首次 render 时按 checkPrestige 结构创建
  refs.prestigeReq = [];
  // 天赋卡片（10 个固定）
  refs.talents = [];
  for (let i = 0; i < 10; i++) {
    const row = make('div', 'talent');
    const icon = make('div', 'tl-icon');
    const main = make('div', 'tl-main');
    const nameRow = make('div', 'tl-name');
    const name = make('span', '', '');
    const lv = make('span', 'tl-lv', '');
    nameRow.append(name, lv);
    const desc = make('div', 'tl-desc', '');
    const next = make('div', 'tl-next', '');
    main.append(nameRow, desc, next);
    const btn = make('button', 'btn tl-btn', '');
    btn.type = 'button';
    btn.dataset.action = 'buyTalent';
    row.append(icon, main, btn);
    els.talentsList.appendChild(row);
    refs.talents.push({ row, icon, name, lv, desc, next, btn });
  }
  // 成就卡片（18 个固定）
  for (const a of ACHIEVEMENTS) {
    const card = make('div', 'ach');
    card.appendChild(make('span', 'ach-icon', a.icon));
    const main = make('div', '');
    main.appendChild(make('div', 'ach-name', a.name));
    main.appendChild(make('div', 'ach-desc', a.desc));
    card.appendChild(main);
    els.achievementsList.appendChild(card);
    refs.achievements.push({ card, id: a.id });
  }
  const codex = make('div', 'codex-line', '');
  els.achievementsList.parentNode.appendChild(codex);
  refs.codexLine = codex;
}

function buildArkCore() {
  if (!els.arkCoreList) return;
  refs.arkCore = [];
  for (let i = 0; i < 2; i++) {
    const row = make('div', 'talent core-item');
    const icon = make('div', 'tl-icon');
    const main = make('div', 'tl-main');
    const nameRow = make('div', 'tl-name');
    const name = make('span', '', '');
    const lv = make('span', 'tl-lv', '');
    nameRow.append(name, lv);
    const desc = make('div', 'tl-desc', '');
    const next = make('div', 'tl-next', '');
    main.append(nameRow, desc, next);
    const btn = make('button', 'btn tl-btn', '');
    btn.type = 'button';
    btn.dataset.action = 'buyArkCore';
    row.append(icon, main, btn);
    els.arkCoreList.appendChild(row);
    refs.arkCore.push({ row, icon, name, lv, desc, next, btn });
  }
}

function renderPrestige(state) {
  const chk = checkPrestige(state);
  const dustGain = calcDustGain(state);
  setText(els.prestigeSub, `已迁徙 ${state.prestigeCount} 次 · 历史辐尘 ${fmtStock(state.meta.dustEarned)}`);
  setText(els.prestigeDust, String(dustGain));
  const bonusPct = (getMods(state).dustBonus * 100).toFixed(0);
  setText(els.prestigeBonus, `历史 ${fmtStock(state.meta.dustEarned)} 辐尘 → 全局 +${bonusPct}%（50 尘内大幅加成，之后平滑递增，最高 +300%）`);
  if (els.prestigeTarget) {
    setText(els.prestigeTarget, `第 ${chk.round} 轮目标：通关 ${chk.targetLabel} · 掌握 ${chk.req.techsResearched} 项科技（含跨轮保留） · 方舟 Lv.${chk.req.arkLevel} · 累计废料 ${fmtNumPlain(chk.req.scrapEarned)}`);
    setDataset(els.prestigeTarget, 'round', String(chk.round));
    setDataset(els.prestigeTarget, 'target', chk.targetLabel);
  }
  // 需求行：结构变化才重建（预热后固定 4 行）
  if (refs.prestigeReq.length !== chk.items.length) {
    els.prestigeReqs.textContent = '';
    refs.prestigeReq = chk.items.map(() => {
      const row = make('div', 'preq');
      const mark = make('span', 'pq-mark', '○');
      const label = make('span', 'pq-label', '');
      const val = make('span', 'pq-val', '');
      row.append(mark, label, val);
      els.prestigeReqs.appendChild(row);
      return { row, mark, label, val };
    });
  }
  chk.items.forEach((it, i) => {
    const ref = refs.prestigeReq[i];
    setClass(ref.row, 'preq' + (it.ok ? ' ok' : ''));
    setIcon(ref.mark, it.ok ? 'check' : 'clock');
    setText(ref.label, it.label);
    const haveTxt = it.key === 'scrap' ? fmtNumPlain(it.have) : String(it.have);
    setText(ref.val, `${haveTxt} / ${it.need}`);
  });
  setDisabled(els.btnPrestige, !chk.eligible);
  setText(els.btnPrestigeTxt, chk.eligible ? `启动大迁徙（获得 ${dustGain} ☢️）` : '达成全部里程碑后可迁徙');
  // 天赋
  const list = getTalentStateList(state);
  const dust = state.resources.dust || 0;
  let lvSum = 0, lvMax = 0;
  list.forEach((item, i) => {
    const ref = refs.talents[i];
    if (!ref) return;
    const def = item.def;
    lvSum += item.lv; lvMax += def.maxLv;
    setClass(ref.row, 'talent' + (item.maxed ? ' maxed' : ''));
    setIcon(ref.icon, `talent_${def.id}`);
    setText(ref.name, def.name);
    setText(ref.lv, `Lv ${item.lv}/${def.maxLv}`);
    if (item.lv > 0) {
      setText(ref.desc, `当前：${def.desc(item.lv)}`);
      setText(ref.next, item.maxed ? '已满级' : `下一级：${def.desc(item.lv + 1)}`);
    } else {
      setText(ref.desc, `下一级：${def.desc(1)}`);
      setText(ref.next, item.maxed ? '已满级' : `下一级：${def.desc(1)}`);
      if (item.lv === 0) setText(ref.next, '');
    }
    if (item.maxed) {
      setText(ref.btn, '已满级');
      setDisabled(ref.btn, true);
    } else {
      setText(ref.btn, `升级 ☢️${item.cost}`);
      setDisabled(ref.btn, !item.affordable);
    }
    setDataset(ref.btn, 'talentId', item.def.id);
  });
  setText(els.talentsSub, `${lvSum}/${lvMax} 级`);
  setText(els.talentsDustHint, `☢️ ${fmtStock(dust)} · ${modsDustHint(state)}`);
  // v4.3 方舟核心强化（无上限、跨迁徙永久）
  const coreList = getArkCoreStateList(state);
  coreList.forEach((item, i) => {
    const ref = refs.arkCore[i];
    if (!ref) return;
    setIcon(ref.icon, item.key === 'economy' ? 'chart' : 'medal');
    setText(ref.name, item.def.name);
    setText(ref.lv, `Lv ${item.lv}`);
    setText(ref.desc, `当前：${item.desc}`);
    setText(ref.next, `下一级 Lv.${item.lv + 1}（费用 ☢️${item.cost}）：${item.nextDesc}`);
    setText(ref.btn, `强化 ☢️${item.cost}`);
    setDisabled(ref.btn, !item.affordable);
    setDataset(ref.btn, 'key', item.key);
    setClass(ref.row, 'talent core-item');
  });
  if (els.arkCoreSub) {
    const eco = coreList.find(x => x.key === 'economy');
    const cmb = coreList.find(x => x.key === 'combat');
    setText(els.arkCoreSub, `核心产能 Lv.${eco ? eco.lv : 0} · 小队战备 Lv.${cmb ? cmb.lv : 0}`);
  }
  // 成就
  const ach = state.meta.achievements || {};
  let doneCount = 0;
  for (const ref of refs.achievements) {
    const on = !!ach[ref.id];
    if (on) doneCount++;
    setClass(ref.card, 'ach' + (on ? ' done' : ''));
  }
  const codex = state.meta.codex || { zones: {}, items: {}, bestQuality: 0 };
  const zoneCount = Object.keys(codex.zones || {}).length;
  const bq = codex.bestQuality || 0;
  setText(els.achSub, `${doneCount}/${ACHIEVEMENTS.length} 成就 · 区域图鉴 ${zoneCount}/6`);
  setText(refs.codexLine, `图鉴：区域 ${zoneCount}/6 · 最高装备品质 ${QUALITIES[bq]?.name || '普通'}(${QUALITIES[bq]?.short || '白'}) · 成就每解锁 1 项永久 +1% 全局产出`);
}

function modsDustHint(state) {
  const p = getMods(state).dustBonus * 100;
  return `辐尘全局加成 +${p.toFixed(0)}%`;
}

// ===== v3.1 顶部「当前目标」引导条 =====
function buildGoalBar() {
  const bar = els.goalBar;
  if (!bar) return;
  const ico = make('span', 'goal-ico');
  ico.appendChild(svgIcon('target'));
  const main = make('div', 'goal-main');
  const line = make('div', 'goal-line');
  const text = make('span', 'goal-text', '');
  const nums = make('span', 'goal-nums', '');
  line.append(text, nums);
  const track = make('div', 'goal-track');
  const fill = make('i', '');
  track.appendChild(fill);
  main.append(line, track);
  const btn = make('button', 'btn small goal-btn go', '去看看 →');
  btn.type = 'button';
  btn.id = 'btn-goal';
  btn.setAttribute('aria-label', '当前目标操作');
  btn.addEventListener('click', onGoalClick);
  bar.append(ico, main, btn);
  refs.goal = { bar, text, nums, fill, btn };
}

function renderGoal(state) {
  if (!refs.goal) return;
  if (!state.goals || typeof state.goals !== 'object') state.goals = { current: 0, done: {} };
  const idx = Math.max(0, Math.min(GOALS.length, state.goals.current || 0));
  const goal = GOALS[idx];
  const { text, nums, fill, btn } = refs.goal;
  if (!goal) {
    setText(text, '目标全部完成 · 自由拾荒');
    setText(nums, '');
    setStyle(fill, 'width', '100%');
    setClass(btn, 'btn small goal-btn done');
    setText(btn, '已完成');
    setDisabled(btn, true);
    return;
  }
  const done = goalDone(goal, state);
  const prog = goalProgress(goal, state);
  setText(text, goalTitle(goal, state));
  setText(nums, `${prog.cur}/${prog.need}`);
  setStyle(fill, 'width', `${prog.need > 0 ? Math.max(0, Math.min(100, Math.round((prog.cur / prog.need) * 100))) : 0}%`);
  setClass(btn, 'btn small goal-btn ' + (done ? 'claim' : 'go'));
  setText(btn, done ? `领 +${goal.reward.amount} ${RESOURCES[goal.reward.key]?.name || goal.reward.key}` : '去看看 →');
  setDisabled(btn, false);
}

function onGoalClick() {
  const state = lastState;
  if (!state) return;
  const goals = state.goals || { current: 0 };
  const idx = Math.max(0, Math.min(GOALS.length, goals.current || 0));
  const goal = GOALS[idx];
  if (!goal) return;
  if (goalDone(goal, state)) { action('claimGoal', {}); return; }
  navigateToGoal(goal, state);
}

function pulseGoalTarget(selector, fallbackTab) {
  let el = selector ? document.querySelector(selector) : null;
  if (!el || el.getClientRects().length === 0 || el.closest('[hidden]')) {
    el = document.querySelector(`#tab-${fallbackTab}`) || document.querySelector('.tab-panel:not([hidden])');
  }
  if (!el) return;
  for (const old of document.querySelectorAll('.goal-pulse')) old.classList.remove('goal-pulse');
  void el.offsetWidth;
  el.classList.add('goal-pulse');
  clearTimeout(goalPulseTimer);
  goalPulseTimer = setTimeout(() => { try { el.classList.remove('goal-pulse'); } catch (e) { /* ignore */ } }, 1600);
  try { el.scrollIntoView({ block: 'center', behavior: 'auto' }); } catch (e) { /* ignore */ }
}

function navigateToGoal(goal, state) {
  const tab = goalTab(goal, state);
  let targetTab = tab;
  let blocked = false;
  if (targetTab && !(state.unlockedTabs || []).includes(targetTab)) { blocked = true; targetTab = 'squad'; }
  if (targetTab) switchTab(targetTab);
  let sub = goalSub(goal, state);
  if (blocked) sub = 'squad:battle';
  if (sub) switchSubTab(sub);
  if (blocked && tab === 'gear') toast('战斗掉落装备后解锁「装备」页', '');
  pulseGoalTarget(goalSelector(goal, state), targetTab || 'camp');
}

// ===== v3.1 页内轻子标签（Segmented Control） =====
function applySubTabs() {
  for (const btn of els.subtabs || []) {
    const key = btn.dataset.subtab;
    const tab = key.split(':')[0];
    const on = activeSub[tab] === key;
    setAriaSelected(btn, on);
    if (btn.__on !== on) { btn.__on = on; btn.classList.toggle('on', on); }
  }
  for (const panel of els.subpanels || []) {
    const key = panel.dataset.subpanel;
    const tab = key.split(':')[0];
    setHidden(panel, activeSub[tab] !== key);
  }
}

function switchSubTab(key) {
  if (!key || !key.includes(':')) return false;
  const tab = key.split(':')[0];
  if (tab !== 'camp' && tab !== 'squad') return false;
  if (key === 'camp:wonders' && lastState && !isWonderTabUnlocked(lastState)) {
    toast('建成风能电站进入 Phase 2 后解锁大型奇观工程', '');
    return false;
  }
  activeSub[tab] = key;
  applySubTabs();
  if (els.panelHost) els.panelHost.scrollTop = 0;
  if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'auto' });
  try { handlers.onViewChange && handlers.onViewChange(); } catch (e) { /* ignore */ }
  return true;
}

// v3.3 营地「奇观」子标签渐进解锁（Phase 2 / 历史辐尘 > 0 / 已建过奇观）
function syncCampSubtabUnlocks(state) {
  const unlocked = isWonderTabUnlocked(state);
  if (unlocked && state.meta && !state.meta.wondersUnlocked) state.meta.wondersUnlocked = true;
  if (wondersSubtabUnlocked === null) {
    wondersSubtabUnlocked = unlocked;
    if (unlocked) toast('新营地子标签解锁：奇观', 'good');
  } else if (unlocked && !wondersSubtabUnlocked) {
    wondersSubtabUnlocked = true;
    toast('新营地子标签解锁：奇观', 'good');
  } else if (!unlocked) {
    wondersSubtabUnlocked = false;
  }
  if (els.wondersSubtabLabel) setText(els.wondersSubtabLabel, unlocked ? '奇观' : '🔒 奇观');
  if (els.wondersSubtabBtn) {
    const cls = `subtab-btn${unlocked ? '' : ' locked'}${activeSub.camp === 'camp:wonders' ? ' on' : ''}`;
    if (els.wondersSubtabBtn.__c !== cls) { els.wondersSubtabBtn.__c = cls; els.wondersSubtabBtn.className = cls; }
    setAttr(els.wondersSubtabBtn, 'aria-disabled', unlocked ? 'false' : 'true');
  }
  if (!unlocked && activeSub.camp === 'camp:wonders') activeSub.camp = 'camp:build';
}

// ===== v3.1 页签渐进解锁 + 行动红点 =====
const TAB_LABELS = { gear: '装备', tech: '科技', prestige: '迁徙' };

function syncTabUnlocks(state) {
  if (!Array.isArray(state.unlockedTabs)) state.unlockedTabs = ['camp', 'squad'];
  const auto = autoUnlockedTabs(state);
  const added = [];
  for (const t of auto) if (!state.unlockedTabs.includes(t)) { state.unlockedTabs.push(t); added.push(t); }
  state.unlockedTabs = ALL_TABS.filter(t => t === 'camp' || t === 'squad' || state.unlockedTabs.includes(t));
  if (added.length) for (const t of added) toast(`新页签解锁：${TAB_LABELS[t] || t}`, 'good');
  if (els.tabbar) {
    for (const btn of els.tabbar.querySelectorAll('.tab-btn')) setHidden(btn, !state.unlockedTabs.includes(btn.dataset.tab));
  }
}

function hasBetterInventoryGear(state, mods) {
  for (const it of state.inventory || []) {
    for (const m of state.squad.members) {
      const cur = m.gear && m.gear[it.slot];
      if (!cur) return true;
      if (it.slot === 'chip' && cur.enh < it.enh
        && itemScore(it, m.cls, mods.enhancePowerMult) >= itemScore(cur, m.cls, mods.enhancePowerMult)) return true;
      if (itemScore(it, m.cls, mods.enhancePowerMult) > itemScore(cur, m.cls, mods.enhancePowerMult) + 1e-9) return true;
    }
  }
  return false;
}

function renderDots(state, mods) {
  if (!refs.dots) return;
  let dotBuild = false;
  for (const def of BUILDINGS) {
    if (!isBuildingAvailable(def, state)) continue;
    if (quoteBuilding(state, def.id, 'x1').affordable) { dotBuild = true; break; }
  }
  const dotWorkforce = idleSurvivors(state) > 0;
  const prog = state.progress || {};
  const bc = prog.bossCleared || [];
  const mf = prog.maxFloorByZone || [];
  let dotBattle = false;
  for (let z = 0; z < 6; z++) {
    if ((mf[z] || 0) < 1 || bc[z]) continue;
    if (z > 0 || (mf[z] || 0) >= 10) { dotBattle = true; break; }
  }
  let dotTech = false;
  try {
    const tree = getTechTreeState(state);
    for (const br of Object.keys(tree)) if (tree[br].some(x => x.canResearch)) { dotTech = true; break; }
  } catch (e) { dotTech = false; }
  let dotPrestige = false;
  try {
    dotPrestige = checkPrestige(state).eligible || getTalentStateList(state).some(t => !t.maxed && t.affordable);
  } catch (e) { dotPrestige = false; }
  const dotGear = hasBetterInventoryGear(state, mods);
  const dotProtocol = canRecruitSurvivor(state);
  let dotWonders = false;
  try {
    if (isWonderTabUnlocked(state)) {
      dotWonders = getWonderStateList(state).some(w => w.available && !w.maxed && w.affordable);
    }
  } catch (e) { dotWonders = false; }
  const dots = {
    build: dotBuild,
    workforce: dotWorkforce,
    protocol: dotProtocol,
    wonders: dotWonders,
    battle: dotBattle,
    camp: dotBuild || dotWorkforce,
    squad: dotBattle,
    gear: dotGear,
    tech: dotTech,
    prestige: dotPrestige,
  };
  for (const key of Object.keys(dots)) {
    const el = refs.dots[key];
    if (el) setHidden(el, !dots[key]);
  }
}

// ===== 顶栏与 Tab 切换 =====
function renderTopbar(state) {
  const days = 1 + Math.floor((state.runStats.playSec || 0) / 86400);
  setText(els.clock, `第${days}天·迁徙${state.prestigeCount}`);
  const unread = (state.events.inbox || []).length;
  if (unread !== lastInboxCount) {
    lastInboxCount = unread;
    if (unread > 0) { setHidden(els.inboxBadge, false); setText(els.inboxBadge, String(unread)); }
    else setHidden(els.inboxBadge, true);
  }
  const soundOn = state.settings.sound !== false;
  setIcon(els.soundIco, soundOn ? 'soundOn' : 'soundOff');
}

export function switchTab(tab) {
  if (!['camp', 'squad', 'gear', 'tech', 'prestige'].includes(tab)) return false;
  if (lastState && Array.isArray(lastState.unlockedTabs) && !lastState.unlockedTabs.includes(tab)) return false;
  activeTab = tab;
  for (const panel of document.querySelectorAll('.tab-panel')) {
    panel.hidden = panel.dataset.tab !== tab;
  }
  for (const btn of els.tabbar.querySelectorAll('.tab-btn')) {
    btn.classList.toggle('on', btn.dataset.tab === tab);
  }
  applySubTabs();
  if (els.panelHost) els.panelHost.scrollTop = 0;
  if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'auto' });
  try { handlers.onViewChange && handlers.onViewChange(); } catch (e) { /* ignore */ }
  return true;
}

export function getRendererView() {
  return { tab: activeTab, sub: activeSub[activeTab] || '' };
}

let toastSeq = 0;
export function toast(msg, cls = '') {
  if (!els.toastHost) return;
  const t = make('div', `toast ${cls}`, msg);
  els.toastHost.appendChild(t);
  while (els.toastHost.childNodes.length > 3) els.toastHost.removeChild(els.toastHost.firstChild);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => { if (t.parentNode) t.parentNode.removeChild(t); }, 260);
  }, 2200);
}

// ===== 主渲染入口（每帧 250ms 调用；只更新变化节点）=====
export function render(state) {
  if (!els.resourceBar) return;
  lastState = state;
  invalidateIfStale(state);
  const mods = getMods(state);
  const rates = getRates(state, mods);
  syncTabUnlocks(state);
  syncCampSubtabUnlocks(state);
  renderTopbar(state);
  renderGoal(state);
  renderResources(state, rates, mods);
  renderCamp(state, mods, rates);
  renderProtocol(state, mods);
  renderWonders(state, mods);
  renderSquad(state, mods, rates);
  renderGear(state, mods);
  renderTech(state);
  renderPrestige(state);
  renderTactical(state);
  renderDots(state, mods);
}

// ===== v4.2 紧凑战术支援条：血月守城触发胶囊 + 燃烧瓶 / 照明弹 =====
function renderTactical(state) {
  if (!els.hordePill) return;
  const hv = getHordeView(state);
  const fight = state.combat && state.combat.mode === 'fight';
  const active = !!(hv && hv.active);
  const ready = !!(hv && hv.ready);
  if (hv) {
    if (active) {
      setClass(els.hordePill, 'tac-btn horde-pill horde-active');
      setText(els.hordePillTxt, `血月守城 ${Math.ceil(hv.timeLeft)}s`);
    } else if (ready) {
      setClass(els.hordePill, 'tac-btn horde-pill horde-ready');
      setText(els.hordePillTxt, '血月守城 · 开战');
    } else {
      setClass(els.hordePill, 'tac-btn horde-pill');
      setText(els.hordePillTxt, `血月守城 ${Math.floor(hv.chargePct)}%`);
    }
    setDisabled(els.hordePill, active || !ready);
    // 燃烧瓶：CD 12s，持续 4s
    const mCd = hv.molotovCd > 0.05;
    if (hv.molotovLeft > 0.05) {
      setClass(els.molotovBtn, 'tac-btn tac-molotov on');
      setText(els.molotovTxt, `燃烧瓶 ${Math.ceil(hv.molotovLeft)}s`);
    } else if (mCd) {
      setClass(els.molotovBtn, 'tac-btn tac-molotov cd');
      setText(els.molotovTxt, `燃烧瓶 ${Math.ceil(hv.molotovCd)}s`);
    } else {
      setClass(els.molotovBtn, 'tac-btn tac-molotov');
      setText(els.molotovTxt, '燃烧瓶');
    }
    setDisabled(els.molotovBtn, mCd || !(active || fight));
    // 照明弹：CD 15s，照亮 6s
    const fCd = hv.flareCd > 0.05;
    if (hv.flareLeft > 0.05) {
      setClass(els.flareBtn, 'tac-btn tac-flare on');
      setText(els.flareTxt, `照明弹 ${Math.ceil(hv.flareLeft)}s`);
    } else if (fCd) {
      setClass(els.flareBtn, 'tac-btn tac-flare cd');
      setText(els.flareTxt, `照明弹 ${Math.ceil(hv.flareCd)}s`);
    } else {
      setClass(els.flareBtn, 'tac-btn tac-flare');
      setText(els.flareTxt, '照明弹');
    }
    setDisabled(els.flareBtn, fCd || !(active || fight));
  }
  const inCombat = active || fight;
  if (els.tacticalBar) {
    const cls = `tactical-bar${active ? ' horde-on' : ''}${inCombat ? ' in-combat' : ''}`;
    if (els.tacticalBar.__c !== cls) { els.tacticalBar.__c = cls; els.tacticalBar.className = cls; }
  }
}

let lastActedAt = 0;
function invalidateIfStale(state) {
  // 动作后的下一帧强制刷新估算缓存由 main.js 调 invalidateEstimate()
}

// ===== 事件绑定 =====
function action(type, payload = {}) {
  try {
    return handlers.onAction(type, payload);
  } catch (e) {
    console.error(e);
    toast('操作失败：' + (e && e.message ? e.message : e), 'bad');
    return null;
  }
}

function bindEvents() {
  els.panelHost = document.getElementById('panel-host');
  // 顶栏按钮
  if (els.btnGuide) els.btnGuide.addEventListener('click', () => handlers.openGuide());
  els.btnInbox.addEventListener('click', () => handlers.openInbox());
  els.btnSettings.addEventListener('click', () => handlers.openSettings());
  els.btnSound.addEventListener('click', () => handlers.toggleSound());
  // Tab 切换
  els.tabbar.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn || btn.hidden || btn.disabled) return;
    if (lastState && Array.isArray(lastState.unlockedTabs) && !lastState.unlockedTabs.includes(btn.dataset.tab)) return;
    handlers.onAction && handlers.onAction('sfx', { name: 'click' });
    switchTab(btn.dataset.tab);
  });
  // 页内轻子标签（营地：建设/人力；小队：战况/队员）
  for (const tb of document.querySelectorAll('.subtabs')) {
    tb.addEventListener('click', (e) => {
      const btn = e.target.closest('.subtab-btn');
      if (!btn) return;
      handlers.onAction && handlers.onAction('sfx', { name: 'click' });
      switchSubTab(btn.dataset.subtab);
    });
  }
  // 点击顶部任意资源卡 → 展开补给明细（details）
  const openSupplyDetails = (e) => {
    const cell = e.target.closest && e.target.closest('.res');
    if (!cell || !els.supplyDetails) return;
    if (!els.supplyDetails.open) {
      els.supplyDetails.open = true;
      try { els.supplyDetails.scrollIntoView({ block: 'nearest' }); } catch (err) { /* ignore */ }
    }
  };
  if (els.resourceBar) {
    els.resourceBar.addEventListener('click', openSupplyDetails);
    els.resourceBar.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const cell = e.target.closest && e.target.closest('.res');
      if (!cell) return;
      e.preventDefault();
      openSupplyDetails(e);
    });
  }
  // 营地：购买模式
  els.buySwitch.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-buy]');
    if (!btn) return;
    action('setBuyMode', { mode: btn.dataset.buy });
  });
  // 一键均衡（成功/失败提示统一由 main.js 的 handleAction 发出，避免双 Toast）
  els.btnAutoBalance.addEventListener('click', () => { action('autoBalance', {}); });
  // 协议面板：广播招募 / 运转策略（事件委托，增量更新）
  if (els.campProtocolPanel) {
    els.campProtocolPanel.addEventListener('click', (e) => {
      const modeBtn = e.target.closest('button[data-camp-mode]');
      if (modeBtn) {
        if (modeBtn.disabled) return;
        action('setCampMode', { mode: modeBtn.dataset.campMode });
        return;
      }
      const recruitBtn = e.target.closest('button[data-action="recruitSurvivor"]');
      if (recruitBtn) {
        if (recruitBtn.disabled) return;
        action('recruitSurvivor', {});
        return;
      }
      const convBtn = e.target.closest('button[data-action="refineScrap"], button[data-action="convertChips"]');
      if (convBtn) {
        if (convBtn.disabled) return;
        action(convBtn.dataset.action, { times: Number(convBtn.dataset.times) || 1 });
      }
    });
    els.campProtocolPanel.addEventListener('change', (e) => {
      const cb = e.target.closest('input[data-converter-auto]');
      if (!cb) return;
      action('setConverterAuto', { key: cb.dataset.converterAuto, enabled: cb.checked });
    });
  }
  // 奇观面板：建造 / 升级（事件委托，卡片只创建一次）
  if (els.wondersList) {
    els.wondersList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="buyWonder"]');
      if (!btn || btn.disabled) return;
      action('buyWonder', { id: btn.dataset.id });
    });
  }
  // 建筑列表委托（买 / 抢收），提示统一由 main.js 发出
  els.buildingsList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn || btn.disabled) return;
    action(btn.dataset.action, { id: btn.dataset.id });
  });
  // 岗位列表委托
  els.jobsList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action="jobDelta"]');
    if (!btn || btn.disabled) return;
    action('jobDelta', { job: btn.dataset.job, delta: Number(btn.dataset.delta) });
  });
  // v4.2 战术支援条：血月守城 / 燃烧瓶 / 照明弹
  if (els.tacticalBar) {
    els.tacticalBar.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn || btn.disabled) return;
      action(btn.dataset.action, {});
    });
  }
  // 小队：职业切换
  els.squadMembers.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action="changeClass"]');
    if (!btn || btn.disabled) return;
    const r = action('changeClass', { memberId: btn.dataset.memberId, cls: btn.dataset.cls });
    if (r && r.ok) toast(`🔄 ${btn.title.split('：')[0]} 就位`, 'ok');
  });
  // 区域 / 层数
  els.zoneList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action="selectZone"]');
    if (!btn || btn.disabled) return;
    const r = action('selectZone', { zone: Number(btn.dataset.zone) });
    if (r && r.ok) toast(`🗺️ 小队前往「${ZONES[r.zone].name}」`, 'ok');
  });
  els.floorList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action="selectFloor"]');
    if (!btn || btn.disabled) return;
    const r = action('selectFloor', { floor: Number(btn.dataset.floor) });
    if (r && r.ok) toast(`🔦 小队改在第 ${r.floor} 层搜刮`, 'ok');
  });
  els.chkAutoAdvance.addEventListener('change', () => {
    action('setAutoAdvance', { value: els.chkAutoAdvance.checked });
  });
  // v4.1：点击下方目标芯片 → 设置纯内存集火目标，顶部舞台立即红框锁定
  const pickFocusTarget = (e) => {
    const row = e.target.closest && e.target.closest('#enemy-list .enemy-row');
    if (!row || row.hidden) return;
    const idx = Number(row.dataset.index);
    if (!Number.isInteger(idx) || idx < 0) return;
    action('focusTarget', { index: idx });
  };
  els.enemyList.addEventListener('click', pickFocusTarget);
  els.enemyList.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest && e.target.closest('.enemy-row');
    if (!row || row.hidden) return;
    e.preventDefault();
    pickFocusTarget(e);
  });
  // 装备 Tab（提示统一由 main.js 发出）
  els.btnEquipBest.addEventListener('click', () => { action('equipBest', {}); });
  if (els.btnDismantleJunk) els.btnDismantleJunk.addEventListener('click', () => { action('dismantleJunk', {}); });
  els.autoDismantle.addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-action="autoDismantle"]');
    if (!cb) return;
    const q = Number(cb.dataset.quality);
    const r = action('setAutoDismantle', { quality: q, enabled: cb.checked });
    if (r && !r.ok) {
      cb.checked = !cb.checked;
      invalidateEstimate();
    }
  });
  const GEAR_ACTION = { enhance: 'enhanceItem', dismantle: 'dismantleItem', equip: 'equipItem' };
  const gearClickHandler = (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn || btn.disabled) return;
    const act = GEAR_ACTION[btn.dataset.action];
    if (act) action(act, { itemId: btn.dataset.itemId });
  };
  els.memberGear.addEventListener('click', gearClickHandler);
  els.inventoryList.addEventListener('click', gearClickHandler);
  // 科技
  els.techBranches.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action="researchTech"]');
    if (!btn || btn.disabled) return;
    action('researchTech', { id: btn.dataset.techId });
  });
  // 迁徙
  els.btnPrestige.addEventListener('click', () => {
    if (els.btnPrestige.disabled) return;
    action('prestigeRequest', {});
  });
  els.talentsList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action="buyTalent"]');
    if (!btn || btn.disabled) return;
    action('buyTalent', { id: btn.dataset.talentId });
  });
  if (els.arkCoreList) {
    els.arkCoreList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="buyArkCore"]');
      if (!btn || btn.disabled) return;
      action('buyArkCore', { key: btn.dataset.key });
    });
  }
}

export function tabSwitchTo(t) { switchTab(t); }
