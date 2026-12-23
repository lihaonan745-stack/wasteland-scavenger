// 营地建筑配置：全部费用采用 base * rate^lv 的指数曲线（rate 1.18 ~ 1.26）
// output / consume 为「每级每秒」的基础值（100% 补给效率下），实际产出由 engine/economy.js 的公式实时计算

export const BUILDINGS = [
  {
    id: 'greenhouse', name: '温室菜棚', icon: '🌱', phase: 1,
    mainTheme: 'food', // v4.3.1 展示层：主产出主题色映射（仅 UI，不参与数值）
    costBase: { scrap: 36, water: 18 }, costRate: 1.18,
    output: { food: 0.03 }, consume: {}, manualBoost: true,
    desc: '在废土上撑起塑料棚，种下变异前的老种子。',
  },
  {
    id: 'well', name: '深井水站', icon: '💧', phase: 1,
    mainTheme: 'water', // v4.3.1 展示层：主产出主题色映射（仅 UI，不参与数值）
    costBase: { food: 36, scrap: 36 }, costRate: 1.18,
    output: { water: 0.03 }, consume: {}, manualBoost: true,
    desc: '向下钻透污染层，抽取仍可过滤的地下水。',
  },
  {
    id: 'scrapyard', name: '废料拆解场', icon: '⚙️', phase: 1,
    mainTheme: 'scrap', // v4.3.1 展示层：主产出主题色映射（仅 UI，不参与数值）
    costBase: { food: 54, water: 54 }, costRate: 1.19,
    output: { scrap: 0.04 }, consume: {},
    desc: '把旧世界的残骸敲碎、分类、码成营地最硬的通货。升到 Lv4 后营地进化为铁皮前哨。',
  },
  {
    id: 'wind', name: '风能电站', icon: '⚡', phase: 2,
    mainTheme: 'power', // v4.3.1 展示层：主产出主题色映射（仅 UI，不参与数值）
    costBase: { scrap: 360, water: 216 }, costRate: 1.20,
    output: { power: 0.06 }, consume: {},
    desc: '用废车叶片拼出的风力机，为整座前哨供电。',
  },
  {
    id: 'partsFactory', name: '零件加工厂', icon: '🔩', phase: 2,
    mainTheme: 'parts', // v4.3.1 展示层：主产出主题色映射（仅 UI，不参与数值）
    costBase: { scrap: 756, power: 144 }, costRate: 1.22,
    output: { parts: 0.015 }, consume: { power: 0.04 },
    desc: '车床、冲压机、焊枪齐鸣，把废料变成精密零件。升到 Lv2 后营地进化为地下掩体。',
  },
  {
    id: 'research', name: '科研观测站', icon: '🔭', phase: 3,
    mainTheme: 'data', // v4.3.1 展示层：主产出主题色映射（仅 UI，不参与数值）
    costBase: { scrap: 2160, parts: 270, power: 324 }, costRate: 1.23,
    output: { data: 0.012 }, consume: { power: 0.06 },
    desc: '地下掩体里的旧世界终端重新亮起，开始解算废土数据。',
  },
  {
    id: 'tactical', name: '战术整备室', icon: '🎯', phase: 3,
    mainTheme: 'chips', // v4.3.1 展示层：主产出主题色映射（仅 UI，不参与数值）
    costBase: { scrap: 2880, parts: 432, data: 216 }, costRate: 1.24,
    output: { chips: 0.002 }, consume: { power: 0.05 }, squadBonusPerLv: 0.08,
    desc: '靶场、沙盘与芯片烧录台，每级为全队提供 +8% 攻击与生命，并缓慢产出强化芯片。',
  },
  {
    id: 'ark', name: '方舟奇观工程', icon: '🚀', phase: 3,
    mainTheme: 'dust', // v4.3.1 展示层：主产出主题色映射（仅 UI，不参与数值）
    costBase: { scrap: 15000, parts: 1500, data: 900, power: 600 }, costRate: 1.26,
    output: {}, consume: { power: 0.3 }, arkPerLv: 0.25,
    desc: '营地进化为末日方舟：每级全局营地与小队产出 +25%，大迁徙辐尘奖励 +15%。',
  },
];

export const BUILDING_MAP = Object.fromEntries(BUILDINGS.map(b => [b.id, b]));

