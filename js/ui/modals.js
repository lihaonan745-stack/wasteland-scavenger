// 模态框：离线战报 / 无线电收件箱（电报阅读与选项）/ 设置与 Base64 导入导出 / 首次欢迎 / 确认框
// 全部通过 DOM API 构建，不拼 innerHTML；使用原生 <dialog>（showModal）获得焦点管理、Esc 关闭与 inert 背景

import { EVENT_MAP, RADIO_PROTOCOLS } from '../config/events.js';
import { RESOURCES } from '../config/resources.js';
import { canChooseEvent } from '../engine/events.js';
import { exportSave, importSave, SAVE_KEY } from '../engine/save.js';
import { getMods } from '../engine/economy.js';
import { itemScore, getItemStats, QUALITIES } from '../config/gear.js';
import { itemStatsText } from './format.js';
import { icon } from './icons.js';

let root = null;
let ctx = { getState: () => null, dispatch: () => ({ ok: false }), toast: () => {} };

export function initModals(context) {
  ctx = { ...ctx, ...context };
  root = document.getElementById('modal-root');
}

export function closeModal() {
  if (!root) return;
  const dlg = root.querySelector('dialog.modal-box');
  if (dlg && dlg.open) { try { dlg.close(); } catch (e) { /* 已关闭 */ } }
  root.textContent = '';
  unlockPageScroll();
}

function lockPageScroll() {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.add('modal-scroll-lock');
}
function unlockPageScroll() {
  if (typeof document === 'undefined') return;
  if (!root || !root.querySelector('dialog.modal-box')) {
    document.documentElement.classList.remove('modal-scroll-lock');
  }
}

// v5.8 中英混用清零：展示文案里的英文阶段词统一换成「营地时代 N（名称）」，与 18 步新手引导的「目标 N/18」彻底区分
const ERA_NAMES = { 1: '荒野篝火', 2: '铁皮前哨', 3: '地下掩体', 4: '末日方舟' };
const eraLabel = n => `营地时代 ${n}（${ERA_NAMES[n] || '未知时代'}）`;
const zhText = s => String(s).replace(/PHASE\s*(\d)/gi, (_, n) => eraLabel(Number(n))).replace(/Phase\s*(\d)/gi, (_, n) => eraLabel(Number(n)));
const TEXT_ATTRS = new Set(['title', 'aria-label', 'placeholder']);

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const k of Object.keys(attrs || {})) {
    const v = attrs[k];
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = zhText(v);
    else if (k === 'html') el.innerHTML = zhText(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'disabled' || k === 'readOnly' || k === 'checked') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : (TEXT_ATTRS.has(k) ? zhText(v) : String(v)));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(zhText(c)) : c);
  }
  return el;
}

function outside(e, box) {
  const r = box.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

function openBox(title, bodyNodes, opts = {}) {
  if (!root) return null;
  root.textContent = '';
  const titleEl = h('div', { class: 'modal-title', id: 'modal-title' });
  if (opts.icon) titleEl.appendChild(icon(opts.icon));
  titleEl.appendChild(document.createTextNode(title));
  if (opts.closable !== false) {
    titleEl.appendChild(h('button', { class: 'btn tiny ghost modal-close', type: 'button', 'aria-label': '关闭', onClick: closeModal }, icon('close')));
  }
  // 标题与底部按钮固定可见，中间内容区独立滚动（长战报/设置在小屏也能直接点到主按钮）
  const flatNodes = bodyNodes.filter(n => n !== null && n !== undefined && n !== false);
  const isFooter = (n) => n.classList && n.classList.contains('modal-btns');
  const footerNodes = flatNodes.filter(isFooter);
  const bodyEl = h('div', { class: 'modal-body' }, ...flatNodes.filter(n => !isFooter(n)));
  const box = h('dialog', {
    class: 'modal-box' + (opts.className ? ` ${opts.className}` : ''),
    id: opts.id || null,
    'aria-labelledby': 'modal-title',
    closedby: opts.closable === false ? 'none' : 'any',
  }, titleEl, bodyEl, ...footerNodes);
  // Esc / 返回手势由原生 dialog 处理；closedby="any" 声明式遮罩关闭 + 旧浏览器 pointer 回退
  let pressedOutside = false;
  box.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, box); });
  box.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e, box) && opts.closable !== false) closeModal();
    pressedOutside = false;
  });
  box.addEventListener('cancel', () => { setTimeout(unlockPageScroll, 0); });
  box.addEventListener('close', () => {
    if (root && box.parentNode === root) root.textContent = '';
    unlockPageScroll();
  });
  root.appendChild(box);
  lockPageScroll();
  if (typeof box.showModal === 'function') {
    try { box.showModal(); } catch (e) { box.setAttribute('open', ''); }
  } else {
    box.setAttribute('open', '');
  }
  return box;
}

