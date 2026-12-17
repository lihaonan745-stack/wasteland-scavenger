// v4.0 Phase 1：Canvas 活体防线运行时（纯内存、绝不落存档）
// ① 非持久化舞台事件环形队列（上限 30 条，供 Canvas 每帧消费）
// ② 点击补刀节流时钟（每份 state 独立，≥ 0.3s）
// ③ 在线空投补给箱状态机（每 60~90 秒生成，存活 25 秒，不点自然消失零惩罚）
// 本文件不修改任何存档字段、不消耗 state RNG，离线模拟与长线模拟零漂移。

export const STAGE_QUEUE_MAX = 30;
export const STAGE_TAP_COOLDOWN = 0.3;
export const AIRDROP_MIN_GAP = 60;
export const AIRDROP_MAX_GAP = 90;
export const AIRDROP_LIFE = 25;

const ring = new Array(STAGE_QUEUE_MAX);
let head = 0;
let count = 0;
let seq = 0;
let suppressed = 0;
let runtimeMap = new WeakMap();

export function rollAirdropGap() {
  return AIRDROP_MIN_GAP + Math.random() * (AIRDROP_MAX_GAP - AIRDROP_MIN_GAP);
}

// 推入一条轻量视觉事件；队列满 30 条时覆盖最旧一条
export function pushStageEvent(evt) {
  if (!evt || typeof evt !== 'object' || suppressed > 0) return null;
  const e = { ...evt, seq: ++seq };
  ring[(head + count) % STAGE_QUEUE_MAX] = e;
  if (count < STAGE_QUEUE_MAX) count++;
  else head = (head + 1) % STAGE_QUEUE_MAX;
  return e;
}

// 按时间顺序返回当前队列快照（不清空）
export function getStageEvents() {
  const out = [];
  for (let i = 0; i < count; i++) out.push(ring[(head + i) % STAGE_QUEUE_MAX]);
  return out;
}

// Canvas 逐帧消费：返回并清空
export function consumeStageEvents() {
  const out = getStageEvents();
  head = 0;
  count = 0;
  return out;
}

export function clearStageEvents() {
  head = 0;
  count = 0;
}

export function stageEventCount() {
  return count;
}

// 离线预估 / 离线补产等纯模拟路径包裹：不产生伪舞台事件，也避免无谓分配
export function withoutStageEvents(fn) {
  suppressed++;
  try { return fn(); } finally { suppressed--; }
}

// 每份 state 对象一份内存运行时（cloneState / 重新读档 / 迁徙都会得到全新运行时）
export function getStageRuntime(state) {
  if (!state || typeof state !== 'object') return null;
  let rt = runtimeMap.get(state);
  if (!rt) {
    rt = {
      airdrop: {
        active: false,
        age: 0,
        remaining: 0,
        timer: rollAirdropGap(),
        id: 0,
        claimed: 0,
        gains: null,
      },
      tapAt: -Infinity,
      tapCount: 0,
      focusEnemyIndex: -1,
    };
    runtimeMap.set(state, rt);
  }
  return rt;
}

export function getAirdropView(state) {
  const rt = getStageRuntime(state);
  if (!rt) return null;
  const a = rt.airdrop;
  return {
    active: a.active,
    age: a.age,
    remaining: a.remaining,
    timer: a.timer,
    id: a.id,
    claimed: a.claimed,
    gains: a.gains,
  };
}

// 强制在当前 state 上空投一个补给箱（供测试 / 调试；正常由 tickAirdrop 定时触发）
export function spawnAirdrop(state) {
  const rt = getStageRuntime(state);
  if (!rt) return { ok: false, reason: '无效状态' };
  const a = rt.airdrop;
  if (a.active) return { ok: false, reason: '已有空投箱', id: a.id };
  a.active = true;
  a.age = 0;
  a.remaining = AIRDROP_LIFE;
  a.id += 1;
  a.gains = null;
  pushStageEvent({ type: 'airdropSpawn', id: a.id, life: AIRDROP_LIFE });
  return { ok: true, id: a.id };
}

