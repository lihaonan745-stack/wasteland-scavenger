// v4.2 模块 B：4 职业怒气槽 + 自动大招演出（纯内存运行时）
// 不写存档字段、不消耗 state RNG、不改动战斗数值；仅在线主循环调用 tickHeroics 蓄能。
// 蓄满后推送纯视觉 ultimate 舞台事件，由 stage-canvas.js 演出专属大招。

import { pushStageEvent } from './stage.js';

export const RAGE_MAX = 100;
export const RAGE_FULL_SEC = 18; // 战斗中约 18s 蓄满一次大招

export const ULTIMATES = {
  tank: { cls: 'tank', name: '震地重盾', color: '#ffb648' },
  ranger: { cls: 'ranger', name: '穿甲连狙', color: '#7fe6ff' },
  medic: { cls: 'medic', name: '战地强心剂', color: '#8ff0a4' },
  scavenger: { cls: 'scavenger', name: '集束手雷', color: '#ff7a4a' },
};

const runtimeMap = new WeakMap();
let ultSeq = 0;

function getRuntime(state, create = true) {
  if (!state || typeof state !== 'object') return null;
  let rt = runtimeMap.get(state);
  if (!rt && create) {
    rt = { rage: {}, lastFired: null, firedCount: 0, seq: 0 };
    runtimeMap.set(state, rt);
  }
  return rt || null;
}

function ensureRage(rt, state) {
  const ids = new Set();
  for (const m of state.squad?.members || []) {
    ids.add(m.id);
    if (!Number.isFinite(rt.rage[m.id])) rt.rage[m.id] = 0;
  }
  for (const k of Object.keys(rt.rage)) if (!ids.has(k)) delete rt.rage[k];
}

export function fireUltimate(state, target, opts = {}) {
  const member = state?.squad?.members?.find(m => m.id === target || m.cls === target)
    || (typeof target === 'number' ? state?.squad?.members?.[target] : null);
  if (!member) return { ok: false, reason: '没有该队员' };
  const def = ULTIMATES[member.cls] || ULTIMATES.ranger;
  const rt = getRuntime(state, true);
  ensureRage(rt, state);
  rt.rage[member.id] = 0;
  rt.seq += 1;
  rt.firedCount += 1;
  const evt = {
    type: 'ultimate',
    memberId: member.id,
    cls: member.cls,
    name: def.name,
    color: def.color,
    seq: ++ultSeq,
    at: Date.now(),
  };
  rt.lastFired = {
    memberId: member.id, cls: member.cls, name: def.name,
    at: evt.at, forced: !!opts.forced,
  };
  pushStageEvent(evt);
  return { ok: true, memberId: member.id, cls: member.cls, name: def.name, event: evt };
}

// 在线主循环驱动：战斗中为存活队员蓄能，蓄满自动释放大招
export function tickHeroics(state, dt) {
  if (!(dt > 0) || !Number.isFinite(dt)) return [];
  if (!state || !state.combat) return [];
  const rt = getRuntime(state, true);
  ensureRage(rt, state);
  const mode = state.combat.mode || 'search';
  if (mode !== 'fight') return [];
  const hp = state.combat.hp || {};
  const gain = (RAGE_MAX / RAGE_FULL_SEC) * dt;
  const fired = [];
  for (const m of state.squad.members) {
    if ((hp[m.id] || 0) <= 0) continue;
    let cur = (rt.rage[m.id] || 0) + gain;
    if (cur >= RAGE_MAX - 1e-9) {
      const r = fireUltimate(state, m.id);
      if (r.ok) fired.push(r);
      cur = 0;
    }
    rt.rage[m.id] = cur;
  }
  return fired;
}

export function getHeroicsView(state) {
  const rt = getRuntime(state, false);
  const rage = {};
  for (const m of state?.squad?.members || []) {
    rage[m.id] = rt && Number.isFinite(rt.rage[m.id]) ? +rt.rage[m.id].toFixed(1) : 0;
  }
  return {
    rage,
    rageMax: RAGE_MAX,
    ultimates: Object.fromEntries(Object.values(ULTIMATES).map(u => [u.cls, { name: u.name, color: u.color }])),
    lastFired: rt ? rt.lastFired : null,
    firedCount: rt ? rt.firedCount : 0,
  };
}

// 测试/截图辅助：强制把某名队员怒气充满（下一次 tickHeroics 自动释放）或直接释放
export function setHeroRage(state, target, value = RAGE_MAX) {
  const rt = getRuntime(state, true);
  if (!rt) return false;
  ensureRage(rt, state);
  const members = state.squad?.members || [];
  let hit = false;
  for (const m of members) {
    if (target === undefined || m.id === target || m.cls === target) {
      rt.rage[m.id] = Math.max(0, Math.min(RAGE_MAX, Number(value) || 0));
      hit = true;
    }
  }
  return hit;
}

export function resetHeroicsRuntime() {
  void runtimeMap;
}