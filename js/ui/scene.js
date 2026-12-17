// v4.0 防线场景外壳：按 campTier 1..5 切换 .camp-tier-N 状态类与顶部 Phase / 场景浮标
// 只做增量类名 / data-tier / 文本更新，初始化后零 DOM 重建（严格满足 MutationObserver childList = 0）。
// 视觉渲染全部交给 js/ui/stage-canvas.js（Canvas 2D 分层活体防线）。

import { CAMP_TIERS, PHASES } from '../config/resources.js';
import { getCampTier, getPhase } from '../engine/economy.js';

let sceneEl = null, phaseEl = null, tierEl = null;
let lastTier = 0, lastPhase = 0;

function setText(el, val) {
  if (el && el.__txt !== val) { el.__txt = val; el.textContent = val; }
}

export function initScene() {
  sceneEl = document.getElementById('scene');
  phaseEl = document.getElementById('scene-phase');
  tierEl = document.getElementById('scene-tier');
  lastTier = 0;
  lastPhase = 0;
}

export function updateScene(state) {
  if (!sceneEl) return;
  const tier = getCampTier(state);
  const phase = getPhase(state);
  if (tier !== lastTier) {
    lastTier = tier;
    const info = CAMP_TIERS[tier] || CAMP_TIERS[1];
    sceneEl.className = `scene ${info.cls}`;
    sceneEl.dataset.tier = String(tier);
    setText(tierEl, `场景 ${tier}/5 · ${info.name}`);
  }
  if (phase !== lastPhase) {
    lastPhase = phase;
    const p = PHASES[phase] || PHASES[1];
    setText(phaseEl, `Phase ${phase} · ${p.name}`);
  }
}