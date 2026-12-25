import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/effect/snap-origin.js';

const { MotionWatch, findHand, planSpread, GRID } = globalThis.DustSnapOrigin;
const SIZE = 256, W = 320, H = 180;
const ASPECT = 16 / 9;

// A pretend answer from the AI. Shapes are in picture positions, 0 to 1.
// The raised hand is on the left, beside the face, joined to the body by an arm.
const FACE = [0.44, 0.15, 0.56, 0.42], NECK = [0.47, 0.42, 0.53, 0.52], TORSO = [0.34, 0.52, 0.66, 1];
const UPPER_ARM = [0.20, 0.78, 0.34, 0.90], FOREARM = [0.20, 0.42, 0.26, 0.80], HAND = [0.18, 0.28, 0.28, 0.42];
function person({ hand = true, arm = true, sleeve = true } = {}) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const paint = ([x0, y0, x1, y1], kind) => {
    for (let y = Math.floor(y0 * SIZE); y < y1 * SIZE; y++) {
      for (let x = Math.floor(x0 * SIZE); x < x1 * SIZE; x++) {
        const i = (y * SIZE + x) * 4;
        data.fill(0, i, i + 4);
        data[i] = 255;                      // a person
        if (kind === 'clothes') data[i + 2] = 255;
        if (kind === 'body') data[i + 3] = 255;
      }
    }
  };
  paint(TORSO, 'clothes');
  paint(FACE, 'face');
  paint(NECK, 'body');
  if (arm) { paint(UPPER_ARM, 'clothes'); paint(FOREARM, sleeve ? 'clothes' : 'body'); }
  if (hand) paint(HAND, 'body');
  return { data, size: SIZE, area: [0, 0, 1, 1], box: [0.18, 0.15, 0.48, 0.85] };
}
// Small camera pictures in which the given places flicker, as moving things do.
function motion(...places) {
  const watch = new MotionWatch();
  for (let n = 0; n < 4; n++) {
    const picture = new Uint8ClampedArray(W * H * 4).fill(120);
    for (const [x0, y0, x1, y1, strength = 60] of places) {
      for (let y = Math.floor(y0 * H); y < y1 * H; y++) {
        for (let x = Math.floor(x0 * W); x < x1 * W; x++) {
          picture.fill(120 + (n % 2 ? strength : 0), (y * W + x) * 4, (y * W + x) * 4 + 3);
        }
      }
    }
    watch.add(picture);
  }
  return watch;
}
const inside = ([x, y], [x0, y0, x1, y1], slack = 0.02) =>
  x > x0 - slack && x < x1 + slack && y > y0 - slack && y < y1 + slack;
const spreadAt = (spread, x, y) => spread[Math.floor(y * GRID) * GRID + Math.floor(x * GRID)];

test('finds the hand that moved', () => {
  const hand = findHand(person(), motion(HAND));
  assert.ok(hand && inside(hand, HAND), String(hand));
});

test('finds the fingers, not the elbow, of a bare arm', () => {
  const hand = findHand(person({ sleeve: false }), motion(HAND));
  assert.ok(hand && inside(hand, HAND), String(hand));
});

test('is not fooled by a head that moves more than the hand', () => {
  const hand = findHand(person(), motion([...FACE, 90], [...NECK, 90], [...HAND, 40]));
  assert.ok(hand && inside(hand, HAND), String(hand));
});

test('is not fooled by something moving in the room', () => {
  const hand = findHand(person(), motion([0.75, 0.1, 0.95, 0.9, 100], [...HAND, 40]));
  assert.ok(hand && inside(hand, HAND), String(hand));
});

test('finds a raised hand that is holding still', () => {
  const hand = findHand(person(), motion());
  assert.ok(hand && inside(hand, HAND), String(hand));
});

test('finds nothing when no hand is in view', () => {
  assert.equal(findHand(person({ hand: false, arm: false }), motion()), null);
  assert.equal(findHand(person({ hand: false, arm: false }), motion(FACE, NECK)), null);
});

test('spreads from the hand down the arm before it reaches the face', () => {
  const spread = planSpread(person(), [0.23, 0.35], ASPECT);
  const hand = spreadAt(spread, 0.23, 0.35), wrist = spreadAt(spread, 0.23, 0.5);
  const elbow = spreadAt(spread, 0.23, 0.82), chest = spreadAt(spread, 0.45, 0.8), face = spreadAt(spread, 0.5, 0.3);
  assert.ok(hand < 0.05, `hand ${hand}`);
  assert.ok(hand < wrist && wrist < elbow && elbow < chest && chest < face, [hand, wrist, elbow, chest, face].join(' '));
});

test('covers the whole body, ending at 1', () => {
  const who = person(), spread = planSpread(who, [0.23, 0.35], ASPECT);
  let most = 0;
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    if (who.data[(y * 2 * SIZE + x * 2) * 4] > 127) most = Math.max(most, spread[y * GRID + x]);
  }
  assert.ok(most > 0.95 && most <= 1.1, String(most));
  assert.ok(spread.every(Number.isFinite));
});

test('still reaches the body when only the hand is in view', () => {
  const spread = planSpread(person({ arm: false }), [0.23, 0.35], ASPECT);
  assert.ok(spreadAt(spread, 0.5, 0.3) > spreadAt(spread, 0.27, 0.35));
  assert.ok(spread.every(Number.isFinite));
});

test('sweeps from one side when there is no hand', () => {
  const spread = planSpread(person({ hand: false, arm: false }), null, ASPECT);
  assert.ok(spreadAt(spread, 0.36, 0.7) < spreadAt(spread, 0.5, 0.7));
  assert.ok(spreadAt(spread, 0.5, 0.7) < spreadAt(spread, 0.64, 0.7));
});

test('can pour from the top down or climb from the bottom up', () => {
  const top = planSpread(person(), [0.23, 0.35], ASPECT, 'top');
  assert.ok(spreadAt(top, 0.5, 0.2) < spreadAt(top, 0.5, 0.6) && spreadAt(top, 0.5, 0.6) < spreadAt(top, 0.5, 0.95));
  const bottom = planSpread(person(), [0.23, 0.35], ASPECT, 'bottom');
  assert.ok(spreadAt(bottom, 0.5, 0.95) < spreadAt(bottom, 0.5, 0.6) && spreadAt(bottom, 0.5, 0.6) < spreadAt(bottom, 0.5, 0.2));
});
