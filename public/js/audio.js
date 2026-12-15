'use strict';

/**
 * Bespoke Procedural Web Audio Engine for Hextech QQ Mahjong
 * Zero external audio files required — uses multi-oscillator FM synthesis,
 * biquad filter sweeps, filtered noise bursts, and stereo harmonic tails
 * to give every Hextech skill & Mahjong action a signature tactile sound.
 */
window.MahjongAudio = (function () {
  let ctx = null;
  let noiseBuffer = null;
  let enabled = localStorage.getItem('hm_sound') !== '0';

  function getCtx() {
    if (!enabled) return null;
    if (!ctx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) ctx = new AudioContext();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function getNoiseBuffer(c) {
    if (noiseBuffer && noiseBuffer.sampleRate === c.sampleRate) return noiseBuffer;
    const len = c.sampleRate * 1.2;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buf;
    return buf;
  }

  function playTone(c, {
    type = 'sine',
    freq = 440,
    endFreq = null,
    start = 0,
    dur = 0.2,
    vol = 0.15,
    attack = 0.008,
    detune = 0
  }) {
    const now = c.currentTime + start;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.detune.setValueAtTime(detune, now);
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null && endFreq > 0) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    osc.connect(gain).connect(c.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  function playFilteredNoise(c, {
    filterType = 'bandpass',
    freq = 1200,
    endFreq = 400,
    q = 3,
    start = 0,
    dur = 0.22,
    vol = 0.14
  }) {
    const now = c.currentTime + start;
    const src = c.createBufferSource();
    src.buffer = getNoiseBuffer(c);
    const filter = c.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, now);
    filter.frequency.setValueAtTime(freq, now);
    if (endFreq && endFreq > 0) {
      filter.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    }
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    src.connect(filter).connect(gain).connect(c.destination);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  // ================= 1. MAHJONG TACTILE TILE SOUNDS =================
  function playClick() {
    const c = getCtx();
    if (!c) return;
    playTone(c, { type: 'triangle', freq: 960, endFreq: 360, dur: 0.045, vol: 0.14, attack: 0.003 });
  }

  function playTileDiscard() {
    const c = getCtx();
    if (!c) return;
    // Ivory clack + felt thump
    playTone(c, { type: 'sine', freq: 680, endFreq: 175, dur: 0.075, vol: 0.22, attack: 0.003 });
    playFilteredNoise(c, { filterType: 'bandpass', freq: 1800, endFreq: 700, q: 4, dur: 0.045, vol: 0.11 });
  }

  function playMeld() {
    const c = getCtx();
    if (!c) return;
    playTone(c, { type: 'triangle', freq: 310, endFreq: 140, dur: 0.12, vol: 0.22, attack: 0.004 });
    playTone(c, { type: 'triangle', freq: 520, endFreq: 480, start: 0.045, dur: 0.14, vol: 0.18, attack: 0.004 });
  }

  // ================= 2. SIGNATURE HEXTECH SOUND EFFECTS =================

  /** Hextech Dice Reroll / Card Deal Sparkle */
  function playHexReroll() {
    const c = getCtx();
    if (!c) return;
    // Rapid mechanical crystal ticks + arcane landing chime
    [0, 0.045, 0.09].forEach((t, idx) => {
      playTone(c, { type: 'triangle', freq: 680 + idx * 180, endFreq: 420, start: t, dur: 0.04, vol: 0.12, attack: 0.003 });
    });
    playFilteredNoise(c, { filterType: 'highpass', freq: 2400, endFreq: 5200, q: 2, start: 0.02, dur: 0.14, vol: 0.07 });
    playTone(c, { type: 'sine', freq: 880, endFreq: 1318.5, start: 0.13, dur: 0.24, vol: 0.16, attack: 0.008 });
    playTone(c, { type: 'triangle', freq: 1760, start: 0.15, dur: 0.28, vol: 0.09, attack: 0.01 });
  }

  /** Hextech Target Reticle Lock-On Hum (when tapping 顺手牵羊 / 移形换影 / 两极反转) */
  function playHexAim() {
    const c = getCtx();
    if (!c) return;
    playTone(c, { type: 'sine', freq: 260, endFreq: 780, dur: 0.16, vol: 0.14, attack: 0.01 });
    playTone(c, { type: 'triangle', freq: 1046.5, endFreq: 1567.98, start: 0.09, dur: 0.14, vol: 0.11, attack: 0.005 });
  }

  /** Shield Toggle Arm / Disarm click */
  function playShieldToggle(armed) {
    const c = getCtx();
    if (!c) return;
    if (armed) {
      playTone(c, { type: 'sine', freq: 523.25, endFreq: 783.99, dur: 0.15, vol: 0.15 });
      playTone(c, { type: 'triangle', freq: 1046.5, start: 0.05, dur: 0.16, vol: 0.1 });
    } else {
      playTone(c, { type: 'sine', freq: 659.25, endFreq: 392.0, dur: 0.15, vol: 0.13 });
    }
  }

  /**
   * 【无懈可击】 Signature Hextech Force-Field Deflection & Crystal Shatter!
   * Heavy sub-bass barrier impact + metallic force-field ring + crystal shatter burst
   */
  function playNullifyShield() {
    const c = getCtx();
    if (!c) return;
    // 1. Sub-bass forcefield thud
    playTone(c, { type: 'sine', freq: 150, endFreq: 38, dur: 0.34, vol: 0.32, attack: 0.004 });
    // 2. Metallic arcane bell deflection (inward->outward)
    playTone(c, { type: 'triangle', freq: 1480, endFreq: 587.33, dur: 0.28, vol: 0.2, attack: 0.003 });
    playTone(c, { type: 'sine', freq: 880, endFreq: 1760, start: 0.04, dur: 0.36, vol: 0.18, attack: 0.005 });
    playTone(c, { type: 'sine', freq: 1318.5, endFreq: 2637, start: 0.07, dur: 0.38, vol: 0.12, attack: 0.006, detune: 12 });
    // 3. Crystalline glass/energy shatter shimmer
    playFilteredNoise(c, { filterType: 'bandpass', freq: 3800, endFreq: 1200, q: 3.5, start: 0.02, dur: 0.28, vol: 0.18 });
  }

  /**
   * Distinct Signature Sound Per Hextech Skill!
   */
  function playSkillById(skillId, tier = 'gold') {
    const c = getCtx();
    if (!c) return;

    switch (skillId) {
      case 'nullify':
        return playNullifyShield();

      case 'polarity_reversal': {
        // 【两极反转】: Iconic Gravitational Tape-Stop Downward Warp -> Instant Upward Polarity Snap!
        playTone(c, { type: 'sawtooth', freq: 784, endFreq: 130, start: 0, dur: 0.24, vol: 0.13, attack: 0.01 });
        playFilteredNoise(c, { filterType: 'bandpass', freq: 2200, endFreq: 240, q: 4, start: 0, dur: 0.23, vol: 0.12 });
        // Reverse snap upward!
        playTone(c, { type: 'triangle', freq: 146.83, endFreq: 1174.66, start: 0.24, dur: 0.32, vol: 0.22, attack: 0.006 });
        playTone(c, { type: 'sine', freq: 220, endFreq: 1760, start: 0.26, dur: 0.34, vol: 0.16, attack: 0.008 });
        return;
      }

      case 'hand_swap': {
        // 【移形换影】: Dual Crossing Teleport Portals (one sweeps UP while one sweeps DOWN!)
        playTone(c, { type: 'sine', freq: 220, endFreq: 1108.73, start: 0, dur: 0.38, vol: 0.18, attack: 0.015 });
        playTone(c, { type: 'triangle', freq: 1108.73, endFreq: 220, start: 0, dur: 0.38, vol: 0.16, attack: 0.015 });
        playFilteredNoise(c, { filterType: 'bandpass', freq: 600, endFreq: 2800, q: 3, start: 0.04, dur: 0.32, vol: 0.14 });
        // Arrival lock chime
        playTone(c, { type: 'sine', freq: 880, start: 0.36, dur: 0.28, vol: 0.18, attack: 0.005 });
        playTone(c, { type: 'sine', freq: 1318.5, start: 0.39, dur: 0.3, vol: 0.14, attack: 0.005 });
        return;
      }

      case 'sleight_of_hand': {
        // 【顺手牵羊】: Sly Mischievous Pizzicato Plucks + Quick Swipe Snatch!
        [392.0, 466.16, 587.33, 783.99].forEach((f, i) => {
          playTone(c, { type: 'triangle', freq: f, endFreq: f * 0.96, start: i * 0.055, dur: 0.11, vol: 0.17, attack: 0.003 });
        });
        playFilteredNoise(c, { filterType: 'bandpass', freq: 900, endFreq: 3400, q: 2.5, start: 0.12, dur: 0.14, vol: 0.13 });
        return;
      }

      case 'four_wind_carousel': {
        // 【乾坤大挪移】: 4-Beat Swirling Cyclone Vortex
        [329.63, 440, 587.33, 880].forEach((f, i) => {
          playFilteredNoise(c, { filterType: 'bandpass', freq: 500 + i * 500, endFreq: 900 + i * 500, q: 3.5, start: i * 0.08, dur: 0.12, vol: 0.12 });
          playTone(c, { type: 'sine', freq: f, endFreq: f * 1.25, start: i * 0.08, dur: 0.18, vol: 0.16 });
        });
        return;
      }

      case 'fortunes_favor': {
        // 【鸿运当头】: Royal Golden Hextech Crown Fanfare + Shimmer Cascade
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
          playTone(c, { type: 'triangle', freq: f, start: i * 0.05, dur: 0.42, vol: 0.15, attack: 0.008 });
          playTone(c, { type: 'sine', freq: f * 2, start: 0.12 + i * 0.045, dur: 0.3, vol: 0.07, attack: 0.01 });
        });
        return;
      }

      case 'silence_discard': {
        // 【釜底抽薪】: Heavy Arcane Iron Seal Clamp
        playTone(c, { type: 'sawtooth', freq: 240, endFreq: 75, dur: 0.22, vol: 0.18, attack: 0.003 });
        playTone(c, { type: 'triangle', freq: 720, endFreq: 210, start: 0.03, dur: 0.18, vol: 0.16, attack: 0.003 });
        playFilteredNoise(c, { filterType: 'lowpass', freq: 1400, endFreq: 220, q: 5, dur: 0.16, vol: 0.16 });
        return;
      }

      case 'borrow_east_wind': {
        // 【借东风】: Rising Gust of Wind + Jade Wind-Chimes
        playFilteredNoise(c, { filterType: 'bandpass', freq: 420, endFreq: 2200, q: 2.2, dur: 0.38, vol: 0.15 });
        [587.33, 659.25, 880, 1174.66].forEach((f, i) => {
          playTone(c, { type: 'sine', freq: f, start: 0.06 + i * 0.055, dur: 0.26, vol: 0.13 });
        });
        return;
      }

      case 'bountiful_harvest': {
        // 【五谷丰登】: Cascading Golden Coins & Joy Chime
        [523.25, 587.33, 659.25, 783.99, 1046.5].forEach((f, i) => {
          playTone(c, { type: 'sine', freq: f * 1.5, start: i * 0.045, dur: 0.22, vol: 0.14, attack: 0.004 });
        });
        return;
      }

      case 'astral_peek': {
        // 【观星占卜】: Mystical Starlight Crystalline Bell
        playTone(c, { type: 'sine', freq: 987.77, start: 0, dur: 0.36, vol: 0.15 });
        playTone(c, { type: 'sine', freq: 1479.98, start: 0.07, dur: 0.42, vol: 0.13, detune: 8 });
        playTone(c, { type: 'triangle', freq: 1975.53, start: 0.14, dur: 0.45, vol: 0.09 });
        return;
      }

      case 'graveyard_recall': {
        // 【借尸还魂】: Ethereal Spirit-Bell Rise
        playTone(c, { type: 'sine', freq: 311.13, endFreq: 622.25, dur: 0.34, vol: 0.18, attack: 0.02 });
        playTone(c, { type: 'triangle', freq: 932.33, start: 0.12, dur: 0.28, vol: 0.12 });
        return;
      }

      case 'tile_transmute': {
        // 【偷梁换柱】: Precision Hextech Clockwork Gear Click + Morph Tone
        playTone(c, { type: 'triangle', freq: 1100, endFreq: 550, dur: 0.04, vol: 0.15, attack: 0.002 });
        playTone(c, { type: 'sine', freq: 523.25, endFreq: 783.99, start: 0.05, dur: 0.2, vol: 0.17 });
        return;
      }

      default:
        return playHexSkill(tier);
    }
  }

  function playHexSkill(tier = 'gold') {
    const c = getCtx();
    if (!c) return;
    const notes =
      tier === 'prismatic'
        ? [523.25, 659.25, 783.99, 1046.5, 1567.98]
        : tier === 'silver'
          ? [440, 554.37, 659.25]
          : [440, 554.37, 659.25, 880];
    notes.forEach((freq, i) => {
      playTone(c, { type: 'sine', freq, start: i * 0.05, dur: 0.28, vol: 0.14 });
    });
  }

  function playWin() {
    const c = getCtx();
    if (!c) return;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((freq, i) => {
      playTone(c, { type: 'triangle', freq, start: i * 0.085, dur: 0.5, vol: 0.2 });
      playTone(c, { type: 'sine', freq: freq * 0.5, start: i * 0.085, dur: 0.45, vol: 0.12 });
    });
  }

  function toggle() {
    enabled = !enabled;
    localStorage.setItem('hm_sound', enabled ? '1' : '0');
    if (enabled) playClick();
    return enabled;
  }

  return {
    isEnabled: () => enabled,
    toggle,
    playClick,
    playTileDiscard,
    playMeld,
    playHexSkill,
    playHexReroll,
    playHexAim,
    playShieldToggle,
    playNullifyShield,
    playSkillById,
    playWin
  };
})();
