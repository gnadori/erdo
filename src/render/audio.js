export const ANIMAL_SOUND_FILES = {
  vaddiszno: 'assets/sounds/Vaddisznó.m4a',
  borz: 'assets/sounds/Borz.m4a',
  mokus: 'assets/sounds/Mokus.m4a',
  nyest: 'assets/sounds/Nyest.m4a',
  bagoly: 'assets/sounds/Bagoly.m4a',
  karvaly: 'assets/sounds/Karvaly.m4a',
  sun: 'assets/sounds/Sun.m4a',
  roka: 'assets/sounds/Roka.m4a',
};

export const SFX_SOUND_FILES = {
  acorn_pistol: 'assets/sounds/Makk.m4a',
  cornel_rifle: 'assets/sounds/Som.m4a',
  blueberry_pistol: 'assets/sounds/Agonya.m4a',
  puffball: 'assets/sounds/Poffeteg.m4a',
  melee: 'assets/sounds/Kozelharc.m4a',
  ko: 'assets/sounds/Halal.m4a',
};

const MUTE_KEY = 'erdo_osztag_muted';

function trimAndNormalizeBuffer(ctx, buffer) {
  const numCh = buffer.numberOfChannels;
  const sr = buffer.sampleRate;
  const len = buffer.length;

  let maxPeak = 0;
  for (let ch = 0; ch < numCh; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const a = Math.abs(data[i]);
      if (a > maxPeak) maxPeak = a;
    }
  }
  if (maxPeak < 1e-4) return buffer;

  const threshold = Math.max(0.015, maxPeak * 0.04);
  let startIdx = len;
  let endIdx = 0;

  for (let ch = 0; ch < numCh; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      if (Math.abs(data[i]) >= threshold) {
        if (i < startIdx) startIdx = i;
        break;
      }
    }
    for (let i = len - 1; i >= 0; i--) {
      if (Math.abs(data[i]) >= threshold) {
        if (i > endIdx) endIdx = i;
        break;
      }
    }
  }

  if (endIdx <= startIdx) return buffer;

  const padBefore = Math.floor(sr * 0.015);
  const padAfter = Math.floor(sr * 0.025);
  const s = Math.max(0, startIdx - padBefore);
  const e = Math.min(len, endIdx + padAfter);
  const outLen = Math.max(1, e - s);

  const gain = Math.min(2.6, 0.88 / maxPeak);
  const fadeIn = Math.min(Math.floor(sr * 0.005), Math.floor(outLen / 4));
  const fadeOut = Math.min(Math.floor(sr * 0.008), Math.floor(outLen / 4));

  const out = ctx.createBuffer(numCh, outLen, sr);
  for (let ch = 0; ch < numCh; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = out.getChannelData(ch);
    for (let i = 0; i < outLen; i++) {
      let val = src[s + i] * gain;
      if (i < fadeIn) val *= i / fadeIn;
      else if (i >= outLen - fadeOut) val *= (outLen - i) / fadeOut;
      dst[i] = val;
    }
  }
  return out;
}

export class SoundManager {
  constructor() {
    this.ctx = null;
    this.rawCache = new Map();
    this.decodedBuffers = new Map();
    this.decodingStarted = false;
    this.lastPlayedAt = new Map();
    this.muted = false;
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  isMuted() {
    return this.muted;
  }

  toggleMute() {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      // Ignore storage failures
    }
    return this.muted;
  }

