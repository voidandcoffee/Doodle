/**
 * Cozy Web Audio API sound effects with a user mute toggle.
 */

class SoundManager {
  constructor() {
    this.enabled = localStorage.getItem("doodle_sound") !== "off";
    this.ctx = null;
  }

  _ensureCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggle() {
    this.enabled = !this.enabled;
    localStorage.setItem("doodle_sound", this.enabled ? "on" : "off");
    if (this.enabled) this.playClick();
    return this.enabled;
  }

  _tone(freq, duration = 0.09, type = "sine", volume = 0.08, delay = 0) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playClick() {
    this._tone(520, 0.055, "triangle", 0.055);
  }

  playCorrect() {
    this._tone(523.25, 0.11, "sine", 0.09, 0);
    this._tone(659.25, 0.11, "sine", 0.09, 0.07);
    this._tone(783.99, 0.18, "sine", 0.1, 0.14);
  }

  playRoundTransition() {
    this._tone(440, 0.1, "triangle", 0.06, 0);
    this._tone(587.33, 0.14, "triangle", 0.07, 0.08);
  }

  playCelebration() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => this._tone(n, 0.22, "triangle", 0.08, idx * 0.09));
  }

  playSticker() {
    this._tone(680, 0.06, "sine", 0.05);
  }

  playFrogBoop() {
    this._tone(260, 0.09, "sine", 0.045, 0);
    this._tone(210, 0.11, "sine", 0.045, 0.07);
  }
}

export const sound = new SoundManager();
