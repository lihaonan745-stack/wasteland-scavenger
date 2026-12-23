// 《废土拾荒》v3.0 入口：存档读取 → 离线补产 → 启动 UI 与 250ms 主循环
// 存盘：每 5 秒节流 + visibilitychange / beforeunload / pagehide；切回前台补算离线

import {
  SAVE_KEY, createInitialState, cloneState, pushLog,
} from './engine/state.js';
import {
  getMods, buyBuilding, manualBoost, addJobCount, autoBalanceJobs, hasAuto, getRates, addResource,
  recruitSurvivor, setCampMode, buyWonder, refineScrap, convertSupplyToChips, setConverterAuto,
} from './engine/economy.js';
import {
  tick, advanceState, researchTech, checkPrestige, calcDustGain, prestige, buyTalent, buyArkCore, setRadioProtocol,
} from './engine/game.js';
import {
  selectZone, selectFloor, changeClass, syncSquad, ensureHp, estimateSquadHourly,
  tapZombie, claimAirdrop, tickAirdrop, spawnAirdrop, getAirdropView,
  setFocusEnemyIndex, getFocusEnemyIndex, getCampDefenses,
} from './engine/combat.js';
import {
  equipItem, equipBest, dismantleItem, enhanceChip, setAutoDismantle, findItem, itemName,
} from './engine/loot.js';
import { resolveEventChoice, canChooseEvent } from './engine/events.js';
import { simulateOffline } from './engine/offline.js';
import {
  loadGame, saveGame, createWebStorage, clearSave,
} from './engine/save.js';
import {
  getHordeView, tickHorde, startHorde, useMolotov, useFlare,
} from './engine/horde.js';
import {
  getHeroicsView, tickHeroics, fireUltimate, setHeroRage,
} from './engine/heroics.js';
import { RESOURCES } from './config/resources.js';
import { GOALS, goalDone, goalTitle } from './config/goals.js';
import { QUALITIES, itemScore, getItemStats } from './config/gear.js';
import { initScene, updateScene } from './ui/scene.js';
import { initStageCanvas, getStageDebug } from './ui/stage-canvas.js';
import { initIcons } from './ui/icons.js';
import { initRenderer, render as renderUI, invalidateEstimate, notifyPurchaseFeedback } from './ui/renderer.js';
import {
  initModals, showOfflineReport, showInbox, showEventModal, showSettings, showWelcome, showConfirm, showGuide, closeModal, isModalOpen,
} from './ui/modals.js';
import {
  initAudio, setSoundEnabled, suspendAudio, resumeAudio, sfx, getAudioDebug,
} from './ui/audio.js';

const OFFLINE_MIN_REPORT_SEC = 60; // 离线超过 60 秒才弹战报
const MAX_OFFLINE_CALC_SEC = 30 * 24 * 3600; // 防止改系统时间导致离谱补产

let storage = null;
let state = null;
let loadResult = null;
let pendingOffline = null;
let toastHost = null;
let audioUnlocked = false;
let lastBossKey = '';
let lastAirdropActive = false;
let hordeWasActive = false;
let lastSaveAt = 0;
let lastRemindAt = 0;
let lastFrame = 0;
let hiddenAt = 0;
let booted = false;

// ===== 轻提示 =====
function toast(msg, cls = '') {
  if (!toastHost) toastHost = document.getElementById('toast-host');
  if (!toastHost) return;
  const el = document.createElement('div');
  el.className = `toast ${cls || ''}`.trim();
  el.textContent = msg;
  toastHost.appendChild(el);
  while (toastHost.childNodes.length > 4) toastHost.removeChild(toastHost.firstChild);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 280);
  }, 2200);
}

// 血月守城结束提示（胜利：简洁庆祝；失守：零惩罚安全撤回）
function afterHordeView(view) {
  if (!view) return;
  if (hordeWasActive && !view.active && view.lastResult) {
    if (view.lastResult === 'victory' && view.lastReward) {
      const r = view.lastReward;
      sfx('good');
      toast(`🩸 血月守城胜利！击杀 ${r.kills} · ${r.item.name} · 废料 +${r.scrap} · 芯片 +${r.chips}`, 'gold');
    } else if (view.lastResult === 'defeat') {
      toast('🌒 防线失守：小队安全撤回常规挂机（零死亡惩罚）', '');
      sfx('error');
    }
  }
  hordeWasActive = !!view.active;
}

