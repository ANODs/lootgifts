// Game sounds, synthesised with Web Audio: no files to download, nothing to
// cache. Browsers only allow audio after a tap, so the context starts on the
// first touch. Players can switch sound off; the choice is remembered.

type Sound = 'tap' | 'tick' | 'knock' | 'thud' | 'win' | 'bigwin' | 'lose' | 'boom' | 'coin' | 'whoosh' | 'tense';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = readPref();

function readPref() {
  try {
    return localStorage.getItem('lg:sound') !== 'off';
  } catch {
    return true;
  }
}

export function soundOn() {
  return enabled;
}

export function setSound(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem('lg:sound', on ? 'on' : 'off');
  } catch {
    /* storage blocked */
  }
  if (master) master.gain.value = on ? 0.6 : 0;
}

function audio(): AudioContext | null {
  if (!enabled) return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Start the audio context on the first touch, as browsers require. */
export function unlockAudio() {
  const go = () => {
    audio();
    document.removeEventListener('pointerdown', go, true);
  };
  document.addEventListener('pointerdown', go, true);
}

function tone(freq: number, dur: number, opts: { type?: OscillatorType; vol?: number; at?: number; slide?: number } = {}) {
  const a = audio();
  if (!a || !master) return;
  const t = a.currentTime + (opts.at ?? 0);
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = opts.type ?? 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (opts.slide) o.frequency.exponentialRampToValueAtTime(opts.slide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(opts.vol ?? 0.2, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, opts: { vol?: number; freq?: number; at?: number } = {}) {
  const a = audio();
  if (!a || !master) return;
  const t = a.currentTime + (opts.at ?? 0);
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * dur), a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = opts.freq ?? 1200;
  const g = a.createGain();
  g.gain.value = opts.vol ?? 0.3;
  src.connect(f).connect(g).connect(master);
  src.start(t);
}

let lastTick = 0;

export function play(s: Sound) {
  if (!enabled) return;
  switch (s) {
    case 'tap':
      return tone(900, 0.03, { type: 'triangle', vol: 0.05 });
    case 'tick': {
      // Rapid ticks from a spinning strip must not pile up into a buzz.
      const now = performance.now();
      if (now - lastTick < 35) return;
      lastTick = now;
      return tone(1700, 0.025, { type: 'square', vol: 0.045 });
    }
    case 'knock':
      return tone(520 + Math.random() * 180, 0.045, { type: 'triangle', vol: 0.07 });
    case 'thud':
      return tone(140, 0.18, { type: 'sine', vol: 0.35, slide: 70 });
    case 'tense':
      // A rising hum while the last reel decides.
      tone(260, 1.1, { type: 'sawtooth', vol: 0.035, slide: 880 });
      return tone(390, 1.1, { type: 'triangle', vol: 0.05, slide: 1320 });
    case 'coin':
      tone(988, 0.08, { type: 'square', vol: 0.06 });
      return tone(1319, 0.16, { type: 'square', vol: 0.06, at: 0.07 });
    case 'win':
      [523, 659, 784].forEach((f, i) => tone(f, 0.18, { type: 'triangle', vol: 0.14, at: i * 0.08 }));
      return;
    case 'bigwin':
      [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.24, { type: 'triangle', vol: 0.16, at: i * 0.09 }));
      noise(0.5, { vol: 0.06, freq: 6000, at: 0.35 });
      return;
    case 'lose':
      tone(330, 0.18, { type: 'sawtooth', vol: 0.06, slide: 220 });
      return tone(220, 0.3, { type: 'sawtooth', vol: 0.05, at: 0.14, slide: 150 });
    case 'boom':
      noise(0.6, { vol: 0.5, freq: 900 });
      return tone(90, 0.5, { type: 'sine', vol: 0.4, slide: 40 });
    case 'whoosh':
      return noise(0.35, { vol: 0.08, freq: 2500 });
  }
}
