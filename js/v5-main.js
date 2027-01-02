// v5.0 入口：原 engine/save/offline/combat/horde/heroics 完整复用，新增纯视觉 town-sim。
import { SAVE_KEY, createInitialState, cloneState, JOBS, getMaxSurvivors } from './engine/state.js';
import { buyBuilding, addJobCount, autoBalanceJobs, computeBalancedJobs, setJobCount, totalAssigned, idleSurvivors, recruitSurvivor, setCampMode, buyWonder, refineScrap, convertSupplyToChips, setConverterAuto, addResource, getMods, hasAuto, getPhase } from './engine/economy.js';
import { tick, advanceState, researchTech, checkPrestige, calcDustGain, prestige, buyTalent, buyArkCore, setRadioProtocol } from './engine/game.js';
import { selectZone, selectFloor, changeClass, syncSquad, ensureHp, tapZombie, claimAirdrop, tickAirdrop, spawnAirdrop, getAirdropView, setFocusEnemyIndex, getFocusEnemyIndex as currentFocusEnemyIndex } from './engine/combat.js';
import { equipBest, equipItem, dismantleItem, itemName, generateItem, grantItem } from './engine/loot.js';
import { resolveEventChoice } from './engine/events.js';
import { simulateOffline } from './engine/offline.js';
import { loadGame, saveGame, createWebStorage } from './engine/save.js';
import { getHordeView, tickHorde, startHorde, useMolotov, useFlare } from './engine/horde.js';
import { getHeroicsView, tickHeroics, fireUltimate, setHeroRage } from './engine/heroics.js';
import { GOALS } from './config/goals.js';
import { BUILDING_MAP, PHASE2_SCRAPYARD_LEVEL } from './config/buildings.js';
import { RESOURCES } from './config/resources.js';
import { createTownSim, getTownSimDebug, getLootDebug } from './engine/town-sim.js';
import { initTownCanvas, getTownDebug, addTownUpgrade, triggerTownHordeFx, triggerTownUltFx, setTownDefenseFocus, BUILDING_SITES, pushLootCrate, spawnLootCrateForTest, openLootCrateForTest, clearLootCratesForTest, setLootAutoCarryDelayForTest, getLootAutoCarryDelayForTest, ageLootCrateForTest, placeLootCrateForTest, getWeatherDebug, setWeatherMode, cycleWeatherMode, setWeatherKindForTest, pushTownText, pushTownSparks, triggerCompanionJoyForTest } from './ui/town-canvas.js';
import { initV5UI, renderPlaque, openDrawer, closeDrawer, openBuildingBubble, closeBubble, getOpenDrawer, setMode, setTransparent, positionBubble, syncBuildingLabels, syncDefenseSkillBar, setHoveredBuilding, setLabelsVisible, getLabelsVisible, setHoveredVillager, clickVillager, anchorVillager, endVillagerPin, setZoomScale, getZoomScale, setWatchMode, getWatchMode, setAutoClock, setAutoClockHourForTest, getAutoClockState, syncCompanionPill } from './ui/v5-ui.js';
import { getGoalView, canClaimGoal, GOAL_STATUS } from './ui/goal-state.js';
import { initModals, showOfflineReport, showInbox, showSettings, showGuide, closeModal } from './ui/modals.js';
import { initAudio, setSoundEnabled, resumeAudio, suspendAudio, sfx } from './ui/audio.js';
import { getUnlockedCompanions, petCompanion, getCompanionBuffMult, getPatrolDroneDpsMult } from './engine/companions.js';
import { getRareBonuses, getRareRosterView, unlockRareSurvivorForTest } from './engine/rare-roster.js';
import { getEncounterView, buyCaravanOffer, salvageWreck, spawnEncounterForTest } from './engine/encounters.js';

