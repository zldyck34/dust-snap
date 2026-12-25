import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/effect/room-match.js';

const { includeMissed, W, H, CELLS_X, CELLS_Y } = globalThis.DustSnapRoom;
const SIZE = 256;

function picture(...boxes) {
  const data = new Uint8ClampedArray(W * H * 4).fill(150);
  for (const [x0, y0, x1, y1, value] of boxes) {
    for (let y = Math.floor(y0 * H); y < y1 * H; y++) {
      for (let x = Math.floor(x0 * W); x < x1 * W; x++) data.fill(value, (y * W + x) * 4, (y * W + x) * 4 + 3);
    }
  }
  return data;
}
function person(...boxes) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (const [x0, y0, x1, y1] of boxes) {
    for (let y = Math.floor(y0 * SIZE); y < y1 * SIZE; y++) {
      for (let x = Math.floor(x0 * SIZE); x < x1 * SIZE; x++) data.fill(255, (y * SIZE + x) * 4, (y * SIZE + x) * 4 + 2);
    }
  }
  return { data, size: SIZE, area: [0, 0, 1, 1], box: [0, 0, 1, 1] };
}
const matching = (light = 1) => ({ shift: [0, 0], light: new Float32Array(CELLS_X * CELLS_Y * 4).fill(light) });
const at = (who, x, y, part = 0) => who.data[(Math.floor(y * SIZE) * SIZE + Math.floor(x * SIZE)) * 4 + part];

test('adds a piece of you that the AI missed', () => {
  const who = person([0.4, 0.2, 0.6, 0.6]);
  includeMissed(who, picture([0.4, 0.2, 0.64, 0.6, 40]), picture(), matching());
  assert.ok(at(who, 0.625, 0.4) > 200);
  assert.ok(at(who, 0.625, 0.4, 1) > 200, 'and gives it the same material as the part it touches');
});

test('leaves the room alone', () => {
  const who = person([0.4, 0.2, 0.6, 0.6]), before = who.data.slice();
  includeMissed(who, picture([0.4, 0.2, 0.6, 0.6, 40]), picture(), matching());
  assert.equal(at(who, 0.63, 0.4), 0);
  assert.ok(who.data.reduce((sum, v, i) => sum + (v !== before[i] ? 1 : 0), 0) < SIZE * 20);
});

test('is not fooled when the whole room gets darker', () => {
  const who = person([0.4, 0.2, 0.6, 0.6]);
  includeMissed(who, picture([0, 0, 1, 1, 90], [0.4, 0.2, 0.6, 0.6, 30]), picture(), matching(0.6));
  assert.equal(at(who, 0.63, 0.4), 0);
});

test('ignores something new elsewhere in the room', () => {
  const who = person([0.4, 0.2, 0.6, 0.6]);
  includeMissed(who, picture([0.4, 0.2, 0.6, 0.6, 40], [0.8, 0.2, 0.95, 0.6, 40]), picture(), matching());
  assert.equal(at(who, 0.88, 0.4), 0);
});

test('does not swallow a large object that touches you', () => {
  const who = person([0.4, 0.2, 0.6, 0.6]);
  includeMissed(who, picture([0.4, 0.2, 1, 0.6, 40]), picture(), matching());
  assert.equal(at(who, 0.8, 0.4), 0);
});
