// UI 数字/文本格式化工具（纯函数，零 DOM 依赖）

export function safe(n) { return typeof n === 'number' && Number.isFinite(n) ? n : 0; }

// 紧凑数字：9999 以下显示整数，万级以上用 k/M/B/T
export function fmt(n) {
  n = safe(n);
  const neg = n < 0;
  const abs = Math.abs(n);
  let s;
  if (abs >= 1e15) s = (abs / 1e15).toFixed(2) + 'Q';
  else if (abs >= 1e12) s = (abs / 1e12).toFixed(2) + 'T';
  else if (abs >= 1e9) s = (abs / 1e9).toFixed(2) + 'B';
  else if (abs >= 1e6) s = (abs / 1e6).toFixed(2) + 'M';
  else if (abs >= 1e4) s = (abs / 1e3).toFixed(1) + 'k';
  else if (abs >= 100) s = String(Math.floor(abs));
  else if (abs >= 10) s = (Math.floor(abs * 10) / 10).toString();
  else s = (Math.floor(abs * 100) / 100).toString();
  return (neg ? '-' : '') + s;
}

// 存量（向下取整风格，保留小数资源如芯片显示 1 位）
export function fmtStock(n, fractional = false) {
  n = safe(n);
  if (fractional) return (Math.floor(n * 10) / 10).toString();
  return fmt(Math.floor(n + 1e-9));
}

// 速率：x/s → 带符号紧凑显示
export function fmtRate(n) {
  n = safe(n);
  const abs = Math.abs(n);
  if (abs < 0.005) return '0/s';
  const sign = n > 0 ? '+' : '-';
  let v;
  if (abs >= 10000) v = fmt(abs);
  else if (abs >= 10) v = (Math.round(abs * 10) / 10).toString();
  else if (abs >= 1) v = abs.toFixed(2).replace(/\.?0+$/, '');
  else v = abs.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  return `${sign}${v}/s`;
}

export function fmtPct(x, digits = 0) {
  const v = safe(x) * 100;
  return `${v.toFixed(digits)}%`;
}

export function fmtSignedPct(x, digits = 0) {
  const v = safe(x) * 100;
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

export function fmtDuration(sec) {
  sec = Math.max(0, Math.floor(safe(sec)));
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) return `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export function fmtCooldown(sec) {
  const s = Math.max(0, safe(sec));
  return s >= 1 ? `${Math.ceil(s)}s` : `${s.toFixed(1)}s`;
}

export function fmtResetIn(sec) {
  sec = Math.max(0, Math.floor(safe(sec)));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function slotIcon(slot) {
  return { weapon: '🗡️', armor: '🛡️', trinket: '📿', chip: '💠' }[slot] || '❔';
}
export function slotName(slot) {
  return { weapon: '武器', armor: '护甲', trinket: '饰品', chip: '芯片' }[slot] || slot;
}

const STAT_ORDER = ['atk', 'hp', 'crit', 'loot', 'campProd', 'offline', 'power'];
const STAT_SHORT = { atk: '攻', hp: '生', crit: '暴', loot: '掉', campProd: '营地', offline: '离线', power: '电' };

// 单件装备属性摘要（含芯片强化折算）
export function itemStatsText(item, stats) {
  if (!item) return '';
  const st = stats || item.stats || {};
  const parts = [];
  for (const k of STAT_ORDER) {
    const v = st[k];
    if (!v) continue;
    if (k === 'atk' || k === 'hp') parts.push(`${STAT_SHORT[k]}+${Math.round(v * 100) / 100}`);
    else parts.push(`${STAT_SHORT[k]}+${(v * 100).toFixed(1)}%`);
  }
  const enh = item.slot === 'chip' && item.enh > 0 ? ` +${item.enh}` : '';
  return (parts.join(' ') || '无词条') + enh;
}

export function creatureBarWidth(hp, maxHp) {
  if (!(maxHp > 0)) return 0;
  return Math.max(0, Math.min(100, (hp / maxHp) * 100));
}

export function signed(n, digits = 0) {
  const v = safe(n);
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;
}
