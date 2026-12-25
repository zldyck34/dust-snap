import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/effect/styles.js';
import '../src/triggers/hand-signs.js';

const { SignHold, readSign, viewsFor, toPicture, createScanner } = globalThis.DustSnapSigns;
const { STYLES } = globalThis.DustSnapStyles;

// Feeds one reading every 130 ms, as the camera loop does. Returns what was triggered.
function play(hold, ...parts) {
  const fired = [];
  let now = hold.testClock ?? 0;
  for (const [sign, seconds] of parts) {
    for (let t = 0; t < seconds * 1000; t += 130) {
      now += 130;
      const result = hold.update(sign, now);
      if (result) fired.push(result);
    }
  }
  hold.testClock = now;
  return fired;
}

test('a sign held for a moment triggers once', () => {
  assert.deepEqual(play(new SignHold(), [null, 1], ['Victory', 3], [null, 1]), ['Victory']);
});

test('a quick passing sign does nothing', () => {
  assert.deepEqual(play(new SignHold(), [null, 1], ['Victory', 0.3], [null, 1]), []);
});

test('one missed reading does not spoil the hold', () => {
  assert.deepEqual(play(new SignHold(), ['Victory', 0.3], [null, 0.13], ['Victory', 0.4]), ['Victory']);
});

test('jumping between signs does not add up', () => {
  assert.deepEqual(play(new SignHold(), ['Victory', 0.3], ['ILoveYou', 0.3], ['Victory', 0.3], ['ILoveYou', 0.3]), []);
});

test('still holding the sign when the effect ends does not trigger it again', () => {
  const hold = new SignHold();
  assert.deepEqual(play(hold, ['Victory', 0.8]), ['Victory']);
  hold.testClock += 4400;               // no readings while the effect plays
  assert.deepEqual(play(hold, ['Victory', 2]), []);
});

test('lowering your hand and showing the sign again triggers again', () => {
  const hold = new SignHold();
  play(hold, ['Victory', 0.8]);
  hold.testClock += 4400;
  assert.deepEqual(play(hold, ['Victory', 0.5], [null, 0.8], ['Victory', 0.8]), ['Victory']);
});

test('signs that belong to no style are ignored', () => {
  assert.deepEqual(play(new SignHold(), ['Open_Palm', 2], ['Thumb_Up', 2], ['Pointing_Up', 2], ['Closed_Fist', 2]), []);
});

test('every style except Ember has its own sign', () => {
  const signs = STYLES.map((style) => style.sign);
  assert.equal(signs[0], null);
  assert.deepEqual(signs.slice(1).toSorted(), ['ILoveYou', 'Inverted_L', 'Thumb_Down', 'Victory']);
});

// A pretend hand: 21 points, as the model reports them. Drawn pointing down, wrist on top.
// Each finger is straight or curled into the palm. turn is in degrees.
const ASPECT = 16 / 9;
function hand({ index = true, others = false, thumb = 'side', turn = 0, mirror = false } = {}) {
  const points = [[0, 0]];
  const thumbs = {
    side: [[-0.03, 0.03], [-0.06, 0.055], [-0.10, 0.06], [-0.14, 0.06]],
    tucked: [[-0.02, 0.03], [-0.03, 0.06], [-0.01, 0.08], [0.01, 0.09]],
    along: [[-0.03, 0.03], [-0.04, 0.07], [-0.045, 0.11], [-0.045, 0.15]],
  };
  points.push(...thumbs[thumb]);
  [-0.03, -0.01, 0.01, 0.03].forEach((x, finger) => {
    const straight = finger === 0 ? index : others;
    const down = straight ? [0.10, 0.14, 0.17, 0.20] : [0.10, 0.125, 0.10, 0.085];
    down.forEach((y) => points.push([x, y]));
  });
  const angle = (turn * Math.PI) / 180;
  return points.map(([x, y]) => {
    if (mirror) x = -x;
    return { x: 0.5 + (x * Math.cos(angle) - y * Math.sin(angle)) / ASPECT, y: 0.4 + x * Math.sin(angle) + y * Math.cos(angle), z: 0 };
  });
}
const answer = (points, name = 'None', score = 0.9) => ({ landmarks: [points], gestures: [[{ categoryName: name, score }]] });
const sign = (points, name, score) => readSign(answer(points, name, score), ASPECT)?.sign ?? null;

