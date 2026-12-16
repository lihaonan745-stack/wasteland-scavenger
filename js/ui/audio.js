// Web Audio 零素材合成 BGM + 音效（沿用 v2.1 的田园废土循环曲，新增少量操作音效）
// 浏览器要求首次交互后才能出声：由 main.js 在 pointerdown 时调用 audioInit()

let AC = null;
let masterGain = null;
let soundEnabled = true;
let bgmStarted = false;

export function isAudioReady() { return !!AC; }
export function isSoundEnabled() { return soundEnabled; }

export function setSoundEnabled(on) {
  soundEnabled = !!on;
  if (masterGain) masterGain.gain.value = soundEnabled ? 0.9 : 0;
  if (soundEnabled) audioInit();
}

export function initAudio(sound = true) {
  soundEnabled = !!sound;
  if (AC) {
    if (soundEnabled && AC.state === 'suspended') { try { AC.resume(); } catch (e) { /* ignore */ } }
    return;
  }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    AC = new Ctx();
    masterGain = AC.createGain();
    masterGain.gain.value = soundEnabled ? 0.9 : 0;
    masterGain.connect(AC.destination);
    if (!bgmStarted) { bgmStarted = true; startBGM(); }
  } catch (e) { AC = null; }
}

export function suspendAudio() {
  if (AC && AC.state === 'running') { try { AC.suspend(); } catch (e) { /* ignore */ } }
}

export function resumeAudio() {
  if (AC && soundEnabled && AC.state === 'suspended') { try { AC.resume(); } catch (e) { /* ignore */ } }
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

// 操作音效映射
export function sfx(name) {
  if (!AC || !soundEnabled) return;
  switch (name) {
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
    default: beep(600, 0.04, 'square', 0.03);
  }
}
