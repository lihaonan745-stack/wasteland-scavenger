// v3.1「一眼懂」目标引导链：15~18 步贯穿开局到首轮大迁徙 + 终局目标
// 纯数据 + 纯函数（不依赖 DOM / 引擎运行时），可供 state.js、renderer.js、main.js 共用

const GEAR_SLOTS = ['weapon', 'armor', 'trinket', 'chip'];

function equippedCount(state) {
  let n = 0;
  for (const m of state.squad?.members || []) {
    for (const slot of GEAR_SLOTS) if (m.gear && m.gear[slot]) n++;
  }
  return n;
}

function idleCount(state) {
  const assigned = Object.values(state.jobs || {}).reduce((a, b) => a + (b || 0), 0);
  return Math.max(0, (state.survivors || 0) - assigned);
}

function hasEnhancedChip(state) {
  for (const m of state.squad?.members || []) {
    const c = m.gear && m.gear.chip;
    if (c && c.enh >= 1) return true;
  }
  for (const it of state.inventory || []) {
    if (it && it.slot === 'chip' && it.enh >= 1) return true;
  }
  return false;
}

export const GOALS = [
  {
    id: 'first_action',
    title: '收集废料或抢收一次',
    reward: { key: 'scrap', amount: 20 },
    target: { tab: 'camp', sub: 'camp:build', selector: '.bld[data-building="greenhouse"]' },
    progress: (s) => {
      const ok = (s.runStats?.buildingsBought || 0) > 0 || (s.buildings?.greenhouse || 0) > 0
        || (s.buildings?.well || 0) > 0 || (s.runStats?.scrapEarned || 0) >= 5;
      return { cur: ok ? 1 : 0, need: 1 };
    },
  },
  {
    id: 'greenhouse_1',
    title: '升级温室菜棚 Lv.1',
    reward: { key: 'scrap', amount: 30 },
    target: { tab: 'camp', sub: 'camp:build', selector: '.bld[data-building="greenhouse"]' },
    progress: (s) => ({ cur: Math.min(1, s.buildings?.greenhouse || 0), need: 1 }),
  },
  {
    id: 'assign_all',
    title: '全员上岗无闲置',
    reward: { key: 'food', amount: 20 },
    target: { tab: 'camp', sub: 'camp:workforce', selector: '#jobs-list' },
    progress: (s) => ({
      cur: Math.max(0, (s.survivors || 0) - idleCount(s)),
      need: Math.max(1, s.survivors || 1),
    }),
  },
  {
    id: 'first_kill',
    title: '赢下便利店首战',
    reward: { key: 'scrap', amount: 25 },
    target: { tab: 'squad', sub: 'squad:battle', selector: '.zone-btn[data-zone="0"]' },
    progress: (s) => ({ cur: Math.min(1, Math.floor(s.runStats?.kills || 0)), need: 1 }),
  },
  {
    id: 'well_1',
    title: '建设深井水站 Lv.1',
    reward: { key: 'food', amount: 30 },
    target: { tab: 'camp', sub: 'camp:build', selector: '.bld[data-building="well"]' },
    progress: (s) => ({ cur: Math.min(1, s.buildings?.well || 0), need: 1 }),
  },
  {
    id: 'scrapyard_1',
    title: '建设废料拆解场 Lv.1',
    reward: { key: 'water', amount: 30 },
    target: { tab: 'camp', sub: 'camp:build', selector: '.bld[data-building="scrapyard"]' },
    progress: (s) => ({ cur: Math.min(1, s.buildings?.scrapyard || 0), need: 1 }),
  },
  {
    id: 'wear_gear',
    title: '穿戴第 1 件装备',
    reward: { key: 'scrap', amount: 35 },
    target: {
      tab: (s) => (s.unlockedTabs?.includes('gear') ? 'gear' : 'squad'),
      sub: (s) => (s.unlockedTabs?.includes('gear') ? null : 'squad:battle'),
      selector: (s) => (s.unlockedTabs?.includes('gear') ? '#member-gear' : '.zone-btn[data-zone="0"]'),
    },
    progress: (s) => ({ cur: Math.min(1, equippedCount(s)), need: 1 }),
  },
  {
    id: 'first_tech',
    title: '研究第 1 项科技',
    reward: { key: 'scrap', amount: 40 },
    target: { tab: 'tech', sub: null, selector: '.tech-card[data-tech="crop_rotation"]' },
    progress: (s) => ({ cur: Math.min(1, (s.techs || []).length), need: 1 }),
  },
  {
    id: 'boss_store',
    title: '击败铁皮暴走尸 BOSS',
    reward: { key: 'scrap', amount: 100 },
    target: { tab: 'squad', sub: 'squad:battle', selector: '.zone-btn[data-zone="0"]' },
    progress: (s) => ({ cur: (s.progress?.bossCleared?.[0] || s.meta?.codex?.zones?.store) ? 1 : 0, need: 1 }),
  },
  {
    id: 'phase2',
    title: '建风能电站进 Phase 2',
    reward: { key: 'scrap', amount: 120 },
    target: {
      tab: 'camp',
      sub: 'camp:build',
      selector: (s) => ((s.buildings?.scrapyard || 0) >= 4 ? '.bld[data-building="wind"]' : '.bld[data-building="scrapyard"]'),
    },
    progress: (s) => {
      const a = (s.buildings?.scrapyard || 0) >= 4 ? 1 : 0;
      const b = (s.buildings?.wind || 0) >= 1 ? 1 : 0;
      return { cur: a + b, need: 2 };
    },
  },
  {
    id: 'squad_2',
    title: '扩编至 2 名队员',
    reward: { key: 'scrap', amount: 80 },
    target: { tab: 'tech', sub: null, selector: '.tech-card[data-tech="squad_expand_2"]' },
    progress: (s) => ({
      cur: ((s.techs || []).includes('squad_expand_2') || (s.squad?.members?.length || 0) >= 2) ? 1 : 0,
      need: 1,
    }),
  },
  {
    id: 'enhance_or_auto',
    title: '强化芯片或解锁分解',
    reward: { key: 'chips', amount: 20 },
    target: {
      tab: (s) => (s.unlockedTabs?.includes('gear') ? 'gear' : 'tech'),
      sub: null,
      selector: (s) => (s.unlockedTabs?.includes('gear') ? '#member-gear' : '.tech-card[data-tech="auto_dismantle"]'),
    },
    progress: (s) => ({
      cur: (hasEnhancedChip(s) || (s.techs || []).includes('auto_dismantle')) ? 1 : 0,
      need: 1,
    }),
  },
  {
    id: 'boss_subway',
    title: '击败列车重装尸 BOSS',
    reward: { key: 'scrap', amount: 150 },
    target: { tab: 'squad', sub: 'squad:battle', selector: '.zone-btn[data-zone="1"]' },
    progress: (s) => ({ cur: (s.progress?.bossCleared?.[1] || s.meta?.codex?.zones?.subway) ? 1 : 0, need: 1 }),
  },
  {
    id: 'phase3',
    title: '建科研站进 Phase 3',
    reward: { key: 'parts', amount: 60 },
    target: {
      tab: 'camp',
      sub: 'camp:build',
      selector: (s) => (((s.buildings?.partsFactory || 0) >= 2 || (s.buildings?.research || 0) >= 1) ? '.bld[data-building="research"]' : '.bld[data-building="partsFactory"]'),
    },
    progress: (s) => {
      const a = (s.buildings?.partsFactory || 0) >= 2 ? 1 : 0;
      const b = (s.buildings?.research || 0) >= 1 ? 1 : 0;
      return { cur: a + b, need: 2 };
    },
  },
  {
    id: 'boss_hospital',
    title: '击败畸变医护暴君 BOSS',
    reward: { key: 'scrap', amount: 200 },
    target: { tab: 'squad', sub: 'squad:battle', selector: '.zone-btn[data-zone="2"]' },
    progress: (s) => ({ cur: (s.progress?.bossCleared?.[2] || s.meta?.codex?.zones?.hospital) ? 1 : 0, need: 1 }),
  },
  {
    id: 'phase4_ark',
    title: '建成方舟奇观工程',
    reward: { key: 'data', amount: 30 },
    target: { tab: 'camp', sub: 'camp:build', selector: '.bld[data-building="ark"]' },
    progress: (s) => ({ cur: Math.min(1, s.buildings?.ark || 0), need: 1 }),
  },
  {
    id: 'first_prestige',
    title: '发动首次大迁徙',
    reward: { key: 'dust', amount: 1 },
    target: { tab: 'prestige', sub: null, selector: '#prestige-reqs' },
    progress: (s) => ({ cur: ((s.prestigeCount || 0) >= 1 || (s.stats?.prestiges || 0) >= 1) ? 1 : 0, need: 1 }),
  },
  {
    id: 'final_push',
    title: '冲刺 T5 / T6 尸潮终局',
    reward: { key: 'dust', amount: 3 },
    target: {
      tab: 'squad',
      sub: 'squad:battle',
      selector: (s) => (s.meta?.codex?.zones?.military ? '.zone-btn[data-zone="5"]' : '.zone-btn[data-zone="4"]'),
    },
    progress: (s) => {
      const military = s.meta?.codex?.zones?.military || s.progress?.bossCleared?.[4] ? 1 : 0;
      const vault = s.meta?.codex?.zones?.vault || s.progress?.bossCleared?.[5] ? 1 : 0;
      return { cur: Math.min(2, military + vault), need: 2 };
    },
  },
];

