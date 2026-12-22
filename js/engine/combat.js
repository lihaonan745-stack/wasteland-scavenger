// 废土小队：职业属性、全自动挂机战斗、撤退休整、区域/层数推进、刷宝掉落
// 纯逻辑零 DOM；回合制离散事件（1 回合 = 1 秒），离线与在线共用同一套引擎

import { ZONES, COMBAT_TIMING, getEnemyTemplate } from '../config/zones.js';
import { CLASSES, CLASS_ORDER, SLOTS, getItemStats, itemName } from '../config/gear.js';
import { TECH_MAP } from '../config/tech.js';
import {
  MEMBER_NAMES, getMaxSurvivors, nextRandom, randRange, randInt, pickRandom, pushLog, cloneState,
} from './state.js';
import { getMods, getRates, addResource, getTalent, hasAuto, getPhase } from './economy.js';
import { generateItem, grantItem } from './loot.js';
import {
  pushStageEvent, getStageRuntime, finishAirdrop, getFocusTargetIndex, getFocusEnemyIndex,
  setFocusEnemyIndex, getCampDefenses,
  STAGE_TAP_COOLDOWN, withoutStageEvents,
} from './stage.js';
import { getHordeFlareMult } from './horde.js';

// 当前小队槽位：初始 1；扩编科技 +1；通关 T1（荒废便利店 BOSS）+1；满编科技 +1
export function getSquadSlots(state) {
  const has = (id) => (state.techs || []).includes(id);
  let slots = 1;
  if (has('squad_expand_2')) slots++;
  if (state.progress.bossCleared[0]) slots++;
  if (has('squad_expand_4')) slots++;
  return Math.min(4, slots);
}

// 同步队员列表与槽位（新队员入队），并初始化战斗生命
export function syncSquad(state) {
  const need = getSquadSlots(state);
  let changed = false;
  const defaults = ['ranger', 'tank', 'medic', 'scavenger'];
  while (state.squad.members.length < need) {
    const i = state.squad.members.length;
    const id = `m${state.squad.nextId++}`;
    state.squad.members.push({
      id, name: MEMBER_NAMES[i % MEMBER_NAMES.length], cls: defaults[i] || 'ranger',
      gear: { weapon: null, armor: null, trinket: null, chip: null },
    });
    delete state.combat.hp[id];
    changed = true;
    pushLog(state, `👥 新队员「${MEMBER_NAMES[i % MEMBER_NAMES.length]}」加入小队！（${(CLASSES[defaults[i] || 'ranger']).name}）`, 'good');
  }
  if (changed) ensureHp(state);
  return changed;
}

export function getMemberStats(state, member, mods = getMods(state)) {
  const cls = CLASSES[member.cls] || CLASSES.ranger;
  let atk = cls.atk, hp = cls.hp, crit = cls.crit, loot = cls.loot, heal = cls.heal;
  for (const slot of SLOTS) {
    const item = member.gear && member.gear[slot];
    if (!item) continue;
    const st = getItemStats(item, mods.enhancePowerMult);
    atk += st.atk || 0;
    hp += st.hp || 0;
    crit += st.crit || 0;
    loot += st.loot || 0;
  }
  atk = +(atk * mods.squadAtkMult).toFixed(2);
  const maxHp = Math.max(10, Math.round(hp * mods.squadHpMult));
  crit = Math.min(0.85, Math.max(0, crit + mods.squadCritAdd));
  const healAmt = cls.heal > 0 ? +((cls.heal + atk * 0.35) * mods.healMult).toFixed(2) : 0;
  return {
    id: member.id, name: member.name, cls: cls.id, clsName: cls.name, icon: cls.icon, desc: cls.desc,
    atk, maxHp, crit: +crit.toFixed(3), loot: +loot.toFixed(3), def: cls.def, heal: healAmt, taunt: cls.taunt,
  };
}

export function getSquadStats(state, mods = getMods(state)) {
  const members = state.squad.members.map(m => getMemberStats(state, m, mods));
  let atk = 0, hp = 0, critW = 0, loot = 0, heal = 0, power = 0;
  for (const m of members) {
    atk += m.atk; hp += m.maxHp; critW += m.crit * m.atk; loot += m.loot; heal += m.heal;
    power += m.atk * 4 + m.maxHp * 0.5 + m.crit * 120 + m.loot * 60;
  }
  return {
    members,
    count: members.length,
    atk: +atk.toFixed(1),
    hp,
    avgCrit: atk > 0 ? +(critW / atk).toFixed(3) : 0,
    loot: +loot.toFixed(3),
    heal: +heal.toFixed(1),
    power: Math.round(power),
    dropChanceMult: +(mods.dropChanceMult * mods.lootQtyMult * (1 + loot)).toFixed(3),
  };
}

