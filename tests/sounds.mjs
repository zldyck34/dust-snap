// Makes pretend sounds for the tests. Seeded, so every run gets the same ones.
export function randomizer(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const TAU = Math.PI * 2;
const vary = (rand, amount) => 1 + (rand() * 2 - 1) * amount;

// A recording with quiet room noise that sounds can be dropped into.
export function recording(seconds, rate, rand, noise = 0.001) {
  const samples = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < samples.length; i++) samples[i] = (rand() * 2 - 1) * noise;
  return samples;
}
function add(samples, rate, at, length, wave) {
  const start = Math.round(at * rate);
  for (let i = 0; i < length * rate && start + i < samples.length; i++) samples[start + i] += wave(i / rate);
}
// Ringing at some pitches plus a burst of hiss, both fading out, then faint room echo.
function knock(samples, rate, at, rand, { pitches, ring, hiss, hissFade, loud }) {
  const phases = pitches.map(() => rand() * TAU);
  let last = 0;
  add(samples, rate, at, 0.25, (t) => {
    const tone = pitches.reduce((sum, [hz, amp], k) => sum + amp * Math.sin(TAU * hz * t + phases[k]), 0);
    last = last * 0.4 + (rand() * 2 - 1) * 0.6;
    return loud * (tone * Math.exp(-t / ring) + last * (hiss * Math.exp(-t / hissFade) + 0.02 * Math.exp(-t / 0.06)));
  });
}

export function snap(samples, rate, at, rand, loud = 0.4) {
  const shift = vary(rand, 0.06);
  // Fingers rub together just before the snap.
  add(samples, rate, at - 0.03, 0.03, () => (rand() * 2 - 1) * 0.004);
  knock(samples, rate, at, rand, {
    pitches: [[2300 * shift, 0.7], [3400 * shift, 0.35], [1500 * shift, 0.2]],
    ring: 0.006 * vary(rand, 0.2), hiss: 0.25, hissFade: 0.004, loud: loud * vary(rand, 0.3),
  });
}
export function clap(samples, rate, at, rand) {
  knock(samples, rate, at, rand, {
    pitches: [[900 * vary(rand, 0.1), 0.6], [600, 0.5]], ring: 0.012, hiss: 0.8, hissFade: 0.012, loud: 0.5,
  });
}
export function keyPress(samples, rate, at, rand) {
  for (const [delay, loud] of [[0, 0.12], [0.07 + rand() * 0.03, 0.07]]) {
    knock(samples, rate, at + delay, rand, {
      pitches: [[320 * vary(rand, 0.2), 0.7], [5200 * vary(rand, 0.1), 0.25]],
      ring: 0.008, hiss: 0.35, hissFade: 0.005, loud: loud * vary(rand, 0.4),
    });
  }
}
export function deskThump(samples, rate, at, rand) {
  knock(samples, rate, at, rand, {
    pitches: [[110 * vary(rand, 0.1), 1], [240, 0.5]], ring: 0.03, hiss: 0.1, hissFade: 0.004, loud: 0.6,
  });
}
// A "ta" or "ka": a sharp consonant, then a voiced vowel.
export function syllable(samples, rate, at, rand) {
  const pitch = 125 * vary(rand, 0.2), burst = 2600 * vary(rand, 0.35);
  knock(samples, rate, at, rand, { pitches: [[burst, 0.4]], ring: 0.008, hiss: 0.6, hissFade: 0.012, loud: 0.15 });
  const formants = [[600 * vary(rand, 0.3), 1], [1500 * vary(rand, 0.3), 0.5], [2600, 0.2]];
  add(samples, rate, at + 0.025, 0.18, (t) => {
    let sum = 0;
    for (let h = 1; h < 28; h++) {
      const hz = pitch * h;
      const amp = formants.reduce((a, [f, g]) => a + g / (1 + ((hz - f) / 130) ** 2), 0);
      sum += amp * Math.sin(TAU * hz * t);
    }
    return 0.1 * sum * Math.sin((Math.PI * t) / 0.18);
  });
}
