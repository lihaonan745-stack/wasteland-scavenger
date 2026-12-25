// 废土风内联 SVG 图标模块（零依赖）
// 统一 24×24 工业硬线 + 像素味：square 线帽 / miter 连接 / currentColor 着色
// 用途：替换系统 Emoji（职业 / 资源 / 底部 Tab / 装备槽位 / 顶栏与面板图标）
// 用法：
//   icon('ranger', 'cls')      → 返回 <svg class="ico cls">（可直接 appendChild）
//   setIcon(el, 'ranger')      → 增量替换 el 内的图标（仅在名称变化时重建）
//   initIcons()                → 把页面上所有 [data-icon] 占位符填充为 SVG

const SVG_NS = 'http://www.w3.org/2000/svg';

// 每个图标只写内部形状；外层 <svg> 统一补 viewBox / 描边属性
const SHAPES = {
  // ===== 4 大职业 =====
  ranger: '<path class="a" d="M2 13h3v5H2z"/><path d="M5 12h9v5H5z"/><path d="M14 13h8v2h-8z"/><path d="M11 17h3l-1 4h-3z"/><path d="M7 8h7v2H7z"/><path d="M14 9v3"/>',
  tank: '<path d="M12 2.5l8 3v6.5c0 5-3.4 8.4-8 9.5-4.6-1.1-8-4.5-8-9.5V5.5z"/><path d="M8 11l4 4 4-4"/><path d="M9 7.5h.01M15 7.5h.01"/>',
  medic: '<rect x="3" y="7" width="18" height="13"/><path d="M9 7V4h6v3"/><path class="a" d="M12 10v7M8.5 13.5h7"/>',
  scavenger: '<path d="M14.5 3a5 5 0 0 0-4.6 6.9L3 16.8V21h4.2l6.9-6.9A5 5 0 0 0 21 9.5l-3 3-3.5-1-1-3.5 3-3A5 5 0 0 0 14.5 3z"/>',

  // ===== 核心资源 =====
  food: '<path d="M6 6c0-1.7 2.7-3 6-3s6 1.3 6 3v12c0 1.7-2.7 3-6 3s-6-1.3-6-3z"/><path class="a" d="M6 6c0 1.7 2.7 3 6 3s6-1.3 6-3"/><path class="a" d="M6 12c0 1.7 2.7 3 6 3s6-1.3 6-3"/>',
  water: '<path d="M12 2.5c3.5 4.2 6 7.4 6 10.5a6 6 0 0 1-12 0c0-3.1 2.5-6.3 6-10.5z"/><path class="a" d="M9 14a3 3 0 0 0 3 3"/>',
  scrap: '<circle class="a" cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
  survivors: '<circle class="a" cx="12" cy="6" r="3"/><path d="M5 21v-4a7 7 0 0 1 14 0v4"/>',
  power: '<path d="M13 2L5 14h6l-1 8 8-12h-6z"/>',
  parts: '<path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z"/><circle class="a" cx="12" cy="12" r="3.4"/>',
  data: '<path d="M4 3h12l4 4v14H4z"/><path class="a" d="M8 3v5h7V3"/><path d="M8 21v-7h8v7"/>',
  chips: '<rect x="6" y="6" width="12" height="12"/><path class="a" d="M9.5 9.5h5v5h-5z"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  dust: '<circle class="f" cx="12" cy="12" r="2.2"/><path d="M12 9.8V3.5a8.5 8.5 0 0 1 7.4 4.3l-5.5 3.2"/><path d="M13.9 13.1l5.5 3.2A8.5 8.5 0 0 1 12 20.5v-6.3"/><path d="M10.1 13.1l-5.5 3.2A8.5 8.5 0 0 0 12 20.5"/>',

  // ===== 底部 5 大 Tab =====
  camp: '<path d="M12 4L3 20h18L12 4z"/><path class="a" d="M12 12l-3 8h6l-3-8z"/>',
  squad: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/><circle class="f" cx="12" cy="12" r="1.4"/>',
  gear: '<path d="M7 7V5a5 5 0 0 1 10 0v2"/><path d="M5 7h14v13H5z"/><path d="M5 12h14"/><path class="a" d="M10 12v3h4v-3"/>',
  tech: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/><path class="a" d="M7.5 15h9"/>',
  prestige: '<circle class="a" cx="16" cy="8" r="4"/><path d="M3 21l8-8M3 16l5-5M8 21l5-5"/>',

  // ===== 装备槽位 =====
  weapon: '<path d="M21 3l-8 8 2 2 8-8V3z"/><path d="M13 11l-3 3"/><path d="M6 14l4 4"/><path class="a" d="M3 21l4-4"/>',
  armor: '<path d="M7 3l5 2 5-2 4 4-3 3v11H6V10L3 7z"/><path class="a" d="M12 5v16"/>',
  trinket: '<path d="M6 3c0 6 3 9 6 9s6-3 6-9"/><path class="a" d="M12 12l4 5-4 4-4-4z"/>',
  chip: '<rect x="6" y="6" width="12" height="12"/><path d="M9.5 9.5h5v5h-5z"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',

  // ===== 顶栏 / 面板通用 =====
  inbox: '<rect x="3" y="8" width="18" height="12"/><path d="M7 8l9-5"/><circle class="a" cx="16" cy="14" r="2.4"/><path d="M6 12h4M6 16h3"/>',
  soundOn: '<path d="M4 9v6h4l5 4V5L8 9z"/><path class="a" d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  soundOff: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9l5 6M21 9l-5 6"/>',
  settings: '<path d="M4 6h8M16 6h4M4 12h4M12 12h8M4 18h10M18 18h2"/><circle class="a" cx="14" cy="6" r="2"/><circle class="a" cx="10" cy="12" r="2"/><circle class="a" cx="16" cy="18" r="2"/>',
  lock: '<rect x="5" y="11" width="14" height="10"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  check: '<path class="a" d="M4 12l5 5L20 6"/>',
  close: '<path d="M5 5l14 14M19 5L5 19"/>',
  up: '<path class="a" d="M12 20V5M5 12l7-7 7 7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path class="a" d="M12 7v5l3 3"/>',
  flame: '<path d="M12 3c3 4 6 6 6 10a6 6 0 0 1-12 0c0-2 1-3.5 2-5 1 2 2 2.5 3 2.5C10 8 10.5 5 12 3z"/><path class="f" d="M12 11c1.4 1.6 2.4 2.6 2.4 4a2.4 2.4 0 0 1-4.8 0c0-1.4 1-2.4 2.4-4z"/>',
  skull: '<path d="M5 11a7 7 0 0 1 14 0v3l-2 2v3H7v-3l-2-2z"/><circle class="f" cx="9" cy="12" r="1.5"/><circle class="f" cx="15" cy="12" r="1.5"/>',
  crown: '<path d="M3 8l4 4 5-7 5 7 4-4-2 12H5z"/>',
  recycle: '<path d="M4 12a8 8 0 0 1 14-5l2-2v6h-6l2-2a5 5 0 0 0-9 3"/><path d="M20 12a8 8 0 0 1-14 5l-2 2v-6h6l-2 2a5 5 0 0 0 9-3"/>',
  chart: '<path d="M4 20V4M4 20h16"/><path class="a" d="M8 16v-4M12 16V8M16 16v-6"/>',
  hammer: '<path d="M14 4l6 6-3 3-6-6z"/><path d="M12 8L4 16v4h4l8-8"/>',
  people: '<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3"/><path d="M16 4.5a3 3 0 0 1 0 5M18 21v-3a5 5 0 0 0-3-4.6"/>',
  terminal: '<rect x="3" y="4" width="18" height="16"/><path class="a" d="M7 9l3 3-3 3M12 15h5"/>',
  map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path class="a" d="M9 4v14M15 6v14"/>',
  medal: '<circle class="a" cx="12" cy="9" r="6"/><path d="M9 14l-2 7 5-3 5 3-2-7"/>',
  star: '<path d="M12 3l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.8 6.1 21l1.2-6.5L2.5 9.9 9.1 9z"/>',
  scan: '<circle cx="12" cy="12" r="9"/><path d="M12 12l6-6"/><circle class="f" cx="12" cy="12" r="1.5"/>',
  crate: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path class="a" d="M3 8l9 5 9-5M12 13v8"/>',
  sprout: '<path d="M12 21v-9"/><path class="a" d="M12 12c0-4-3-6-7-6 0 4 3 6 7 6z"/><path d="M12 12c0-3 2.5-5 6-5 0 3-2.5 5-6 5z"/>',
  magnet: '<path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z"/><path class="a" d="M6 8h4M14 8h4"/><path d="M6 8h4M14 8h4"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  clover: '<path d="M12 12c0-3-2-5-5-5s-5 2-5 5 2 5 5 5c3 0 5-2 5-5z"/><path d="M12 12c0-3 2-5 5-5s5 2 5 5-2 5-5 5c-3 0-5-2-5-5z"/><path d="M12 12v9"/>',
  book: '<path d="M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4z"/><path d="M20 4h-3a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h4z"/>',
  satellite: '<path d="M6 18l6-6"/><path d="M4 13l7 7"/><path class="a" d="M13 4l7 7-3 3-7-7z"/><path d="M16 12l4 4"/><path d="M19 15a4 4 0 0 1-4 4"/>',
  scale: '<path d="M12 3v18M5 21h14"/><path d="M4 8h16"/><path class="a" d="M4 8l-2 6h4zM20 8l-2 6h4z"/>',
  shop: '<path d="M3 9l2-5h14l2 5"/><path d="M3 9h18v11H3z"/><path class="a" d="M9 20v-6h6v6"/>',
  train: '<rect x="5" y="3" width="14" height="14"/><path d="M5 11h14"/><path d="M8 17l-2 4M16 17l2 4"/><circle class="f" cx="9" cy="14" r="1"/><circle class="f" cx="15" cy="14" r="1"/>',
  factory: '<path d="M3 21V10l6 4v-4l6 4V7h6v14z"/><path class="a" d="M7 21v-3M13 21v-3M19 21v-3"/>',
  helmet: '<path class="a" d="M4 14a8 8 0 0 1 16 0v3H4z"/><path d="M4 17h16v3H4z"/><path d="M12 6v8"/>',
  vault: '<circle cx="12" cy="12" r="9"/><circle class="a" cx="12" cy="12" r="3"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6"/>',
  wave: '<path d="M3 8c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M3 13c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M3 18c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>',
  bolt: '<path d="M13 2L5 14h6l-1 8 8-12h-6z"/>',
  heart: '<path d="M12 20s-7-4.4-7-9.5A4 4 0 0 1 12 7a4 4 0 0 1 7 3.5C19 15.6 12 20 12 20z"/>',
  crosshair: '<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle class="a" cx="12" cy="12" r="3.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  arrowRight: '<path d="M4 12h15M13 6l6 6-6 6"/>',

  // ===== v3.3 三座大型奇观徽章（主体走 currentColor，能量 / 循环部件走 .a / .f 双色） =====
  // 巨型净水循环塔：高位水箱 + 桁架塔腿 + 循环回流管
  water_tower: '<path d="M5 3h12v8H5z"/><path d="M7 11v10M15 11v10M4 21h14"/><path d="M7 14h8M7 18h8"/><path class="a" d="M5 7h12"/><path class="a" d="M17 5h3.5v7H17"/>',
  // 聚变能源矩阵：六角约束堆芯 + 四向能量馈线
  fusion_grid: '<path d="M12 4.5l6.5 3.75v7.5L12 19.5l-6.5-3.75v-7.5z"/><path class="a" d="M12 2v2.5M12 19.5V22M2.5 12H5M19 12h2.5"/><circle class="f" cx="12" cy="12" r="2.3"/>',
  // 轨道信标塔：发射塔架 + 轨道环 + 信标核心
  orbital_beacon: '<path d="M12 21v-9M8 21h8M9.5 21l2.5-4.5 2.5 4.5"/><path d="M12 12l-3.5-3M12 12l3.5-3"/><ellipse class="a" cx="12" cy="7.5" rx="9" ry="3.2"/><circle class="f" cx="12" cy="7.5" r="1.9"/>',
};