// 保证每名队员都有合法生命值：只初始化缺失/非法值，绝不把本场已倒地（hp <= 0）的队员偷偷回满
// 全员满血仅通过 healAll=true 在 resetEncounter（进入新遭遇）与休整结束时触发
export function ensureHp(state, healAll = false) {
  const mods = getMods(state);
  const hp = state.combat.hp;
  for (const m of state.squad.members) {
    const max = getMemberStats(state, m, mods).maxHp;
    if (healAll) hp[m.id] = max;
    else if (hp[m.id] == null || !Number.isFinite(hp[m.id])) hp[m.id] = max;
    else hp[m.id] = Math.max(0, Math.min(max, hp[m.id]));
  }
  // 清理已离队成员
  const ids = new Set(state.squad.members.map(m => m.id));
  for (const k of Object.keys(hp)) if (!ids.has(k)) delete hp[k];
}

function autoAdvanceOn(state, mods) {
  return mods.autoAdvance && state.settings.autoAdvance !== false;
}

// 自动推进是否允许进入 (nextZone, nextFloor)：
// 若上次在该层连续受挫，会先回退一层刷装备；直到小队战力提升 8% 以上才重新挑战
function canAutoAdvanceTo(prog, power, nextZone, nextFloor) {
  const b = prog.blocked;
  if (!b) return true;
  if (power >= b.power * 1.08) { prog.blocked = null; return true; }
  if (nextZone < b.zone) return true;
  if (nextZone === b.zone && nextFloor < b.floor) return true;
  return false;
}

// 开始一场遭遇战
export function startEncounter(state, carry = 0) {
  const c = state.combat;
  const prog = state.progress;
  const zoneIdx = Math.max(0, Math.min(5, prog.zone));
  const floor = Math.max(1, Math.min(10, prog.floor));
  const zone = ZONES[zoneIdx];
  const tpl = getEnemyTemplate(zoneIdx, floor);
  if (tpl.isBoss) {
    c.enemies = [{ name: zone.boss.name, icon: zone.boss.icon, hp: tpl.hp, maxHp: tpl.hp, atk: tpl.atk, boss: true }];
    c.boss = true;
  } else {
    const list = [];
    for (let i = 0; i < tpl.count; i++) {
      const e = pickRandom(state, zone.enemies);
      list.push({ name: e.name, icon: e.icon, hp: tpl.hp, maxHp: tpl.hp, atk: tpl.atk, boss: false });
    }
    c.enemies = list;
    c.boss = false;
  }
  c.mode = 'fight';
  c.round = 0;
  c.timer = COMBAT_TIMING.roundSec + carry;
  ensureHp(state);
  pushStageEvent({ type: 'engage', boss: tpl.isBoss, count: tpl.isBoss ? 1 : tpl.count, zone: zone.id, floor });
  if (tpl.isBoss) {
    pushStageEvent({ type: 'bossSpawn', name: zone.boss.name, hp: tpl.hp, maxHp: tpl.hp, zone: zone.id, floor });
  }
}

