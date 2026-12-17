// v4.1 防线场景外壳：按 campTier 1..5 切换 .camp-tier-N 状态类 + 顶部双胶囊 HUD 随 Tab 动态联动
// 小队 Tab：#scene-phase = 战场 · T1 区域名；#scene-tier = 第 X/10 层 · 回合 N / 尸王 BOSS / 休整中
// 其他 Tab：#scene-phase = Phase X · 阶段名；#scene-tier = 场景 X/5 · T1-1F
// 只做增量类名 / data-* / 文本节点值更新，初始化后零 DOM 重建（MutationObserver childList = 0）。
// 视觉渲染全部交给 js/ui/stage-canvas.js（Canvas 2D 分层活体防线）。

import { CAMP_TIERS, PHASES } from '../config/resources.js';
import { ZONES } from '../config/zones.js';
import { getCampTier, getPhase } from '../engine/economy.js';
import { getRendererView } from './renderer.js';

let sceneEl = null, phaseEl = null, tierEl = null;
let lastTier = 0, lastPhase = 0, lastCls = '', lastPhaseTxt = '', lastTierTxt = '';

// 只改已有文本节点的 nodeValue（characterData），避免 textContent 替换产生 childList 变动
function setText(el, val) {
  if (!el) return;
  if (el.__txt === val) return;
  el.__txt = val;
  if (el.firstChild && el.firstChild.nodeType === 3) el.firstChild.nodeValue = val;
  else el.textContent = val;
}

export function initScene() {
  sceneEl = document.getElementById('scene');
  phaseEl = document.getElementById('scene-phase');
  tierEl = document.getElementById('scene-tier');
  lastTier = 0;
  lastPhase = 0;
  lastCls = '';
  lastPhaseTxt = '';
  lastTierTxt = '';
}

export function updateScene(state) {
  if (!sceneEl || !state) return;
  const tier = getCampTier(state);
  const phase = getPhase(state);
  const info = CAMP_TIERS[tier] || CAMP_TIERS[1];
  const p = PHASES[phase] || PHASES[1];

  // 当前视图（renderer 暴露；未初始化时默认营地）
  let view = { tab: 'camp', sub: '' };
  try { view = getRendererView() || view; } catch (e) { /* ignore */ }
  const onSquad = view.tab === 'squad';

  const zoneIdx = Math.max(0, Math.min(ZONES.length - 1, Number(state.progress?.zone) || 0));
  const zone = ZONES[zoneIdx] || ZONES[0];
  const floor = Math.max(1, Math.min(10, Number(state.progress?.floor) || 1));
  const combat = state.combat || {};
  const mode = combat.mode || 'search';

  let phaseTxt, tierTxt;
  if (onSquad) {
    phaseTxt = `战场 · T${zone.tier} ${zone.name}`;
    let suffix;
    if (mode === 'rest') suffix = '休整中';
    else if (floor >= 10) suffix = '尸王 BOSS';
    else if (mode === 'fight') suffix = `回合 ${combat.round || 0}`;
    else suffix = '搜刮中';
    tierTxt = `第 ${floor}/10 层 · ${suffix}`;
  } else {
    phaseTxt = `Phase ${phase} · ${p.name}`;
    tierTxt = `场景 ${tier}/5 · T${zone.tier}-${floor}F`;
  }

  // 场景类名 / 数据集（含小队战场强调样式）
  const cls = `scene ${info.cls}${onSquad ? ' scene-squad-battle' : ''}`;
  if (cls !== lastCls) {
    lastCls = cls;
    sceneEl.className = cls;
  }
  if (tier !== lastTier) {
    lastTier = tier;
    sceneEl.dataset.tier = String(tier);
  }
  if (phase !== lastPhase) lastPhase = phase;
  const ds = { view: view.tab || 'camp', zone: zone.id, floor: String(floor), boss: floor >= 10 ? '1' : '0' };
  for (const k of Object.keys(ds)) {
    if (sceneEl.dataset[k] !== ds[k]) sceneEl.dataset[k] = ds[k];
  }
  if (phaseTxt !== lastPhaseTxt) { lastPhaseTxt = phaseTxt; setText(phaseEl, phaseTxt); }
  if (tierTxt !== lastTierTxt) { lastTierTxt = tierTxt; setText(tierEl, tierTxt); }
}