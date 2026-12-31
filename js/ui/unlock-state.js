// v5.5 营地建筑与奇观渐进解锁判定（纯表现层只读函数，100% 兼容老存档，零改动数值引擎）
// 铁律：任何已建造建筑（level >= 1）或已建奇观（stage >= 1）无条件视为已解锁（built）。

export const WONDER_IDS_UI = ['water_tower', 'fusion_grid', 'orbital_beacon'];

/**
 * 计算常规建筑的视觉进化档位（0=待建基座, 1=Lv.1–3 简易初建, 2=Lv.4–9 加固扩建, 3=Lv.10+ 重装完全体）
 */
export function getRegularVisualTier(lv) {
  const n = Math.max(0, Math.floor(Number(lv) || 0));
  if (n <= 0) return 0;
  if (n <= 3) return 1;
  if (n <= 9) return 2;
  return 3;
}

/**
 * 计算奇观（0..5 阶）的视觉档位（严格与阶数一一对应）
 */
export function getWonderVisualTier(stage) {
  return Math.max(0, Math.min(5, Math.floor(Number(stage) || 0)));
}

/**
 * 计算集装箱营房的视觉层数（随人口成长：≤5 人单层 -> 6–11 人双层 -> 12+ 人三层）
 */
export function getBarracksVisualTier(state) {
  const pop = Math.max(1, Number(state?.survivors) || 4);
  if (pop <= 5) return 1;
  if (pop <= 11) return 2;
  return 3;
}

/**
 * 计算哨塔防线的视觉进化档位（随营地进度成长：初期简易哨棚 -> 中期加固 -> 后期重装探照灯塔）
 */
export function getDefenseVisualTier(state) {
  const b = state?.buildings || {};
  const w = state?.wonders || {};
  const anyWonder = (w.water_tower || 0) + (w.fusion_grid || 0) + (w.orbital_beacon || 0);
  if ((b.ark || 0) >= 1 || (b.tactical || 0) >= 4 || (b.scrapyard || 0) >= 10 || anyWonder >= 3) return 3;
  if ((b.scrapyard || 0) >= 4 || (b.partsFactory || 0) >= 1 || (b.tactical || 0) >= 1 || anyWonder >= 1) return 2;
  return 1;
}

/**
 * 计算物资仓库的视觉进化档位（随基础发展轻度加固）
 */
export function getWarehouseVisualTier(state) {
  const b = state?.buildings || {};
  if ((b.partsFactory || 0) >= 4 || (b.scrapyard || 0) >= 10) return 3;
  if ((b.scrapyard || 0) >= 4 || (b.partsFactory || 0) >= 1) return 2;
  return 1;
}

/**
 * 获取任意建筑/奇观/功能设施的统一解锁与视觉状态。
 * 返回：{ id, kind, unlocked, state: 'locked'|'foundation'|'built', level, visualTier, tier, reason }
 */