// 结束当前空投箱并重新计时（领取或自然消失共用）
export function finishAirdrop(state, reason = 'expired') {
  const rt = getStageRuntime(state);
  if (!rt) return null;
  const a = rt.airdrop;
  if (!a.active) return null;
  a.active = false;
  a.remaining = 0;
  a.age = 0;
  a.timer = rollAirdropGap();
  if (reason === 'expired') pushStageEvent({ type: 'airdropExpired', id: a.id });
  return a;
}

// 在线主循环驱动：60~90 秒生成一个，存活 25 秒；离线路径不会调用
export function tickAirdrop(state, dt) {
  if (!(dt > 0) || !Number.isFinite(dt)) return getAirdropView(state);
  const rt = getStageRuntime(state);
  if (!rt) return null;
  const a = rt.airdrop;
  if (a.active) {
    a.age += dt;
    a.remaining -= dt;
    if (a.remaining <= 1e-9) finishAirdrop(state, 'expired');
  } else {
    a.timer -= dt;
    if (a.timer <= 1e-9) {
      a.active = true;
      a.age = 0;
      a.remaining = AIRDROP_LIFE;
      a.id += 1;
      a.gains = null;
      pushStageEvent({ type: 'airdropSpawn', id: a.id, life: AIRDROP_LIFE });
    }
  }
  return getAirdropView(state);
}


// ===== v4.1 三线融合：纯内存集火索引（不写存档、不耗 RNG） =====
export function setFocusEnemyIndex(state, index) {
  const rt = getStageRuntime(state);
  if (!rt) return { ok: false, reason: '无效状态', index: -1 };
  const n = Number(index);
  const val = Number.isInteger(n) && n >= 0 ? n : -1;
  rt.focusEnemyIndex = val;
  return { ok: true, index: val };
}

export function getFocusEnemyIndex(state) {
  const rt = getStageRuntime(state);
  return rt ? rt.focusEnemyIndex : -1;
}

// 当前仍存活的集火目标下标；目标已死或越界返回 -1（由调用方回退第一只存活怪）
export function getFocusTargetIndex(state) {
  const enemies = state && state.combat && Array.isArray(state.combat.enemies) ? state.combat.enemies : [];
  const idx = getFocusEnemyIndex(state);
  if (idx >= 0 && idx < enemies.length && enemies[idx] && enemies[idx].hp > 0) return idx;
  return -1;
}

// v4.1 方案 B：营地建设 ↔ 顶部活体防线映射（纯读取 state.buildings，零副作用）
export function getCampDefenses(state) {
  const b = (state && state.buildings) || {};
  const lv = (id) => Math.max(0, Math.floor(Number(b[id]) || 0));
  let totalLevels = 0;
  for (const k of Object.keys(b)) totalLevels += Math.max(0, Math.floor(Number(b[k]) || 0));
  const scrapyard = lv('scrapyard');
  const partsFactory = lv('partsFactory');
  const wind = lv('wind');
  const greenhouse = lv('greenhouse');
  const well = lv('well');
  const medLv = greenhouse + well;
  const turretLv = Math.max(scrapyard >= 3 ? scrapyard - 2 : 0, partsFactory);
  const sandbagActive = totalLevels >= 3;
  const searchlightActive = wind >= 1;
  const turretActive = scrapyard >= 3 || partsFactory >= 1;
  const medicalActive = medLv >= 2;
  return {
    totalLevels,
    buildingLevels: {
      greenhouse, well, scrapyard, wind, partsFactory,
      research: lv('research'), tactical: lv('tactical'), ark: lv('ark'),
    },
    sandbag: {
      active: sandbagActive,
      level: totalLevels,
      tier: sandbagActive ? Math.min(3, Math.max(1, Math.floor(totalLevels / 3))) : 0,
    },
    searchlight: { active: searchlightActive, level: wind },
    turret: { active: turretActive, level: turretLv },
    medical: {
      active: medicalActive,
      level: medLv,
      crates: medicalActive ? Math.min(3, 2 + Math.floor(Math.max(0, medLv - 2) / 2)) : 0,
    },
    restAura: !!(medicalActive && state && state.combat && state.combat.mode === 'rest'),
  };
}

// 测试 / 重开辅助：清空全局队列与运行时映射
export function resetStageRuntime() {
  head = 0;
  count = 0;
  suppressed = 0;
  runtimeMap = new WeakMap();
}