// 把文本里与当前资源/增益相关的负数与正数高亮（用于战报面板）
function fmtSigned(n) {
  if (!Number.isFinite(n)) return '0';
  const sign = n > 0 ? '+' : '';
  const abs = Math.abs(n);
  const s = abs >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : abs >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : (Math.round(n * 10) / 10).toString();
  return sign + s;
}

const SLOT_NAME = { weapon: '武器', armor: '护甲', trinket: '饰品', chip: '战术芯片' };

// 战利品评分对比：与小队当前同槽位装备比较，取收益最高的队员
function bestScoreInfo(state, item) {
  if (!state || !state.squad) return null;
  const mods = getMods(state);
  let best = null;
  for (const m of state.squad.members) {
    const cur = m.gear ? m.gear[item.slot] : null;
    const curScore = cur ? itemScore(cur, m.cls, mods.enhancePowerMult) : 0;
    const score = itemScore(item, m.cls, mods.enhancePowerMult);
    const gain = score - curScore;
    if (!best || gain > best.gain) best = { member: m, gain, score, has: !!cur };
  }
  return best;
}

// ===== 离线战报（电报开箱） =====
export function showOfflineReport(rep, onClose) {
  if (!rep || !(rep.simulatedSec > 0)) { if (onClose) onClose(); return; }
  const state = ctx.getState();
  const nodes = [];
  nodes.push(h('div', { class: 'tele-head' },
    h('span', { class: 'th-ico' }, icon('scan')),
    h('div', {},
      h('div', { class: 'oh-main' }, `离线 ${rep.elapsedText} · 效率 ${Math.round(rep.efficiency * 100)}%`),
      h('div', { class: 'oh-sub' },
        rep.capped
          ? `已补产至上限 ${Math.round(rep.capSec / 3600)} 小时（离线扩容科技可提升至 12/18/24h；实际离开 ${Math.round(rep.requestedSec / 3600 * 10) / 10}h）`
          : `按真实离线时长结算，当前离线补产上限 ${Math.round(rep.capSec / 3600)} 小时`)
    )
  ));

  // 战斗与分解
  nodes.push(h('div', { class: 'tele-sec' }, '战斗与分解'));
  const gridItem = (label, val, icoName, cls = '') => h('div', { class: `offline-item ${cls}` },
    h('span', { class: 'oi-lbl' }, icon(icoName), label),
    h('span', { class: 'oi-val' }, val));
  const parts = Math.round(rep.dismantleYield.parts || 0);
  nodes.push(h('div', { class: 'offline-grid' },
    gridItem('击杀', String(rep.kills), 'skull'),
    gridItem('击败 BOSS', String(rep.bossKills), 'crown'),
    gridItem('休整次数', String(rep.wipes), 'clock'),
    gridItem('处理电报', String(rep.eventsResolved), 'inbox'),
    gridItem('待读电报', String(rep.eventsPending), 'terminal'),
    gridItem('自动分解', `${rep.itemsDismantled} 件 → 芯片 +${Math.round(rep.dismantleYield.chips)}${parts ? ` · 零件 +${parts}` : ''}`, 'recycle', 'wide'),
  ));

  // 资源净变化
  nodes.push(h('div', { class: 'tele-sec' }, '资源净变化'));
  const resKeys = ['food', 'water', 'scrap', 'power', 'parts', 'data', 'chips'];
  const deltaRows = resKeys.map(k => {
    const d = rep.delta[k] || 0;
    const meta = RESOURCES[k];
    return h('div', { class: `offline-item ${d > 0 ? 'pos' : d < 0 ? 'neg' : ''}` },
      h('span', { class: 'oi-lbl' }, icon(`res_${k}`), meta.name),
      h('span', { class: 'oi-val' }, fmtSigned(d))
    );
  });
  nodes.push(h('div', { class: 'offline-grid' }, deltaRows));

  // 稀有战利品（品质色边 + 评分对比）
  if (rep.itemsKept && rep.itemsKept.length) {
    nodes.push(h('div', { class: 'tele-sec' }, `保留的稀有装备（${rep.itemsKept.length} 件）`));
    const mods = state ? getMods(state) : null;
    nodes.push(h('div', { class: 'offline-loot' }, rep.itemsKept.slice(0, 12).map(it => {
      const info = bestScoreInfo(state, it);
      const eff = mods ? getItemStats(it, mods.enhancePowerMult) : it.stats;
      const scoreTxt = info
        ? (info.gain > 0.5 ? `+${Math.round(info.gain)}` : info.has ? '持平' : '可穿戴')
        : '';
      return h('div', { class: `loot-card q${it.quality}` },
        h('span', { class: 'lc-ico' }, icon(`slot_${it.slot}`)),
        h('div', {},
          h('div', { class: 'lc-name' }, it.name),
          h('div', { class: 'lc-meta' }, `${SLOT_NAME[it.slot] || it.slot} · ${QUALITIES[it.quality]?.name || ''} · ${itemStatsText(it, eff)}`)
        ),
        h('div', { class: 'lc-score' },
          h('b', { class: info && info.gain > 0.5 ? 'up' : 'down' }, scoreTxt),
          info ? `${info.member.name}` : '')
      );
    })));
    if (rep.itemsKept.length > 12) {
      nodes.push(h('div', { class: 'hint' }, `另有 ${rep.itemsKept.length - 12} 件稀有装备已收入背包。`));
    }
  }
  if (rep.zoneNamesUnlocked && rep.zoneNamesUnlocked.length) {
    nodes.push(h('div', { class: 'modal-text good' }, `新区域解锁：${rep.zoneNamesUnlocked.join('、')}`));
  }
  if (rep.survivorsGained > 0) {
    nodes.push(h('div', { class: 'modal-text good' }, `新幸存者加入营地：+${rep.survivorsGained}`));
  }
  nodes.push(h('div', { class: 'hint', style: 'margin:8px 0 2px' },
    `小队当前在「${rep.combatEnd.zone}」第 ${rep.combatEnd.floor} 层${rep.eventsPending > 0 ? '；收件箱有未读电报等你查看' : ''}。`));
  nodes.push(h('div', { class: 'modal-btns' },
    h('button', { class: 'btn primary wide', type: 'button', onClick: () => { closeModal(); if (onClose) onClose(); } }, '收下物资，继续拾荒')
  ));
  openBox('离线战报', nodes, { icon: 'scan', id: 'offline-modal', className: 'offline-modal' });
}