// v4.2：每座建筑的质变里程碑节点（与防线设施 / 阶段进化 / 效率阶位一一对应）
// 用于营地建设卡片下方「距离下个里程碑还差 N 级」微标 + 3px 暗金进度条
export const BUILDING_MILESTONES = {
  greenhouse: [
    { lv: 1, label: '医护补给点' },
    { lv: 4, label: '医疗补给站升级' },
    { lv: 8, label: '温室高产阶位' },
  ],
  well: [
    { lv: 1, label: '医护补给点' },
    { lv: 4, label: '净水补给网' },
    { lv: 8, label: '净水高产阶位' },
  ],
  scrapyard: [
    { lv: 3, label: '解锁自动机炮塔' },
    { lv: 4, label: '进化铁皮前哨' },
    { lv: 6, label: 'Phase 3 前置阶位' },
  ],
  wind: [
    { lv: 1, label: '解锁探照灯' },
    { lv: 2, label: '电力哨站场景' },
    { lv: 5, label: '电力效率阶位' },
  ],
  partsFactory: [
    { lv: 1, label: '机炮塔支援激活' },
    { lv: 2, label: '进化地下掩体' },
    { lv: 5, label: '零件效率阶位' },
  ],
  research: [
    { lv: 1, label: '解锁战术整备室' },
    { lv: 3, label: '数据效率阶位' },
    { lv: 6, label: '数据高产阶位' },
  ],
  tactical: [
    { lv: 1, label: '全队攻血 +8%' },
    { lv: 5, label: '全队攻血 +40%' },
    { lv: 10, label: '王牌整备 +80%' },
  ],
  ark: [
    { lv: 1, label: '末日方舟 + 全局 +25%' },
    { lv: 4, label: '方舟满效率阶位' },
    { lv: 8, label: '方舟终极阶位' },
  ],
};

// 返回当前等级之后的下一个里程碑（含进度 0..1 与文案），供营地卡片实时展示
export function getBuildingMilestone(id, lv) {
  const cur = Math.max(0, Math.floor(Number(lv) || 0));
  const ladder = BUILDING_MILESTONES[id] || [];
  let prevLv = 0;
  for (const m of ladder) {
    if (cur < m.lv) {
      const span = Math.max(1, m.lv - prevLv);
      // 微标文案去掉「解锁」前缀，窄屏建筑卡内一行完整展示不截断
      const shortLabel = m.label.replace(/^解锁/, '');
      return {
        targetLv: m.lv,
        label: m.label,
        remaining: m.lv - cur,
        progress: Math.max(0, Math.min(1, (cur - prevLv) / span)),
        text: `距 ${shortLabel} Lv ${m.lv} 还差 ${m.lv - cur} 级`,
        reached: false,
      };
    }
    prevLv = m.lv;
  }
  // 里程碑全部达成后：按每 5 级效率阶位滚动预告
  const targetLv = (Math.floor(cur / 5) + 1) * 5;
  const span = Math.max(1, targetLv - prevLv);
  return {
    targetLv,
    label: '效率阶位',
    remaining: targetLv - cur,
    progress: Math.max(0, Math.min(1, (cur - prevLv) / span)),
    text: `距下个效率阶位 Lv ${targetLv} 还差 ${targetLv - cur} 级`,
    reached: false,
  };
}

export const MANUAL_BOOST_SECONDS = 10;
export const MANUAL_BOOST_COOLDOWN = 20;

// 营地阶段（4 阶段）：只依赖建筑等级，纯函数
// Phase 1 荒野篝火：开局
// Phase 2 铁皮前哨：废料拆解场 Lv4
// Phase 3 地下掩体：Phase 2 基础上，零件加工厂 Lv2（或已建成科研站/整备室）
// Phase 4 末日方舟：方舟奇观工程 Lv1
export const PHASE2_SCRAPYARD_LEVEL = 4;
export const PHASE3_PARTS_FACTORY_LEVEL = 2;

export function computePhase(buildings) {
  const b = buildings || {};
  let phase = 1;
  if ((b.scrapyard || 0) >= PHASE2_SCRAPYARD_LEVEL) phase = 2;
  if (phase >= 2 && ((b.partsFactory || 0) >= PHASE3_PARTS_FACTORY_LEVEL || (b.research || 0) >= 1 || (b.tactical || 0) >= 1)) phase = 3;
  if ((b.ark || 0) >= 1) phase = 4;
  return phase;
}

// 营地像素场景阶数 1..5：荒野篝火 → 铁皮前哨 → 电力哨站 → 地下掩体 → 末日方舟
export function computeCampTier(buildings) {
  const b = buildings || {};
  const phase = computePhase(b);
  if (phase >= 4) return 5;
  if (phase >= 3) return 4;
  if (phase >= 2 && (b.wind || 0) >= 2 && (b.partsFactory || 0) >= 1) return 3;
  if (phase >= 2) return 2;
  return 1;
}

export function isBuildingAvailable(def, state) {
  if (def.id === 'ark') {
    return (state.buildings.research || 0) >= 1 && (state.buildings.tactical || 0) >= 1;
  }
  return computePhase(state.buildings) >= def.phase;
}

export function isBuildingVisible(def, state) {
  return isBuildingAvailable(def, state);
}