test('recognises an inverted L with either hand, even a little tilted', () => {
  for (const turn of [-20, 0, 20]) for (const mirror of [false, true]) {
    assert.equal(sign(hand({ turn, mirror })), 'Inverted_L', `turn ${turn} mirror ${mirror}`);
  }
});

test('an inverted L wins over whatever else the model thinks it is', () => {
  assert.equal(sign(hand(), 'Thumb_Down'), 'Inverted_L');
});

test('things that are nearly an inverted L are not one', () => {
  assert.equal(sign(hand({ turn: 180 })), null, 'an L the normal way up');
  assert.equal(sign(hand({ turn: 90 })), null, 'pointing sideways');
  assert.equal(sign(hand({ thumb: 'tucked' })), null, 'just pointing down');
  assert.equal(sign(hand({ thumb: 'along' })), null, 'thumb beside the finger');
  assert.equal(sign(hand({ others: true })), null, 'all fingers hanging down');
  assert.equal(sign(hand({ index: false })), null, 'a fist with the thumb out');
});

test('passes on the signs the model knows, if it is sure', () => {
  const up = hand({ turn: 180, others: true });
  assert.equal(sign(up, 'Victory', 0.8), 'Victory');
  assert.equal(sign(up, 'Victory', 0.4), null);
  assert.equal(sign(up, 'None'), null);
});

test('reports where the fingers are, and copes with no hand at all', () => {
  const { at } = readSign(answer(hand()), ASPECT);
  assert.ok(Math.abs(at[0] - 0.5) < 0.1 && at[1] > 0.4 && at[1] < 0.62, String(at));
  assert.equal(readSign({ landmarks: [], gestures: [] }, ASPECT), null);
});

// The same pretend hand, wrist below, with any fingers straight. thumb: 'side', 'tucked' or 'up'.
function upright(straight, { thumb = 'tucked', spread = 0, turn = 0, bent = [] } = {}) {
  const thumbs = {
    side: [[-0.03, -0.03], [-0.06, -0.055], [-0.10, -0.06], [-0.14, -0.06]],
    tucked: [[-0.02, -0.03], [-0.03, -0.06], [-0.01, -0.08], [0.01, -0.09]],
    up: [[-0.03, -0.03], [-0.05, -0.07], [-0.055, -0.12], [-0.055, -0.17]],
  };
  const points = [[0, 0], ...thumbs[thumb]];
  [-0.03, -0.01, 0.01, 0.03].forEach((x, finger) => {
    const lean = finger === 0 ? -spread : finger === 1 ? spread : 0;
    if (straight.includes(finger)) [0.10, 0.14, 0.17, 0.20].forEach((y) => points.push([x + lean * (y - 0.10), -y]));
    else if (bent.includes(finger)) [0.10, 0.135, 0.145, 0.14].forEach((y) => points.push([x, -y]));
    else [0.10, 0.125, 0.10, 0.085].forEach((y) => points.push([x, -y]));
  });
  const angle = (turn * Math.PI) / 180;
  return points.map(([x, y]) => ({
    x: 0.5 + (x * Math.cos(angle) - y * Math.sin(angle)) / ASPECT, y: 0.6 + x * Math.sin(angle) + y * Math.cos(angle), z: 0,
  }));
}

test('reads the peace sign from the fingers when the model is unsure', () => {
  for (const turn of [-20, 0, 20]) assert.equal(sign(upright([0, 1], { spread: 0.3, turn })), 'Victory');
});

test('reads the I-love-you sign from the fingers', () => {
  for (const turn of [-20, 0, 20]) assert.equal(sign(upright([0, 3], { thumb: 'side', turn })), 'ILoveYou');
});

test('reads a thumb down from the fingers', () => {
  for (const turn of [160, 180, 200]) assert.equal(sign(upright([], { thumb: 'up', turn })), 'Thumb_Down');
});