// ===== 收件箱列表 =====
export function showInbox() {
  const state = ctx.getState();
  const inbox = state.events.inbox || [];
  const nodes = [];

  if (inbox.length === 0) {
    nodes.push(h('div', { class: 'modal-text' }, '收件箱空空如也。营地电台仍在沙沙作响——每 2.5~5 分钟会收到一封新电报，最多囤积 5 条，绝不强制弹窗。'));
  } else {
    nodes.push(h('div', { class: 'modal-text' }, `未读电报 ${inbox.length}/5。点击任意电报阅读并选择应对方式：`));
    const list = h('div', { class: 'inbox-list' });
    for (const entry of inbox) {
      const def = EVENT_MAP[entry.eventId];
      if (!def) continue;
      list.appendChild(h('button', {
        class: 'inbox-card', type: 'button', 'data-event-id': def.id,
        onClick: () => showEventModal(entry.uid),
      },
        h('span', { class: 'ic-icon', 'aria-hidden': 'true' }, def.icon),
        h('span', { class: 'ic-main' },
          h('span', { class: 'ic-title' }, h('span', { class: 'dot', 'aria-hidden': 'true' }), def.title),
          h('span', { class: 'ic-preview' }, def.text.slice(0, 26) + '…')
        ),
        h('span', { class: 'ic-go' }, '阅读 ›')
      ));
    }
    nodes.push(list);
  }

  // 无线电自动协议（科技解锁后）
  const mods = getMods(state);
  if (mods.radioAI) {
    nodes.push(h('div', { class: 'settings-block' },
      h('div', { class: 'sb-title' }, icon('scan'), '无线电自动协议 AI'),
      h('div', { class: 'hint', style: 'margin-bottom:6px' }, '新电报到达时会按所选协议自动抉择；资源不足时自动降级到免费选项。'),
      h('div', { class: 'protocol-row' },
        ...['safe', 'balanced', 'bold'].map(id => h('button', {
          class: `btn small ${state.settings.radioProtocol === id ? 'on' : ''}`,
          type: 'button', 'data-protocol': id,
          onClick: () => {
            const r = ctx.dispatch('setProtocol', { protocol: id });
            if (r && r.ok) { ctx.toast(`已切换为「${RADIO_PROTOCOLS[id].name}」`, 'ok'); showInbox(); }
          },
        }, RADIO_PROTOCOLS[id].name))
      ),
      h('div', { class: 'hint', style: 'margin-top:5px' }, RADIO_PROTOCOLS[state.settings.radioProtocol].desc)
    ));
  } else {
    nodes.push(h('div', { class: 'hint', style: 'margin-bottom:6px' }, '研究「无线电自动协议」后，可解锁 稳健 / 均衡 / 进取 三种 AI 托管模式自动处理电报。'));
  }

  const hist = (state.events.history || []).slice(-3).reverse();
  if (hist.length) {
    nodes.push(h('div', { class: 'codex-line' },
      '最近处理：' + hist.map(x => {
        const def = EVENT_MAP[x.eventId];
        return def ? def.title : '';
      }).filter(Boolean).join(' · ')
    ));
  }
  nodes.push(h('div', { class: 'modal-btns' },
    h('button', { class: 'btn', type: 'button', onClick: closeModal }, '返回营地')
  ));
  openBox(`无线电收件箱（${inbox.length}/5）`, nodes, { icon: 'inbox' });
}

