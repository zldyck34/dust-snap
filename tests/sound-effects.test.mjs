import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/effect/styles.js';
import '../src/sound/sound-effects.js';

const { makeSound, SECONDS } = globalThis.DustSnapSounds;
const { STYLES } = globalThis.DustSnapStyles;
const RATE = 24000;
const made = new Map();
const sound = (id, back = false) => {
  const key = id + back;
  if (!made.has(key)) made.set(key, back ? sound(id).slice().reverse() : makeSound(id, RATE));
  return made.get(key);
};
const part = (samples, from, to) => samples.subarray(Math.round(from * RATE), Math.round(to * RATE));
const loudness = (samples) => Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
// Share of the sound that is high-pitched: hiss is near 1, rumble near 0.
function brightness(samples) {
  let change = 0, all = 0;
  for (let i = 1; i < samples.length; i++) { change += (samples[i] - samples[i - 1]) ** 2; all += samples[i] ** 2; }
  return Math.sqrt(change / all) / 2;
}

for (const { id } of STYLES) {
  test(`${id}: is as long as the effect, loud enough, and never distorts`, () => {
    for (const back of [false, true]) {
      const samples = sound(id, back);
      assert.equal(samples.length, Math.round(SECONDS * RATE));
      assert.ok(samples.every(Number.isFinite));
      const peak = samples.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
      assert.ok(peak > 0.5 && peak <= 0.9, `peak ${peak}`);
      assert.ok(loudness(samples) > 0.02, `loudness ${loudness(samples)}`);
      assert.ok(Math.abs(samples.reduce((a, b) => a + b, 0) / samples.length) < 0.01, 'off centre');
    }
  });

  test(`${id}: starts at once, fades away, and comes back the other way round`, () => {
    const out = sound(id), back = sound(id, true);
    assert.ok(loudness(part(out, 0, 0.3)) > 0.02, 'slow start');
    assert.ok(loudness(part(out, SECONDS - 0.2, SECONDS)) < 0.01, 'cut off at the end');
    assert.ok(loudness(part(back, 0, 0.2)) < 0.01, 'comes back too suddenly');
    assert.ok(loudness(part(back, SECONDS - 0.4, SECONDS - 0.05)) > 0.02, 'no arrival');
    assert.ok(Math.abs(back[back.length - 1]) < 0.02 && Math.abs(out[out.length - 1]) < 0.02, 'clicks at the end');
  });
}

test('the styles sound clearly different', () => {
  assert.ok(brightness(sound('sand')) > brightness(sound('ember')) * 1.3, 'sand hisses');
  assert.ok(brightness(sound('smoke')) < brightness(sound('ember')) * 0.5, 'smoke rumbles');
  const pieces = Array.from({ length: 40 }, (_, i) => loudness(part(sound('glitch'), 0.2 + i * 0.05, 0.25 + i * 0.05)));
  assert.ok(pieces.filter((v) => v < 0.01).length >= 5, 'the glitch has gaps in it');
});

test('an unknown style gets the Ember sound', () => {
  assert.deepEqual(makeSound('nonsense', 8000), makeSound('ember', 8000));
});