// 击杀掉落：资源 + 装备（走自动分解/入包逻辑）
export function grantKillLoot(state, zoneIdx, floor, isBoss, mods) {
  const zone = ZONES[zoneIdx];
  const mult = isBoss ? zone.bossLootMult : 1;
  // 技师与装备掉落加成：提高掉落数量
  let squadLoot = 0;
  for (const m of state.squad.members) {
    const cls = CLASSES[m.cls] || CLASSES.ranger;
    squadLoot += cls.loot;
    for (const slot of SLOTS) {
      const it = m.gear && m.gear[slot];
      if (it) squadLoot += getItemStats(it, mods.enhancePowerMult).loot || 0;
    }
  }
  const qtyMult = mods.lootQtyMult * (1 + squadLoot);
  const gained = {};
  for (const res of ['scrap', 'food', 'water', 'power', 'parts', 'data', 'chips']) {
    const range = zone.loot[res];
    if (!range || range[1] <= 0) continue;
    const amt = randRange(state, range[0], range[1]) * mult * qtyMult;
    if (amt > 0) { addResource(state, res, amt); gained[res] = +(amt).toFixed(2); }
  }
  const items = [];
  const drops = isBoss ? 2 : 1;
  for (let d = 0; d < drops; d++) {
    const chance = isBoss ? 1 : Math.min(1, zone.dropChance * mods.dropChanceMult);
    const roll = nextRandom(state);
    if (isBoss || roll < chance) {
      const item = generateItem(state, { tier: zone.tier, boss: isBoss, mods });
      const r = grantItem(state, item, { mods });
      if (r.kept) items.push(itemName(item));
      // 稀有装备（蓝/紫/金）掉落到舞台发光提示
      if (item.quality >= 2) {
        pushStageEvent({ type: 'rareDrop', quality: item.quality, name: itemName(item), kept: !!r.kept, boss: !!isBoss });
      }
    }
  }
  // 记录最近一次战利品
  state.combat.lastLoot = { res: gained, items, boss: !!isBoss, at: Date.now() };
  pushStageEvent({ type: 'loot', res: { ...gained }, items: items.slice(), boss: !!isBoss });
  return { gained, items };
}

// 单回合结算
export function combatRound(state) {
  const c = state.combat;
  const mods = getMods(state);
  const stats = state.squad.members.map(m => getMemberStats(state, m, mods));
  const hpMap = c.hp;
  ensureHp(state);

  // 1) 小队行动：逐人攻击（暴击独立判定），集火第一个存活敌人
  const enemyHp = c.enemies.map(e => e.hp);
  for (let i = 0; i < stats.length; i++) {
    const m = stats[i];
    if ((hpMap[m.id] || 0) <= 0) continue;
    const crit = nextRandom(state) < m.crit;
    let dmg = m.atk * (crit ? 1.75 : 1);
    let dealt = 0, targetIdx = -1;
    for (let e = 0; e < enemyHp.length && dmg > 0; e++) {
      if (enemyHp[e] <= 0) continue;
      const take = Math.min(enemyHp[e], dmg);
      enemyHp[e] -= take;
      dmg -= take;
      if (take > 0) { dealt += take; if (targetIdx < 0) targetIdx = e; }
    }
    if (dealt > 0) {
      pushStageEvent({ type: 'attack', memberId: m.id, cls: m.cls, crit, dmg: +dealt.toFixed(2), target: targetIdx });
    }
  }
  for (let e = 0; e < c.enemies.length; e++) c.enemies[e].hp = Math.max(0, enemyHp[e]);

  // 2) 胜利判定
  if (c.enemies.every(e => e.hp <= 0)) {
    onVictory(state, mods);
    return;
  }

  // 3) 敌人行动：重装护卫有 60% 概率吸引仇恨，其余随机选目标
  const tank = stats.find(s => s.taunt > 0);
  for (const enemy of c.enemies) {
    if (enemy.hp <= 0) continue;
    const alive = stats.filter(s => (hpMap[s.id] || 0) > 0);
    if (alive.length === 0) break;
    let target;
    const tankAlive = tank && (hpMap[tank.id] || 0) > 0;
    if (tankAlive && nextRandom(state) < tank.taunt) target = tank;
    else target = alive[Math.min(alive.length - 1, Math.floor(nextRandom(state) * alive.length))];
    const dmg = enemy.atk * (1 - target.def / (target.def + 60));
    hpMap[target.id] = Math.max(0, (hpMap[target.id] || 0) - dmg);
  }

  // 4) 全队倒地 → 撤退休整（绝不死亡）
  const anyAlive = stats.some(s => (hpMap[s.id] || 0) > 0);
  if (!anyAlive) {
    onWipe(state, mods);
    return;
  }

  // 5) 医官治疗：每名存活医官治疗生命比例最低的队友
  for (const m of stats) {
    if (m.heal <= 0 || (hpMap[m.id] || 0) <= 0) continue;
    let low = null, lowRatio = Infinity;
    for (const s of stats) {
      const cur = hpMap[s.id] || 0;
      if (cur <= 0) continue;
      const ratio = cur / s.maxHp;
      if (ratio < lowRatio - 1e-9) { lowRatio = ratio; low = s; }
    }
    if (low && lowRatio < 1) {
      const before = hpMap[low.id] || 0;
      hpMap[low.id] = Math.min(low.maxHp, before + m.heal);
      const healed = hpMap[low.id] - before;
      if (healed > 1e-6) {
        pushStageEvent({ type: 'heal', memberId: m.id, targetId: low.id, amount: +healed.toFixed(2) });
      }
    }
  }

  c.round += 1;
}