// ===== 阅读单封电报并作选择 =====
export function showEventModal(uid) {
  const state = ctx.getState();
  const entry = state.events.inbox.find(e => e.uid === uid);
  if (!entry) { showInbox(); return; }
  const def = EVENT_MAP[entry.eventId];
  if (!def) { showInbox(); return; }
  const nodes = [];
  nodes.push(h('div', { class: 'event-body' }, def.text));
  const choices = h('div', { class: 'event-choices' });
  const tagLabel = { safe: '稳健', balanced: '均衡', bold: '进取' };
  def.choices.forEach((c, idx) => {
    const ok = canChooseEvent(state, def.id, idx);
    const costText = c.cost ? '费用：' + Object.entries(c.cost).map(([k, v]) => `${RESOURCES[k]?.name || k} ${v}`).join('  ') + ' · ' : '';
    choices.appendChild(h('button', {
      class: 'choice-btn', type: 'button', disabled: !ok, 'data-choice': String(idx),
      onClick: () => {
        const r = ctx.dispatch('resolveEvent', { uid, idx });
        if (r && r.ok) {
          ctx.toast(`${def.title}：${c.label}（${c.preview}）`, 'ok');
          if (ctx.getState().events.inbox.length > 0) showInbox();
          else closeModal();
        } else {
          ctx.toast((r && r.reason) || '资源不足，无法选择该选项', 'bad');
        }
      },
    },
      h('span', { class: 'ch-label' }, h('span', { class: `ch-tag ${c.tag}` }, tagLabel[c.tag]), c.label),
      h('span', { class: 'ch-preview' }, (ok ? '' : '（资源不足）') + costText + c.preview)
    ));
  });
  nodes.push(choices);
  nodes.push(h('div', { class: 'modal-btns row' },
    h('button', { class: 'btn', type: 'button', onClick: showInbox }, '← 返回收件箱')
  ));
  openBox(def.title, nodes, { icon: 'inbox' });
}

