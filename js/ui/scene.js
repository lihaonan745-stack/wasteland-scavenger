// 像素营地场景：按 campTier 1..5 切换 .camp-tier-N 状态类，并驱动小人 / 场景标签
// 场景 DOM 在 index.html 中静态存在，这里只做增量 class 与文本更新

import { CAMP_TIERS, PHASES } from '../config/resources.js';
import { getCampTier, getPhase } from '../engine/economy.js';

const FOLK_POS = [10, 17, 24, 31, 69, 76, 83, 90, 41, 57];
let sceneEl = null, phaseEl = null, tierEl = null, folkEl = null;
const folkDots = [];
let lastTier = 0, lastPhase = 0, lastSurv = -1, lastFolkCount = 0;

function setText(el, val) {
  if (el && el.__txt !== val) { el.__txt = val; el.textContent = val; }
}

export function initScene() {
  sceneEl = document.getElementById('scene');
  phaseEl = document.getElementById('scene-phase');
  tierEl = document.getElementById('scene-tier');
  folkEl = document.getElementById('scene-folk');
  if (folkEl) {
    folkEl.textContent = '';
    for (let i = 0; i < 10; i++) {
      const d = document.createElement('span');
      d.className = 'pixel-p';
      d.style.left = FOLK_POS[i] + '%';
      d.style.animationDelay = (i * 0.37).toFixed(2) + 's';
      d.style.bottom = (i % 3) + 'px';
      d.hidden = true;
      folkEl.appendChild(d);
      folkDots.push(d);
    }
  }
  lastTier = 0; lastPhase = 0; lastSurv = -1;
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
  const surv = Math.max(0, Math.min(10, state.survivors | 0));
  if (surv !== lastSurv) {
    lastSurv = surv;
    for (let i = 0; i < folkDots.length; i++) {
      const show = i < surv;
      if (folkDots[i].hidden === show) folkDots[i].hidden = !show;
    }
  }
}