function onVictory(state, mods) {
  const c = state.combat;
  const prog = state.progress;
  const zoneIdx = prog.zone;
  const floor = prog.floor;
  const isBoss = c.boss;
  const zone = ZONES[zoneIdx];
  const killedName = (c.enemies || []).map(e => e.name).filter(Boolean)[0] || '';

  state.runStats.kills += 1;
  state.stats.lifetimeKills += 1;
  c.killsThisSession = (c.killsThisSession || 0) + 1;
  c.wipeStreak = 0;

  grantKillLoot(state, zoneIdx, floor, isBoss, mods);
  pushStageEvent({ type: 'kill', name: killedName, boss: isBoss, zone: zone.id, floor });

  // 战后恢复：倒地者以 30% 生命复起，存活者恢复 12% 最大生命
  const stats = state.squad.members.map(m => getMemberStats(state, m, mods));
  for (const s of stats) {
    const cur = c.hp[s.id] || 0;
    if (cur <= 0) c.hp[s.id] = Math.max(1, Math.round(s.maxHp * COMBAT_TIMING.reviveHpPct));
    else c.hp[s.id] = Math.min(s.maxHp, cur + s.maxHp * COMBAT_TIMING.winHealPct);
  }

  if (isBoss) {
    state.runStats.bossKills += 1;
    const firstClear = !prog.bossCleared[zoneIdx];
    if (firstClear) {
      prog.bossCleared[zoneIdx] = true;
      let cleared = 0;
      for (let z = 0; z < 6; z++) { if (prog.bossCleared[z]) cleared++; else break; }
      prog.zonesCleared = cleared;
      state.stats.maxZoneThisRun = Math.max(state.stats.maxZoneThisRun || 0, cleared);
      state.meta.bestZoneCleared = Math.max(state.meta.bestZoneCleared || 0, cleared);
      state.meta.codex.zones[zone.id] = true;
      // v4.3 首次突破 T4 / T5 / T6：一次性辐尘奖励 +6 / +10 / +16（跨存档永久只发一次）
      const tierNo = zoneIdx + 1;
      if (tierNo >= 4 && tierNo <= 6) {
        if (!state.meta) state.meta = {};
        if (!state.meta.frontierBonus || typeof state.meta.frontierBonus !== 'object') {
          state.meta.frontierBonus = { 4: false, 5: false, 6: false };
        }
        if (!state.meta.frontierBonus[tierNo]) {
          const bonus = tierNo === 4 ? 6 : tierNo === 5 ? 10 : 16;
          state.meta.frontierBonus[tierNo] = true;
          state.resources.dust = (state.resources.dust || 0) + bonus;
          state.meta.dustEarned = (state.meta.dustEarned || 0) + bonus;
          pushLog(state, `☢️ 首次突破 T${tierNo}「${zone.name}」：额外获得 +${bonus} 辐尘核心（已计入历史累计）`, 'gold');
        }
      }
      if (state.survivors < getMaxSurvivors(state)) {
        state.survivors += 1;
        pushLog(state, `🧍 通关「${zone.name}」，1 名幸存者慕名加入营地（人口 ${state.survivors}）`, 'good');
      }
      pushLog(state, `🏆 首次击败「${zone.boss.name}」！${zoneIdx < 5 ? `新区域「${ZONES[zoneIdx + 1].name}」已解锁` : '0 号避难所深层已通关！'}`, 'good');
    } else {
      pushLog(state, `🏆 再次击败「${zone.boss.name}」`, 'good');
    }
    if (zoneIdx < 5) {
      prog.maxFloorByZone[zoneIdx + 1] = Math.max(1, prog.maxFloorByZone[zoneIdx + 1]);
      let leading = 0;
      for (let z = 0; z < 6; z++) { if (prog.bossCleared[z]) leading++; else break; }
      prog.unlockedZones = Math.min(6, leading + 1);
      const power = getSquadStats(state, mods).power;
      if (autoAdvanceOn(state, mods)) {
        if (canAutoAdvanceTo(prog, power, zoneIdx + 1, 1)) {
          prog.zone = zoneIdx + 1;
          prog.floor = 1;
        } else {
          // 下一区尚有压力：留在本区 BOSS 层继续刷装备，直到战力提升 8%
          prog.floor = 10;
        }
      }
    } else {
      // 终局 BOSS：留在第 10 层反复刷取金装
      prog.floor = 10;
    }
  } else {
    prog.maxFloorByZone[zoneIdx] = Math.max(prog.maxFloorByZone[zoneIdx] || 0, Math.min(10, floor + 1));
    if (autoAdvanceOn(state, mods)) {
      const power = getSquadStats(state, mods).power;
      if (canAutoAdvanceTo(prog, power, zoneIdx, Math.min(10, floor + 1))) {
        prog.floor = Math.min(10, floor + 1);
      }
    }
  }

  c.mode = 'search';
  c.timer = COMBAT_TIMING.searchSec;
  c.enemies = [];
  c.round = 0;
  c.boss = false;
}