// ===== 设置与存档 =====
export function showSettings() {
  const state = ctx.getState();
  const mods = getMods(state);
  const saveTime = state.savedAt ? new Date(state.savedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '—';
  const bridgeOn = typeof window !== 'undefined' && !!(window.AndroidBridge && window.AndroidBridge.schedule);
  const nodes = [];

  nodes.push(h('div', { class: 'settings-block' },
    h('div', { class: 'sb-title' }, icon('crate'), '存档状态'),
    h('div', { class: 'kv-line' }, `存档键：${SAVE_KEY}`),
    h('div', { class: 'kv-line' }, `自动存盘：每 5 秒节流 + 切后台/关闭页面时立即保存（上次 ${saveTime}）`),
    h('div', { class: 'kv-line' }, `版本：v4.3 · 第 ${state.prestigeCount} 次纪元 · 历史辐尘 ${state.meta.dustEarned}`),
    h('div', { class: 'kv-line' }, `旧世界先驱礼包：${state.meta.veteranGift ? '已领取' : '未领取（检测到旧版存档时自动发放）'}`),
    h('div', { class: 'kv-line' }, `原生推送桥接：${bridgeOn ? '已检测到 AndroidBridge.schedule' : '未检测到（网页环境自动跳过）'}`),
    h('div', { class: 'settings-row' },
      h('button', { class: 'btn small', type: 'button', onClick: () => {
        const r = ctx.dispatch('toggleSound', {});
        ctx.toast(r && r.sound ? '声音已开启' : '声音已关闭', 'ok');
        showSettings();
      } }, state.settings.sound ? '声音：开' : '声音：关'),
    )
  ));

  if (mods.radioAI) {
    nodes.push(h('div', { class: 'settings-block' },
      h('div', { class: 'sb-title' }, icon('scan'), '无线电自动协议'),
      h('div', { class: 'protocol-row' },
        ...['safe', 'balanced', 'bold'].map(id => h('button', {
          class: `btn small ${state.settings.radioProtocol === id ? 'on' : ''}`,
          type: 'button',
          onClick: () => { ctx.dispatch('setProtocol', { protocol: id }); showSettings(); },
        }, RADIO_PROTOCOLS[id].name))
      ),
      h('div', { class: 'hint', style: 'margin-top:5px' }, RADIO_PROTOCOLS[state.settings.radioProtocol].desc)
    ));
  }

  // 导出
  let exportCode = '';
  try { exportCode = exportSave(state); } catch (e) { exportCode = ''; }
  const exportArea = h('textarea', { readOnly: true, 'aria-label': '导出存档 Base64', spellcheck: 'false' });
  exportArea.value = exportCode;
  nodes.push(h('div', { class: 'settings-block' },
    h('div', { class: 'sb-title' }, icon('up'), '导出存档（Base64）'),
    exportArea,
    h('div', { class: 'settings-row' },
      h('button', { class: 'btn small', type: 'button', onClick: () => {
        exportArea.focus(); exportArea.select();
        let done = false;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(exportCode).then(() => ctx.toast('已复制导出码到剪贴板', 'ok')).catch(() => {});
            done = true;
          }
        } catch (e) { done = false; }
        if (!done) {
          try { document.execCommand('copy'); ctx.toast('已复制导出码', 'ok'); }
          catch (e) { ctx.toast('请手动全选复制上方文本', 'bad'); }
        }
      } }, '全选并复制')
    )
  ));

  // 导入
  const importArea = h('textarea', { placeholder: '把这里替换为导出的 Base64 存档码，然后点击「导入存档」…', 'aria-label': '导入存档 Base64', spellcheck: 'false' });
  nodes.push(h('div', { class: 'settings-block' },
    h('div', { class: 'sb-title' }, icon('crate'), '导入存档'),
    importArea,
    h('div', { class: 'settings-row' },
      h('button', { class: 'btn small ok', type: 'button', onClick: () => {
        const code = (importArea.value || '').trim();
        if (!code) { ctx.toast('请先粘贴导出码', 'bad'); return; }
        const r = importSave(code);
        if (!r.ok) { ctx.toast(r.reason || '导入失败', 'bad'); return; }
        const res = ctx.dispatch('importState', { state: r.state });
        if (res && res.ok) { ctx.toast('存档导入成功，进度已恢复', 'ok'); closeModal(); }
        else ctx.toast('导入失败：存档无效', 'bad');
      } }, '导入存档')
    ),
    h('div', { class: 'hint', style: 'margin-top:5px' }, '导入会立即覆盖当前进度并重载页面。也可把旧版 v2/v3 存档的旧 key 保留在浏览器中，下次打开会自动迁移并发放「旧世界先驱礼包」。')
  ));

  nodes.push(h('div', { class: 'settings-block' },
    h('div', { class: 'sb-title' }, icon('close'), '危险操作'),
    h('div', { class: 'settings-row' },
      h('button', { class: 'btn small danger', type: 'button', onClick: () => {
        showConfirm('清空存档？', '将删除本机全部进度（含辐尘、天赋、成就），从第 1 天重新开始，且无法恢复。', () => {
          ctx.dispatch('resetSave', {});
        });
      } }, '清空存档重新开始')
    )
  ));

  nodes.push(h('div', { class: 'modal-btns' },
    h('button', { class: 'btn', type: 'button', onClick: closeModal }, '关闭')
  ));
  openBox('设置与存档', nodes, { icon: 'settings' });
}