// 语义别名（按 id 映射到图标）
const ALIAS = {
  // 职业
  cls_ranger: 'ranger', cls_tank: 'tank', cls_medic: 'medic', cls_scavenger: 'scavenger',
  // 资源
  res_food: 'food', res_water: 'water', res_scrap: 'scrap', res_survivors: 'survivors',
  res_power: 'power', res_parts: 'parts', res_data: 'data', res_chips: 'chips', res_dust: 'dust',
  // 槽位
  slot_weapon: 'weapon', slot_armor: 'armor', slot_trinket: 'trinket', slot_chip: 'chip',
  // 岗位
  job_farmer: 'sprout', job_water: 'water', job_scavenger: 'magnet', job_technician: 'scavenger',
  // 建筑
  bld_greenhouse: 'sprout', bld_well: 'water', bld_scrapyard: 'scrap', bld_wind: 'scan',
  bld_partsFactory: 'parts', bld_research: 'tech', bld_tactical: 'crosshair', bld_ark: 'prestige',
  // 车队天赋
  talent_ember: 'flame', talent_prodMaster: 'chart', talent_discount: 'scale', talent_sleep: 'moon',
  talent_luck: 'clover', talent_veterans: 'medal', talent_haul: 'gear', talent_pioneer: 'satellite',
  talent_memory: 'book', talent_resonance: 'dust',
  // 区域
  zone_store: 'shop', zone_subway: 'train', zone_hospital: 'medic', zone_industrial: 'factory',
  zone_military: 'helmet', zone_vault: 'vault',
  // 奇观（renderer 以 wonder_<id> 取徽章）
  wonder_water_tower: 'water_tower', wonder_fusion_grid: 'fusion_grid', wonder_orbital_beacon: 'orbital_beacon',
};