let state, storage, town, loadResult, booted = false, audioUnlocked = false, hiddenAt = 0, lastFrame = performance.now(), lastSaveAt = Date.now(), lastUiAt = 0, lastBossKey = '', lastAirdrop = false;
let toastHost;
const nowPerf = () => performance.now();
// v5.8：引擎返回的英文阶段词（Phase N）在展示层统一换成「营地时代 N（名称）」，并写明真实解锁条件
const ERA_NAMES = { 1: '荒野篝火', 2: '铁皮前哨', 3: '地下掩体', 4: '末日方舟' };
const eraLabel = n => `营地时代 ${n}（${ERA_NAMES[n] || '未知时代'}）`;
function zhReason(msg) {
  const s = String(msg ?? '');
  if (/Phase\s*2\s*解锁物资精炼转化/i.test(s)) return `${eraLabel(2)}解锁物资精炼转化 · 废料拆解场升至 Lv.${PHASE2_SCRAPYARD_LEVEL} 进入「${ERA_NAMES[2]}」后开放`;
  return s.replace(/PHASE\s*(\d)/gi, (_, n) => eraLabel(Number(n))).replace(/Phase\s*(\d)/gi, (_, n) => eraLabel(Number(n)));
}
function toast(msg, cls = '') { const el = document.createElement('div'); el.className = `toast ${cls}`; el.textContent = zhReason(msg); toastHost.append(el); while (toastHost.children.length > 4) toastHost.firstChild.remove(); setTimeout(() => el.remove(), 2400); }
function saveNow() { if (!state || !storage) return false; try { state.lastTick = Date.now(); return saveGame(state, storage, Date.now()); } catch { return false; } }
function settleOffline(sec) { if (!(sec > 1)) return null; return simulateOffline(state, Math.min(sec, 30 * 24 * 3600)); }
function scheduleReminders() { const bridge = window.AndroidBridge; if (!bridge?.schedule || !state) return; try { const chk = checkPrestige(state); bridge.schedule(1, chk.eligible ? '☄️ 大迁徙就绪' : '', chk.eligible ? `方舟已备好火种，可获得 ${calcDustGain(state)} 枚辐尘核心` : '', chk.eligible ? 5 : 0); bridge.schedule(2, state.events.inbox.length ? '📻 无线电有新电报' : '', state.events.inbox.length ? `收件箱有 ${state.events.inbox.length} 条未读电报` : '', state.events.inbox.length ? 10 : 0); bridge.schedule(3, '🌙 离线补给站', `离线上限 ${getMods(state).offlineCapHours} 小时`, 3600); } catch { /* bridge 不影响游戏 */ } }
function refresh() { syncLootCrates(); syncCompanionFx(); renderPlaque(); positionBubble(); }

/* ───────── v6.1 伴侣表现层：只读引擎视图 → 画布 / 状态胶囊 ─────────
   互动、回收飘字都只调用一次对应引擎 API，UI 侧绝不自行加资源或物品。 */
const companionWatch = { lootAt: null, ready: false };
function companionScreenPos(id) {
  const c = (town?.getSim?.()?.companions || []).find(x => x.id === id);
  return c ? { x: c.x, y: c.footY } : null;
}
/** 启动时对齐一次「已发生的回收」，避免读档后为旧记录补飘字。 */
function initCompanionWatch() {
  companionWatch.lootAt = state?.companions?.lastCrawlerLoot?.at ?? null;
  companionWatch.ready = true;
}
function syncCompanionFx() {
  if (!state || !town || !companionWatch.ready) return;
  const view = getUnlockedCompanions(state);
  syncCompanionPill(view);
  const loot = state.companions?.lastCrawlerLoot;
  if (!loot) return;
  if (loot.at === companionWatch.lootAt) return;
  companionWatch.lootAt = loot.at;
  const def = view.companions.find(c => c.id === 'scrap_crawler');
  if (!def) return;
  const pos = companionScreenPos('scrap_crawler');
  pushTownText(`${def.name}带回 +${loot.amount} 废料`, { x: pos?.x ?? 0, y: (pos?.y ?? 180) - 24, color: '#f0c45c' });
}

