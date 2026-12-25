// Detects finger snaps. A sharp sound is reduced to its loudness in 16 frequency bands
// and compared with the average of the user's own snaps.
(() => {
  const BANDS = 16;
  const LOW_HZ = 400;
  const HIGH_HZ = 7000;
  const STEP = 0.0025;      // seconds
  const SUDDEN_DB = 14;     // jump above the room noise
  const QUIET_DB = -58;
  const DIES_BY_DB = 18;    // fade within 50 ms
  const ALONE = 0.25;       // seconds of silence before it, rules out typing
  const FARTHER_DB = 14;    // allowed below the taught loudness

  const toDb = (energy) => 10 * Math.log10(energy + 1e-12);
  const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;

  class SnapListener {
    constructor(rate) {
      this.rate = rate;
      this.step = Math.round(rate * STEP);
      this.smooth = Math.exp((-2 * Math.PI * 700) / rate);
      this.low = 0;
      this.samples = [];      // high-passed
      this.levels = [];       // dB per step
      this.partial = 0;
      this.partialCount = 0;
      this.room = null;       // noise floor, dB
      this.steps = 0;
      this.lastSharp = -Infinity;
      this.onset = null;
    }

    // Returns the sharp sounds that ended in this chunk.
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
      const keep = Math.round(0.3 / STEP);
      if (this.levels.length > keep * 2) {
        this.levels.splice(0, this.levels.length - keep);
        this.samples.splice(0, this.samples.length - keep * this.step);
      }

      let sound = null;
      if (this.onset === null) {
        if (this.room !== null && level > this.room + SUDDEN_DB && level > QUIET_DB) this.onset = this.steps;
      } else if (this.steps - this.onset >= Math.round(0.11 / STEP)) {
        sound = this.#measure();
        this.onset = null;
      }

      // Fast down, slow up, so a snap barely raises the floor.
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

  // Band levels in dB relative to their mean, so volume does not matter.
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
    const floor = Math.max(...db) - 25;   // below is noise
    const clear = db.map((value) => Math.max(value, floor));
    const middle = average(clear);
    return clear.map((value) => value - middle);
  }

  // In-place radix-2 FFT.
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

  // RMS, dB
  function difference(a, b) {
    return Math.sqrt(average(a.map((value, i) => (value - b[i]) ** 2)));
  }

  // Returns null if the snaps are too different.
  function learnSnap(sounds) {
    const shape = Array.from({ length: BANDS }, (_, i) => average(sounds.map((s) => s.shape[i])));
    const widest = Math.max(...sounds.map((s) => difference(s.shape, shape)));
    if (widest > 5) return null;
    return { shape, loud: average(sounds.map((s) => s.loud)), limit: Math.min(Math.max(widest * 2.2, 5), 7) };
  }

  function isSnap(sound, lesson) {
    return sound.loud > lesson.loud - FARTHER_DB && difference(sound.shape, lesson.shape) <= lesson.limit;
  }

  globalThis.DustSnapSound = { SnapListener, learnSnap, isSnap };
})();
