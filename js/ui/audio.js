// v4.2 纯 Web Audio 废土合成音效 + 沿用 v2.1 田园废土循环 BGM
// 零外部音频文件：振荡器 + 白噪滤波合成；主增益柔和克制（MASTER_GAIN ≤ 0.22）
// 浏览器要求首次交互后才能出声：由 main.js 在 pointerdown 时调用 initAudio()
// 无头 / 禁用音频 / 无 AudioContext 环境全部静默安全兜底，绝不抛错

export const MASTER_GAIN = 0.22;

let AC = null;
let masterGain = null;
let soundEnabled = true;
let bgmStarted = false;
let noiseBuf = null;

export function isAudioReady() { return !!AC; }
export function isSoundEnabled() { return soundEnabled; }

export function setSoundEnabled(on) {
  soundEnabled = !!on;
  if (masterGain) masterGain.gain.value = soundEnabled ? MASTER_GAIN : 0;
  if (soundEnabled) initAudio();
}

export function initAudio(sound = true) {
  soundEnabled = !!sound;
  if (AC) {
    if (soundEnabled && AC.state === 'suspended') { try { AC.resume(); } catch (e) { /* ignore */ } }
    return;
  }
  try {
    if (typeof window === 'undefined') return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    AC = new Ctx();
    masterGain = AC.createGain();
    masterGain.gain.value = soundEnabled ? MASTER_GAIN : 0;
    masterGain.connect(AC.destination);
    if (!bgmStarted) { bgmStarted = true; startBGM(); }
  } catch (e) { AC = null; masterGain = null; }
}

export function suspendAudio() {
  if (AC && AC.state === 'running') { try { AC.suspend(); } catch (e) { /* ignore */ } }
}

export function resumeAudio() {
  if (AC && soundEnabled && AC.state === 'suspended') { try { AC.resume(); } catch (e) { /* ignore */ } }
}

export function getAudioDebug() {
  return {
    ready: !!AC,
    enabled: soundEnabled,
    master: masterGain ? masterGain.gain.value : null,
    maxMasterGain: MASTER_GAIN,
    contextState: AC ? AC.state : 'none',
  };
}

export function beep(freq, dur, type = 'square', vol = 0.04, when = 0, slideTo = 0) {
  if (!AC || !soundEnabled || !masterGain) return;
  try {
    const t = AC.currentTime + when;
    const o = AC.createOscillator();
    const g = AC.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(masterGain);
    o.start(t); o.stop(t + dur + 0.05);
  } catch (e) { /* ignore */ }
}

// 白噪缓冲区（懒创建，仅 0.6s 单声道，开销极低）
function getNoiseBuffer() {
  if (!AC) return null;
  if (noiseBuf) return noiseBuf;
  try {
    const len = Math.max(256, Math.floor(AC.sampleRate * 0.6));
    const buf = AC.createBuffer(1, len, AC.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    noiseBuf = buf;
  } catch (e) { noiseBuf = null; }
  return noiseBuf;
}

// 滤波噪声爆发：枪声 / 爆炸 / 火焰 / 金属摩擦共用
export function noiseBurst(dur = 0.15, vol = 0.06, when = 0, filterType = 'lowpass', freq = 1200, slideTo = 0, q = 0.9) {
  if (!AC || !soundEnabled || !masterGain) return;
  try {
    const buf = getNoiseBuffer();
    if (!buf) return;
    const t = AC.currentTime + when;
    const src = AC.createBufferSource();
    src.buffer = buf;
    const f = AC.createBiquadFilter();
    f.type = filterType;
    f.Q.value = q;
    f.frequency.setValueAtTime(Math.max(40, freq), t);
    if (slideTo) f.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t + dur);
    const g = AC.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(masterGain);
    src.start(t); src.stop(t + Math.min(dur, 0.58) + 0.03);
  } catch (e) { /* ignore */ }
}

