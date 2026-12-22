// 局内科技树：24 节点，分 后勤 / 工业 / 战术 / 自动化 4 支
// effects 为机器可读的修正；文案由 desc 提供（数值全部与 engine 公式一致）

export const TECH_BRANCHES = [
  { id: 'logistics', name: '后勤', icon: '🥫', color: '#e8a33d', desc: '食物、净水与废料产出，以及口粮消耗控制。' },
  { id: 'industry', name: '工业', icon: '⚙️', color: '#5aa7e8', desc: '电力、零件、科研数据与芯片强化工艺。' },
  { id: 'tactics', name: '战术', icon: '🎯', color: '#e0564a', desc: '小队攻防、暴击、医疗，以及小队槽位扩编。' },
  { id: 'automation', name: '自动化', icon: '🤖', color: '#7ec850', desc: '托管营地与小队，并扩容离线补产时长上限。' },
];

export const TECHS = [
  // ===== 后勤 (5) =====
  {
    id: 'crop_rotation', branch: 'logistics', name: '轮作制度', icon: '🌾',
    desc: '食物产出 +20%（含建筑与岗位）。',
    cost: { scrap: 350 }, req: [], effects: { prod: { food: 0.2 } },
  },
  {
    id: 'water_filter', branch: 'logistics', name: '净水过滤', icon: '🫗',
    desc: '净水产出 +20%。',
    cost: { scrap: 350, water: 240 }, req: [], effects: { prod: { water: 0.2 } },
  },
  {
    id: 'rationing', branch: 'logistics', name: '口粮配给', icon: '🍽️',
    desc: '幸存者食物与净水消耗 -20%。',
    cost: { food: 2000, scrap: 2000 }, req: [], effects: { consume: { food: -0.2, water: -0.2 } },
  },
  {
    id: 'greenhouse_study', branch: 'logistics', name: '荒地农学', icon: '📗',
    desc: '温室菜棚与农夫产出 +35%。',
    cost: { food: 9000, water: 9000 }, req: ['crop_rotation'], effects: { buildingProd: { greenhouse: 0.35 }, jobProd: { farmer: 0.35 } },
  },
  {
    id: 'water_cycle', branch: 'logistics', name: '净水循环', icon: '♻️',
    desc: '深井水站与取水员产出 +35%。',
    cost: { scrap: 12000, power: 700 }, req: ['water_filter'], effects: { buildingProd: { well: 0.35 }, jobProd: { water: 0.35 } },
  },

  // ===== 工业 (5) =====
  {
    id: 'scrap_sorting', branch: 'industry', name: '废料分拣', icon: '🧲',
    desc: '废料产出 +25%（含废料拆解场与拾荒工）。',
    cost: { scrap: 550 }, req: [], effects: { prod: { scrap: 0.25 } },
  },
  {
    id: 'wind_grid', branch: 'industry', name: '风电并网', icon: '🌬️',
    desc: '电力产出 +25%。',
    cost: { scrap: 4160, parts: 500 }, req: ['scrap_sorting'], effects: { prod: { power: 0.25 } },
  },
  {
    id: 'precision_machining', branch: 'industry', name: '精密加工', icon: '🔩',
    desc: '精炼零件产出 +30%。',
    cost: { power: 2470, scrap: 9600 }, req: ['wind_grid'], effects: { prod: { parts: 0.3 } },
  },
  {
    id: 'data_compression', branch: 'industry', name: '数据压缩', icon: '🗜️',
    desc: '科研数据产出 +30%。',
    cost: { parts: 2020, power: 3140 }, req: ['precision_machining'], effects: { prod: { data: 0.3 } },
  },
  {
    id: 'masterwork', branch: 'industry', name: '强化工艺', icon: '🔨',
    desc: '芯片强化属性效果 +25%，芯片强化费用 -15%。研究 1 次后跨大迁徙永久保留。',
    cost: { data: 1200, chips: 400 }, req: ['data_compression'], permanentAcrossRuns: true,
    effects: { enhancePower: 0.25, enhanceCost: -0.15 },
  },

  // ===== 战术 (6) =====
  {
    id: 'squad_doctrine', branch: 'tactics', name: '战术手册', icon: '📕',
    desc: '小队全员攻击 +15%。',
    cost: { scrap: 650 }, req: [], effects: { squadAtk: 0.15 },
  },
  {
    id: 'ballistic_plates', branch: 'tactics', name: '防弹插板', icon: '🧱',
    desc: '小队全员生命 +15%。',
    cost: { scrap: 1100, food: 1100 }, req: [], effects: { squadHp: 0.15 },
  },
  {
    id: 'weakpoint', branch: 'tactics', name: '弱点打击', icon: '🎯',
    desc: '小队全员暴击率 +8%（百分比绝对值）。',
    cost: { parts: 950 }, req: ['squad_doctrine'], effects: { squadCrit: 0.08 },
  },
  {
    id: 'field_medicine', branch: 'tactics', name: '战地救援', icon: '⛑️',
    desc: '医官治疗量 +40%，全队撤回休整时间 -20%。',
    cost: { parts: 2020, data: 950 }, req: ['ballistic_plates'], effects: { heal: 0.4, rest: -0.2 },
  },
  {
    id: 'squad_expand_2', branch: 'tactics', name: '扩编·双人小队', icon: '👥',
    desc: '小队槽位 +1（第 2 名队员入队）。',
    cost: { scrap: 800, food: 800 }, req: [], effects: { unlock: ['squad2'] },
  },
  {
    id: 'squad_expand_4', branch: 'tactics', name: '扩编·满编', icon: '👨‍👩‍👧‍👦',
    desc: '小队槽位再 +1（第 4 名队员入队；第 3 人随 T1 BOSS 进度加入）。',
    cost: { parts: 5380, data: 5380 }, req: ['squad_expand_2'], effects: { unlock: ['squad4'] },
  },

  // ===== 自动化 (8) =====
  {
    id: 'auto_farm', branch: 'automation', name: '温室自动耕种', icon: '🌱',
    desc: '温室菜棚与深井水站 100% 托管：自动领取手工加速，等效建筑产出 ×1.5。',
    cost: { scrap: 400 }, req: [], effects: { unlock: ['autoFarm'] },
  },
  {
    id: 'auto_advance', branch: 'automation', name: '自动推进', icon: '⏩',
    desc: '小队清层后自动推进下一层，击败 BOSS 后自动进入下一区域（打不过会回退刷装备，战力 +8% 后再挑战）。',
    cost: { scrap: 450 }, req: [], effects: { unlock: ['autoAdvance'] },
  },
  {
    id: 'auto_balance', branch: 'automation', name: '自动均衡人力', icon: '⚖️',
    desc: '解锁「一键自动均衡分配」，按当前瓶颈自动把幸存者派到最需要的岗位。',
    cost: { scrap: 2560, parts: 500 }, req: [], effects: { unlock: ['autoBalance'] },
  },
  {
    id: 'auto_dismantle', branch: 'automation', name: '自动分解协议', icon: '♻️',
    desc: '解锁蓝色品质自动分解，所有分解产出 +50%。',
    cost: { parts: 2240, data: 1240 }, req: [], effects: { unlock: ['autoDismantle'], dismantleYield: 0.5 },
  },
  {
    id: 'radio_ai', branch: 'automation', name: '无线电自动协议', icon: '📡',
    desc: '解锁电报 AI 托管：可选择 稳健 / 均衡 / 进取 协议，新到的电报自动处理。研究 1 次后跨大迁徙永久保留。',
    cost: { parts: 1400, data: 1200 }, req: [], permanentAcrossRuns: true, effects: { unlock: ['radioAI'] },
  },
  {
    id: 'offline_1', branch: 'automation', name: '离线扩容 I', icon: '🛌',
    desc: '离线补产时长上限 8h → 12h。',
    cost: { parts: 1460, data: 900 }, req: [], effects: { offlineCapHours: 12 },
  },
  {
    id: 'offline_2', branch: 'automation', name: '离线扩容 II', icon: '🛏️',
    desc: '离线补产时长上限 12h → 18h。研究 1 次后跨大迁徙永久保留。',
    cost: { data: 4200, parts: 2400 }, req: ['offline_1'], permanentAcrossRuns: true,
    effects: { offlineCapHours: 18 },
  },
  {
    id: 'offline_3', branch: 'automation', name: '离线扩容 III', icon: '🌙',
    desc: '离线补产时长上限 18h → 24h。研究 1 次后跨大迁徙永久保留。',
    cost: { data: 11000, parts: 5600 }, req: ['offline_2'], permanentAcrossRuns: true,
    effects: { offlineCapHours: 24 },
  },
];

export const TECH_MAP = Object.fromEntries(TECHS.map(t => [t.id, t]));
export const TECH_MAP_BY_BRANCH = Object.fromEntries(
  TECH_BRANCHES.map(b => [b.id, TECHS.filter(t => t.branch === b.id)])
);

export const BASE_OFFLINE_CAP_HOURS = 8;
export const BASE_OFFLINE_EFFICIENCY = 0.75;