function onWipe(state, mods) {
  const c = state.combat;
  const prog = state.progress;
  state.runStats.wipes += 1;
  c.wipeStreak = (c.wipeStreak || 0) + 1;
  c.killsThisSession = 0;

  // 补给降效时休整时间翻倍（10s → 20s）
  const rates = getRates(state, mods);
  const baseRest = rates.eff < 1 ? COMBAT_TIMING.restPenaltySec : COMBAT_TIMING.restSec;
  const restSec = Math.max(2, +(baseRest * mods.restMult).toFixed(2));
  c.mode = 'rest';
  c.timer = restSec;
  c.enemies = [];
  c.round = 0;
  c.boss = false;
  pushStageEvent({ type: 'wipe', restSec, zone: ZONES[prog.zone]?.id || '' });
  // 休整期间保持全员倒地真实血量（hp=0），休整结束后的再出击由 stepCombat 的 rest 分支统一回满

  let fellBack = false;
  if (autoAdvanceOn(state, mods)) {
    const wipedZone = prog.zone;
    const wipedFloor = prog.floor;
    const power = getSquadStats(state, mods).power;
    const stepBack = c.wipeStreak >= 2 ? 2 : 1;
    if (prog.floor > 1) {
      prog.floor = Math.max(1, prog.floor - stepBack);
      fellBack = true;
    } else if (prog.zone > 0) {
      prog.zone -= 1;
      prog.floor = Math.max(1, Math.min(prog.maxFloorByZone[prog.zone] || 1, 9));
      fellBack = true;
    }
    if (fellBack) {
      prog.blocked = { zone: wipedZone, floor: wipedFloor, power };
      c.wipeStreak = 0;
      pushLog(state, `🧭 小队受挫，回退至「${ZONES[prog.zone].name} 第 ${prog.floor} 层」刷装备（战力 +8% 后自动再挑战）`, 'warn');
    }
  }
  if (!fellBack) {
    pushLog(state, `💤 小队全员倒地，自动撤回营地休整 ${restSec}s 后满血再出击（不会有人死亡）`, 'warn');
  }
}

// 战斗步骤：推进计时器并结算
export function stepCombat(state, dt) {
  const c = state.combat;
  c.timer -= dt;
  let guard = 0;
  while (c.timer <= 1e-9 && guard++ < 60) {
    if (c.mode === 'rest') {
      ensureHp(state, true);
      c.mode = 'search';
      c.timer += COMBAT_TIMING.searchSec;
      pushStageEvent({ type: 'sortie', zone: ZONES[state.progress.zone]?.id || '' });
    } else if (c.mode === 'search') {
      startEncounter(state, Math.min(0, c.timer));
      if (c.mode === 'fight' && c.timer > 1e-9) break;
    } else {
      combatRound(state);
      if (c.mode === 'fight') c.timer += COMBAT_TIMING.roundSec;
      else if (c.timer < 0) c.timer = 0;
    }
  }
  if (!Number.isFinite(c.timer) || c.timer < 0) c.timer = 0;
}