// 田园风循环曲：C 大调 112BPM，主题旋律 + 低音 + 和弦垫（零素材）
function startBGM() {
  if (!AC) return;
  const BPM = 112, beat = 60 / BPM;
  const f = {
    C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88,
    C5: 523.25, D5: 587.33, E5: 659.26,
  };
  const MELODY = [
    [f.G4, f.E4, f.C4, f.E4, f.G4, 0, f.G4, 0],
    [f.D4, f.G4, f.B4, f.G4, f.D5, 0, f.B4, 0],
    [f.C5, f.A4, f.E4, f.A4, f.C5, 0, f.B4, f.A4],
    [f.A4, f.G4, f.F4, f.G4, f.A4, 0, f.F4, 0],
    [f.G4, f.E4, f.C4, f.E4, f.G4, 0, f.A4, f.B4],
    [f.D5, f.B4, f.G4, f.B4, f.D5, 0, f.C5, f.B4],
    [f.C5, f.E5, f.D5, f.C5, f.A4, 0, f.C5, 0],
    [f.F4, f.G4, f.A4, f.B4, f.C5, 0, 0, 0],
  ];
  const BASS_ROOT = [130.81, 98.0, 110.0, 87.31, 130.81, 98.0, 110.0, 98.0];
  const BASS_FIFTH = [196.0, 146.83, 164.81, 130.81, 196.0, 146.83, 164.81, 146.83];
  const PAD = [
    [261.63, 329.63, 392.0], [246.94, 293.66, 392.0],
    [220.0, 261.63, 329.63], [174.61, 220.0, 261.63],
  ];
  let bar = 0;
  let nextBarTime = AC.currentTime + 0.15;

  function note(freq, t, dur, vol, type) {
    if (!soundEnabled) return;
    try {
      const o = AC.createOscillator(), g = AC.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(masterGain);
      o.start(t); o.stop(t + dur + 0.05);
    } catch (e) { /* ignore */ }
  }

  function scheduleBar(t, bi) {
    const m = MELODY[bi % 8];
    const ci = [0, 1, 2, 3, 0, 1, 2, 3][bi % 8];
    for (let i = 0; i < 8; i++) {
      if (m[i]) note(m[i], t + i * beat * 0.5, beat * 0.5, 0.14, 'triangle');
    }
    note(BASS_ROOT[ci], t, beat * 1.6, 0.16, 'sine');
    note(BASS_FIFTH[ci], t + beat * 2, beat * 1.4, 0.12, 'sine');
    PAD[ci].forEach(fr => note(fr, t, beat * 3.8, 0.045, 'sine'));
  }

  (function loop() {
    if (!AC) return;
    try {
      while (nextBarTime < AC.currentTime + 1.2) {
        scheduleBar(nextBarTime, bar);
        bar++;
        nextBarTime += beat * 4;
      }
    } catch (e) { /* ignore */ }
    setTimeout(loop, 300);
  })();
}

