// Works out where the dust should start (your snapping hand) and in what order it then
// spreads: along your body, so up the arm first, not straight across the gap to your face.
(() => {
  const GRID = 128;            // the body map is GRID x GRID spots
  const W = 320, H = 180;      // size of the small camera pictures (see room-match.js)
  const KEEP = 4;              // how many recent pictures to compare
  const MOVED = 6;             // average change in brightness that counts as movement

  // Remembers the last few small pictures, to see what moved.
  class MotionWatch {
    constructor() { this.greys = []; }
    // picture: red, green, blue, unused for each of the W x H pixels.
    add(picture) {
      const grey = this.greys.length === KEEP ? this.greys.shift() : new Uint8Array(W * H);
      for (let p = 0, i = 0; p < grey.length; p++, i += 4) grey[p] = (picture[i] + 2 * picture[i + 1] + picture[i + 2]) >> 2;
      this.greys.push(grey);
    }
    // Average change between one picture and the next at this place (0 to 1 across the picture).
    at(x, y) {
      const px = Math.floor(x * W), py = Math.floor(y * H);
      if (this.greys.length < 2 || px < 0 || py < 0 || px >= W || py >= H) return 0;
      const p = py * W + px;
      let sum = 0;
      for (let n = 1; n < this.greys.length; n++) sum += Math.abs(this.greys[n][p] - this.greys[n - 1][p]);
      return sum / (this.greys.length - 1);
    }
  }

  // Shrinks one of the AI's four numbers per spot to the grid, as 0 to 1.
  function layer(person, pick) {
    const { data, size } = person;
    const out = new Float32Array(GRID * GRID);
    const scale = size / GRID;
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const i = (Math.floor((y + 0.5) * scale) * size + Math.floor((x + 0.5) * scale)) * 4;
        out[y * GRID + x] = pick(data[i], data[i + 1], data[i + 2], data[i + 3]) / 255;
      }
    }
    return out;
  }
  const place = (area, x, y) => [area[0] + ((x + 0.5) / GRID) * area[2], area[1] + ((y + 0.5) / GRID) * area[3]];

  // Average of the spots within "reach" of each spot.
  function blur(map, reach) {
    const pass = (from, step, line) => {
      const to = new Float32Array(from.length);
      for (let p = 0; p < from.length; p++) {
        const along = step === 1 ? p % GRID : Math.floor(p / GRID);
        let sum = 0;
        for (let k = -reach; k <= reach; k++) if (along + k >= 0 && along + k < line) sum += from[p + k * step];
        to[p] = sum / (2 * reach + 1);
      }
      return to;
    };
    return pass(pass(map, 1, GRID), GRID, GRID);
  }

  // Bare skin that is not on your face and not on your neck, which is always just below it.
  function handSkin(person) {
    const skin = layer(person, (who, hair, clothes, body) => body);
    const face = layer(person, (who, hair, clothes, body) => who - hair - clothes - body);
    let left = GRID, right = -1, top = GRID, bottom = -1;
    for (let p = 0; p < face.length; p++) {
      if (face[p] < 0.5) continue;
      const x = p % GRID, y = Math.floor(p / GRID);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    const wide = right - left, tall = bottom - top;
    for (let p = 0; p < skin.length; p++) {
      const x = p % GRID, y = Math.floor(p / GRID);
      const neck = right >= 0 && x > left - wide * 0.15 && x < right + wide * 0.15 &&
        y > top + tall * 0.5 && y < bottom + tall * 0.6;
      if (skin[p] < 0.5 || neck) skin[p] = 0;
    }
    return skin;
  }

  // Where your hand is, as [x, y] from 0 to 1, or null if it is not in view.
  function findHand(person, watch) {
    const skin = handSkin(person);
    const moved = new Float32Array(GRID * GRID);
    for (let p = 0; p < moved.length; p++) {
      if (skin[p]) moved[p] = Math.min(watch.at(...place(person.area, p % GRID, Math.floor(p / GRID))), 60);
    }
    const busy = blur(moved, 3);
    let best = 0;
    for (let p = 1; p < busy.length; p++) if (busy[p] > busy[best]) best = p;
    if (busy[best] >= MOVED) {
      // The middle of the movement around the busiest spot.
      const bx = best % GRID, by = Math.floor(best / GRID);
      let sx = 0, sy = 0, sum = 0;
      for (let y = Math.max(by - 6, 0); y <= Math.min(by + 6, GRID - 1); y++) {
        for (let x = Math.max(bx - 6, 0); x <= Math.min(bx + 6, GRID - 1); x++) {
          const m = moved[y * GRID + x];
          sx += x * m; sy += y * m; sum += m;
        }
      }
      return place(person.area, sx / sum, sy / sum);
    }

    // Nothing moved. Take the biggest patch of such skin, at the end farthest from your middle.
    const seen = new Uint8Array(GRID * GRID);
    let largest = [];
    for (let first = 0; first < skin.length; first++) {
      if (!skin[first] || seen[first]) continue;
      const patch = [first];
      seen[first] = 1;
      for (let n = 0; n < patch.length; n++) {
        const p = patch[n], x = p % GRID;
        for (const next of [x > 0 ? p - 1 : -1, x < GRID - 1 ? p + 1 : -1, p - GRID, p + GRID]) {
          if (next < 0 || next >= skin.length || !skin[next] || seen[next]) continue;
          seen[next] = 1;
          patch.push(next);
        }
      }
      if (patch.length > largest.length) largest = patch;
    }
    if (largest.length < 30) return null;
    const who = layer(person, (value) => value);
    let mx = 0, my = 0, count = 0;
    for (let p = 0; p < who.length; p++) {
      if (who[p] > 0.5) { mx += p % GRID; my += Math.floor(p / GRID); count++; }
    }
    mx /= count; my /= count;
    const far = (p) => Math.hypot((p % GRID) - mx, Math.floor(p / GRID) - my);
    const tip = largest.sort((a, b) => far(b) - far(a)).slice(0, Math.max(Math.ceil(largest.length * 0.15), 8));
    const mean = (pick) => tip.reduce((sum, p) => sum + pick(p), 0) / tip.length;
    return place(person.area, mean((p) => p % GRID), mean((p) => Math.floor(p / GRID)));
  }

  // For every spot of the grid: when the dust reaches it, from 0 (first) to 1 (last).
  // start: 'hand' (sweeps from one side if hand is null), 'top' or 'bottom'.
  function planSpread(person, hand, aspect, start = 'hand') {
    const { area } = person;
    const who = layer(person, (value) => value);
    const [boxX, boxY, boxW, boxH] = person.box ?? [0, 0, 1, 1];
    if (start !== 'hand') {
      return who.map((_, p) => {
        const [, y] = place(area, p % GRID, Math.floor(p / GRID));
        const down = Math.min(Math.max((y - boxY) / boxH, 0), 1);
        return start === 'top' ? down : 1 - down;
      });
    }
    if (!hand) {
      // No hand in view: sweep across from one side, and a little downwards.
      return who.map((_, p) => {
        const [x, y] = place(area, p % GRID, Math.floor(p / GRID));
        const across = Math.min(Math.max((x - boxX) / boxW, 0), 1), down = Math.min(Math.max((y - boxY) / boxH, 0), 1);
        return across * 0.74 + down * 0.26;
      });
    }

    // Shortest way from the hand to every spot. Leaving your body costs six times as much,
    // so the way there runs through your arm.
    const stepX = (area[2] * aspect) / GRID, stepY = area[3] / GRID;
    const moves = [];
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1], [2, 1], [1, 2], [2, -1], [1, -2]]) {
      const length = Math.hypot(dx * stepX, dy * stepY);
      moves.push([dx, dy, length], [-dx, -dy, length]);
    }
    // Float64: rounded distances would keep looking shorter than they are, without end.
    const way = new Float64Array(GRID * GRID).fill(Infinity);
    const clampSpot = (v) => Math.min(Math.max(Math.floor(v * GRID), 0), GRID - 1);
    const first = clampSpot((hand[1] - area[1]) / area[3]) * GRID + clampSpot((hand[0] - area[0]) / area[2]);
    way[first] = 0;
    // A row of buckets sorted by distance: always continue from the nearest spot.
    const bucketSize = Math.min(stepX, stepY);
    const buckets = [[first]];
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      if (!bucket) continue;
      for (let n = 0; n < bucket.length; n++) {
        const p = bucket[n], x = p % GRID, y = Math.floor(p / GRID);
        if (Math.floor(way[p] / bucketSize) < b) continue;   // already done from closer by
        for (const [dx, dy, length] of moves) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= GRID || ny >= GRID) continue;
          const next = ny * GRID + nx;
          const reached = way[p] + length * (who[next] > 0.4 ? 1 : 6);
          if (reached >= way[next]) continue;
          way[next] = reached;
          (buckets[Math.floor(reached / bucketSize)] ??= []).push(next);
        }
      }
    }

    // Turn distance into time. Distances at which there is nothing of you (such as the gap
    // to a hand held up on its own) take no time, so the dust never seems to pause.
    const STEPS = 400;
    let farthest = 0;
    for (let p = 0; p < way.length; p++) if (who[p] > 0.5) farthest = Math.max(farthest, way[p]);
    if (!farthest) farthest = 1;
    const used = new Uint8Array(STEPS + 1);
    for (let p = 0; p < way.length; p++) if (who[p] > 0.5) used[Math.round((way[p] / farthest) * STEPS)] = 1;
    const time = new Float32Array(STEPS + 1);
    for (let s = 1; s <= STEPS; s++) time[s] = time[s - 1] + (used[s] || used[s - 1] ? 1 : 0.02);
    const spread = Float32Array.from(way, (d) => time[Math.min(Math.round((d / farthest) * STEPS), STEPS)] / time[STEPS]);
    return blur(spread, 1).map((v, p) => {
      const x = p % GRID, y = Math.floor(p / GRID);
      return x && y && x < GRID - 1 && y < GRID - 1 ? v : spread[p];
    });
  }

  globalThis.DustSnapOrigin = { MotionWatch, findHand, planSpread, GRID };
})();
