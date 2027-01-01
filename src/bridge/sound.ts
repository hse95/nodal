/** Sounds made in the browser: the engine, the crack of concrete, and a low groan at yield. Nothing is downloaded. */
let ctx: AudioContext | null = null, engine: { gain: GainNode; osc: OscillatorNode; osc2: OscillatorNode } | null = null, on = true;
const start = () => { try { ctx ??= new AudioContext(); void ctx.resume(); } catch { ctx = null; } return ctx; };
export function setSound(v: boolean): void { on = v; if (!v) engineSound(0); else start(); }
/** Loudness 0 to 1 of the truck. */
export function engineSound(level: number, pitch = 1): void {
  if (!ctx && (level <= 0 || !on)) return; const c = start(); if (!c) return;
  if (!engine) { const gain = c.createGain(), f = c.createBiquadFilter(), osc = c.createOscillator(), osc2 = c.createOscillator(); f.type = 'lowpass'; f.frequency.value = 220; osc.type = 'sawtooth'; osc2.type = 'square'; gain.gain.value = 0; osc.connect(f); osc2.connect(f); f.connect(gain); gain.connect(c.destination); osc.start(); osc2.start(); engine = { gain, osc, osc2 }; }
  engine.osc.frequency.setTargetAtTime(46 * pitch, c.currentTime, 0.1); engine.osc2.frequency.setTargetAtTime(23.3 * pitch, c.currentTime, 0.1); engine.gain.gain.setTargetAtTime(on ? 0.07 * level : 0, c.currentTime, 0.12);
}
export function crackSound(strength = 1): void {
  if (!on) return; const c = start(); if (!c) return; const len = Math.floor(c.sampleRate * 0.22), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0); let h = 1234567;
  for (let i = 0; i < len; i++) { h = Math.imul(h ^ (h >>> 13), 1274126177); const snap = i < 90 ? 1 : 0; d[i] = ((h >>> 0) / 2147483648 - 1) * (snap + 0.55 * Math.exp(-i / (c.sampleRate * 0.028))); }
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = buf; f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.6; g.gain.value = Math.min(0.9, 0.35 * strength); s.connect(f); f.connect(g); g.connect(c.destination); s.start();
}
export function groanSound(): void { if (!on) return; const c = start(); if (!c) return; const o = c.createOscillator(), g = c.createGain(), t = c.currentTime; o.type = 'sawtooth'; o.frequency.setValueAtTime(92, t); o.frequency.exponentialRampToValueAtTime(38, t + 1.2); g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.1); g.gain.exponentialRampToValueAtTime(0.001, t + 1.4); o.connect(g); g.connect(c.destination); o.start(); o.stop(t + 1.5); }
