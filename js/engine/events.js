// 无线电电报收件箱：事件投递、选项结算、自动协议 AI
// 纯逻辑零 DOM；所有新事件进入收件箱（最多 5 条未读），绝不强制弹窗

import {
  EVENTS, EVENT_MAP, EVENT_INBOX_MAX, EVENT_MIN_GAP, EVENT_MAX_GAP, EVENT_RETRY_SEC,
  RADIO_PROTOCOLS,
} from '../config/events.js';
import { getMaxSurvivors, nextRandom, randInt, pickRandom, pushLog } from './state.js';
import { canAfford, payCost, addResource, getMods } from './economy.js';
import { generateItem, grantItem } from './loot.js';
import { itemName } from '../config/gear.js';

export function rollEventGap(state) {
  return randInt(state, EVENT_MIN_GAP, EVENT_MAX_GAP);
}

export function pickNewEvent(state) {
  const inInbox = new Set(state.events.inbox.map(e => e.eventId));
  const pool = EVENTS.filter(e => !inInbox.has(e.id));
  const list = pool.length > 0 ? pool : EVENTS;
  return pickRandom(state, list);
}

// 投递一条电报到收件箱
export function deliverEvent(state, eventId) {
  const def = EVENT_MAP[eventId];
  if (!def) return null;
  if (state.events.inbox.length >= EVENT_INBOX_MAX) return null;
  const entry = { uid: state.events.seq++, eventId, arrivedAt: state.runStats.playSec || 0 };
  state.events.inbox.push(entry);
  return entry;
}

// 电报计时器：到点投递；收件箱满则稍后重试；若已解锁 AI 协议则自动处理
export function tickEvents(state, dt) {
  const ev = state.events;
  ev.timer -= dt;
  if (ev.timer > 0) return;
  const mods = getMods(state);
  if (ev.inbox.length >= EVENT_INBOX_MAX) {
    ev.timer = EVENT_RETRY_SEC;
    if (mods.radioAI) autoResolveInbox(state);
    return;
  }
  const def = pickNewEvent(state);
  deliverEvent(state, def.id);
  ev.timer = rollEventGap(state);
  if (mods.radioAI) autoResolveInbox(state);
}

export function canChooseEvent(state, eventId, choiceIdx) {
  const def = EVENT_MAP[eventId];
  if (!def) return false;
  const choice = def.choices[choiceIdx];
  if (!choice) return false;
  return canAfford(state, choice.cost || {});
}

// 应用选项效果（资源、增益、幸存者、装备）
export function applyChoiceEffects(state, choice) {
  if (choice.cost) payCost(state, choice.cost);
  const eff = choice.effects || {};
  if (eff.res) {
    for (const k of Object.keys(eff.res)) addResource(state, k, eff.res[k]);
  }
  if (Array.isArray(eff.buffs)) {
    for (const b of eff.buffs) {
      state.buffs.push({ stat: b.stat, mult: b.mult, sec: b.sec });
    }
    if (state.buffs.length > 20) state.buffs.splice(0, state.buffs.length - 20);
  }
  if (eff.survivor) {
    state.survivors = Math.min(getMaxSurvivors(state), state.survivors + eff.survivor);
  }
  if (eff.item) {
    const mods = getMods(state);
    const item = generateItem(state, {
      quality: eff.item.quality,
      tier: eff.item.tier || Math.min(6, (state.progress.zone || 0) + 1),
      mods,
    });
    const r = grantItem(state, item, { mods });
    eff._grantedItem = r.kept ? itemName(item) : null;
  }
}

// 玩家在收件箱里打开电报并作出选择
export function resolveEventChoice(state, uid, choiceIdx) {
  const idx = state.events.inbox.findIndex(e => e.uid === uid);
  if (idx < 0) return { ok: false, reason: '电报已处理或不存在' };
  const entry = state.events.inbox[idx];
  const def = EVENT_MAP[entry.eventId];
  if (!def) { state.events.inbox.splice(idx, 1); return { ok: false, reason: '未知电报' }; }
  const choice = def.choices[choiceIdx];
  if (!choice) return { ok: false, reason: '无效选项' };
  if (!canAfford(state, choice.cost || {})) return { ok: false, reason: '资源不足' };
  applyChoiceEffects(state, choice);
  state.events.inbox.splice(idx, 1);
  state.events.history.push({ eventId: def.id, choice: choiceIdx, tag: choice.tag });
  if (state.events.history.length > 20) state.events.history.splice(0, state.events.history.length - 20);
  state.runStats.eventsResolved += 1;
  if (state._capture) state._capture.eventsResolved = (state._capture.eventsResolved || 0) + 1;
  pushLog(state, `📻 ${def.title}：${choice.label}（${choice.preview}）`, 'good');
  return { ok: true, eventId: def.id, choice: choice.label, preview: choice.preview };
}

// AI 协议为某条电报挑选选项：按协议顺序找第一个付得起的选项，兜底选免费选项
export function chooseAIIndex(state, def, protocol) {
  const order = protocol === 'bold' ? ['bold', 'balanced', 'safe']
    : protocol === 'safe' ? ['safe', 'balanced', 'bold']
      : ['balanced', 'safe', 'bold'];
  for (const tag of order) {
    const i = def.choices.findIndex(c => c.tag === tag);
    if (i >= 0 && canAfford(state, def.choices[i].cost || {})) return i;
  }
  const free = def.choices.findIndex(c => !c.cost || Object.keys(c.cost).length === 0);
  return free >= 0 ? free : 0;
}

// 无线电自动协议：处理收件箱里所有电报
export function autoResolveInbox(state, protocol = null) {
  const mods = getMods(state);
  if (!mods.radioAI) return 0;
  const proto = RADIO_PROTOCOLS[protocol] ? protocol : state.settings.radioProtocol;
  let n = 0;
  let guard = 0;
  while (state.events.inbox.length > 0 && guard++ < 20) {
    const entry = state.events.inbox[0];
    const def = EVENT_MAP[entry.eventId];
    if (!def) { state.events.inbox.shift(); continue; }
    const idx = chooseAIIndex(state, def, proto);
    const r = resolveEventChoice(state, entry.uid, idx);
    if (!r.ok) state.events.inbox.shift();
    else n++;
  }
  return n;
}

// 检查是否有 AI 可处理的新电报（例如刚研究出无线电自动协议后立即清理收件箱）
export function flushAutoEvents(state) {
  if (!getMods(state).radioAI) return 0;
  if (state.events.inbox.length === 0) return 0;
  return autoResolveInbox(state);
}