// ===== 存盘（节流 + 即时）=====
function saveNow() {
  if (!state || !storage) return false;
  try {
    state.lastTick = Date.now();
    return saveGame(state, storage, Date.now());
  } catch (e) {
    return false;
  }
}

// ===== 原生推送桥接（APP 内生效；网页环境无 AndroidBridge 自动跳过）=====
const pushBridge = (typeof window !== 'undefined' && window.AndroidBridge && typeof window.AndroidBridge.schedule === 'function')
  ? window.AndroidBridge : null;

function scheduleReminders() {
  if (!pushBridge || !state) return;
  try {
    const chk = checkPrestige(state);
    if (chk.eligible) {
      pushBridge.schedule(1, '☄️ 大迁徙就绪', `方舟已备好火种，可获得 ${calcDustGain(state)} 枚辐尘核心`, 5);
    } else pushBridge.schedule(1, '', '', 0);
    if (state.events.inbox.length > 0) {
      pushBridge.schedule(2, '📻 无线电有新电报', `收件箱有 ${state.events.inbox.length} 条未读电报，回营地看看`, 10);
    } else pushBridge.schedule(2, '', '', 0);
    const mods = getMods(state);
    pushBridge.schedule(3, '🌙 离线补给站', `离线补产上限 ${mods.offlineCapHours} 小时（效率 ${Math.round(mods.offlineEff * 100)}%），回来收菜吧`, 3600);
  } catch (e) { /* 原生桥接异常不影响游戏 */ }
}

// ===== 音效开关 =====
function toggleSound() {
  state.settings.sound = !state.settings.sound;
  setSoundEnabled(state.settings.sound);
  if (!audioUnlocked) { audioUnlocked = true; initAudio(state.settings.sound); }
  return { ok: true, sound: state.settings.sound };
}

// ===== 装备辅助 =====
function equipToBestMember(itemId) {
  const item = state.inventory.find(it => it.id === itemId);
  if (!item) return { ok: false, reason: '装备不在背包中' };
  const mods = getMods(state);
  let best = null, bestGain = -Infinity;
  for (const m of state.squad.members) {
    const cur = m.gear[item.slot];
    const gain = itemScore(item, m.cls, mods.enhancePowerMult) - (cur ? itemScore(cur, m.cls, mods.enhancePowerMult) : -1);
    if (gain > bestGain) { bestGain = gain; best = m; }
  }
  if (!best) return { ok: false, reason: '没有可穿戴的队员' };
  return equipItem(state, best.id, itemId);
}

function dismantleJunk() {
  const mods = getMods(state);
  let count = 0, chips = 0, parts = 0;
  for (const item of [...state.inventory]) {
    let worseForAll = true;
    for (const m of state.squad.members) {
      const cur = m.gear[item.slot];
      if (!cur) { worseForAll = false; break; }
      if (itemScore(item, m.cls, mods.enhancePowerMult) > itemScore(cur, m.cls, mods.enhancePowerMult) + 1e-6) {
        worseForAll = false; break;
      }
    }
    if (!worseForAll) continue;
    const r = dismantleItem(state, item.id);
    if (r.ok) { count++; chips += r.yield.chips; parts += r.yield.parts; }
  }
  return { count, chips, parts };
}

function doPrestige() {
  const r = prestige(state, Date.now());
  if (!r.ok) { toast(r.reason || '尚未达成大迁徙条件', 'bad'); sfx('error'); return r; }
  state = r.state;
  saveNow();
  invalidateEstimate();
  updateScene(state);
  renderUI(state);
  sfx('prestige');
  toast(`大迁徙完成！获得 ${r.dust} 枚辐尘核心（第 ${state.prestigeCount} 次迁徙）`, 'gold');
  return { ok: true, dust: r.dust };
}