export function getBuildingUnlockState(state, id) {
  const b = state?.buildings || {};
  const w = state?.wonders || {};
  const greenhouse = Number(b.greenhouse) || 0;
  const well = Number(b.well) || 0;
  const scrapyard = Number(b.scrapyard) || 0;
  const wind = Number(b.wind) || 0;
  const partsFactory = Number(b.partsFactory) || 0;
  const research = Number(b.research) || 0;
  const tactical = Number(b.tactical) || 0;
  const ark = Number(b.ark) || 0;
  const anyWonder = (Number(w.water_tower) || 0) >= 1
    || (Number(w.fusion_grid) || 0) >= 1
    || (Number(w.orbital_beacon) || 0) >= 1;

  // 功能型营地建筑（无独立等级，始终解锁）
  if (id === 'barracks') {
    const vt = getBarracksVisualTier(state);
    return { id, kind: 'info', unlocked: true, state: 'built', level: 1, visualTier: vt, tier: 1, reason: '' };
  }
  if (id === 'warehouse') {
    const vt = getWarehouseVisualTier(state);
    return { id, kind: 'info', unlocked: true, state: 'built', level: 1, visualTier: vt, tier: 1, reason: '' };
  }
  if (id === 'defense') {
    const vt = getDefenseVisualTier(state);
    return { id, kind: 'info', unlocked: true, state: 'built', level: 1, visualTier: vt, tier: 1, reason: '' };
  }

  const isWonder = WONDER_IDS_UI.includes(id);
  const level = Math.max(0, Math.floor(Number(isWonder ? w[id] : b[id]) || 0));

  // 解锁规则与梯队定义
  let ruleUnlocked = false;
  let tier = 1;
  let reason = '';

  switch (id) {
    case 'greenhouse':
    case 'well':
    case 'scrapyard':
      tier = 1;
      ruleUnlocked = true;
      break;
    case 'wind':
      tier = 2;
      ruleUnlocked = scrapyard >= 1 || (greenhouse + well + scrapyard) >= 3;
      reason = '废料拆解场达到 Lv.1（或基础三宝总等级 ≥ 3）解锁';
      break;
    case 'partsFactory':
      tier = 2;
      ruleUnlocked = scrapyard >= 2 || wind >= 1;
      reason = '废料拆解场达到 Lv.2（或风能电站 Lv.1）解锁';
      break;
    case 'research':
      tier = 2;
      ruleUnlocked = partsFactory >= 1;
      reason = '零件加工厂达到 Lv.1 解锁';
      break;
    case 'tactical':
      tier = 2;
      ruleUnlocked = scrapyard >= 2 || partsFactory >= 1;
      reason = '废料拆解场达到 Lv.2（或零件加工厂 Lv.1）解锁';
      break;
    case 'water_tower':
      tier = 3;
      ruleUnlocked = well >= 3 || research >= 1;
      reason = '深井水站达到 Lv.3（或科研观测站 Lv.1）解锁';
      break;
    case 'fusion_grid':
      tier = 3;
      ruleUnlocked = (wind >= 2 && partsFactory >= 2) || research >= 1;
      reason = '风能电站与零件加工厂均达到 Lv.2（或科研观测站 Lv.1）解锁';
      break;
    case 'orbital_beacon':
      tier = 3;
      ruleUnlocked = research >= 2;
      reason = '科研观测站达到 Lv.2 解锁';
      break;
    case 'ark':
      tier = 3;
      ruleUnlocked = anyWonder || (research >= 2 && tactical >= 2);
      reason = '任意奇观达到 1 阶（或科研观测站与战术整备室均达到 Lv.2）解锁';
      break;
    default:
      tier = 1;
      ruleUnlocked = true;
      break;
  }

  // 老存档绝对兼容铁律：已建成的建筑/奇观无条件视为已解锁
  const unlocked = level >= 1 || ruleUnlocked;
  const unlockState = !unlocked ? 'locked' : (level <= 0 ? 'foundation' : 'built');
  const visualTier = !unlocked
    ? 0
    : isWonder
      ? getWonderVisualTier(level)
      : id === 'ark'
        ? (level <= 0 ? 0 : Math.min(5, level)) // 方舟奇观 0..5 阶逐层长高
        : getRegularVisualTier(level);

  return {
    id,
    kind: isWonder ? 'wonder' : 'building',
    unlocked,
    state: unlockState,
    level,
    visualTier,
    tier,
    reason,
  };
}

/**
 * 批量返回营地全部主要建筑/奇观/设施的解锁状态（供 debug 钩子与 UI 复用）
 */
export function getAllUnlockStates(state) {
  const ids = [
    'greenhouse', 'well', 'scrapyard', 'wind',
    'partsFactory', 'research', 'tactical', 'ark',
    'water_tower', 'fusion_grid', 'orbital_beacon',
    'warehouse', 'barracks', 'defense',
  ];
  const map = {};
  for (const id of ids) map[id] = getBuildingUnlockState(state, id);
  return map;
}
