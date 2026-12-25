// Makes the sound of each style from scratch, as plain numbers. No recordings are used.
// The sounds follow the picture: the snap at 0, most of the crumbling around 1 to 2 seconds.
(() => {
  const SECONDS = 4.4;                 // as long as the effect (see effect.js)
  const TAU = Math.PI * 2;
  const clamp = (v, low, high) => Math.min(Math.max(v, low), high);
  const smooth = (from, to, t) => { const x = clamp((t - from) / (to - from), 0, 1); return x * x * (3 - 2 * x); };
  // Rises from 0 at "from" to 1 at "top", and is back at 0 at "to".
  const hill = (from, top, to, t) => smooth(from, top, t) * (1 - smooth(top, to, t));

  function randomizer(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // A filter that lets through what is around "pitch". narrow: 0.3 = wide, 5 = whistling.
  function createFilter(rate) {
    let a = 0, b = 0;
    return (input, pitch, narrow) => {
      const g = Math.tan((Math.PI * Math.min(pitch, rate * 0.45)) / rate), k = 1 / narrow;
      const high = (input - (k + g) * a - b) / (1 + g * (g + k));
      const band = g * high + a;
      a = g * high + band;
      const low = g * band + b;
      b = g * band + low;
      return { low, band: band * k, high };
    };
  }

  // The building blocks. "out" is the sound so far, each one adds to it.
  function toolbox(out, rate, random) {
    const noise = () => random() * 2 - 1;
    const each = (from, to, make) => {
      const end = Math.min(Math.round(to * rate), out.length);
      for (let i = Math.round(from * rate); i < end; i++) out[i] += make(i / rate, i / rate - from);
    };
    return {
      noise, each,
      // A hit: a tone falling from one pitch to another, dying away.
      thump(at, high, low, fade, loud) {
        let turn = 0;
        each(at, at + fade * 6, (t, since) => {
          turn += (TAU * (low + (high - low) * Math.exp(-since / (fade * 0.35)))) / rate;
          return Math.sin(turn) * Math.exp(-since / fade) * Math.min(since / 0.002, 1) * loud;
        });
      },
      // The snap itself: a very short crack with a bit of ring.
      crack(at, pitch, loud) {
        const filter = createFilter(rate);
        each(at, at + 0.12, (t, since) =>
          (filter(noise() * Math.exp(-since / 0.004), pitch, 1.6).band * 2.2 + Math.sin(TAU * pitch * since) * Math.exp(-since / 0.007) * 0.7) * loud);
      },
      // Rushing air. pitch and loud change over time.
      wind(from, to, pitch, narrow, loud) {
        const filter = createFilter(rate);
        each(from, to, (t) => filter(noise(), pitch(t), narrow).band * loud(t));
      },
      // Many tiny clicks. perSecond changes over time.
      grains(from, to, perSecond, [lowest, highest], length, loud) {
        for (let t = from; t < to;) {
          const often = perSecond(t);
          if (often < 1) { t += 0.02; continue; }
          t += -Math.log(1 - random()) / often;
          const pitch = lowest * (highest / lowest) ** random();
          const size = loud * random() ** 2.5, fade = length * (0.5 + random()), phase = random() * TAU;
          each(t, Math.min(t + fade * 6, to), (_, since) =>
            (Math.sin(TAU * pitch * since + phase) * 0.7 + noise() * 0.3) * Math.exp(-since / fade) * size);
        }
      },
    };
  }

  const SOUNDS = {
    // A deep snap, fire crackling, and dust blowing away.
    ember({ thump, crack, wind, grains }) {
      crack(0, 2300, 0.9);
      thump(0, 170, 44, 0.22, 0.85);
      grains(0.05, 3.6, (t) => 420 * hill(0, 1.1, 3.5, t), [1100, 6500], 0.003, 0.55);
      grains(0.1, 2.8, (t) => 26 * hill(0, 1.0, 2.8, t), [260, 900], 0.012, 0.6);
      wind(0.1, 4.2, (t) => 320 + 900 * hill(0.2, 1.8, 4.2, t), 0.8, (t) => 0.20 * hill(0.1, 1.7, 4.1, t));
    },
    // An electric arc, then shimmering tones that rise with the sparks.
    energy({ thump, crack, wind, grains, each, noise }) {
      crack(0, 3400, 0.8);
      thump(0, 420, 60, 0.14, 0.6);
      let turn = 0, gate = 0;
      each(0, 2.6, (t) => {
        if (noise() > 1 - 140 / RATE_NOW) gate = Math.abs(noise());
        turn += (110 + 18 * noise()) / RATE_NOW;
        const buzz = (turn % 1) * 2 - 1;
        return buzz * gate * 0.24 * hill(-0.1, 0.35, 2.5, t);
      });
      [392, 587, 784, 1175, 1568].forEach((pitch, n) => {
        let phase = 0;
        each(0.15 + n * 0.16, 4.1, (t, since) => {
          phase += (pitch * 2 ** (since * 0.32) * (1 + 0.006 * Math.sin(TAU * (5 + n) * t))) / RATE_NOW;
          return Math.sin(TAU * phase) * 0.075 * hill(0.1 + n * 0.16, 1.4 + n * 0.2, 4.0, t) * (0.7 + 0.3 * Math.sin(TAU * (7 + n * 1.7) * t));
        });
      });
      grains(0, 3.2, (t) => 120 * hill(-0.2, 0.7, 3.1, t), [2500, 8000], 0.0018, 0.5);
      wind(0.2, 4.2, (t) => 700 + 700 * t, 1.2, (t) => 0.10 * hill(0.2, 2.2, 4.1, t));
    },
    // A dark breath: low wind over a deep hum.
    smoke({ thump, wind, each }) {
      thump(0, 95, 34, 0.5, 0.9);
      each(0, 4.2, (t) => (Math.sin(TAU * 41 * t) + 0.5 * Math.sin(TAU * 61.7 * t + 1)) * 0.20 * hill(0, 1.3, 4.1, t));
      wind(0, 4.2, (t) => 130 + 170 * hill(0.2, 1.7, 4, t) + 40 * Math.sin(t * 5), 0.9, (t) => 0.75 * hill(-0.15, 1.5, 4.1, t) * (0.8 + 0.2 * Math.sin(t * 7)));
      wind(0.4, 4.0, (t) => 420 + 160 * Math.sin(t * 3.1), 1.4, (t) => 0.10 * hill(0.4, 1.9, 3.9, t));
    },
    // Sand running out: a dense hiss of tiny grains, thinning towards the end.
    sand({ thump, crack, wind, grains }) {
      crack(0, 1900, 0.45);
      thump(0, 130, 55, 0.12, 0.4);
      grains(0, 3.9, (t) => 2300 * hill(-0.15, 1.0, 3.8, t), [2600, 9500], 0.0010, 0.42);
      grains(0.2, 3.4, (t) => 90 * hill(0.1, 1.5, 3.3, t), [900, 2400], 0.004, 0.30);
      wind(0, 4.1, (t) => 5200 - 700 * t, 0.7, (t) => 0.16 * hill(-0.15, 1.1, 4.0, t));
    },
    // A failing connection: stuttering tones, noise and silence, then nothing.
    glitch({ thump, crack, each, noise, random }) {
      crack(0, 2800, 0.7);
      thump(0, 240, 50, 0.08, 0.5);
      const beat = 4.4 / (1.8 * 36);    // the steps of the picture's glitch, see shaders.js
      let last = null;
      for (let t = 0; t < 3.15; t += beat) {
        const trouble = smooth(0, 1.8, t), end = t + beat;
        // Often the last piece is simply repeated, like a frozen call.
        const piece = last && random() < 0.42 ? last
          : { kind: random(), pitch: 90 * 2 ** (random() * 5.5), hold: 2 + Math.floor(random() * 26), chop: 14 + random() * 60 };
        last = piece;
        if (random() < 0.24 + 0.22 * trouble) continue;     // the sound drops out
        const loud = (0.16 + 0.20 * trouble) * (1 - 0.85 * smooth(2.5, 3.15, t));
        let kept = 0, count = 0, phase = 0;
        each(t, end, (now, since) => {
          phase += piece.pitch / RATE_NOW;
          // Holding each value for a while makes it sound coarse and digital.
          if (count++ % piece.hold === 0) {
            kept = piece.kind < 0.40 ? (phase % 1 < 0.5 ? 1 : -1)
              : piece.kind < 0.72 ? noise()
                : Math.sin(TAU * phase + 6 * Math.sin(TAU * phase * 2.7));
          }
          const chopped = piece.kind > 0.55 && Math.sin(TAU * piece.chop * since) < 0 ? 0 : 1;
          const edges = Math.min(since / 0.001, (end - now) / 0.001, 1);
          return kept * chopped * edges * loud;
        });
      }
      thump(3.13, 900, 60, 0.03, 0.35);
    },
  };

  let RATE_NOW = 48000;
  // The finished sound of a style. back: for coming back, the same thing the other way round.
  function makeSound(style, rate, back) {
    RATE_NOW = rate;
    const out = new Float32Array(Math.round(SECONDS * rate));
    const random = randomizer(7);
    (SOUNDS[style] ?? SOUNDS.ember)({ ...toolbox(out, rate, random), random });

    // Remove rumble too low to hear, round off the loudest peaks, and set the volume.
    let before = 0, steady = 0, peak = 0;
    const keep = Math.exp((-TAU * 25) / rate);
    for (let i = 0; i < out.length; i++) {
      steady = keep * (steady + out[i] - before);
      before = out[i];
      out[i] = Math.tanh(steady * 1.2);
      peak = Math.max(peak, Math.abs(out[i]));
    }
    const volume = 0.85 / (peak || 1);
    for (let i = 0; i < out.length; i++) {
      out[i] *= volume * Math.min(i / (rate * 0.0005), 1) * (1 - smooth(SECONDS - 0.3, SECONDS - 0.02, i / rate));
    }
    return back ? out.reverse() : out;
  }

  globalThis.DustSnapSounds = { makeSound, SECONDS };
})();
