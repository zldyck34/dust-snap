import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/effect/styles.js';
import '../src/effect/shaders.js';

const { STYLES, styleOf } = globalThis.DustSnapStyles;
const code = Object.values(globalThis.DustSnapShaders).join('\n');
const LENGTH = { float: 1, vec2: 2, vec3: 3 };

test('offers the five styles, Ember first', () => {
  assert.deepEqual(STYLES.map((s) => s.name), ['Ember', 'Blue energy', 'Black smoke', 'Golden sand', 'Digital glitch']);
});

test('falls back to Ember for an unknown or missing choice', () => {
  assert.equal(styleOf('no such style').name, 'Ember');
  assert.equal(styleOf(undefined).name, 'Ember');
  assert.equal(styleOf('sand').name, 'Golden sand');
});

test('every style sets every setting, and the drawing code knows each one', () => {
  const names = Object.keys(STYLES[0].look).sort();
  for (const style of STYLES) {
    assert.deepEqual(Object.keys(style.look).sort(), names, style.name);
    for (const [name, value] of Object.entries(style.look)) {
      const declared = [...code.matchAll(/uniform (float|vec2|vec3) ([^;]+);/g)]
        .find(([, , list]) => list.split(',').some((part) => part.trim() === name));
      assert.ok(declared, `${name} is not used by the drawing code`);
      const numbers = [value].flat();
      assert.equal(numbers.length, LENGTH[declared[1]], `${style.name}: ${name}`);
      assert.ok(numbers.every(Number.isFinite), `${style.name}: ${name}`);
    }
  }
});