export function goalProgress(goal, state) {
  try {
    const p = goal.progress(state);
    const cur = Math.max(0, Math.min(p.need, Number.isFinite(p.cur) ? p.cur : 0));
    return { cur, need: Math.max(1, p.need) };
  } catch (e) {
    return { cur: 0, need: 1 };
  }
}

export function goalDone(goal, state) {
  const p = goalProgress(goal, state);
  return p.cur >= p.need;
}

export function goalTitle(goal, state) {
  return typeof goal.title === 'function' ? goal.title(state) : goal.title;
}

export function goalSelector(goal, state) {
  return typeof goal.target?.selector === 'function' ? goal.target.selector(state) : (goal.target?.selector || null);
}

export function goalTab(goal, state) {
  return typeof goal.target?.tab === 'function' ? goal.target.tab(state) : (goal.target?.tab || 'camp');
}

export function goalSub(goal, state) {
  return typeof goal.target?.sub === 'function' ? goal.target.sub(state) : (goal.target?.sub || null);
}

// 老存档（v3.0 未记录 state.goals）自动快进已完成的历史目标：不补发奖励，直接停在下一步
export function advanceOldSaveGoals(state) {
  const done = {};
  let current = 0;
  while (current < GOALS.length && goalDone(GOALS[current], state)) {
    done[GOALS[current].id] = true;
    current++;
  }
  return { current, done };
}
