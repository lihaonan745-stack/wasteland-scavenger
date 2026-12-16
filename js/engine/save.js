// 存档：localStorage 适配（storage 由调用方注入，Node 测试可用内存实现）、Base64 导出/导入、旧档迁移
// 纯逻辑零 DOM

import {
  SAVE_KEY, LEGACY_KEYS, normalizeState, createInitialState, grantVeteranGift,
} from './state.js';

export { SAVE_KEY, LEGACY_KEYS };

export function serializeState(state, now = Date.now()) {
  const copy = { ...state, savedAt: now, lastTick: now, version: 3 };
  delete copy._capture;
  delete copy._offlineEff;
  return JSON.stringify(copy);
}

export function deserializeState(json, now = Date.now()) {
  try {
    const raw = JSON.parse(json);
    if (!raw || typeof raw !== 'object') return null;
    return normalizeState(raw, now);
  } catch (e) {
    return null;
  }
}

// UTF-8 安全的 Base64 编解码（浏览器与 Node 24 均原生支持 btoa/atob/TextEncoder）
export function encodeBase64(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function decodeBase64(b64) {
  try {
    const clean = String(b64 || '').replace(/\s+/g, '');
    if (!clean) return null;
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch (e) {
    return null;
  }
}

export function exportSave(state) {
  return encodeBase64(serializeState(state, Date.now()));
}

export function importSave(code, now = Date.now()) {
  const json = decodeBase64(code);
  if (!json) return { ok: false, reason: '存档编码无效，请确认完整复制了导出的 Base64 文本' };
  let raw;
  try { raw = JSON.parse(json); } catch (e) { return { ok: false, reason: '存档内容损坏（JSON 解析失败）' }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.resources || typeof raw.resources !== 'object' || Array.isArray(raw.resources)) {
    return { ok: false, reason: '这不是有效的《废土拾荒》v3 存档' };
  }
  const state = normalizeState(raw, now);
  return { ok: true, state };
}

export function saveGame(state, storage, now = Date.now()) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  state.savedAt = now;
  state.lastTick = now;
  try {
    storage.setItem(SAVE_KEY, serializeState(state, now));
    return true;
  } catch (e) {
    return false;
  }
}

export function findLegacySave(storage) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  for (const key of LEGACY_KEYS) {
    if (key === SAVE_KEY) continue;
    let raw = null;
    try { raw = storage.getItem(key); } catch (e) { raw = null; }
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return key;
    } catch (e) { /* 不是合法旧档，忽略 */ }
  }
  return null;
}

// 读取存档：优先新 key；若只有旧版 wasteland_scavenger_v3（v2.1）或更早存档 → 新建并发放「旧世界先驱礼包」
export function loadGame(storage, now = Date.now()) {
  const result = { state: null, loaded: false, fresh: true, migrated: false, legacyKey: null, savedLastTick: null };
  if (storage && typeof storage.getItem === 'function') {
    let raw = null;
    try { raw = storage.getItem(SAVE_KEY); } catch (e) { raw = null; }
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.resources && typeof parsed.resources === 'object' && !Array.isArray(parsed.resources)) {
          result.state = normalizeState(parsed, now);
          result.loaded = true;
          result.fresh = false;
          result.savedLastTick = Number.isFinite(Number(parsed.lastTick)) ? Number(parsed.lastTick) : now;
          return result;
        }
      } catch (e) { /* 损坏存档：走新档 / 旧档迁移 */ }
    }
    const legacyKey = findLegacySave(storage);
    if (legacyKey) {
      const state = createInitialState(now);
      state.meta.legacyKeyFound = true;
      grantVeteranGift(state);
      result.state = state;
      result.loaded = false;
      result.fresh = true;
      result.migrated = true;
      result.legacyKey = legacyKey;
      try {
        storage.setItem(legacyKey + '_backup', storage.getItem(legacyKey));
        storage.removeItem(legacyKey);
      } catch (e) { /* 忽略存储异常 */ }
      // 迁移后立即落盘到新 key，避免自动存盘前的异常退出导致礼包与旧档同时丢失
      saveGame(state, storage, now);
      return result;
    }
  }
  result.state = createInitialState(now);
  result.savedLastTick = null;
  return result;
}

export function clearSave(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try { storage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
}

// 内存 storage（Node 测试 / 无 localStorage 环境）
export function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    get length() { return map.size; },
    _dump() { return Object.fromEntries(map.entries()); },
  };
}

export function createWebStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch (e) { /* 隐私模式等 */ }
  return createMemoryStorage();
}
