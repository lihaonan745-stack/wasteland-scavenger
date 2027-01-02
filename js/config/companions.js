// v6.1 三阶废土伴侣配置：纯数据，不依赖 DOM / 存档 / 随机数。
// 所有加成都在引擎层钳制； Stage 2 可直接使用 name / quote / phase 渲染。

export const COMPANION_BUFF_SECONDS = 30;
export const COMPANION_COOLDOWN_SECONDS = 180;
export const COMPANION_BUFF_MULT = 1.10;
export const CRAWLER_LOOT_INTERVAL = 300;
export const CRAWLER_LOOT_MIN = 15;
export const CRAWLER_LOOT_MAX = 2500;
export const DRONE_HORDE_DPS_MULT = 1.05;

export const COMPANIONS = [
  {
    id: 'rust_dog', name: '铁锈看门犬', title: '火堆旁的守夜者', phase: 1,
    icon: 'dog', role: '火堆旁陪伴 · 互动鼓舞',
    quote: '它嗅了嗅风里的危险，又低头蹭了蹭你的手。',
    passive: '无永久数值加成', buffSec: 30, cooldownSec: 180,
  },
  {
    id: 'scrap_crawler', name: '履带拾荒机', title: '永不停车的拾荒搭档', phase: 2,
    icon: 'crawler', role: '定时带回废料 · 互动鼓舞',
    quote: '履带碾过碎石，货斗里又多了一批能用的废铁。',
    passive: '每 300 秒带回 clamp(floor(实时废料/s × 20), 15, 2500)',
    lootInterval: CRAWLER_LOOT_INTERVAL, buffSec: 30, cooldownSec: 180,
  },
  {
    id: 'patrol_drone', name: '战术巡逻无人机', title: '血月上空的银色哨兵', phase: 3,
    icon: 'drone', role: '血月微弱支援 · 互动鼓舞',
    quote: '探照灯扫过防线，它替所有人多争得一秒反应时间。',
    passive: '血月期间小队 / 防线有效 DPS +5%',
    hordeDpsMult: DRONE_HORDE_DPS_MULT, buffSec: 30, cooldownSec: 180,
  },
];

export const COMPANION_MAP = Object.fromEntries(COMPANIONS.map(c => [c.id, c]));
export const COMPANION_IDS = COMPANIONS.map(c => c.id);

export function createCompanionState() {
  return {
    buffUntil: 0,
    cooldowns: { rust_dog: 0, scrap_crawler: 0, patrol_drone: 0 },
    crawlerTimer: 0,
    lastCrawlerLoot: null,
    totalPets: 0,
  };
}