test('everyday hands are none of these', () => {
  assert.equal(sign(upright([0, 1, 2, 3], { thumb: 'side' })), null, 'open hand');
  assert.equal(sign(upright([])), null, 'fist');
  assert.equal(sign(upright([], { thumb: 'up' })), null, 'thumb up');
  assert.equal(sign(upright([0])), null, 'pointing up');
  assert.equal(sign(upright([0, 1, 2], { spread: 0.3 })), null, 'three fingers');
  assert.equal(sign(upright([0, 1], { spread: 0 })), null, 'two fingers held together');
  assert.equal(sign(upright([0, 1], { spread: 0.3, bent: [2, 3], thumb: 'side' })), null, 'relaxed open hand');
  assert.equal(sign(upright([0, 3])), null, 'horns, with the thumb tucked in');
  assert.equal(sign(upright([0, 1], { spread: 0.3, turn: 180 })), null, 'peace sign upside down');
});

test('the zoomed views together cover the whole picture, and start upright', () => {
  const views = viewsFor(ASPECT);
  const upright = views.filter((view) => view.turn === 0);
  assert.equal(views[0].turn, 0);
  for (let x = 0.01; x < 1; x += 0.02) {
    assert.ok(upright.some((view) => x >= view.left && x <= view.left + view.width), `x ${x}`);
  }
  assert.ok(views.some((view) => view.width === 1), 'and one shows everything');
  assert.equal(viewsFor(1).filter((view) => view.turn === 0).length, 1, 'a square picture needs one view');
});

test('points found in a turned view land in the right place of the picture', () => {
  const view = { left: 0.4, top: 0, width: 0.5, height: 1, turn: 90 };
  // The view shows the picture turned a quarter to the right, so its top is the picture's left.
  const [middle, top] = [toPicture({ x: 0.5, y: 0.5, z: 0 }, view), toPicture({ x: 0.5, y: 0, z: 0 }, view)];
  assert.ok(Math.abs(middle.x - 0.65) < 1e-9 && Math.abs(middle.y - 0.5) < 1e-9);
  assert.ok(Math.abs(top.x - 0.4) < 1e-9 && Math.abs(top.y - 0.5) < 1e-9, JSON.stringify(top));
});

// A scanner over pretend views. see(index) says what each view shows.
function scanning(see) {
  const looked = [], views = viewsFor(ASPECT);
  const scan = createScanner(views, (view) => { looked.push(views.indexOf(view)); return see(views.indexOf(view)); });
  return { scan, looked, count: views.length };
}
const SHOWN = { sign: 'Victory' }, UNREADABLE = { sign: null };

test('keeps looking elsewhere until it reads a sign, then stays there', () => {
  let place = 5;
  const { scan, looked, count } = scanning((view) => (view === place ? SHOWN : null));
  let tries = 0;
  while (!scan()) assert.ok(++tries < count, 'never found it');
  looked.length = 0;
  for (let i = 0; i < 5; i++) assert.equal(scan(), SHOWN);
  assert.deepEqual([...new Set(looked)], [5]);
  place = -1;
  for (let i = 0; i < count + 2; i++) scan();
  assert.equal(new Set(looked).size, count, 'searches everywhere again once the hand is gone');
});

test('does not settle for a view in which it cannot read the sign', () => {
  const { scan, count } = scanning((view) => (view === 0 || view === 1 ? UNREADABLE : view === 6 ? SHOWN : null));
  let tries = 0;
  while (scan()?.sign !== 'Victory') assert.ok(++tries < count * 2, 'stuck on the unreadable view');
});

test('still reports a hand without a sign, so the dust knows where it is', () => {
  const { scan } = scanning((view) => (view === 0 ? UNREADABLE : null));
  assert.equal(scan(), UNREADABLE);
});

test('gives a hand a few looks to become readable before moving on', () => {
  let looks = 0;
  const { scan } = scanning((view) => (view === 3 ? (++looks >= 3 ? SHOWN : UNREADABLE) : null));
  let tries = 0;
  while (scan()?.sign !== 'Victory') assert.ok(++tries < 5, 'left too early');
});