// ===== 统一动作分发（renderer 与 modals 共用）=====
function handleAction(action, payload = {}) {
  let res = { ok: false };
  switch (action) {
    case 'buyBuilding': {
      const r = buyBuilding(state, payload.id, state.settings.buyAmount || 'x1');
      if (r.ok) {
        sfx('build');
        const defName = { greenhouse: '温室菜棚', well: '深井水站', scrapyard: '废料拆解场', wind: '风能电站', partsFactory: '零件加工厂', research: '科研观测站', tactical: '战术整备室', ark: '方舟奇观工程' }[payload.id] || payload.id;
        toast(`▲ ${defName} 升至 Lv.${r.level}${r.count > 1 ? `（连升 ${r.count} 级）` : ''}`, 'ok');
        // v4.3.1：卡片高光 + 漂浮扣料明细 + 顶部资源扣料脉冲（展示层联动反馈）
        notifyPurchaseFeedback({ type: 'building', id: payload.id, level: r.level, count: r.count, spent: r.cost || {} });
      } else if (r.reason && r.reason !== '资源不足') toast(r.reason, 'bad');
      else sfx('error');
      res = r; break;
    }
    case 'boost': {
      const r = manualBoost(state, payload.id);
      if (r.ok) {
        sfx('boost');
        toast(`抢收成功：+${Math.round(r.amount * 10) / 10} ${RESOURCES[r.res]?.name || ''}`, 'ok');
      } else if (r.reason) { toast(r.reason, ''); sfx('error'); }
      res = r; break;
    }
    case 'jobDelta': {
      const changed = addJobCount(state, payload.job, payload.delta);
      res = { ok: true, changed };
      break;
    }
    case 'autoBalance': {
      const r = autoBalanceJobs(state);
      if (r.ok) { sfx('good'); toast('已按当前瓶颈自动均衡人力', 'ok'); }
      else { toast(r.reason, 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'setBuyMode': {
      if (['x1', 'x10', 'max'].includes(payload.mode)) {
        state.settings.buyAmount = payload.mode;
        sfx('click');
        res = { ok: true };
      }
      break;
    }
    case 'selectZone': {
      const r = selectZone(state, payload.zone);
      if (!r.ok) toast(r.reason, 'bad');
      else { sfx('click'); invalidateEstimate(); }
      res = r; break;
    }
    case 'selectFloor': {
      const r = selectFloor(state, payload.floor);
      if (!r.ok) toast(r.reason, 'bad');
      else { sfx('click'); invalidateEstimate(); }
      res = r; break;
    }
    case 'setAutoAdvance': {
      if (!hasAuto(state, 'advance')) { toast('尚未研究「自动推进」科技', 'bad'); sfx('error'); res = { ok: false }; break; }
      state.settings.autoAdvance = !!payload.value;
      invalidateEstimate();
      res = { ok: true };
      break;
    }
    case 'changeClass': {
      const member = payload.memberId
        ? state.squad.members.find(m => m.id === payload.memberId)
        : state.squad.members[payload.slot];
      if (!member) break;
      const r = changeClass(state, member.id, payload.cls);
      if (r.ok) { sfx('click'); invalidateEstimate(); }
      res = r; break;
    }
    case 'researchTech': {
      const r = researchTech(state, payload.id);
      if (r.ok) {
        sfx('tech');
        toast(`研究完成：${r.tech.name}`, 'ok');
        if (payload.id === 'auto_dismantle') toast('现可在「装备」页开启蓝装自动分解', '');
        invalidateEstimate();
      } else { toast(r.reason, 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'equipBest': {
      const r = equipBest(state);
      if (r.ok) {
        if (r.changed > 0) { sfx('equip'); toast(`已为队员换上 ${r.changed} 件更强装备`, 'ok'); }
        else { sfx('click'); toast('当前已是背包里最强的配置', ''); }
        invalidateEstimate();
      }
      res = r; break;
    }
    case 'equipItem': {
      const item = state.inventory.find(it => it.id === payload.itemId);
      const r = equipToBestMember(payload.itemId);
      if (r.ok) {
        sfx('equip');
        toast(`已穿戴 ${item ? itemName(item) : '装备'}`, 'ok');
        invalidateEstimate();
      } else { toast(r.reason || '无法穿戴', 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'dismantleItem': {
      const item = state.inventory.find(it => it.id === payload.itemId);
      const nm = item ? itemName(item) : '装备';
      const r = dismantleItem(state, payload.itemId);
      if (r.ok) {
        sfx('dismantle');
        toast(`分解 ${nm} → 芯片 +${r.yield.chips}${r.yield.parts ? ` · 零件 +${r.yield.parts}` : ''}`, 'ok');
        invalidateEstimate();
      } else { toast(r.reason, 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'enhanceItem': {
      const r = enhanceChip(state, payload.itemId);
      if (r.ok) { sfx('enhance'); toast(`芯片强化成功：+${r.enh}（消耗 ${r.cost} 芯片）`, 'ok'); invalidateEstimate(); }
      else { toast(r.reason, 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'enhanceEquipped': {
      const m = state.squad.members.find(x => x.id === payload.memberId);
      const chip = m && m.gear.chip;
      if (!chip) { toast('该队员尚未装备战术芯片', 'bad'); res = { ok: false }; break; }
      const r = enhanceChip(state, chip.id);
      if (r.ok) { sfx('enhance'); toast(`芯片强化成功：+${r.enh}（消耗 ${r.cost} 芯片）`, 'ok'); invalidateEstimate(); }
      else { toast(r.reason, 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'setAutoDismantle': {
      const r = setAutoDismantle(state, payload.quality, payload.enabled);
      if (!r.ok) { toast(r.reason, 'bad'); sfx('error'); res = false; break; }
      sfx('click');
      res = { ok: true };
      break;
    }
    case 'dismantleJunk': {
      const r = dismantleJunk();
      if (r.count > 0) { sfx('dismantle'); toast(`分解了 ${r.count} 件不如当前装备的装备 → 芯片 +${r.chips}${r.parts ? ` · 零件 +${r.parts}` : ''}`, 'ok'); invalidateEstimate(); }
      else { toast('没有可安全分解的次品装备（仅分解所有队员都已装备更好同槽位装备的物品）', ''); }
      res = { ok: true, count: r.count };
      break;
    }
    case 'claimGoal': {
      if (!state.goals || typeof state.goals !== 'object') state.goals = { current: 0, done: {} };
      const idx = Math.max(0, Math.min(GOALS.length - 1, state.goals.current || 0));
      const goal = GOALS[idx];
      if (!goal || !goalDone(goal, state)) { res = { ok: false, reason: '目标尚未达成' }; break; }
      const reward = goal.reward || { key: 'scrap', amount: 10 };
      addResource(state, reward.key, reward.amount);
      state.goals.done = state.goals.done || {};
      state.goals.done[goal.id] = true;
      state.goals.current = Math.min(GOALS.length, idx + 1);
      state.goals.updatedAt = Date.now();
      sfx('good');
      toast(`目标完成：${goalTitle(goal, state)} +${reward.amount} ${RESOURCES[reward.key]?.name || reward.key}`, 'ok');
      invalidateEstimate();
      saveNow();
      res = { ok: true, id: goal.id, reward };
      break;
    }
    case 'prestigeRequest': {
      const chk = checkPrestige(state);
      if (!chk.eligible) {
        toast('尚未达成全部大迁徙里程碑：' + chk.items.filter(i => !i.ok).map(i => i.label).join('、'), 'bad');
        sfx('error');
        res = { ok: false };
        break;
      }
      const dust = calcDustGain(state);
      showConfirm(
        '启动大迁徙？',
        `将重置本轮资源、建筑、科技、小队（装备/背包）与区域进度，获得 ${dust} 枚 ☢️ 辐尘核心；成就、图鉴、辐尘与车队天赋永久保留。`,
        () => doPrestige(),
        `确认迁徙（+${dust} ☢️）`
      );
      res = { ok: true, prompted: true };
      break;
    }
    case 'buyTalent': {
      const r = buyTalent(state, payload.id);
      if (r.ok) { sfx('good'); toast(`☢️ 车队天赋升级成功（Lv${r.lv}）`, 'gold'); invalidateEstimate(); }
      else { toast(r.reason, 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'setProtocol': {
      const r = setRadioProtocol(state, payload.protocol);
      if (r.ok) sfx('click');
      else toast('协议切换失败', 'bad');
      res = r; break;
    }
    case 'recruitSurvivor': {
      const r = recruitSurvivor(state);
      if (r.ok) {
        sfx('good');
        toast(`📻 广播招募成功：+1 幸存者（人口 ${state.survivors}，消耗食物 ${r.cost}）`, 'ok');
      } else {
        toast(r.reason || '食物不足，无法广播招募', 'bad');
        sfx('error');
      }
      res = r; break;
    }
    case 'setCampMode': {
      const r = setCampMode(state, payload.mode);
      if (r.ok) {
        const def = { normal: '标准', overdrive: '超频', eco: '节能' }[r.mode] || r.mode;
        toast(`营地运转策略切换为「${def}」`, 'ok');
        sfx('click');
        invalidateEstimate();
      } else {
        toast(r.reason || '策略切换失败', 'bad');
        sfx('error');
      }
      res = r; break;
    }
    case 'buyWonder': {
      const r = buyWonder(state, payload.id);
      if (r.ok) {
        sfx('buy');
        toast(`🏛️ ${r.name} ${r.lv === 1 ? '建成' : '升级'}：${r.level} 阶${r.maxed ? '（已满阶）' : ''}`, 'gold');
        // v4.3.1：奇观卡高光 + 漂浮扣料明细 + 顶部资源扣料脉冲（展示层联动反馈）
        notifyPurchaseFeedback({ type: 'wonder', id: payload.id, level: r.level, spent: r.cost || {} });
        invalidateEstimate();
      } else {
        toast(r.reason || '奇观建造失败', 'bad');
        sfx('error');
      }
      res = r; break;
    }
    case 'refineScrap': {
      const r = refineScrap(state, payload.times || 1);
      if (r.ok) {
        sfx('good');
        toast(`⚙️ 废料精炼 ×${r.times}：废料 -${r.scrapSpent} → 零件 +${r.partsGained}`, 'ok');
        invalidateEstimate();
      } else { toast(r.reason || '废料精炼失败', 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'convertChips': {
      const r = convertSupplyToChips(state, payload.times || 1);
      if (r.ok) {
        sfx('good');
        toast(`💠 补给换芯片 ×${r.times}：食物/净水 -${r.foodSpent} → 芯片 +${r.chipsGained}`, 'ok');
        invalidateEstimate();
      } else { toast(r.reason || '补给换芯片失败', 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'setConverterAuto': {
      const r = setConverterAuto(state, payload.key, payload.enabled);
      if (r.ok) {
        sfx('click');
        toast(`自动转化已${r.enabled ? '开启' : '关闭'}：${r.key === 'autoScrap' ? '废料精炼' : '补给换芯片'}`, 'ok');
      } else { toast(r.reason || '切换失败', 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'buyArkCore': {
      const r = buyArkCore(state, payload.key);
      if (r.ok) {
        sfx('good');
        toast(`☄️ 方舟核心强化：${r.name} Lv.${r.lv}（消耗 ${r.cost} 辐尘）`, 'gold');
        invalidateEstimate();
      } else { toast(r.reason || '强化失败', 'bad'); sfx('error'); }
      res = r; break;
    }
    case 'tapZombie': {
      const r = tapZombie(state);
      if (r.ok) { sfx('tap'); invalidateEstimate(); }
      res = r; break;
    }
    case 'startHorde': {
      const r = startHorde(state);
      if (r.ok) {
        hordeWasActive = true;
        sfx('hordeAlarm');
        toast('🩸 血月升起！守住防线 30 秒', 'gold');
        invalidateEstimate();
      } else {
        toast(r.reason || '血月守城暂不可用', '');
        sfx('error');
      }
      res = r; break;
    }
    case 'useMolotov': {
      const r = useMolotov(state);
      if (r.ok) {
        sfx('molotov');
        toast('🔥 燃烧瓶已投出：公路燃起 4 秒火焰带', 'ok');
      } else if (r.reason && r.reason !== '冷却中') { toast(r.reason, ''); sfx('error'); }
      else if (r.reason === '冷却中') sfx('error');
      res = r; break;
    }
    case 'useFlare': {
      const r = useFlare(state);
      if (r.ok) {
        sfx('flare');
        toast('✨ 照明弹升空：全队攻击/暴击与补刀 ×2（6s）', 'ok');
      } else if (r.reason && r.reason !== '冷却中') { toast(r.reason, ''); sfx('error'); }
      else if (r.reason === '冷却中') sfx('error');
      res = r; break;
    }
    case 'triggerUltimate': {
      const r = fireUltimate(state, payload.target === undefined ? 0 : payload.target, { forced: true });
      if (r.ok) sfx(`ult_${r.cls}`);
      res = r; break;
    }
    case 'focusTarget': {
      const r = setFocusEnemyIndex(state, payload.index);
      if (r.ok) sfx('click');
      res = r; break;
    }
    case 'claimAirdrop': {
      const r = claimAirdrop(state);
      if (r.ok) {
        sfx('airdropOpen');
        const g = r.gains || {};
        const parts = [];
        if (g.scrap) parts.push(`废料 +${g.scrap}`);
        if (g.food) parts.push(`食物 +${g.food}`);
        if (g.water) parts.push(`净水 +${g.water}`);
        if (g.chips) parts.push(`芯片 +${g.chips}`);
        toast(`🪂 空投补给：${parts.join(' · ')}`, 'gold');
        invalidateEstimate();
        saveNow();
      }
      res = r; break;
    }
    case 'resolveEvent': {
      const r = resolveEventChoice(state, payload.uid, payload.idx);
      r.remaining = state.events.inbox.length;
      sfx(r.ok ? 'event' : 'error');
      if (!r.ok && r.reason) toast(r.reason, 'bad');
      return r;
    }
    case 'toggleSound': {
      res = toggleSound();
      break;
    }
    case 'importState': {
      if (!payload.state) { res = { ok: false }; break; }
      state = payload.state;
      state.lastTick = Date.now();
      saveNow();
      invalidateEstimate();
      updateScene(state);
      renderUI(state);
      res = { ok: true };
      break;
    }
    case 'resetSave': {
      try { clearSave(storage); } catch (e) { /* ignore */ }
      try { window.location.reload(); } catch (e) { /* ignore */ }
      res = { ok: true };
      break;
    }
    case 'tabSwitch': {
      res = { ok: true };
      break;
    }
    case 'sfx': {
      if (payload.name) sfx(payload.name);
      res = { ok: true };
      break;
    }
    default:
      res = { ok: false, reason: '未知操作' };
  }
  // 每次动作后刷新界面（增量）
  if (booted && state) {
    updateScene(state);
    renderUI(state);
  }
  return res;
}

// ===== 离线结算 =====
function settleOffline(seconds) {
  if (!(seconds > 1)) return null;
  const capped = Math.min(seconds, MAX_OFFLINE_CALC_SEC);
  const rep = simulateOffline(state, capped);
  if (!rep || rep.simulatedSec <= 0) return null;
  // 处理作为 AI 协议/收件箱：事件在 simulateOffline 内已按规则进入收件箱；若 AI 协议已解锁则已自动处理
  return rep;
}

// ===== 启动 =====
function boot() {
  storage = createWebStorage();
  const now = Date.now();
  loadResult = loadGame(storage, now);
  state = loadResult.state;
  syncSquad(state);
  ensureHp(state);

  toastHost = document.getElementById('toast-host');
  initIcons();
  initScene();
  updateScene(state);
  // v4.0 Canvas 2D 活体防线：点击右侧丧尸补刀 / 点击降落空投箱领取
  initStageCanvas({
    getState: () => state,
    onTapZombie: () => handleAction('tapZombie'),
    onClaimAirdrop: () => handleAction('claimAirdrop'),
  });
  initModals({
    getState: () => state,
    dispatch: (action, payload) => handleAction(action || '', payload || {}),
    toast: (msg, cls) => toast(msg, cls),
  });
  initRenderer({
    onAction: (action, payload) => handleAction(action, payload),
    onViewChange: () => { if (state) updateScene(state); },
    openInbox: () => { if (state.events.inbox.length === 0) { sfx('click'); toast('📭 收件箱暂时没有未读电报', ''); } showInbox(); },
    openSettings: () => { sfx('click'); showSettings(); },
    openGuide: () => { sfx('click'); showGuide(); },
    toggleSound: () => {
      const r = toggleSound();
      toast(r.sound ? '声音已开启' : '声音已关闭', '');
    },
  });

  booted = true;

  // 读取存档后的离线补产
  if (loadResult.loaded && loadResult.savedLastTick) {
    const elapsed = Math.max(0, Math.floor((now - loadResult.savedLastTick) / 1000));
    if (elapsed > 5) {
      if (elapsed >= OFFLINE_MIN_REPORT_SEC) {
        const rep = settleOffline(elapsed);
        if (rep) pendingOffline = rep;
      } else {
        advanceState(state, Math.min(elapsed, 600));
      }
    }
  }
  updateScene(state);
  renderUI(state);
  parseAndSetHashTab();
  if (loadResult.migrated) {
    toast('检测到旧版存档，已发放「旧世界先驱礼包」！', 'gold');
  }
  if (pendingOffline) {
    const rep = pendingOffline;
    pendingOffline = null;
    saveNow();
    sfx('offline');
    setTimeout(() => {
      showOfflineReport(rep, () => { saveNow(); invalidateEstimate(); document.body.classList.remove('modal-open'); });
    }, 120);
  } else if (loadResult.fresh && !loadResult.migrated) {
    setTimeout(() => showWelcome(), 160);
  }

  lastFrame = nowPerf();
  lastSaveAt = Date.now();
  lastRemindAt = Date.now();
  scheduleReminders();

  setInterval(loop, 250);
  setInterval(() => { if (document.hidden) saveNow(); }, 5000);

  // 首次交互解锁声音（浏览器策略要求）
  document.addEventListener('pointerdown', () => {
    if (!audioUnlocked) {
      audioUnlocked = true;
      initAudio(state.settings.sound);
      return;
    }
    resumeAudio();
  }, { passive: true });

  // 切后台：立即保存并暂停音频；切回：补算隐藏期间离线收益
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      saveNow();
      suspendAudio();
    } else {
      resumeAudio();
      lastFrame = nowPerf();
      const away = hiddenAt ? (Date.now() - hiddenAt) / 1000 : 0;
      hiddenAt = 0;
      if (away > 5) {
        if (away >= OFFLINE_MIN_REPORT_SEC) {
          const rep = settleOffline(away);
          saveNow();
          invalidateEstimate();
          updateScene(state);
          renderUI(state);
          if (rep) { sfx('offline'); showOfflineReport(rep, () => { saveNow(); invalidateEstimate(); }); }
        } else {
          advanceState(state, Math.min(away, 600));
          saveNow();
          invalidateEstimate();
          updateScene(state);
          renderUI(state);
        }
      }
    }
  });
  window.addEventListener('beforeunload', saveNow);
  window.addEventListener('pagehide', saveNow);
  window.addEventListener('blur', saveNow);

  // 调试 / 烟雾测试句柄（只读状态获取 + 主动存盘，不暴露任何危险能力）
  try {
    window.__WASTELAND__ = {
      version: '4.3.0',
      getState: () => state,
      saveNow,
      tapZombie: () => handleAction('tapZombie'),
      claimAirdrop: () => handleAction('claimAirdrop'),
      startHorde: () => handleAction('startHorde'),
      useMolotov: () => handleAction('useMolotov'),
      useFlare: () => handleAction('useFlare'),
      openGuide: () => showGuide(),
      getHorde: () => getHordeView(state),
      getHeroics: () => getHeroicsView(state),
      triggerUltimate: (target) => handleAction('triggerUltimate', { target }),
      setHeroRage: (target, value) => {
        setHeroRage(state, target, value);
        updateScene(state); renderUI(state);
        return getHeroicsView(state);
      },
      advanceHorde: (sec) => {
        let v = getHordeView(state);
        const wasActive = !!(v && v.active);
        let left = Math.max(0, Number(sec) || 0);
        let guard = 0;
        while (left > 1e-9 && guard++ < 4000) {
          const d = Math.min(0.25, left);
          v = tickHorde(state, d);
          left -= d;
          if (wasActive && v && !v.active) break;
        }
        afterHordeView(v);
        updateScene(state); renderUI(state);
        return getHordeView(state);
      },
      audioDebug: () => getAudioDebug(),
      initAudio: () => { audioUnlocked = true; initAudio(state.settings.sound); return getAudioDebug(); },
      playSfx: (name) => sfx(name),
      focusTarget: (index) => handleAction('focusTarget', { index }),
      getFocusEnemyIndex: () => getFocusEnemyIndex(state),
      getCampDefenses: () => getCampDefenses(state),
      spawnAirdrop: () => { const r = spawnAirdrop(state); updateScene(state); renderUI(state); return r; },
      getAirdrop: () => getAirdropView(state),
      stageDebug: () => getStageDebug(),
      refresh: () => { updateScene(state); renderUI(state); },
      unlockAllTabs: () => {
        state.unlockedTabs = ['camp', 'squad', 'gear', 'tech', 'prestige'];
        if (!state.meta) state.meta = {};
        state.meta.wondersUnlocked = true; // 同时解锁营地「奇观」子标签
        updateScene(state);
        renderUI(state);
        return state.unlockedTabs.slice();
      },
      storageKey: SAVE_KEY,
    };
  } catch (e) { /* ignore */ }
}

function nowPerf() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

// 主循环：每 250ms 推进 dt（来自 performance.now），渲染增量 UI，5 秒节流存盘
function loop() {
  if (!booted || !state) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const nowMs = Date.now();
  const perf = nowPerf();
  let dt = (perf - lastFrame) / 1000;
  lastFrame = perf;
  if (!(dt > 0)) dt = 0.25;
  if (dt > 60) {
    // 标签页被系统冻结等极端情况：按离线引擎补算
    const rep = settleOffline(dt);
    if (rep) { saveNow(); showOfflineReport(rep, () => saveNow()); }
  } else if (dt > 0.02) {
    const stepDt = Math.min(dt, 5);
    tick(state, stepDt);
    // v4.0 在线空投补给箱计时（离线模拟路径不调用，不产生伪空投）
    tickAirdrop(state, stepDt);
    // v4.2 在线血月尸潮充能/推进 + 4 职业怒气蓄能大招（纯内存，离线模拟不调用）
    afterHordeView(tickHorde(state, stepDt));
    const ults = tickHeroics(state, stepDt);
    for (const u of ults) if (u && u.ok) sfx(`ult_${u.cls}`);
    // 空投出现警报 / BOSS 登场低沉号角（仅在首次进入时触发）
    const av = getAirdropView(state);
    const apActive = !!(av && av.active);
    if (apActive && !lastAirdropActive) sfx('airdropAlarm');
    lastAirdropActive = apActive;
    const bossKey = state.combat.mode === 'fight' && state.combat.boss
      ? `${state.progress.zone}:${state.progress.floor}` : '';
    if (bossKey && bossKey !== lastBossKey) sfx('bossHorn');
    lastBossKey = bossKey;
  }
  updateScene(state);
  renderUI(state);

  if (nowMs - lastSaveAt >= 5000) {
    lastSaveAt = nowMs;
    saveNow();
  }
  if (nowMs - lastRemindAt >= 30000) {
    lastRemindAt = nowMs;
    scheduleReminders();
  }
}

function parseAndSetHashTab() {
  // 可选 #tab 直达（不依赖 history API，纯静态站点友好）
  try {
    const m = /tab=([a-z]+)/.exec(window.location.hash || '');
    if (m && ['camp', 'squad', 'gear', 'tech', 'prestige'].includes(m[1])) {
      // renderer 内部 setTab；通过点击对应底部按钮触发（初始化后按钮已存在）
      const btn = document.querySelector(`.tab-btn[data-tab="${m[1]}"]`);
      if (btn) btn.click();
    }
  } catch (e) { /* ignore */ }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}
