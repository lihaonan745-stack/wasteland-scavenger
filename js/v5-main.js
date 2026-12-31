// v5.0 入口：原 engine/save/offline/combat/horde/heroics 完整复用，新增纯视觉 town-sim。
import { SAVE_KEY, createInitialState, cloneState, JOBS, getMaxSurvivors } from './engine/state.js';
import { buyBuilding, addJobCount, autoBalanceJobs, recruitSurvivor, setCampMode, buyWonder, refineScrap, convertSupplyToChips, setConverterAuto, addResource, getMods, hasAuto } from './engine/economy.js';
import { tick, advanceState, researchTech, checkPrestige, calcDustGain, prestige, buyTalent, buyArkCore, setRadioProtocol } from './engine/game.js';
import { selectZone, selectFloor, changeClass, syncSquad, ensureHp, tapZombie, claimAirdrop, tickAirdrop, spawnAirdrop, getAirdropView, setFocusEnemyIndex, getFocusEnemyIndex as currentFocusEnemyIndex } from './engine/combat.js';
import { equipBest, equipItem, dismantleItem, itemName } from './engine/loot.js';
import { resolveEventChoice } from './engine/events.js';
import { simulateOffline } from './engine/offline.js';
import { loadGame, saveGame, createWebStorage } from './engine/save.js';
import { getHordeView, tickHorde, startHorde, useMolotov, useFlare } from './engine/horde.js';
import { getHeroicsView, tickHeroics, fireUltimate, setHeroRage } from './engine/heroics.js';
import { GOALS, goalDone } from './config/goals.js';
import { BUILDING_MAP } from './config/buildings.js';
import { RESOURCES } from './config/resources.js';
import { createTownSim, getTownSimDebug } from './engine/town-sim.js';
import { initTownCanvas, getTownDebug, addTownUpgrade, triggerTownHordeFx, triggerTownUltFx, setTownDefenseFocus, BUILDING_SITES } from './ui/town-canvas.js';
import { initV5UI, renderPlaque, openDrawer, closeDrawer, openBuildingBubble, closeBubble, getOpenDrawer, setMode, setTransparent, positionBubble, syncBuildingLabels, syncDefenseSkillBar, setHoveredBuilding, setLabelsVisible, getLabelsVisible, setHoveredVillager, clickVillager, anchorVillager, endVillagerPin } from './ui/v5-ui.js';
import { initModals, showOfflineReport, showInbox, showSettings, showGuide, closeModal } from './ui/modals.js';
import { initAudio, setSoundEnabled, resumeAudio, suspendAudio, sfx } from './ui/audio.js';

