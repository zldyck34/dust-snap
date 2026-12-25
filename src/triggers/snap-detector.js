// Recognises your finger snap by its sound. No AI model, and nothing is recorded:
// it keeps only the last fraction of a second of sound in memory.
//
// 1. SnapListener notices short, sharp sounds that start suddenly and die quickly.
// 2. For each one it measures a "shape": how loud it is at 16 different pitches.
// 3. learnSnap averages the shapes of three of your snaps, and isSnap compares
//    new sounds with that average.
(() => {
  const BANDS = 16;
  const LOW_HZ = 400;
  const HIGH_HZ = 7000;
  const STEP = 0.0025;      // seconds; loudness is measured this often
  const SUDDEN_DB = 14;     // how far above the room noise a sound must jump
  const QUIET_DB = -58;     // anything softer than this is ignored
  const DIES_BY_DB = 18;    // how much it must fade within 1/20 of a second
  const ALONE = 0.25;       // seconds of peace needed before it (typing has none)
  const FARTHER_DB = 14;    // how much softer than your lesson a snap may be

  const toDb = (energy) => 10 * Math.log10(energy + 1e-12);
  const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;

  class SnapListener {
    constructor(rate) {
      this.rate = rate;
      this.step = Math.round(rate * STEP);
      this.smooth = Math.exp((-2 * Math.PI * 700) / rate);
      this.low = 0;
      this.samples = [];      // recent sound, without the low rumble
      this.levels = [];       // loudness of each step of it, in dB
      this.partial = 0;
      this.partialCount = 0;
      this.room = null;       // usual loudness of the room, in dB
      this.steps = 0;
      this.busyUntil = 0;
      this.lastSharp = -Infinity;
      this.onset = null;
    }

    // Takes new sound, returns the sharp sounds that finished in it.
    push(chunk) {
      const heard = [];
      for (const sample of chunk) {
        this.low = sample + (this.low - sample) * this.smooth;
        const high = sample - this.low;
        this.samples.push(high);
        this.partial += high * high;
        if (++this.partialCount < this.step) continue;
        const sound = this.#endStep(toDb(this.partial / this.step));
        this.partial = 0;
        this.partialCount = 0;
        if (sound) heard.push(sound);
      }
      return heard;
    }

    #endStep(level) {
      this.levels.push(level);
      this.steps++;
      // Keep about 0.3 seconds.
      const keep = Math.round(0.3 / STEP);
      if (this.levels.length > keep * 2) {
        this.levels.splice(0, this.levels.length - keep);
        this.samples.splice(0, this.samples.length - keep * this.step);
      }

      let sound = null;
      if (this.onset === null) {
        const sudden = this.room !== null && level > this.room + SUDDEN_DB && level > QUIET_DB;
        if (sudden && this.steps >= this.busyUntil) this.onset = this.steps;
      } else if (this.steps - this.onset >= Math.round(0.11 / STEP)) {
        sound = this.#measure();
        this.onset = null;
        this.busyUntil = this.steps + 1;
      }

      // Follow the room: quickly down, slowly up, so a snap barely moves it.
      this.room ??= level;
      const pull = level < this.room ? 0.1 : 0.004;
      this.room += (level - this.room) * pull;
      return sound;
    }

    #measure() {
      const last = this.levels.length - 1;
      const first = last - (this.steps - this.onset);
      let peak = first;
      for (let i = first; i <= first + Math.round(0.05 / STEP); i++) {
        if (this.levels[i] > this.levels[peak]) peak = i;
      }
      const at = this.steps - (last - peak);
      const alone = (at - this.lastSharp) * STEP >= ALONE;
      this.lastSharp = at;

      const after = this.levels.slice(peak + Math.round(0.045 / STEP), last + 1);
      const loud = this.levels[peak];
      if (!alone || Math.max(...after) > loud - DIES_BY_DB) return null;

      const start = Math.max(peak - 1, 0) * this.step;
      const length = Math.round(this.rate * 0.03);
      return { loud, shape: shapeOf(this.samples.slice(start, start + length), this.rate) };
    }
  }

  // Loudness at 16 pitches, relative to their average, so volume does not matter.
  function shapeOf(samples, rate) {
    const size = 2 ** Math.ceil(Math.log2(samples.length));
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    re.set(samples);
    fourier(re, im);
    const energy = new Array(BANDS).fill(0);
    const ratio = Math.log(HIGH_HZ / LOW_HZ);
    for (let i = 1; i < size / 2; i++) {
      const band = Math.floor((Math.log((i * rate) / size / LOW_HZ) / ratio) * BANDS);
      if (band >= 0 && band < BANDS) energy[band] += re[i] * re[i] + im[i] * im[i];
    }
    const db = energy.map(toDb);
    const floor = Math.max(...db) - 25;   // softer parts are mostly room noise
    const clear = db.map((value) => Math.max(value, floor));
    const middle = average(clear);
    return clear.map((value) => value - middle);
  }

  // Fast Fourier transform: splits a sound into its pitches.
  function fourier(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      for (let k = 0; k < size / 2; k++) {
        const angle = (-2 * Math.PI * k) / size;
        const c = Math.cos(angle), s = Math.sin(angle);
        for (let a = k; a < n; a += size) {
          const b = a + size / 2;
          const x = re[b] * c - im[b] * s;
          const y = re[b] * s + im[b] * c;
          re[b] = re[a] - x; im[b] = im[a] - y;
          re[a] += x; im[a] += y;
        }
      }
    }
  }

  // Average difference between two shapes, in dB.
  function difference(a, b) {
    return Math.sqrt(average(a.map((value, i) => (value - b[i]) ** 2)));
  }

  // Learns from a few snaps. Returns null if they did not sound alike.
  function learnSnap(sounds) {
    const shape = Array.from({ length: BANDS }, (_, i) => average(sounds.map((s) => s.shape[i])));
    const widest = Math.max(...sounds.map((s) => difference(s.shape, shape)));
    if (widest > 5) return null;
    return { shape, loud: average(sounds.map((s) => s.loud)), limit: Math.min(Math.max(widest * 2.2, 5), 7) };
  }

  function isSnap(sound, lesson) {
    return sound.loud > lesson.loud - FARTHER_DB && difference(sound.shape, lesson.shape) <= lesson.limit;
  }

  globalThis.DustSnapSound = { SnapListener, learnSnap, isSnap, difference };
})();
