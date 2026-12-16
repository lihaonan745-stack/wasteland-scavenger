// 成就与图鉴配置：全部为永久项，大迁徙后保留；每解锁 1 项成就永久 +1% 全局营地与小队产出

export const ACHIEVEMENT_BONUS_PER_ACH = 0.01;

export const ACHIEVEMENTS = [
  { id: 'scrap_100', name: '第一桶废料', icon: '⚙️', desc: '累计获得 100 废料。', check: (s) => s.stats.lifetimeScrap >= 100 },
  { id: 'scrap_2k', name: '拆解达人', icon: '🔧', desc: '累计获得 2,000 废料。', check: (s) => s.stats.lifetimeScrap >= 2000 },
  { id: 'scrap_20k', name: '废料大亨', icon: '🏭', desc: '累计获得 20,000 废料。', check: (s) => s.stats.lifetimeScrap >= 20000 },
  { id: 'builder_10', name: '破土动工', icon: '🏗️', desc: '营地建筑总等级达到 10。', check: (s) => s.stats.buildingLevels >= 10 },
  { id: 'builder_30', name: '营地崛起', icon: '🏘️', desc: '营地建筑总等级达到 30。', check: (s) => s.stats.buildingLevels >= 30 },
  { id: 'phase_2', name: '铁皮前哨', icon: '🛖', desc: '营地进入 Phase 2。', check: (s) => s.stats.maxPhase >= 2 },
  { id: 'phase_3', name: '地下掩体', icon: '🔦', desc: '营地进入 Phase 3。', check: (s) => s.stats.maxPhase >= 3 },
  { id: 'phase_4', name: '末日方舟', icon: '🚀', desc: '营地在 Phase 4 建成方舟奇观工程。', check: (s) => s.stats.maxPhase >= 4 },
  { id: 'zone_1', name: '便利店清场', icon: '🏪', desc: '击败荒废便利店 BOSS。', check: (s) => s.meta.bestZoneCleared >= 1 },
  { id: 'zone_2', name: '地铁贯通', icon: '🚇', desc: '击败塌方地铁站 BOSS。', check: (s) => s.meta.bestZoneCleared >= 2 },
  { id: 'zone_3', name: '医院肃清', icon: '🏥', desc: '击败静默中心医院 BOSS。', check: (s) => s.meta.bestZoneCleared >= 3 },
  { id: 'zone_4', name: '工业区光复', icon: '🏭', desc: '击败锈蚀工业区 BOSS。', check: (s) => s.meta.bestZoneCleared >= 4 },
  { id: 'zone_5', name: '军事基地攻克', icon: '🪖', desc: '击败辐射军事基地 BOSS。', check: (s) => s.meta.bestZoneCleared >= 5 },
  { id: 'zone_6', name: '深层终结', icon: '🛡️', desc: '击败 0 号避难所深层 BOSS。', check: (s) => s.meta.bestZoneCleared >= 6 },
  { id: 'tech_10', name: '废土学者', icon: '📚', desc: '单轮研究 10 项科技。', check: (s) => s.runStats.techsResearched >= 10 || s.stats.maxTechsInRun >= 10 },
  { id: 'gold_item', name: '传说收藏家', icon: '🌟', desc: '获得任意一件传说（金）品质装备。', check: (s) => (s.meta.codex.bestQuality || 0) >= 4 },
  { id: 'first_prestige', name: '大迁徙', icon: '☄️', desc: '完成第一次大迁徙。', check: (s) => s.stats.prestiges >= 1 },
  { id: 'prestige_3', name: '纪元旅者', icon: '🌌', desc: '完成 3 次大迁徙。', check: (s) => s.stats.prestiges >= 3 },
];

export const ACHIEVEMENT_MAP = Object.fromEntries(ACHIEVEMENTS.map(a => [a.id, a]));
