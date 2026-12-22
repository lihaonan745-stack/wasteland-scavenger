// 资源元数据：展示顺序、解锁阶段、图标与说明
// state.resources 存放除「幸存者」外的全部资源；幸存者存放在 state.survivors

export const RESOURCE_ORDER = ['food', 'water', 'scrap', 'survivors', 'power', 'parts', 'data', 'chips', 'dust'];

export const RESOURCES = {
  food: {
    id: 'food', name: '食物', short: '食物', icon: '🥫', phase: 1, supply: true,
    desc: '幸存者的口粮。断供时营地降效 50% / 25%，但绝不会有人饿死。',
  },
  water: {
    id: 'water', name: '净水', short: '净水', icon: '💧', phase: 1, supply: true,
    desc: '饮用与冷却用水。断供同样只降效，不折损人口。',
  },
  scrap: {
    id: 'scrap', name: '废料', short: '废料', icon: '⚙️', phase: 1, supply: false,
    desc: '营地最硬的通货，几乎所有建筑都要吃它。',
  },
  survivors: {
    id: 'survivors', name: '幸存者', short: '人口', icon: '🧍', phase: 1, supply: false, isCount: true,
    desc: '营地人口，可分配到农夫 / 取水员 / 拾荒工 / 技术员岗位。',
  },
  power: {
    id: 'power', name: '电力', short: '电力', icon: '⚡', phase: 2, supply: true,
    desc: 'Phase 2 解锁。零件加工厂、科研站与战术整备室都要耗电。',
  },
  parts: {
    id: 'parts', name: '精炼零件', short: '零件', icon: '🔩', phase: 2, supply: false,
    desc: 'Phase 2 解锁。进阶建筑、科技研究与芯片强化都离不开它。',
  },
  data: {
    id: 'data', name: '科研数据', short: '数据', icon: '💾', phase: 3, supply: false,
    desc: 'Phase 3 解锁。用于研究科技树的高级节点。',
  },
  chips: {
    id: 'chips', name: '强化芯片', short: '芯片', icon: '💠', phase: 3, supply: false,
    desc: 'Phase 3 解锁。拆解多余装备、战术整备室与小队战斗均可获得，用于芯片强化（+1~+10）。',
  },
  dust: {
    id: 'dust', name: '辐尘核心', short: '辐尘', icon: '☢️', phase: 4, supply: false, meta: true,
    desc: '大迁徙局外货币。历史辐尘前 50 点每点 +2.5% 全局产出与小队战力，超过 50 点按 +0.18×√超出值平滑增长；可在车队天赋、方舟核心强化中消费。',
  },
};

// 补给档位：充足 100% / 紧缺 50% / 枯竭 25%
export const SUPPLY_TIERS = {
  FULL: 1,
  TIGHT: 0.5,
  DRY: 0.25,
};

export const SUPPLY_LABELS = {
  1: { id: 'full', name: '充足', icon: '🟢', desc: '产出 100%' },
  0.5: { id: 'tight', name: '紧缺', icon: '🟡', desc: '产出 50%，小队休整时间翻倍' },
  0.25: { id: 'dry', name: '枯竭', icon: '🔴', desc: '产出 25%，小队休整时间翻倍（不会死人）' },
};

// 紧缺警戒阈值：按基础净消耗计算，库存只够撑多少秒
export const SUPPLY_TIGHT_SECONDS = 180;

export const PHASES = {
  1: { id: 1, name: '荒野篝火', scene: '荒野篝火', desc: '一顶破帐篷、一堆篝火，还有几个不肯认命的人。' },
  2: { id: 2, name: '铁皮前哨', scene: '铁皮前哨', desc: '废料拆解场成规模后，营地围起了铁皮墙，风能与零件工业开始转动。' },
  3: { id: 3, name: '地下掩体', scene: '地下掩体', desc: '科研观测站落成，旧世界终端重启，数据与芯片成为新的燃料。' },
  4: { id: 4, name: '末日方舟', scene: '末日方舟', desc: '方舟奇观工程竣工，营地已具备驶向下一纪元的力量——大迁徙随时可以启程。' },
};

// 营地场景 5 阶：1 荒野篝火 → 2 铁皮前哨 → 3 电力哨站 → 4 地下掩体 → 5 末日方舟
export const CAMP_TIERS = {
  1: { id: 1, cls: 'camp-tier-1', name: '荒野篝火' },
  2: { id: 2, cls: 'camp-tier-2', name: '铁皮前哨' },
  3: { id: 3, cls: 'camp-tier-3', name: '电力哨站' },
  4: { id: 4, cls: 'camp-tier-4', name: '地下掩体' },
  5: { id: 5, cls: 'camp-tier-5', name: '末日方舟' },
};