/* ───────── v6.0 真实掉落 → 防线军需箱（零通胀 / 零假库存） ─────────
   只监听引擎已经真实发放的掉落：state.runStats.itemsFound 每 +1 代表引擎发放了 1 件装备，
   其中真正入包的会在 state.inventory 里出现新 id（用它真实的品质与名字），
   被自动分解的（白 / 绿）不会入包 —— 这类只画一个「军需箱已入库 · 自动分解」补给箱，不编造物品名。
   箱子本身不改 state.inventory、不改任何资源：开箱 / 自动扛回 / 静默合并回仓都是纯视觉结算。 */
const lootWatch = { seen: new Set(), lastFound: 0, primed: false };
function lootLabelFor(it) {
  const star = it.quality >= 3 ? '★ ' : '';
  return `${star}${itemName(it).replace('·', ' · ')}`;
}
function syncLootCrates() {
  if (!state || !town) return;
  const inv = state.inventory || [];
  const found = state.runStats?.itemsFound || 0;
  if (!lootWatch.primed) {
    for (const it of inv) lootWatch.seen.add(it.id);
    lootWatch.lastFound = found;
    lootWatch.primed = true;
    return;
  }
  const fresh = [];
  for (const it of inv) {
    if (lootWatch.seen.has(it.id)) continue;
    lootWatch.seen.add(it.id);
    fresh.push(it);
  }
  const delta = found - lootWatch.lastFound;
  lootWatch.lastFound = found;
  // 存档被整体替换（测试 seedState / 读档）时 delta 会异常巨大：只重新对齐，不生成箱子
  if (!(delta > 0) || delta > 40) return;
  for (let i = 0; i < delta; i++) {
    const it = fresh[i];
    if (it) pushLootCrate({ quality: it.quality, itemId: it.id, label: lootLabelFor(it), source: 'drop' });
    else pushLootCrate({ quality: 0, label: '军需箱已入库 · 自动分解', source: 'dismantled' });
  }
}
function action(name, payload = {}) {
  let r = { ok: false };
  switch (name) {
    case 'buyBuilding': {
      const prevLv = state.buildings[payload.id] || 0;
      r = buyBuilding(state, payload.id, state.settings.buyAmount || 'x1');
      if (r.ok) {
        sfx('build');
        const bName = BUILDING_MAP[payload.id]?.name || BUILDING_SITES[payload.id]?.name || payload.id;
        if (prevLv === 0) toast(`已建成：${bName}`, 'gold');
        else if ((prevLv < 4 && r.level >= 4) || (prevLv < 10 && r.level >= 10)) toast(`${bName} 进化至 Lv.${r.level}`, 'gold');
        else toast(`▲ ${bName} Lv.${r.level}`, 'ok');
        addTownUpgrade(payload.id, r.level);
      } else toast(r.reason, 'bad');
      break;
    }
    case 'buyWonder': {
      r = buyWonder(state, payload.id);
      if (r.ok) {
        sfx('buy');
        const stage = r.lv || r.level || 1;
        toast(`${r.name} 升至 ${stage} 阶`, 'gold');
        addTownUpgrade(payload.id, stage);
      } else toast(r.reason, 'bad');
      break;
    }
    case 'jobDelta': r = { ok: true, changed: addJobCount(state, payload.job, payload.delta) }; break;
    case 'autoBalance': r = autoBalanceJobs(state); if (!r.ok) toast(r.reason, 'bad'); break;
    // v5.8 手动一键均衡：基础名额取自引擎 computeBalancedJobs 的比例取整结果，再把全部余数 100% 分配完（闲置必须归零）。
    // 全程只用合法引擎动作 setJobCount：先整体清零再逐岗落位，避免顺序落位被「其它岗位仍占着人」夹掉而漏人。
    case 'manualBalance': {
      const pop = Math.max(0, Math.floor(Number(state.survivors) || 0));
      const base = computeBalancedJobs(state);
      const jobs = {};
      let sum = 0;
      for (const j of JOBS) { const v = Math.max(0, Math.floor(Number(base[j]) || 0)); jobs[j] = v; sum += v; }
      if (sum > pop) for (const j of ['technician', 'scavenger', 'water', 'farmer']) while (sum > pop && jobs[j] > 0) { jobs[j]--; sum--; }
      // 余数按岗位紧缺度优先级补足：拾荒 → 农夫（食物）→ 取水（净水）→ 技术员（营地时代 2 起才有产出）
      const order = getPhase(state) >= 2 ? ['scavenger', 'farmer', 'water', 'technician'] : ['scavenger', 'farmer', 'water'];
      let rest = pop - sum, guard = 0;
      while (rest > 0 && guard++ < 10000) { for (const j of order) { if (rest <= 0) break; jobs[j]++; rest--; } }
      for (const j of JOBS) setJobCount(state, j, 0);
      for (const j of JOBS) setJobCount(state, j, jobs[j]);
      r = { ok: true, jobs: { ...state.jobs }, idle: idleSurvivors(state) };
      toast(`已按当前资源需求均衡分配：农夫 ${state.jobs.farmer} · 取水 ${state.jobs.water} · 拾荒 ${state.jobs.scavenger} · 技术 ${state.jobs.technician} · 闲置 ${idleSurvivors(state)}`, 'ok');
      break;
    }
    case 'recruitSurvivor': r = recruitSurvivor(state); toast(r.ok ? `📻 新幸存者加入：人口 ${r.survivors}/${r.max}` : r.reason, r.ok ? 'ok' : 'bad'); break;
    case 'setCampMode': r = setCampMode(state, payload.mode); break;
    case 'setBuyMode': if (['x1', 'x10', 'max'].includes(payload.mode)) { state.settings.buyAmount = payload.mode; r = { ok: true }; } break;
    case 'claimGoal': {
      // v5.7：领取判定与面板 / 主按钮 / 底栏角标共用同一个权威状态函数
      if (!canClaimGoal(state)) { r = { ok: false, reason: getGoalView(state).status === GOAL_STATUS.ALL_DONE ? '全部阶段已完成' : '目标尚未达成' }; toast(r.reason, 'bad'); break; }
      const g = GOALS[state.goals.current];
      addResource(state, g.reward.key, g.reward.amount);
      state.goals.done[g.id] = true;
      state.goals.current++;
      sfx('good');
      toast(`目标 ${state.goals.current}/${GOALS.length} 完成：+${g.reward.amount} ${RESOURCES[g.reward.key].name}`, 'gold');
      r = { ok: true, claimed: g.id, next: state.goals.current };
      break;
    }
    case 'refineScrap': r = refineScrap(state, payload.times); if (!r.ok) toast(r.reason, 'bad'); break;
    case 'convertChips': r = convertSupplyToChips(state, payload.times); if (!r.ok) toast(r.reason, 'bad'); break;
    case 'setConverterAuto': r = setConverterAuto(state, payload.key, payload.enabled); break;
    case 'selectZone': r = selectZone(state, payload.zone); if (!r.ok) toast(r.reason, 'bad'); break;
    case 'selectFloor': r = selectFloor(state, payload.floor); if (!r.ok) toast(r.reason, 'bad'); break;
    case 'setAutoAdvance': if (hasAuto(state, 'advance')) { state.settings.autoAdvance = !!payload.value; r = { ok: true }; } else toast('尚未研究自动推进', 'bad'); break;
    case 'changeClass': r = changeClass(state, payload.memberId, payload.cls); break;
    case 'focusTarget': r = setFocusEnemyIndex(state, payload.index); break;
    case 'researchTech': r = researchTech(state, payload.id); toast(r.ok ? `研究完成：${r.tech.name}` : r.reason, r.ok ? 'ok' : 'bad'); if (r.ok) sfx('tech'); break;
    case 'equipBest': r = equipBest(state); toast(r.ok ? `换装 ${r.changed} 件` : r.reason, r.ok ? 'ok' : 'bad'); break;
    case 'equipItem': r = equipItem(state, bestMemberFor(payload.itemId), payload.itemId); toast(r.ok ? '装备已穿戴' : r.reason, r.ok ? 'ok' : 'bad'); break;
    case 'dismantleJunk': { let count = 0; for (const it of [...state.inventory]) { const keep = state.squad.members.some(m => !m.gear[it.slot] || (itemScoreFor(it) > itemScoreFor(m.gear[it.slot]) + 1)); if (!keep && dismantleItem(state, it.id).ok) count++; } r = { ok: true, count }; toast(`安全分解 ${count} 件装备`, 'ok'); break; }
    case 'startHorde': r = startHorde(state); if (r.ok) { sfx('hordeAlarm'); toast('🩸 血月升起！守住防线 30 秒', 'gold'); setTownDefenseFocus(); } else toast(r.reason, 'bad'); break;
    case 'useMolotov': r = useMolotov(state); if (r.ok) { sfx('molotov'); triggerTownHordeFx('fire'); setTownDefenseFocus(); } else toast(r.reason, 'bad'); break;
    case 'useFlare': r = useFlare(state); if (r.ok) { sfx('flare'); triggerTownHordeFx('flare'); setTownDefenseFocus(); } else toast(r.reason, 'bad'); break;
    case 'triggerUltimate': r = fireUltimate(state, payload.target || 0, { forced: true }); if (r.ok) { sfx(`ult_${r.cls}`); triggerTownUltFx(r.cls, r.name); } break;
    case 'buyTalent': r = buyTalent(state, payload.id); if (!r.ok) toast(r.reason, 'bad'); break;
    case 'buyArkCore': r = buyArkCore(state, payload.key); if (!r.ok) toast(r.reason, 'bad'); break;
    case 'prestigeRequest': { const chk = checkPrestige(state); if (!chk.eligible) { toast('尚未达成大迁徙里程碑', 'bad'); r = { ok: false }; } else if (window.confirm(`启动大迁徙？将获得 ${calcDustGain(state)} 枚辐尘核心。`)) { const p = prestige(state, Date.now()); if (p.ok) { state = p.state; saveNow(); toast(`大迁徙完成：+${p.dust} 辐尘`, 'gold'); } r = p; } break; }
    case 'setProtocol': r = setRadioProtocol(state, payload.protocol); break;
    case 'toggleSound': state.settings.sound = !state.settings.sound; setSoundEnabled(state.settings.sound); if (!audioUnlocked) { audioUnlocked = true; initAudio(state.settings.sound); } r = { ok: true, sound: state.settings.sound }; break;
    case 'openGuide': showGuide(); r = { ok: true }; break;
    case 'openInbox': showInbox(); r = { ok: true }; break;
    case 'openSettings': showSettings(); r = { ok: true }; break;
    case 'closeDrawer': closeDrawer(); r = { ok: true }; break;
    case 'panDefense': setTownDefenseFocus(); r = { ok: true }; break;
    case 'focusBuilding': { const b = BUILDING_SITES[payload.id]; if (b) town.panTo(b.x - 180); openBuildingBubble(payload.id); r = { ok: true }; break; }
    case 'petCompanion': {
      // 文案 100% 取自引擎视图：名称来自 getUnlockedCompanions，冷却秒数来自同一视图的 cooldownSec
      const view = getUnlockedCompanions(state);
      const def = view.companions.find(c => c.id === payload.id);
      const cdBefore = def ? Math.ceil(def.cooldownSec || 0) : 0;
      r = petCompanion(state, payload.id);
      const pos = companionScreenPos(payload.id);
      const tx = pos?.x ?? 0;
      const ty = (pos?.y ?? 176) - 24;
      if (r.ok) {
        const pct = Math.round((getCompanionBuffMult(state) - 1) * 100);
        pushTownText(`${def.name}鼓舞 · 基础产出 +${pct}% (${r.buffSec}s)`, { x: tx, y: ty, color: '#f0c45c' });
        pushTownSparks(tx, (pos?.y ?? 176) - 10, '#f0c45c', 8);
        triggerCompanionJoyForTest(payload.id);
        sfx('good');
      } else if (def) {
        pushTownText(`${def.name}休息中 (${cdBefore}s)`, { x: tx, y: ty, color: '#c3ccd6' });
      } else {
        toast(r.reason, 'bad');
      }
      break;
    }
    default: r = { ok: false, reason: '未知操作' };
  }
  refresh(); return r;
}
function itemScoreFor(it) { return (it.stats?.atk || 0) * 2 + (it.stats?.hp || 0) + (it.stats?.crit || 0) * 4 + (it.stats?.loot || 0); }
function bestMemberFor(itemId) { const it = state.inventory.find(i => i.id === itemId); if (!it) return ''; return [...state.squad.members].sort((a, b) => (itemScoreFor(b.gear[it.slot] || { stats: {} })) - (itemScoreFor(a.gear[it.slot] || { stats: {} })))[0].id; }
let autoBalanceIdleSec = 0;
// QA 确定性钩子：冻结引擎主循环（经济 / 战斗 / 掉落全部停表），用于「开箱前后经济快照零变化」这类断言
let simPausedForTest = false;
function loop() {
  if (!booted || document.hidden) return;
  const now = nowPerf(); let dt = (now - lastFrame) / 1000; lastFrame = now; if (!(dt > 0)) dt = .25;
  if (dt > 60) { const rep = settleOffline(dt); if (rep) { saveNow(); showOfflineReport(rep, saveNow); } }
  else if (dt > .02 && !simPausedForTest) {
    const d = Math.min(dt, 5); tick(state, d); tickAirdrop(state, d); tickHorde(state, d); const ults = tickHeroics(state, d); for (const u of ults) if (u?.ok) { sfx(`ult_${u.cls}`); triggerTownUltFx(u.cls, u.name); }
    const av = getAirdropView(state); if (av?.active && !lastAirdrop) sfx('airdropAlarm'); lastAirdrop = !!av?.active;
    const bk = state.combat.mode === 'fight' && state.combat.boss ? `${state.progress.zone}:${state.progress.floor}` : ''; if (bk && bk !== lastBossKey) sfx('bossHorn'); lastBossKey = bk;
    // v5.7：研究「自动均衡人力」科技后，招人 / 失衡超过 3 秒自动动态调配（手动一键均衡不需要科技）
    if (hasAuto(state, 'balance')) {
      if (idleSurvivors(state) > 0 || totalAssigned(state) !== state.survivors) {
        autoBalanceIdleSec += d;
        if (autoBalanceIdleSec >= 3) { autoBalanceIdleSec = 0; autoBalanceJobs(state); }
      } else autoBalanceIdleSec = 0;
    }
  }
  if (Date.now() - lastUiAt > 500) { lastUiAt = Date.now(); refresh(); }
  if (Date.now() - lastSaveAt > 5000) { lastSaveAt = Date.now(); saveNow(); }
  if (Date.now() % 30000 < 500) scheduleReminders();
}
function boot() {
  storage = createWebStorage(); loadResult = loadGame(storage, Date.now()); state = loadResult.state; syncSquad(state); ensureHp(state);
  toastHost = document.getElementById('toast-host');
  initModals({ getState: () => state, dispatch: action, toast });
  town = initTownCanvas(document.getElementById('town-canvas'), {
    getState: () => state, createSim: () => createTownSim(state), getHorde: () => getHordeView(state),
    getSimDebug: getTownSimDebug, onSelect: id => openBuildingBubble(id), onHover: id => setHoveredBuilding(id), onTransform: () => { syncBuildingLabels(); syncDefenseSkillBar(); positionBubble(); }, onTapZombie: () => action('tapZombie'), onClaimAirdrop: () => action('claimAirdrop'),
    onVillagerHover: info => setHoveredVillager(info), onVillagerClick: info => clickVillager(info), onVillagerAnchor: info => anchorVillager(info), onVillagerPinEnd: () => endVillagerPin(),
    // v6.1 伴侣：画布只上报命中，宿主唯一一次调用 petCompanion
    getCompanions: () => getUnlockedCompanions(state),
    onCompanionClick: info => action('petCompanion', { id: info.id }),
    onCompanionHover: () => {},
  });
  initV5UI({ getState: () => state, action, toast, getHorde: () => getHordeView(state), getHeroics: () => getHeroicsView(state), getMods: () => getMods(state), pan: where => town.panTo(where === 'defense' ? 1110 : where === 'farm' ? 0 : 330), canvasDebug: () => getTownDebug(), refreshCanvas: () => { positionBubble(); syncBuildingLabels(); } });
  initAudio(state.settings.sound);
  booted = true;
  initCompanionWatch();
  const elapsed = loadResult.loaded && loadResult.savedLastTick ? Math.floor((Date.now() - loadResult.savedLastTick) / 1000) : 0;
  if (elapsed > 5) { if (elapsed >= 60) { const rep = settleOffline(elapsed); if (rep) setTimeout(() => showOfflineReport(rep, saveNow), 120); } else advanceState(state, Math.min(elapsed, 600)); }
  refresh(); if (loadResult.migrated) toast('检测到旧版存档，已保留全部进度', 'gold');
  lastFrame = nowPerf(); lastSaveAt = Date.now(); scheduleReminders(); setInterval(loop, 250);
  // v5.7 首次加载防闪底栏：等 Canvas 首帧真正画出来再平滑淡出启动遮罩（硬兜底 900ms，绝不卡死）
  const veil = document.getElementById('boot-veil');
  const dropVeil = () => {
    if (!veil || veil.dataset.done === '1') return;
    veil.dataset.done = '1';
    veil.classList.add('is-gone');
    setTimeout(() => veil.remove(), 280);
  };
  requestAnimationFrame(() => requestAnimationFrame(dropVeil));
  setTimeout(dropVeil, 900);
  document.addEventListener('pointerdown', () => { if (!audioUnlocked) { audioUnlocked = true; initAudio(state.settings.sound); } else resumeAudio(); }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { hiddenAt = Date.now(); saveNow(); suspendAudio(); } else { resumeAudio(); lastFrame = nowPerf(); const away = hiddenAt ? (Date.now() - hiddenAt) / 1000 : 0; hiddenAt = 0; if (away > 5) { const rep = settleOffline(away); saveNow(); refresh(); if (rep) showOfflineReport(rep, saveNow); } } });
  window.addEventListener('beforeunload', saveNow); window.addEventListener('pagehide', saveNow); window.addEventListener('blur', saveNow);
  window.__WASTELAND__ = {
    version: '6.1.0', storageKey: SAVE_KEY, getState: () => state, saveNow, refresh, action,
    // v6.1 Stage 1：Stage 2 前端可直接消费的只读视图与确定性操作钩子。
    getUnlockedCompanions: () => getUnlockedCompanions(state),
    petCompanion: id => petCompanion(state, id),
    getCompanionBuffMult: () => getCompanionBuffMult(state),
    getPatrolDroneDpsMult: () => getPatrolDroneDpsMult(state),
    getRareBonuses: () => getRareBonuses(state),
    getRareRoster: () => getRareRosterView(state),
    unlockRareSurvivorForTest: id => unlockRareSurvivorForTest(state, id),
    getEncounter: () => getEncounterView(state),
    buyCaravanOffer: offerId => buyCaravanOffer(state, offerId),
    salvageWreck: () => salvageWreck(state),
    spawnEncounterForTest: type => spawnEncounterForTest(state, type),
    openDrawer, closeDrawer, getOpenDrawer, setMode, setTransparent, setLabelsVisible, getLabelsVisible, selectBuilding: openBuildingBubble, closeBuildingBubble: closeBubble,
    setZoom: v => { setZoomScale(v); return getZoomScale(); }, getZoom: () => getZoomScale(),
    setWatch: v => { setWatchMode(v); return getWatchMode(); }, getWatch: () => getWatchMode(),
    getGoalView: () => getGoalView(state),
    chargeHorde: sec => { for (let t = 0; t < Math.max(0, Number(sec) || 0); t += 1) tickHorde(state, 1); refresh(); return getHordeView(state); },
    panTo: x => town.panTo(x), panDefense: () => setTownDefenseFocus(), getTown: () => getTownDebug(), getTownSim: () => town.getSim(),
    startHorde: () => action('startHorde'), useMolotov: () => action('useMolotov'), useFlare: () => action('useFlare'), getHorde: () => getHordeView(state), getHeroics: () => getHeroicsView(state),
    advanceHorde: sec => { for (let t = 0; t < Math.min(sec, 60); t += .25) tickHorde(state, .25); refresh(); return getHordeView(state); },
    tapZombie: () => action('tapZombie'), claimAirdrop: () => action('claimAirdrop'), spawnAirdrop: () => { const r = spawnAirdrop(state); refresh(); return r; }, getAirdrop: () => getAirdropView(state),
    triggerUltimate: target => action('triggerUltimate', { target }), setHeroRage: (target, rage) => { setHeroRage(state, target, rage); refresh(); return getHeroicsView(state); },
    focusTarget: index => action('focusTarget', { index }), getFocusEnemyIndex: () => currentFocusEnemyIndex(state),
    upgradeBuilding: id => action('buyBuilding', { id }), upgradeWonder: id => action('buyWonder', { id }),
    audioDebug: () => ({ enabled: state.settings.sound }), playSfx: sfx, toggleSound: () => action('toggleSound'), openGuide: () => showGuide(),
    seedState: source => { const ns = new Function('createInitialState', `return (${source})`)(createInitialState); for (const k of Object.keys(state)) delete state[k]; Object.assign(state, ns); syncSquad(state); ensureHp(state); refresh(); return true; },
    grantResources: amounts => { for (const [k, v] of Object.entries(amounts)) if (k in state.resources) state.resources[k] += v; refresh(); return state.resources; },
    setPopulation: n => { state.survivors = Math.max(1, Math.min(getMaxSurvivors(state), n | 0)); state.jobs = { farmer: 0, water: 0, scavenger: 0, technician: 0 }; state.jobs.farmer = Math.ceil(state.survivors / 2); refresh(); return state.survivors; },
    getClock: () => ({ playSec: state.runStats.playSec, saveKey: SAVE_KEY }),
    // v6.0 防线军需箱（只读自证 + QA 确定性演练钩子；演练钩子不改存档、不发放任何物品）
    getLoot: () => town.getLoot(),
    spawnLootCrateForTest: info => spawnLootCrateForTest(info || {}),
    openLootCrateForTest: id => openLootCrateForTest(id),
    clearLootCratesForTest: () => clearLootCratesForTest(),
    setLootAutoCarryDelayForTest: sec => setLootAutoCarryDelayForTest(sec),
    getLootAutoCarryDelay: () => getLootAutoCarryDelayForTest(),
    setSimPausedForTest: v => { simPausedForTest = !!v; return simPausedForTest; },
    ageLootCrateForTest: (id, sec) => ageLootCrateForTest(id, sec),
    placeLootCrateForTest: (id, x, footY) => placeLootCrateForTest(id, x, footY),
    grantRealDropForTest: quality => {
      const it = generateItem(state, { quality: Math.max(0, Math.min(4, Math.floor(Number(quality) || 0))) });
      const r = grantItem(state, it);
      syncLootCrates();
      return { id: it.id, quality: it.quality, name: itemName(it), kept: !!r.kept, dismantled: !!r.dismantled };
    },
    // v6.0 废土轻量天气
    getWeather: () => getWeatherDebug(),
    setWeatherMode: m => setWeatherMode(m),
    cycleWeather: () => cycleWeatherMode(),
    setWeatherKindForTest: k => setWeatherKindForTest(k),
    // v6.0 昼夜第 4 档「自动同步现实时间」
    setAutoClock: v => setAutoClock(v),
    setAutoClockHourForTest: h => setAutoClockHourForTest(h),
    getAutoClock: () => getAutoClockState(),
  };
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