// 操作 / 战斗 / 血月 / 大招合成音效映射（全部柔和克制，单次主增益远低于 0.1）
export function sfx(name) {
  if (!AC || !soundEnabled || !masterGain) return false;
  try {
    switch (name) {
      // ── 既有基础操作音 ──
      case 'click': beep(880, 0.04, 'square', 0.018); break;
      case 'buy': beep(520, 0.06, 'triangle', 0.06); beep(740, 0.1, 'triangle', 0.06, 0.06); break;
      case 'boost': beep(440, 0.07, 'triangle', 0.06); beep(660, 0.1, 'triangle', 0.05, 0.06); break;
      case 'error': beep(140, 0.14, 'sawtooth', 0.05); break;
      case 'tech': beep(523, 0.08, 'triangle', 0.06); beep(659, 0.08, 'triangle', 0.06, 0.08); beep(784, 0.16, 'triangle', 0.06, 0.16); break;
      case 'equip': beep(660, 0.06, 'square', 0.04); beep(990, 0.09, 'square', 0.04, 0.05); break;
      case 'dismantle': beep(330, 0.06, 'square', 0.045); beep(220, 0.09, 'square', 0.04, 0.05); break;
      case 'enhance': beep(784, 0.07, 'triangle', 0.055); beep(1046, 0.12, 'triangle', 0.055, 0.07); break;
      case 'event': beep(440, 0.35, 'sine', 0.05); beep(554, 0.45, 'sine', 0.04, 0.14); break;
      case 'good': beep(523, 0.1, 'triangle', 0.06); beep(659, 0.1, 'triangle', 0.06, 0.1); beep(784, 0.2, 'triangle', 0.06, 0.2); break;
      case 'prestige': beep(220, 1.2, 'sine', 0.08, 0, 880); beep(330, 1.0, 'triangle', 0.05, 0.12, 1320); break;
      case 'offline': beep(392, 0.12, 'sine', 0.05); beep(523, 0.16, 'sine', 0.05, 0.12); beep(659, 0.3, 'sine', 0.045, 0.28); break;

      // ── 模块 C：枪声 / 手点补刀 / 暴击闷响 ──
      case 'shot':
      case 'tap': {
        noiseBurst(0.08, 0.055, 0, 'highpass', 1600, 700, 0.7);
        beep(210, 0.07, 'square', 0.05, 0, 90);
        beep(920, 0.045, 'triangle', 0.025, 0.004);
        break;
      }
      case 'crit': {
        noiseBurst(0.14, 0.07, 0, 'lowpass', 520, 160, 1.1);
        beep(120, 0.14, 'sawtooth', 0.06, 0, 58);
        beep(760, 0.06, 'triangle', 0.03, 0.01, 300);
        break;
      }

      // ── 模块 C：建筑建造 / 升级金属叮当 ──
      case 'build': {
        beep(880, 0.06, 'triangle', 0.05);
        beep(1320, 0.09, 'triangle', 0.04, 0.055);
        beep(1760, 0.14, 'sine', 0.03, 0.1);
        noiseBurst(0.05, 0.03, 0, 'highpass', 2800, 1400, 0.8);
        break;
      }

      // ── 模块 C：空投警报 & 领取金色开箱和弦 ──
      case 'airdropAlarm': {
        for (let i = 0; i < 3; i++) {
          beep(880, 0.12, 'square', 0.035, i * 0.24);
          beep(660, 0.12, 'square', 0.035, i * 0.24 + 0.12);
        }
        break;
      }
      case 'airdropOpen': {
        const chord = [523.25, 659.25, 783.99, 1046.5];
        chord.forEach((f, i) => beep(f, 0.32, 'triangle', 0.055, i * 0.055));
        beep(1318.5, 0.5, 'sine', 0.035, 0.24);
        noiseBurst(0.22, 0.028, 0.02, 'highpass', 3200, 5200, 1.4);
        break;
      }

      // ── 模块 C：BOSS 低沉号角 & 血月防空警报 ──
      case 'bossHorn': {
        beep(82.4, 0.95, 'sawtooth', 0.075, 0, 58);
        beep(123.5, 0.85, 'sawtooth', 0.04, 0.06, 87);
        beep(41.2, 1.0, 'sine', 0.06, 0.02);
        noiseBurst(0.3, 0.03, 0.02, 'lowpass', 260, 90, 1.0);
        break;
      }
      case 'hordeAlarm': {
        // 防空警报：三次升降长音
        for (let i = 0; i < 3; i++) {
          beep(420, 0.55, 'sawtooth', 0.05, i * 0.62, 660);
          beep(660, 0.55, 'sawtooth', 0.045, i * 0.62 + 0.55, 420);
        }
        noiseBurst(0.6, 0.022, 0, 'bandpass', 520, 320, 2.2);
        break;
      }

      // ── 模块 C：燃烧瓶轰燃 / 照明弹升空 / 职业大招 ──
      case 'molotov': {
        noiseBurst(0.22, 0.075, 0, 'highpass', 1200, 300, 0.9);
        noiseBurst(0.6, 0.08, 0.08, 'lowpass', 420, 110, 1.2);
        beep(150, 0.35, 'sawtooth', 0.055, 0.06, 54);
        break;
      }
      case 'flare': {
        beep(620, 0.64, 'sine', 0.05, 0, 1860);
        noiseBurst(0.5, 0.03, 0.05, 'bandpass', 2200, 4200, 2.4);
        beep(1860, 0.2, 'triangle', 0.028, 0.62);
        break;
      }
      case 'ult_tank': {
        noiseBurst(0.4, 0.085, 0, 'lowpass', 300, 70, 1.0);
        beep(72, 0.42, 'sawtooth', 0.07, 0, 42);
        beep(180, 0.2, 'square', 0.035, 0.02, 90);
        break;
      }
      case 'ult_ranger': {
        beep(1560, 0.26, 'sawtooth', 0.05, 0, 420);
        beep(2340, 0.18, 'square', 0.03, 0.02, 780);
        noiseBurst(0.12, 0.055, 0, 'highpass', 2400, 900, 0.8);
        break;
      }
      case 'ult_medic': {
        const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5];
        chord.forEach((f, i) => beep(f, 0.5, 'sine', 0.045, i * 0.07));
        noiseBurst(0.4, 0.02, 0.05, 'highpass', 3600, 5200, 1.6);
        break;
      }
      case 'ult_scav': {
        for (let i = 0; i < 3; i++) {
          const when = i * 0.16;
          noiseBurst(0.3, 0.075, when, 'lowpass', 640, 110, 1.1);
          beep(130 - i * 14, 0.26, 'sawtooth', 0.05, when, 48);
        }
        break;
      }
      default: beep(600, 0.04, 'square', 0.03);
    }
    return true;
  } catch (e) {
    return false;
  }
}