export const ICON_NAMES = Object.keys(SHAPES);

function resolve(name) {
  if (SHAPES[name]) return name;
  const alias = ALIAS[name];
  return alias && SHAPES[alias] ? alias : null;
}

/** 返回图标内部形状的字符串（未包裹 <svg>），供需要拼字符串的场景使用 */
export function iconShape(name) {
  const key = resolve(name);
  return key ? SHAPES[key] : '';
}

/** 创建一个 SVG 图标元素（显式默认宽高，杜绝缺失样式时被撑爆） */
export function icon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('class', cls ? `ico ${cls}` : 'ico');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'square');
  svg.setAttribute('stroke-linejoin', 'miter');
  const shape = iconShape(name);
  svg.innerHTML = shape || '<path d="M4 4h16v16H4z"/>';
  svg.dataset.icon = resolve(name) || '';
  return svg;
}

/** 增量替换容器内的图标（名称不变则完全不触碰 DOM） */
export function setIcon(el, name, cls = '') {
  if (!el) return;
  const key = resolve(name) || '';
  if (el.__icon === key) return;
  el.__icon = key;
  el.textContent = '';
  el.appendChild(icon(name, cls));
}

/** 把页面上所有 [data-icon] 占位符填充为 SVG（仅初始化时调用一次） */
export function initIcons(root = document) {
  const nodes = root.querySelectorAll('[data-icon]');
  for (const node of nodes) {
    const name = node.dataset.icon;
    if (!name) continue;
    node.textContent = '';
    node.appendChild(icon(name, node.dataset.iconCls || ''));
    node.__icon = resolve(name) || '';
  }
}
