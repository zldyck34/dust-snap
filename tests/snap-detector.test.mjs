import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/triggers/snap-detector.js';
import { randomizer, recording, snap, clap, keyPress, deskThump, syllable } from './sounds.mjs';

const { SnapListener, learnSnap, isSnap } = globalThis.DustSnapSound;
const RATE = 48000;

// Feed a recording in small pieces, the way the browser delivers it.
function sharpSounds(samples, rate = RATE, piece = 480) {
  const listener = new SnapListener(rate);
  const heard = [];
  for (let i = 0; i < samples.length; i += piece) heard.push(...listener.push(samples.subarray(i, i + piece)));
  return heard;
}
function record(rand, times, sound, { rate = RATE, noise } = {}) {
  const samples = recording(Math.max(...times) + 0.6, rate, rand, noise);
  for (const at of times) sound(samples, rate, at, rand);
  return samples;
}
const every = (count, gap) => Array.from({ length: count }, (_, i) => 0.6 + i * gap);
const lesson = (seed = 1, rate = RATE) => learnSnap(sharpSounds(record(randomizer(seed), every(3, 1), snap, { rate }), rate));
const triggers = (samples, taught = lesson(), rate = RATE, piece) =>
  sharpSounds(samples, rate, piece).filter((sound) => isSnap(sound, taught)).length;

test('hears each snap exactly once', () => {
  assert.equal(triggers(record(randomizer(2), every(30, 0.8), snap)), 30);
});

test('hears a snap from further away', () => {
  const far = (s, r, at, rand) => snap(s, r, at, rand, 0.2);
  assert.equal(triggers(record(randomizer(3), every(20, 0.8), far)), 20);
});

test('hears snaps in a noisier room', () => {
  assert.equal(triggers(record(randomizer(4), every(20, 0.8), snap, { noise: 0.008 })), 20);
});

for (const rate of [44100, 16000]) {
  test(`hears snaps from a ${rate} Hz microphone`, () => {
    const samples = record(randomizer(5), every(15, 0.8), snap, { rate });
    assert.equal(triggers(samples, lesson(1, rate), rate, 441), 15);
  });
}

test('still works after the lesson is saved and loaded', () => {
  const loaded = JSON.parse(JSON.stringify(lesson()));
  assert.equal(triggers(record(randomizer(6), every(5, 0.8), snap), loaded), 5);
});

test('ignores typing', () => {
  assert.equal(triggers(record(randomizer(7), every(120, 0.19), keyPress)), 0);
});

test('ignores single slow key presses', () => {
  assert.equal(triggers(record(randomizer(8), every(30, 0.9), keyPress)), 0);
});

test('ignores talking', () => {
  assert.equal(triggers(record(randomizer(9), every(100, 0.27), syllable)), 0);
});

test('ignores single words after silence', () => {
  assert.equal(triggers(record(randomizer(10), every(30, 1), syllable)), 0);
});

test('ignores claps', () => {
  assert.equal(triggers(record(randomizer(11), every(30, 0.9), clap)), 0);
});

test('ignores thumps on the desk', () => {
  assert.equal(triggers(record(randomizer(12), every(30, 0.9), deskThump)), 0);
});

test('hears nothing in a silent room', () => {
  assert.equal(sharpSounds(recording(10, RATE, randomizer(13))).length, 0);
});

test('refuses a lesson where the three sounds do not match', () => {
  const samples = recording(4, RATE, randomizer(14));
  const rand = randomizer(15);
  snap(samples, RATE, 0.6, rand);
  clap(samples, RATE, 1.6, rand);
  snap(samples, RATE, 2.6, rand);
  const heard = sharpSounds(samples);
  assert.equal(heard.length, 3);
  assert.equal(learnSnap(heard), null);
});