  async preloadAnimals() {
    const entries = [
      ...Object.entries(ANIMAL_SOUND_FILES),
      ...Object.entries(SFX_SOUND_FILES).map(([key, url]) => [`sfx:${key}`, url]),
    ];
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const resp = await fetch(encodeURI(url));
          if (!resp.ok) return;
          const arr = await resp.arrayBuffer();
          this.rawCache.set(key, arr);
        } catch {
          // Graceful fallback if audio cannot load
        }
      })
    );
    if (this.ctx) {
      this.decodeAllCached();
    }
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.decodingStarted && this.rawCache.size > 0) {
      this.decodeAllCached();
    }
  }

  async decodeAllCached() {
    if (!this.ctx || this.decodingStarted) return;
    this.decodingStarted = true;
    for (const [key, arr] of this.rawCache.entries()) {
      if (this.decodedBuffers.has(key)) continue;
      try {
        const decoded = await this.ctx.decodeAudioData(arr.slice(0));
        this.decodedBuffers.set(key, trimAndNormalizeBuffer(this.ctx, decoded));
      } catch {
        // Ignore decode errors
      }
    }
  }

  playRecordedBuffer(cacheKey, opts = {}) {
    if (this.muted || !cacheKey) return false;
    this.unlock();
    if (!this.ctx) return false;

    const nowMs = performance.now();
    const cooldown = opts.cooldownMs ?? 180;
    const prev = this.lastPlayedAt.get(cacheKey) ?? 0;
    if (nowMs - prev < cooldown) return true;
    this.lastPlayedAt.set(cacheKey, nowMs);

    const buf = this.decodedBuffers.get(cacheKey);
    if (!buf) return false;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const jitter = 0.96 + Math.random() * 0.08;
    src.playbackRate.value = (opts.pitch ?? 1.0) * jitter;

    const gain = this.ctx.createGain();
    gain.gain.value = opts.volume ?? 0.85;
    src.connect(gain);
    gain.connect(this.ctx.destination);

    const delaySec = Math.max(0, (opts.delayMs ?? 0) / 1000);
    src.start(this.ctx.currentTime + delaySec);
    return true;
  }

  playAnimalVoice(templateId, opts = {}) {
    return this.playRecordedBuffer(templateId, opts);
  }

  playRecordedSfx(sfxKey, delayMs = 0, opts = {}) {
    return this.playRecordedBuffer(`sfx:${sfxKey}`, {
      cooldownMs: 60,
      volume: 0.9,
      delayMs,
      ...opts,
    });
  }

  playTone(freqStart, freqEnd, durationSec, type = 'triangle', volume = 0.16, delaySec = 0) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delaySec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + durationSec);

    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(volume, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.02);
  }

  playNoise(durationSec, filterFreq, filterType = 'bandpass', volume = 0.18, delaySec = 0) {
    if (!this.ctx) return;
    const sr = this.ctx.sampleRate;
    const len = Math.max(1, Math.floor(sr * durationSec));
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = filterFreq;
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    const t0 = this.ctx.currentTime + delaySec;
    gain.gain.setValueAtTime(volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(t0);
  }

  playSfx(kind, delayMs = 0) {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;

    if (kind === 'puffball_launch' && this.decodedBuffers.has('sfx:puffball')) {
      this.playRecordedSfx('puffball', delayMs);
      return;
    }
    if (kind === 'puffball_boom' && this.decodedBuffers.has('sfx:puffball')) {
      return;
    }
    if (this.decodedBuffers.has(`sfx:${kind}`)) {
      this.playRecordedSfx(kind, delayMs);
      return;
    }

    const d = Math.max(0, delayMs / 1000);

    switch (kind) {
      case 'step_ground':
        this.playTone(135, 65, 0.06, 'sine', 0.1, d);
        break;
      case 'step_fly':
        this.playNoise(0.11, 750, 'bandpass', 0.08, d);
        break;
      case 'acorn_pistol':
        this.playTone(420, 140, 0.09, 'triangle', 0.2, d);
        this.playNoise(0.06, 1200, 'highpass', 0.12, d);
        break;
      case 'cornel_rifle':
        this.playTone(620, 110, 0.12, 'sawtooth', 0.18, d);
        this.playNoise(0.12, 1600, 'bandpass', 0.22, d);
        break;
      case 'blueberry_pistol':
        this.playTone(520, 220, 0.08, 'sine', 0.18, d);
        this.playNoise(0.05, 900, 'bandpass', 0.1, d);
        break;
      case 'puffball_launch':
        this.playTone(190, 80, 0.14, 'sine', 0.22, d);
        break;
      case 'puffball_boom':
        this.playTone(120, 38, 0.34, 'sine', 0.28, d);
        this.playNoise(0.35, 420, 'lowpass', 0.28, d);
        break;
      case 'melee':
        this.playNoise(0.14, 1500, 'bandpass', 0.18, d);
        this.playTone(300, 140, 0.1, 'triangle', 0.14, d);
        break;
      case 'reload':
        this.playTone(720, 520, 0.04, 'square', 0.09, d);
        this.playTone(960, 740, 0.05, 'square', 0.1, d + 0.09);
        break;
      case 'trap_placed':
        this.playTone(260, 180, 0.07, 'triangle', 0.12, d);
        break;
      case 'trap_triggered':
        this.playTone(880, 210, 0.14, 'sawtooth', 0.22, d);
        this.playNoise(0.12, 2000, 'highpass', 0.16, d);
        break;
      case 'trap_destroyed':
        this.playNoise(0.15, 700, 'bandpass', 0.18, d);
        break;
      case 'trap_disarmed':
        this.playTone(540, 360, 0.06, 'triangle', 0.14, d);
        this.playTone(720, 560, 0.08, 'triangle', 0.14, d + 0.07);
        break;
      case 'sneak_on':
        this.playNoise(0.18, 520, 'lowpass', 0.09, d);
        break;
      case 'sprint_on':
        this.playTone(260, 520, 0.14, 'sine', 0.12, d);
        break;
      case 'chime':
        this.playTone(523.25, 523.25, 0.12, 'triangle', 0.16, d);
        this.playTone(659.25, 659.25, 0.16, 'triangle', 0.16, d + 0.09);
        break;
      case 'alert':
        this.playTone(640, 880, 0.07, 'triangle', 0.11, d);
        break;
      case 'ko':
        this.playTone(220, 62, 0.24, 'triangle', 0.2, d);
        break;
      case 'victory':
        this.playTone(392.0, 392.0, 0.14, 'triangle', 0.18, d);
        this.playTone(493.88, 493.88, 0.14, 'triangle', 0.18, d + 0.13);
        this.playTone(587.33, 587.33, 0.14, 'triangle', 0.18, d + 0.26);
        this.playTone(783.99, 783.99, 0.36, 'triangle', 0.22, d + 0.39);
        break;
      default:
        break;
    }
  }

  playEvents(events) {
    if (this.muted || !events || events.length === 0) return;

    let timeOffset = 0;
    for (const ev of events) {
      if (ev.type === 'move' && ev.steps && ev.steps.length > 1) {
        const steps = ev.steps.length - 1;
        const maxStepsSound = Math.min(steps, 5);
        for (let i = 0; i < maxStepsSound; i++) {
          this.playSfx(ev.canFly ? 'step_fly' : 'step_ground', timeOffset + i * 130);
        }
        timeOffset += Math.max(140, steps * 130);
      } else if (ev.type === 'opportunity_trigger' || ev.type === 'melee_opportunity_trigger') {
        this.playSfx('alert', timeOffset);
      } else if (ev.type === 'projectile') {
        if (ev.weaponId === 'puffball') this.playSfx('puffball_launch', timeOffset);
        else this.playSfx(ev.weaponId, timeOffset);
        timeOffset += 210;
      } else if (ev.type === 'puffball_explosion') {
        this.playSfx('puffball_boom', timeOffset);
        timeOffset += 220;
      } else if (ev.type === 'melee') {
        this.playSfx('melee', timeOffset);
        timeOffset += 240;
      } else if (ev.type === 'reload') {
        this.playSfx('reload', timeOffset);
      } else if (ev.type === 'trap_placed') {
        this.playSfx('trap_placed', timeOffset);
      } else if (ev.type === 'trap_triggered') {
        this.playSfx('trap_triggered', timeOffset);
      } else if (ev.type === 'trap_destroyed') {
        this.playSfx('trap_destroyed', timeOffset);
      } else if (ev.type === 'trap_disarmed') {
        this.playSfx(ev.found ? 'trap_disarmed' : 'trap_placed', timeOffset);
      } else if (ev.type === 'sneak_on') {
        this.playSfx('sneak_on', timeOffset);
      } else if (ev.type === 'sprint_on') {
        this.playSfx('sprint_on', timeOffset);
      } else if (ev.type === 'flag_pickup' || ev.type === 'flag_returned' || ev.type === 'koth_scored') {
        this.playSfx('chime', timeOffset);
      } else if (ev.type === 'kill') {
        this.playSfx('ko', timeOffset + 40);
      }
    }
  }
}
