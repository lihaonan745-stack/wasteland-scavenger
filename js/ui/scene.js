// 像素营地场景：按 campTier 1..5 切换 .camp-tier-N 状态类，并驱动像素幸存者
// 场景 SVG 由本模块在 initScene() 一次性构建（仅初始化，tick 内零 DOM 重建）；
// index.html 里的静态 SVG 作为脚本未加载时的兜底画面。
// 增量部分只有：className / data-tier / 文本节点 / hidden 标记。

import { CAMP_TIERS, PHASES } from '../config/resources.js';
import { getCampTier, getPhase } from '../engine/economy.js';

// 幸存者站位（%）：避开中央篝火（约 45%~57%）
const FOLK_POS = [9, 16, 23, 30, 38, 64, 71, 78, 85, 92];
let sceneEl = null, phaseEl = null, tierEl = null, folkEl = null;
const folkDots = [];
let lastTier = 0, lastPhase = 0, lastSurv = -1, lastFolkCount = 0;

function setText(el, val) {
  if (el && el.__txt !== val) { el.__txt = val; el.textContent = val; }
}

// ── 像素幸存者精灵条（2 帧 × 7×11）：头盔 + 背包 + 军绿躯干 ──────────────
function buildFolkSprite() {
  const C = { helm: '#9aa08a', helmD: '#6f755f', face: '#c79f78', pack: '#6d4f28', packD: '#4c361a', body: '#4f5c33', bodyD: '#39432a', leg: '#262b1e' };
  const r = (x, y, w, h, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`;
  const head = [
    r(2, 0, 3, 1, C.helm), r(1, 1, 5, 2, C.helm), r(1, 2, 5, 1, C.helmD),
    r(2, 3, 3, 1, C.face),
  ];
  const torso = [
    r(0, 3, 2, 4, C.pack), r(0, 6, 2, 1, C.packD),
    r(2, 4, 3, 4, C.body), r(4, 4, 1, 4, C.bodyD), r(5, 4, 1, 3, C.bodyD),
  ];
  const legA = [r(2, 8, 1, 3, C.leg), r(4, 8, 1, 3, C.leg)];
  const legB = [r(1, 8, 1, 2, C.leg), r(0, 10, 2, 1, C.leg), r(5, 8, 1, 2, C.leg), r(5, 10, 2, 1, C.leg)];
  const frame = (x, legs) => `<g transform="translate(${x} 0)">${head.join('')}${torso.join('')}${legs.join('')}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="11" shape-rendering="crispEdges">${frame(0, legA)}${frame(7, legB)}</svg>`;
}

// ── 场景分层 SVG（viewBox 0 0 390 132，地平线 y=104）────────────────────
// 顶部 HUD 角标占 y 6~26（左右各一段），月亮与所有重点元素都避开该带。
const SCENE_MARKUP = `
<defs>
  <pattern id="corr" width="8" height="14" patternUnits="userSpaceOnUse">
    <rect width="8" height="14" fill="#1f2427"/>
    <rect width="3" height="14" fill="#2c3438"/>
    <rect x="5" width="1" height="14" fill="#121517"/>
    <rect x="7" width="1" height="14" fill="#3a4449"/>
  </pattern>
  <linearGradient id="sc-haze-g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="currentColor" stop-opacity="0"/>
    <stop offset=".55" stop-color="currentColor" stop-opacity="1"/>
    <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="sc-ground-g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#0c0e0d"/>
    <stop offset="1" stop-color="#050606"/>
  </linearGradient>
</defs>

<!-- 星尘：三层不同亮度 / 闪烁节奏 -->
<g class="sc-stars">
  <rect x="20" y="34" width="1.6" height="1.6"/><rect x="58" y="50" width="1.4" height="1.4"/>
  <rect x="96" y="30" width="1.6" height="1.6"/><rect x="132" y="58" width="1.4" height="1.4"/>
  <rect x="212" y="32" width="1.6" height="1.6"/><rect x="248" y="62" width="1.4" height="1.4"/>
  <rect x="288" y="36" width="1.6" height="1.6"/><rect x="332" y="66" width="1.4" height="1.4"/>
</g>
<g class="sc-stars s2">
  <rect x="38" y="68" width="1.4" height="1.4"/><rect x="78" y="44" width="1.4" height="1.4"/>
  <rect x="118" y="70" width="1.4" height="1.4"/><rect x="156" y="36" width="1.4" height="1.4"/>
  <rect x="228" y="74" width="1.4" height="1.4"/><rect x="266" y="48" width="1.4" height="1.4"/>
  <rect x="310" y="56" width="1.4" height="1.4"/><rect x="352" y="78" width="1.4" height="1.4"/>
</g>
<g class="sc-stars s3">
  <rect x="12" y="52" width="1.2" height="1.2"/><rect x="148" y="82" width="1.2" height="1.2"/>
  <rect x="192" y="60" width="1.2" height="1.2"/><rect x="296" y="72" width="1.2" height="1.2"/>
  <rect x="340" y="48" width="1.2" height="1.2"/>
</g>

<!-- 月亮：外晕 / 中晕 / 月体 / 暗面 / 环形山（cx=172 避开左右角标与聚变光柱） -->
<g class="sc-moon">
  <circle class="moon-halo" cx="172" cy="44" r="22"/>
  <circle class="moon-glow" cx="172" cy="44" r="15"/>
  <circle class="moon-body" cx="172" cy="44" r="10"/>
  <path class="moon-shade" d="M172 34a10 10 0 0 1 0 20 6.4 10 0 0 0 0-20z"/>
  <circle class="moon-crater" cx="166" cy="41" r="2.3"/>
  <circle class="moon-crater" cx="175" cy="49" r="1.6"/>
  <circle class="moon-crater" cx="169" cy="51" r="1.1"/>
</g>

<!-- 远景废墟剪影（淡、雾化） -->
<g class="sc-far">
  <path d="M0 104V90h16v-7h13v7h12v-4h9v4h14v14z"/>
  <path d="M84 104V94h24v-6h13v6h11v10z"/>
  <path d="M226 104V92h13v-8h17v8h12v-4h9v4h13v12z"/>
  <path d="M336 104V88h15v-7h13v7h26v16z"/>
</g>

<!-- 地平线雾霭 -->
<rect class="sc-haze" x="0" y="70" width="390" height="34" fill="url(#sc-haze-g)"/>

<!-- 近景废墟剪影（深，带断口） -->
<g class="sc-ruins">
  <path d="M4 104V84h10v-9h15v9h9v20z"/>
  <path d="M330 104V78h12v-8h17v8h10v26z"/>
  <path d="M306 104V93h18v11z"/>
  <path class="ruin-win" d="M17 88h3v4h-3zM345 84h3v4h-3zM355 92h3v4h-3z"/>
</g>

<!-- 缓慢飘动的浮尘 -->
<g class="sc-dust">
  <rect x="46" y="60" width="1.4" height="1.4"/><rect x="120" y="46" width="1.2" height="1.2"/>
  <rect x="186" y="66" width="1.4" height="1.4"/><rect x="244" y="54" width="1.2" height="1.2"/>
  <rect x="302" y="64" width="1.4" height="1.4"/><rect x="358" y="58" width="1.2" height="1.2"/>
  <rect x="86" y="76" width="1.2" height="1.2"/><rect x="274" y="80" width="1.2" height="1.2"/>
</g>

<!-- Tier 2+：铁皮护墙 -->
<g class="tier-g t-fence">
  <rect x="0" y="91" width="390" height="13" fill="url(#corr)"/>
  <path d="M0 91h390" stroke="#4a545a" stroke-width="1" fill="none"/>
  <path d="M0 92.5h390" stroke="rgba(255,255,255,.06)" stroke-width="1" fill="none"/>
</g>

<!-- Tier 2~3：铁皮棚（带门、窗、烟囱与炊烟） -->
<g class="tier-g t-shed">
  <path class="shed-body" d="M20 104V84h36v20z"/>
  <path class="shed-roof" d="M15 84l6-8h50l6 8z"/>
  <path class="shed-roof-line" d="M22 80h50M19 82h56"/>
  <rect class="shed-door" x="27" y="90" width="11" height="14"/>
  <rect class="shed-win" x="43" y="89" width="8" height="7"/>
  <rect class="shed-win-bar" x="46.5" y="89" width="1" height="7"/>
  <rect class="shed-pipe" x="55" y="66" width="3" height="10"/>
  <g class="shed-smoke">
    <circle class="sm" cx="56.5" cy="62" r="2.2"/><circle class="sm s2" cx="59" cy="56" r="2.8"/>
    <circle class="sm s3" cx="62" cy="49" r="3.4"/>
  </g>
</g>

<!-- Tier 2~3：风力发电机（缓慢旋转） -->
<g class="tier-g t-turbine">
  <rect class="turbine-tower" x="95" y="62" width="2.5" height="42"/>
  <path class="turbine-leg" d="M95 104l-5 0M97.5 104l5 0"/>
  <g transform="translate(96.2 62)">
    <g class="spin">
      <rect class="turbine-blade" x="-1.2" y="-22" width="2.4" height="22"/>
      <rect class="turbine-blade" x="-1.2" y="-22" width="2.4" height="22" transform="rotate(120)"/>
      <rect class="turbine-blade" x="-1.2" y="-22" width="2.4" height="22" transform="rotate(240)"/>
    </g>
    <circle class="turbine-hub" r="2"/>
  </g>
  <rect class="turbine-tower" x="249" y="52" width="2.5" height="52"/>
  <path class="turbine-leg" d="M249 104l-5 0M251.5 104l5 0"/>
  <g transform="translate(250.2 52)">
    <g class="spin slow">
      <rect class="turbine-blade" x="-1.2" y="-22" width="2.4" height="22"/>
      <rect class="turbine-blade" x="-1.2" y="-22" width="2.4" height="22" transform="rotate(120)"/>
      <rect class="turbine-blade" x="-1.2" y="-22" width="2.4" height="22" transform="rotate(240)"/>
    </g>
    <circle class="turbine-hub" r="2"/>
  </g>
</g>

<!-- Tier 2~3：温室顶棚 + 暖绿灯 -->
<g class="tier-g t-greenhouse">
  <path class="gh-body" d="M204 104V88a26 16 0 0 1 52 0v16z"/>
  <path class="gh-rib" d="M230 104V73M217 104V79M243 104V79M205 90h50"/>
  <circle class="gh-lamp" cx="216" cy="94" r="2"/>
  <circle class="gh-lamp l2" cx="244" cy="94" r="2"/>
</g>

<!-- Tier 3：高架电网 + 铁塔红灯 -->
<g class="tier-g t-pylon">
  <path class="pylon-line" d="M44 104V38M35 52h18M37 66h14M39 80h10"/>
  <path class="pylon-wire" d="M0 44Q22 54 35 52M0 58Q22 68 37 66"/>
  <circle class="pylon-lamp" cx="44" cy="36" r="2.4"/>
</g>

<!-- Tier 3：探照灯慢扫 -->
<g class="tier-g t-searchlight">
  <rect x="109" y="78" width="2" height="26" fill="#3a4654"/>
  <path d="M106 104h8" stroke="#3a4654" stroke-width="1.5" fill="none"/>
  <g transform="translate(110 78)">
    <g class="beam-sweep">
      <path class="search-cone" d="M0 0L58 -22L64 -6z"/>
    </g>
    <circle class="search-lamp" r="2.6"/>
  </g>
</g>

<!-- Tier 3：武装皮卡剪影 -->
<g class="tier-g t-pickup">
  <path class="pickup-body" d="M262 104v-9h16l7-9h20l9 9h10v9z"/>
  <rect x="278" y="88" width="9" height="2" fill="#3a4654"/>
  <path d="M266 99h40" stroke="#2b333b" stroke-width="1" fill="none"/>
  <circle class="pickup-wheel" cx="274" cy="104" r="5"/>
  <circle class="pickup-wheel" cx="310" cy="104" r="5"/>
</g>

<!-- Tier 4+：地下掩体（防爆门 + 荧光管线 + 雷达碟） -->
<g class="tier-g t-bunker">
  <path class="bunker-body" d="M150 104V84a10 10 0 0 1 10-10h80a10 10 0 0 1 10 10v20z"/>
  <path class="bunker-seam" d="M160 76h80"/>
  <rect class="bunker-door" x="182" y="82" width="26" height="22"/>
  <path class="bunker-door-bar" d="M182 90h26M182 97h26"/>
  <circle class="bunker-wheel" cx="195" cy="93.5" r="3.2"/>
  <path class="pipe-flow" d="M158 96h18M212 96h30"/>
  <rect x="246" y="60" width="2" height="24" fill="#56665a"/>
  <g transform="translate(247 60)">
    <g class="radar-dish">
      <path class="radar-arm" d="M-9 -4a10 10 0 0 1 18 0M0 0V-6"/>
    </g>
  </g>
</g>

<!-- Tier 5：巨型净水塔 -->
<g class="tier-g t-tower">
  <path d="M40 104V58M72 104V58M40 58h32M56 58v46" stroke="#465266" stroke-width="1.5" fill="none"/>
  <rect class="tower-tank" x="34" y="30" width="44" height="28"/>
  <path d="M34 44h44" stroke="#4b6b7a" stroke-width="1" fill="none"/>
  <path class="tower-ladder" d="M50 58v46M62 58v46M50 66h12M50 76h12M50 86h12M50 96h12"/>
</g>

<!-- Tier 5：方舟舰体 -->
<g class="tier-g t-ark">
  <path class="ark-hull" d="M120 104l-10-14 18-22h60l26 16 8 20z"/>
  <path class="ark-seam" d="M132 82h62M128 90h84"/>
  <rect class="ark-window" x="150" y="76" width="6" height="4"/>
  <rect class="ark-window" x="164" y="76" width="6" height="4"/>
  <rect class="ark-window" x="178" y="76" width="6" height="4"/>
  <rect class="ark-engine" x="124" y="100" width="150" height="4"/>
</g>

<!-- Tier 5：核聚变核心垂直光束 -->
<g class="tier-g t-beam">
  <rect class="fusion-beam-aura" x="190" y="0" width="20" height="104"/>
  <rect class="fusion-beam" x="196" y="0" width="8" height="104"/>
  <rect class="fusion-beam-core" x="198.5" y="0" width="3" height="104"/>
  <circle class="fusion-core" cx="200" cy="102" r="7"/>
  <circle class="fusion-core-halo" cx="200" cy="102" r="12"/>
</g>

<!-- Tier 5：轨道信标星芒 -->
<g class="tier-g t-beacon">
  <g transform="translate(352 44)">
    <g class="beacon-star">
      <path d="M0 -9L2 -2 9 0 2 2 0 9 -2 2 -9 0 -2 -2z" fill="#fff6d8"/>
    </g>
    <circle class="beacon-ring" r="6"/>
    <circle class="beacon-core" r="2"/>
  </g>
</g>

<!-- 营地帐篷（Tier 1~3）：像素帆布帐 + 门帘 + 撑杆 + 拉绳 -->
<g class="tier-g t-tent">
  <path class="tent-body" d="M112 104l28-34 28 34z"/>
  <path class="tent-shade" d="M140 70l28 34h-14z"/>
  <path class="tent-door" d="M140 104l-7-17 7-15 7 15z"/>
  <path class="tent-seam" d="M140 70v34M122 96h36"/>
  <path class="tent-rope" d="M112 104l-7 0M168 104l7 0M140 70l-9 6M140 70l9 6"/>
  <rect class="tent-pole" x="139" y="65" width="2" height="6"/>
  <rect class="tent-crate" x="176" y="97" width="8" height="7"/>
  <path class="tent-crate-x" d="M176 97l8 7M184 97l-8 7"/>
</g>

<!-- 地面 -->
<rect class="sc-ground" x="0" y="104" width="390" height="28" fill="url(#sc-ground-g)"/>
<path class="sc-ground-line" d="M0 104h390"/>
<g class="sc-ground-tex">
  <path d="M22 110h14M64 114h9M128 111h18M236 113h12M292 110h16M344 115h12M170 117h10M300 118h8"/>
</g>

<!-- 篝火：石圈 + 柴 + 三层火焰 + 双层暖晕 -->
<g class="sc-fire">
  <ellipse class="fire-glow" cx="200" cy="100" rx="38" ry="17"/>
  <ellipse class="fire-glow g2" cx="200" cy="100" rx="22" ry="10"/>
  <path class="fire-stone" d="M184 104h4v-2h-4zM188 104h4v-3h-4zM208 104h4v-3h-4zM212 104h4v-2h-4z"/>
  <rect class="fire-log" x="189" y="100" width="22" height="4"/>
  <path class="fire-log-x" d="M189 104l22-4"/>
  <g transform="translate(200 100)">
    <path class="fire-f f1" d="M-7 0c0-10 3.5-14 7-20 3.5 6 7 10 7 20z"/>
    <path class="fire-f f2" d="M-4.5 0c0-7 2.2-10 4.5-14 2.3 4 4.5 7 4.5 14z"/>
    <path class="fire-f f3" d="M-2.2 0c0-4 1.2-6 2.2-8.5 1 2.5 2.2 4.5 2.2 8.5z"/>
  </g>
</g>

<!-- 上飘熄灭的火星微粒 -->
<g class="sc-embers">
  <rect class="em e1" x="197" y="88" width="1.3" height="1.3"/>
  <rect class="em e2" x="203" y="86" width="1.1" height="1.1"/>
  <rect class="em e3" x="194" y="84" width="1.1" height="1.1"/>
  <rect class="em e4" x="206" y="82" width="1.2" height="1.2"/>
  <rect class="em e5" x="199" y="80" width="1" height="1"/>
  <rect class="em e6" x="192" y="78" width="1" height="1"/>
  <rect class="em e7" x="208" y="76" width="1" height="1"/>
</g>
`;

function buildSceneSvg(svg) {
  if (!svg || svg.__v32) return;
  svg.__v32 = true;
  svg.innerHTML = SCENE_MARKUP;
}

export function initScene() {
  sceneEl = document.getElementById('scene');
  phaseEl = document.getElementById('scene-phase');
  tierEl = document.getElementById('scene-tier');
  folkEl = document.getElementById('scene-folk');
  if (sceneEl) buildSceneSvg(sceneEl.querySelector('.scene-svg'));
  if (folkEl) {
    folkEl.textContent = '';
    folkEl.style.setProperty('--pp-strip', `url("data:image/svg+xml,${encodeURIComponent(buildFolkSprite())}")`);
    for (let i = 0; i < 10; i++) {
      const d = document.createElement('span');
      // 交替方向行走 + 呼吸起伏；.rev 反向行走
      d.className = i % 2 === 0 ? 'pixel-p walk' : 'pixel-p walk rev';
      d.style.left = FOLK_POS[i] + '%';
      d.style.animationDelay = `${(i * 0.37).toFixed(2)}s, ${(-i * 0.09).toFixed(2)}s, ${(-i * 1.3).toFixed(2)}s`;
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
    lastFolkCount = surv;
    for (let i = 0; i < folkDots.length; i++) {
      const show = i < surv;
      if (folkDots[i].hidden === show) folkDots[i].hidden = !show;
    }
  }
}