// ===== v4.0 Phase 1：手痒轻点击补刀（纯附加操作，不影响自动挂机与离线模拟） =====
// 仅在战斗进行中（非休整/非搜刮）且距上次点击 ≥ 0.3s 生效，对首个存活丧尸造成轻伤害；
// 若因此击杀全部敌人，正常走 onVictory 结算战利品与推进。
export function tapZombie(state, now = Date.now()) {
  const c = state && state.combat;
  if (!c || c.mode !== 'fight') return { ok: false, reason: '当前不在战斗中' };
  const enemies = Array.isArray(c.enemies) ? c.enemies : [];
  const rt = getStageRuntime(state);
  // v4.1：优先补刀集火目标；若集火目标已死/越界则自动回退第一只存活丧尸
  let idx = getFocusTargetIndex(state);
  if (idx < 0) idx = enemies.findIndex(e => e && e.hp > 0);
  if (idx < 0) return { ok: false, reason: '没有可攻击的丧尸' };
  // now 接受毫秒时间戳（默认 Date.now()）；内部按秒计节流，冷却 0.3s
  const nowSec = (Number.isFinite(now) ? now : Date.now()) / 1000;
  if (rt && nowSec - rt.tapAt < STAGE_TAP_COOLDOWN - 1e-9) {
    return { ok: false, reason: '冷却中', cooldown: +(STAGE_TAP_COOLDOWN - (nowSec - rt.tapAt)).toFixed(3) };
  }
  if (rt) { rt.tapAt = nowSec; rt.tapCount = (rt.tapCount || 0) + 1; }
  const mods = getMods(state);
  const squad = getSquadStats(state, mods);
  // v4.2：照明弹期间手点补刀伤害 ×2（常规状态恒为 1，零漂移）
  const flareMult = getHordeFlareMult(state);
  const dmg = Math.max(3, Math.round(squad.atk * 0.35 * flareMult));
  const enemy = enemies[idx];
  const take = Math.min(enemy.hp, dmg);
  enemy.hp = Math.max(0, enemy.hp - dmg);
  const killed = enemy.hp <= 0;
  pushStageEvent({ type: 'playerTap', dmg, dealt: +take.toFixed(2), target: idx, name: enemy.name, killed });
  let victory = false;
  if (enemies.every(e => !e || e.hp <= 0)) {
    onVictory(state, mods);
    victory = true;
  }
  return { ok: true, dmg, dealt: +take.toFixed(2), killed, victory, target: idx, enemyName: enemy.name, flareMult };
}

// ===== v4.0 Phase 1：在线空投补给箱领取（每个空投箱仅可领取一次） =====
// 奖励：约 30~60 秒当前废料产出的废料 + 少量食物/净水 + 1~2 芯片（按当前 Phase 温和缩放）
export function claimAirdrop(state) {
  const rt = getStageRuntime(state);
  const a = rt && rt.airdrop;
  if (!a || !a.active) return { ok: false, reason: '空投箱已消失' };
  const id = a.id;
  finishAirdrop(state, 'claimed'); // 先置为已关闭，确保绝不可重复领取
  const rates = getRates(state);
  const phase = getPhase(state);
  const durSec = 30 + Math.random() * 30; // 约 30~60 秒当前废料产出
  const scrap = Math.max(8, Math.round((rates.prod.scrap || 0) * durSec));
  const side = 8 + phase * 4;
  const chips = phase >= 3 ? 2 : 1;
  const gains = { scrap, food: side, water: side, chips };
  for (const k of Object.keys(gains)) {
    if (gains[k] > 0) addResource(state, k, gains[k]);
  }
  a.claimed = (a.claimed || 0) + 1;
  a.gains = { ...gains };
  pushStageEvent({ type: 'airdropClaimed', id, gains: { ...gains } });
  return { ok: true, id, gains, phase, durSec: +durSec.toFixed(1) };
}

// 手动切换区域 / 层数（立即中断当前遭遇，重新搜索）
export function selectZone(state, zoneIdx) {
  zoneIdx = Math.floor(zoneIdx);
  if (zoneIdx < 0 || zoneIdx > 5) return { ok: false, reason: '无效区域' };
  if ((state.progress.maxFloorByZone[zoneIdx] || 0) < 1) return { ok: false, reason: '区域尚未解锁' };
  state.progress.zone = zoneIdx;
  state.progress.floor = Math.max(1, Math.min(state.progress.maxFloorByZone[zoneIdx], state.progress.floor));
  state.progress.blocked = null;
  resetEncounter(state);
  const z = ZONES[zoneIdx];
  pushStageEvent({
    type: 'zoneTransition', zoneId: z.id, zoneName: z.name, tier: z.tier,
    floor: state.progress.floor, isBoss: state.progress.floor >= 10,
  });
  return { ok: true, zone: zoneIdx, floor: state.progress.floor, transition: true };
}