// ===== 首次欢迎 =====
export function showWelcome() {
  const nodes = [];
  nodes.push(h('div', { class: 'modal-text' },
    '欢迎回到废土。这里是你的营地终端 WASTELAND-OS —— 三条生存守则请记好：'));
  nodes.push(h('div', { class: 'modal-text' },
    h('div', {}, '绝对不死人：食物 / 净水 / 电力见底只会让营地降效（100% → 50% → 25%）并延长小队休整，不会饿死任何人。'),
    h('div', {}, '没有强制弹窗：随机电报全部进顶部收件箱（最多囤 5 条），有空再看。'),
    h('div', {}, '离线也在推进：关掉页面后营地与小队自动挂机，默认 75% 效率、8 小时上限（科技可扩到 24h，天赋升到 100%）。')
  ));
  nodes.push(h('div', { class: 'modal-text' },
    '底部页签按进度解锁：营地（建设/人力）、小队（战况/队员），随后解锁装备、科技、迁徙；跟着顶部目标条走即可。'));
  nodes.push(h('div', { class: 'modal-btns' },
    h('button', { class: 'btn primary wide', type: 'button', onClick: closeModal }, '开始拾荒')
  ));
  openBox('欢迎来到废土', nodes, { icon: 'flame' });
}

// ===== v4.3 玩法指南（原生 <dialog>，ESC / 遮罩 / 关闭按钮均可关） =====
export function showGuide() {
  if (!root) return null;
  const block = (title, iconName, lines) => h('section', { class: 'guide-block' },
    h('div', { class: 'guide-h' }, h('span', { class: 'guide-h-ico', 'aria-hidden': 'true' }, icon(iconName)), h('span', '', title)),
    ...lines.map(t => h('p', { class: 'guide-p' }, t))
  );
  const nodes = [
    h('div', { class: 'guide-intro' }, '废土手台速查 · 4 块看懂怎么变强'),
    block('① 核心循环', 'recycle', [
      '营地造资源 / 点科技 → 小队自动推图刷装备 → 营地变强再去推更高区域。',
      '离线也在挂机推进；食物 / 净水见底只会降效，绝不会饿死人。',
    ]),
    block('② 4 个营地时代与人口扩编', 'people', [
      '营地时代 1（荒野篝火）→ 营地时代 2（铁皮前哨，废料拆解场 Lv.4）→ 营地时代 3（地下掩体，零件加工厂 Lv.2）→ 营地时代 4（末日方舟，方舟奇观工程 Lv.1）。',
      '基础 10 人；营地时代 2 / 3 / 4 各 +4，建成巨型净水循环塔 +1、聚变能源矩阵 +1，满编 24 人。',
    ]),
    block('③ 战场集火补刀 · 血月怒气爆发', 'crosshair', [
      '点下方目标芯片集火、点舞台丧尸补刀、点降落空投箱领补给。',
      '血月能量满后拉响 30 秒守城；燃烧瓶 / 照明弹 / 怒气爆发随时救场。',
    ]),
    block('④ 大迁徙与资源转化', 'prestige', [
      '周目门槛逐轮提高（第 1 轮 T3 → 第 2 轮 T4 → 第 3 轮 T5 → 第 4 轮起 T6），首次突破 T4 / T5 / T6 额外 +6 / +10 / +16 辐尘。',
      '方舟核心强化（核心产能 / 小队战备）每级 +4%，跨迁徙永久保留、随等级逐步提价；协议页可物资精炼、补给换芯片。',
      '辐尘全局加成 50 尘内大幅提升，之后平滑递增（最高 +300%）。',
      '第 1 周目前 12h 食物 / 净水补给保底 75%；4 项末段科技带「✦ 跨轮永久」研究 1 次永久保留。',
    ]),
    h('div', { class: 'modal-btns' },
      h('button', { class: 'btn primary wide', type: 'button', onClick: closeModal }, '知道了')
    ),
  ];
  return openBox('玩法指南', nodes, { icon: 'book', id: 'guide-dialog', className: 'guide-dialog' });
}

// ===== 确认框 =====
export function showConfirm(title, text, onConfirm, confirmLabel = '确认') {
  const nodes = [];
  nodes.push(h('div', { class: 'modal-text' }, text));
  nodes.push(h('div', { class: 'modal-btns row' },
    h('button', { class: 'btn', type: 'button', onClick: closeModal }, '取消'),
    h('button', { class: 'btn primary', type: 'button', onClick: () => { closeModal(); if (onConfirm) onConfirm(); } }, confirmLabel)
  ));
  openBox(title, nodes, { icon: 'prestige' });
}

// 通用信息框（如介绍/说明）
export function showInfo(title, text) {
  openBox(title, [
    h('div', { class: 'modal-text' }, text),
    h('div', { class: 'modal-btns' }, h('button', { class: 'btn', type: 'button', onClick: closeModal }, '知道了')),
  ]);
}

// 若当前无模态框返回 true（供 main 判断是否需要弹离线战报/欢迎）
export function isModalOpen() {
  return !!(root && root.childNodes.length > 0);
}
