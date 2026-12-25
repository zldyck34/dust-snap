// Finds the snapping hand and plans the order in which the body breaks up.
(() => {
  const GRID = 128;
  const W = 320, H = 180;      // must match shrink() in room-match.js
  const KEEP = 4;              // frames to compare
  const MOVED = 6;             // mean brightness change that counts as movement

  const clamp = (v, low, high) => Math.min(Math.max(v, low), high);

  class MotionWatch {
    greys = [];

    add(picture) {
      const grey = this.greys.length === KEEP ? this.greys.shift() : new Uint8Array(W * H);
      for (let p = 0, i = 0; p < grey.length; p++, i += 4) grey[p] = (picture[i] + 2 * picture[i + 1] + picture[i + 2]) >> 2;
      this.greys.push(grey);
    }

    // Mean change between frames at x, y (0 to 1).
    at(x, y) {
      const px = Math.floor(x * W), py = Math.floor(y * H);
      if (this.greys.length < 2 || px < 0 || py < 0 || px >= W || py >= H) return 0;
      const p = py * W + px;
      let sum = 0;
      for (let n = 1; n < this.greys.length; n++) sum += Math.abs(this.greys[n][p] - this.greys[n - 1][p]);
      return sum / (this.greys.length - 1);
    }
  }

  // Samples the person mask onto the grid, 0 to 1.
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

  // Box blur.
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

  // Bare skin without face and neck.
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

  // Centre of the strongest movement on hand skin.
  function movingHand(person, skin, watch) {
    const moved = new Float32Array(GRID * GRID);
    for (let p = 0; p < moved.length; p++) {
      if (skin[p]) moved[p] = Math.min(watch.at(...place(person.area, p % GRID, Math.floor(p / GRID))), 60);
    }
    const busy = blur(moved, 3);
    let best = 0;
    for (let p = 1; p < busy.length; p++) if (busy[p] > busy[best]) best = p;
    if (busy[best] < MOVED) return null;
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

  // Tip of the largest patch of hand skin: the end farthest from the body's centre.
  function stillHand(person, skin) {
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

  // Returns [x, y] from 0 to 1, or null if no hand is in view.
  function findHand(person, watch) {
    const skin = handSkin(person);
    return movingHand(person, skin, watch) ?? stillHand(person, skin);
  }

  // Straight sweep across the person's box.
  function sweep({ area, box }, start) {
    const [boxX, boxY, boxW, boxH] = box ?? [0, 0, 1, 1];
    return Float32Array.from({ length: GRID * GRID }, (_, p) => {
      const [x, y] = place(area, p % GRID, Math.floor(p / GRID));
      const down = clamp((y - boxY) / boxH, 0, 1);
      if (start === 'top') return down;
      if (start === 'bottom') return 1 - down;
      return clamp((x - boxX) / boxW, 0, 1) * 0.74 + down * 0.26;
    });
  }

  // Dijkstra from the hand. Leaving the body costs six times as much, so paths follow the arm.
  function distancesFrom(hand, who, area, aspect) {
    const stepX = (area[2] * aspect) / GRID, stepY = area[3] / GRID;
    const moves = [];
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1], [2, 1], [1, 2], [2, -1], [1, -2]]) {
      const length = Math.hypot(dx * stepX, dy * stepY);
      moves.push([dx, dy, length], [-dx, -dy, length]);
    }
    // Must be Float64. With Float32 rounding, `reached >= way[next]` never settles.
    const way = new Float64Array(GRID * GRID).fill(Infinity);
    const clampSpot = (v) => clamp(Math.floor(v * GRID), 0, GRID - 1);
    const first = clampSpot((hand[1] - area[1]) / area[3]) * GRID + clampSpot((hand[0] - area[0]) / area[2]);
    way[first] = 0;
    const bucketSize = Math.min(stepX, stepY);
    const buckets = [[first]];
    for (let b = 0; b < buckets.length; b++) {
      const bucket = buckets[b];
      if (!bucket) continue;
      for (let n = 0; n < bucket.length; n++) {
        const p = bucket[n], x = p % GRID, y = Math.floor(p / GRID);
        if (Math.floor(way[p] / bucketSize) < b) continue;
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
    return way;
  }

  // When the dust reaches each grid spot, 0 (first) to 1 (last).
  // start: 'hand', 'top' or 'bottom'. Without a hand it sweeps sideways.
  function planSpread(person, hand, aspect, start = 'hand') {
    if (start !== 'hand' || !hand) return sweep(person, start);
    const who = layer(person, (value) => value);
    const way = distancesFrom(hand, who, person.area, aspect);

    // Skip distances with no body in them, or the dust pauses at the gap to a detached hand.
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