let state, storage, town, loadResult, booted = false, audioUnlocked = false, hiddenAt = 0, lastFrame = performance.now(), lastSaveAt = Date.now(), lastUiAt = 0, lastBossKey = '', lastAirdrop = false;
let toastHost;
const nowPerf = () => performance.now();
function toast(msg, cls = '') { const el = document.createElement('div'); el.className = `toast ${cls}`; el.textContent = msg; toastHost.append(el); while (toastHost.children.length > 4) toastHost.firstChild.remove(); setTimeout(() => el.remove(), 2400); }
function saveNow() { if (!state || !storage) return false; try { state.lastTick = Date.now(); return saveGame(state, storage, Date.now()); } catch { return false; } }
function settleOffline(sec) { if (!(sec > 1)) return null; return simulateOffline(state, Math.min(sec, 30 * 24 * 3600)); }
function scheduleReminders() { const bridge = window.AndroidBridge; if (!bridge?.schedule || !state) return; try { const chk = checkPrestige(state); bridge.schedule(1, chk.eligible ? '☄️ 大迁徙就绪' : '', chk.eligible ? `方舟已备好火种，可获得 ${calcDustGain(state)} 枚辐尘核心` : '', chk.eligible ? 5 : 0); bridge.schedule(2, state.events.inbox.length ? '📻 无线电有新电报' : '', state.events.inbox.length ? `收件箱有 ${state.events.inbox.length} 条未读电报` : '', state.events.inbox.length ? 10 : 0); bridge.schedule(3, '🌙 离线补给站', `离线上限 ${getMods(state).offlineCapHours} 小时`, 3600); } catch { /* bridge 不影响游戏 */ } }
function refresh() { renderPlaque(); positionBubble(); }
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
    case 'recruitSurvivor': r = recruitSurvivor(state); toast(r.ok ? `📻 新幸存者加入：人口 ${r.survivors}/${r.max}` : r.reason, r.ok ? 'ok' : 'bad'); break;
    case 'setCampMode': r = setCampMode(state, payload.mode); break;
    case 'setBuyMode': if (['x1', 'x10', 'max'].includes(payload.mode)) { state.settings.buyAmount = payload.mode; r = { ok: true }; } break;
    case 'claimGoal': { const g = GOALS[Math.min(GOALS.length - 1, state.goals.current || 0)]; if (!g || !goalDone(g, state)) r = { ok: false, reason: '目标尚未达成' }; else { addResource(state, g.reward.key, g.reward.amount); state.goals.done[g.id] = true; state.goals.current++; sfx('good'); toast(`目标完成：+${g.reward.amount} ${RESOURCES[g.reward.key].name}`, 'gold'); r = { ok: true }; } break; }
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
    default: r = { ok: false, reason: '未知操作' };
  }
  refresh(); return r;
}
function itemScoreFor(it) { return (it.stats?.atk || 0) * 2 + (it.stats?.hp || 0) + (it.stats?.crit || 0) * 4 + (it.stats?.loot || 0); }
function bestMemberFor(itemId) { const it = state.inventory.find(i => i.id === itemId); if (!it) return ''; return [...state.squad.members].sort((a, b) => (itemScoreFor(b.gear[it.slot] || { stats: {} })) - (itemScoreFor(a.gear[it.slot] || { stats: {} })))[0].id; }
function loop() {
  if (!booted || document.hidden) return;
  const now = nowPerf(); let dt = (now - lastFrame) / 1000; lastFrame = now; if (!(dt > 0)) dt = .25;
  if (dt > 60) { const rep = settleOffline(dt); if (rep) { saveNow(); showOfflineReport(rep, saveNow); } }
  else if (dt > .02) {
    const d = Math.min(dt, 5); tick(state, d); tickAirdrop(state, d); tickHorde(state, d); const ults = tickHeroics(state, d); for (const u of ults) if (u?.ok) { sfx(`ult_${u.cls}`); triggerTownUltFx(u.cls, u.name); }
    const av = getAirdropView(state); if (av?.active && !lastAirdrop) sfx('airdropAlarm'); lastAirdrop = !!av?.active;
    const bk = state.combat.mode === 'fight' && state.combat.boss ? `${state.progress.zone}:${state.progress.floor}` : ''; if (bk && bk !== lastBossKey) sfx('bossHorn'); lastBossKey = bk;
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
  });
  initV5UI({ getState: () => state, action, getHorde: () => getHordeView(state), getHeroics: () => getHeroicsView(state), getMods: () => getMods(state), pan: where => town.panTo(where === 'defense' ? 1110 : where === 'farm' ? 0 : 330), canvasDebug: () => getTownDebug(), refreshCanvas: () => { positionBubble(); syncBuildingLabels(); } });
  initAudio(state.settings.sound);
  booted = true;
  const elapsed = loadResult.loaded && loadResult.savedLastTick ? Math.floor((Date.now() - loadResult.savedLastTick) / 1000) : 0;
  if (elapsed > 5) { if (elapsed >= 60) { const rep = settleOffline(elapsed); if (rep) setTimeout(() => showOfflineReport(rep, saveNow), 120); } else advanceState(state, Math.min(elapsed, 600)); }
  refresh(); if (loadResult.migrated) toast('检测到旧版存档，已保留全部进度', 'gold');
  lastFrame = nowPerf(); lastSaveAt = Date.now(); scheduleReminders(); setInterval(loop, 250);
  document.addEventListener('pointerdown', () => { if (!audioUnlocked) { audioUnlocked = true; initAudio(state.settings.sound); } else resumeAudio(); }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { hiddenAt = Date.now(); saveNow(); suspendAudio(); } else { resumeAudio(); lastFrame = nowPerf(); const away = hiddenAt ? (Date.now() - hiddenAt) / 1000 : 0; hiddenAt = 0; if (away > 5) { const rep = settleOffline(away); saveNow(); refresh(); if (rep) showOfflineReport(rep, saveNow); } } });
  window.addEventListener('beforeunload', saveNow); window.addEventListener('pagehide', saveNow); window.addEventListener('blur', saveNow);
  window.__WASTELAND__ = {
    version: '5.5.0', storageKey: SAVE_KEY, getState: () => state, saveNow, refresh, action,
    openDrawer, closeDrawer, getOpenDrawer, setMode, setTransparent, setLabelsVisible, getLabelsVisible, selectBuilding: openBuildingBubble, closeBuildingBubble: closeBubble,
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
  };
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
