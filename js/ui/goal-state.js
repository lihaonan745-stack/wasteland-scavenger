// v5.7 目标状态单一权威源：面板 / 主按钮 / 底栏角标三处表现必须 100% 走这一个函数。
// 纯展示层（只读 config/goals.js 的 GOALS / goalProgress / goalTitle），零引擎改动、零存档改动。
import { GOALS, goalProgress, goalTitle } from '../config/goals.js';

export const GOAL_STATUS = {
  IN_PROGRESS: 'IN_PROGRESS',
  READY_TO_CLAIM: 'READY_TO_CLAIM',
  ALL_DONE: 'ALL_DONE',
};

// 多条件目标的逐条原文拆分（判定口径与 config/goals.js 的 progress 严格同源；
// 若拆分后的进度合计与权威 goalProgress 不一致，自动回退为单条原文，绝不出现自相矛盾）
const CONDITION_SPLIT = {
  phase2: s => [
    { text: '废料拆解场升至 Lv.4', cur: (s.buildings?.scrapyard || 0) >= 4 ? 1 : 0, need: 1 },
    { text: '建成风能电站 Lv.1', cur: (s.buildings?.wind || 0) >= 1 ? 1 : 0, need: 1 },
  ],
  phase3: s => [
    { text: '零件加工厂升至 Lv.2', cur: (s.buildings?.partsFactory || 0) >= 2 ? 1 : 0, need: 1 },
    { text: '建成科研观测站 Lv.1', cur: (s.buildings?.research || 0) >= 1 ? 1 : 0, need: 1 },
  ],
  final_push: s => {
    const military = s.meta?.codex?.zones?.military || s.progress?.bossCleared?.[4] ? 1 : 0;
    const vault = s.meta?.codex?.zones?.vault || s.progress?.bossCleared?.[5] ? 1 : 0;
    return [
      { text: '击破 T5 军事区 BOSS', cur: military, need: 1 },
      { text: '击破 T6 金库区 BOSS', cur: vault, need: 1 },
    ];
  },
};

function normalizeConditions(list) {
  return list.map(c => {
    const need = Math.max(1, Math.floor(Number(c.need) || 1));
    const cur = Math.max(0, Math.min(need, Math.floor(Number(c.cur) || 0)));
    return { text: String(c.text || ''), cur, need, done: cur >= need };
  });
}

/**
 * 唯一权威目标视图。
 * 返回 { status, index, total, stageNo, title, conditions, pending, nextTitle, reward, badgeText, badgeTone, buttonText, buttonEnabled }
 */
export function getGoalView(state) {
  const total = GOALS.length;
  const current = Math.max(0, Math.floor(Number(state?.goals?.current) || 0));

  if (current >= total) {
    return {
      status: GOAL_STATUS.ALL_DONE,
      index: total,
      total,
      stageNo: total,
      title: '全部阶段已完成',
      conditions: [],
      pending: 0,
      nextTitle: null,
      reward: null,
      badgeText: `✓ ${total}/${total}`,
      badgeTone: 'done',
      buttonText: '全部阶段已完成',
      buttonEnabled: false,
    };
  }

  const goal = GOALS[current];
  const prog = goalProgress(goal, state);
  const split = CONDITION_SPLIT[goal.id] ? CONDITION_SPLIT[goal.id](state) : null;
  let conditions = null;
  if (split) {
    const normalized = normalizeConditions(split);
    const sum = normalized.reduce((a, c) => a + c.cur, 0);
    if (sum === prog.cur && normalized.length === prog.need) conditions = normalized;
  }
  if (!conditions) {
    conditions = normalizeConditions([{ text: goalTitle(goal, state), cur: prog.cur, need: prog.need }]);
  }

  const pending = conditions.filter(c => !c.done).length;
  const status = pending === 0 ? GOAL_STATUS.READY_TO_CLAIM : GOAL_STATUS.IN_PROGRESS;
  const nextGoal = current + 1 < total ? GOALS[current + 1] : null;

  return {
    status,
    index: current,
    total,
    stageNo: current + 1,
    title: goalTitle(goal, state),
    conditions,
    pending,
    nextTitle: nextGoal ? goalTitle(nextGoal, state) : null,
    reward: goal.reward ? { key: goal.reward.key, amount: goal.reward.amount } : null,
    badgeText: status === GOAL_STATUS.READY_TO_CLAIM ? '可领' : `${current + 1}/${total}`,
    badgeTone: status === GOAL_STATUS.READY_TO_CLAIM ? 'ready' : 'progress',
    buttonText: status === GOAL_STATUS.READY_TO_CLAIM
      ? '领取阶段奖励并进入下一阶段'
      : `还差 ${pending} 项达成`,
    buttonEnabled: status === GOAL_STATUS.READY_TO_CLAIM,
  };
}

/** 领取判定同样走权威状态，避免面板与动作各算各的 */
export function canClaimGoal(state) {
  return getGoalView(state).status === GOAL_STATUS.READY_TO_CLAIM;
}