export function selectFloor(state, floor) {
  floor = Math.floor(floor);
  const zoneIdx = state.progress.zone;
  const maxF = state.progress.maxFloorByZone[zoneIdx] || 1;
  if (floor < 1 || floor > maxF) return { ok: false, reason: '该层尚未解锁' };
  state.progress.floor = floor;
  state.progress.blocked = null;
  resetEncounter(state);
  const z = ZONES[zoneIdx];
  pushStageEvent({
    type: 'zoneTransition', zoneId: z.id, zoneName: z.name, tier: z.tier,
    floor: state.progress.floor, isBoss: state.progress.floor >= 10,
  });
  return { ok: true, floor, transition: true };
}

export function resetEncounter(state) {
  const c = state.combat;
  c.mode = 'search';
  c.timer = COMBAT_TIMING.frontTravelSec;
  c.enemies = [];
  c.round = 0;
  c.boss = false;
  c.wipeStreak = 0;
  const rt = getStageRuntime(state);
  if (rt) rt.focusEnemyIndex = -1;
  ensureHp(state, true);
}

// 切换职业（原装备保留，生命重置为满）
export function changeClass(state, memberId, clsId) {
  if (!CLASSES[clsId]) return { ok: false, reason: '未知职业' };
  const member = state.squad.members.find(m => m.id === memberId);
  if (!member) return { ok: false, reason: '没有这名队员' };
  member.cls = clsId;
  delete state.combat.hp[member.id];
  ensureHp(state);
  return { ok: true };
}

// 预估每小时收益（克隆当前状态，用同一套战斗引擎采样 300 秒后折算）
export function estimateSquadHourly(state, sampleSec = 300) {
  const sim = cloneState(state);
  syncSquad(sim);
  ensureHp(sim);
  const before = {
    kills: sim.runStats.kills, wipes: sim.runStats.wipes, scrapEarned: sim.runStats.scrapEarned,
    partsEarned: sim.runStats.partsEarned, dataEarned: sim.runStats.dataEarned, chipsEarned: sim.runStats.chipsEarned,
    powerEarned: sim.runStats.powerEarned, foodEarned: sim.runStats.foodEarned, waterEarned: sim.runStats.waterEarned,
    itemsFound: sim.runStats.itemsFound, itemsDismantled: sim.runStats.itemsDismantled,
  };
  const zoneBefore = sim.progress.zone;
  withoutStageEvents(() => {
    for (let t = 0; t < sampleSec; t++) stepCombat(sim, 1);
  });
  const k = 3600 / sampleSec;
  const d = (key) => (sim.runStats[key] - before[key]);
  const wipes = d('wipes');
  const sustain = wipes === 0 ? '稳定farm' : wipes <= 2 ? '偶有压力' : '频繁撤退';
  return {
    sampleSec,
    zone: zoneBefore,
    // 以上字段保持 v3.x 原样，零漂移
    killsPerHour: Math.round(d('kills') * k),
    scrapPerHour: Math.round(d('scrapEarned') * k),
    foodPerHour: Math.round(d('foodEarned') * k),
    waterPerHour: Math.round(d('waterEarned') * k),
    powerPerHour: Math.round(d('powerEarned') * k),
    partsPerHour: Math.round(d('partsEarned') * k),
    dataPerHour: Math.round(d('dataEarned') * k),
    chipsPerHour: Math.round(d('chipsEarned') * k),
    itemsPerHour: +(d('itemsFound') * k).toFixed(1),
    dismantledPerHour: +(d('itemsDismantled') * k).toFixed(1),
    wipesPerHour: Math.round(wipes * k),
    sustain,
  };
}

// v4.0 舞台事件队列 / 空投运行时透传（供主循环、Canvas 与专项测试使用）
export {
  pushStageEvent, getStageEvents, consumeStageEvents, clearStageEvents, stageEventCount,
  withoutStageEvents, getStageRuntime, getAirdropView, spawnAirdrop, tickAirdrop, finishAirdrop,
  resetStageRuntime, STAGE_QUEUE_MAX, STAGE_TAP_COOLDOWN, AIRDROP_LIFE, AIRDROP_MIN_GAP, AIRDROP_MAX_GAP,
  setFocusEnemyIndex, getFocusEnemyIndex, getFocusTargetIndex, getCampDefenses,
} from './stage.js';
