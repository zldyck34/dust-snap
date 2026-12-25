// Makes the saved picture of the empty room match the room as the camera sees it now.
// Cameras keep changing brightness and colour, and laptops get nudged. Without this,
// the spot you leave behind would look like a pasted photo.
(() => {
  const W = 320, H = 180;           // size of the small copies we compare
  const CELLS_X = 32, CELLS_Y = 18; // brightness is matched in this many places
  const REACH = 6;                  // largest nudge we look for, in small pixels

  let ctx = null;
  function shrink(image) {
    if (!ctx) {
      ctx = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'medium';   // average the pixels, do not skip any
    }
    ctx.drawImage(image, 0, 0, W, H);
    return ctx.getImageData(0, 0, W, H).data;
  }

  // 1 where there is surely only room, 0 on you and close to you.
  function roomSpots(person) {
    const clear = new Uint8Array(W * H).fill(1);
    if (!person) return clear;
    const { data, area, size } = person;
    const margin = 5;
    for (let y = 0; y < H; y++) {
      const v = Math.floor((((y + 0.5) / H - area[1]) / area[3]) * size);
      for (let x = 0; x < W; x++) {
        const u = Math.floor((((x + 0.5) / W - area[0]) / area[2]) * size);
        if (u < 0 || v < 0 || u >= size || v >= size || data[(v * size + u) * 4] < 25) continue;
        if (x % 2 || y % 2) continue;
        for (let yy = Math.max(y - margin, 0); yy <= Math.min(y + margin, H - 1); yy++) {
          clear.fill(0, yy * W + Math.max(x - margin, 0), yy * W + Math.min(x + margin, W - 1) + 1);
        }
      }
    }
    return clear;
  }

  // How far the camera moved since the room was saved, as a part of the picture size.
  // Compares edges, not brightness, so a change of light does not confuse it.
  function findShift(live, room, clear) {
    const grey = (d, p) => d[p * 4] + d[p * 4 + 1] * 2 + d[p * 4 + 2];
    const spots = [];
    for (let y = REACH + 1; y < H - REACH - 2; y += 2) {
      for (let x = REACH + 1; x < W - REACH - 2; x += 2) {
        const p = y * W + x;
        if (!clear[p]) continue;
        const across = grey(live, p + 1) - grey(live, p - 1), down = grey(live, p + W) - grey(live, p - W);
        if (Math.abs(across) + Math.abs(down) > 60) spots.push([p, across, down]);
      }
    }
    if (spots.length < 60) return [0, 0];
    const step = Math.ceil(spots.length / 2500);
    const cost = (dx, dy) => {
      let sum = 0;
      for (let i = 0; i < spots.length; i += step) {
        const [p, across, down] = spots[i], r = p + dy * W + dx;
        sum += Math.min(Math.abs(grey(room, r + 1) - grey(room, r - 1) - across), 200)
             + Math.min(Math.abs(grey(room, r + W) - grey(room, r - W) - down), 200);
      }
      return sum;
    };
    let best = [0, 0], least = cost(0, 0);
    const unmoved = least;
    for (let dy = -REACH; dy <= REACH; dy++) {
      for (let dx = -REACH; dx <= REACH; dx++) {
        const c = cost(dx, dy);
        if (c < least) { least = c; best = [dx, dy]; }
      }
    }
    if (least > unmoved * 0.93) return [0, 0];
    if (Math.abs(best[0]) >= REACH || Math.abs(best[1]) >= REACH) return [best[0] / W, best[1] / H];

    // Now find the position between whole pixels. For a tiny extra move (mx, my) each spot
    // should change by its slope times that move. Solve for the move that fits all spots.
    const at = (x, y) => {
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, p = y0 * W + x0;
      return (grey(room, p) * (1 - fx) + grey(room, p + 1) * fx) * (1 - fy)
        + (grey(room, p + W) * (1 - fx) + grey(room, p + W + 1) * fx) * fy;
    };
    let [dx, dy] = best;
    for (let round = 0; round < 8; round++) {
      let xx = 0, xy = 0, yy = 0, xe = 0, ye = 0;
      for (let i = 0; i < spots.length; i += step) {
        const [p, across, down] = spots[i];
        const x = (p % W) + dx, y = Math.floor(p / W) + dy;
        if (x < 3 || y < 3 || x > W - 5 || y > H - 5) continue;
        const c = at(x, y);
        // Slopes of the slopes: how the edges themselves change as we move.
        const pairs = [
          [at(x + 1, y) - at(x - 1, y) - across, (at(x + 2, y) - 2 * c + at(x - 2, y)) / 2,
            (at(x + 1, y + 1) - at(x - 1, y + 1) - at(x + 1, y - 1) + at(x - 1, y - 1)) / 2],
          [at(x, y + 1) - at(x, y - 1) - down, (at(x + 1, y + 1) - at(x - 1, y + 1) - at(x + 1, y - 1) + at(x - 1, y - 1)) / 2,
            (at(x, y + 2) - 2 * c + at(x, y - 2)) / 2],
        ];
        for (const [error, gx, gy] of pairs) {
          const trust = 1 / (1 + (error / 60) ** 2);   // spots that do not fit count less
          xx += trust * gx * gx; xy += trust * gx * gy; yy += trust * gy * gy;
          xe += trust * gx * error; ye += trust * gy * error;
        }
      }
      const det = xx * yy - xy * xy;
      if (det < 1e-3 * xx * yy || det <= 0) break;
      const mx = -(yy * xe - xy * ye) / det, my = -(xx * ye - xy * xe) / det;
      dx += Math.min(Math.max(mx, -0.5), 0.5);
      dy += Math.min(Math.max(my, -0.5), 0.5);
      if (Math.abs(mx) + Math.abs(my) < 0.01) break;
    }
    if (Math.abs(dx - best[0]) > 1.2 || Math.abs(dy - best[1]) > 1.2) [dx, dy] = best;
    return [dx / W, dy / H];
  }

  // For each part of the picture: how much brighter the room is now, in red, green and blue.
  function findLight(live, room, clear, shift) {
    const total = CELLS_X * CELLS_Y;
    const light = new Float32Array(total * 4).fill(1);
    const known = new Uint8Array(total);
    const moveX = Math.round(shift[0] * W), moveY = Math.round(shift[1] * H);
    const cw = W / CELLS_X, ch = H / CELLS_Y;
    for (let cell = 0; cell < total; cell++) {
      const x0 = (cell % CELLS_X) * cw, y0 = Math.floor(cell / CELLS_X) * ch;
      const now = [0, 0, 0], saved = [0, 0, 0];
      let count = 0;
      for (let y = y0; y < y0 + ch; y++) {
        for (let x = x0; x < x0 + cw; x++) {
          const rx = x + moveX, ry = y + moveY;
          if (!clear[y * W + x] || rx < 0 || ry < 0 || rx >= W || ry >= H) continue;
          const a = (y * W + x) * 4, b = (ry * W + rx) * 4;
          for (let c = 0; c < 3; c++) { now[c] += live[a + c]; saved[c] += room[b + c]; }
          count++;
        }
      }
      if (count < 30) continue;
      known[cell] = 1;
      for (let c = 0; c < 3; c++) {
        light[cell * 4 + c] = Math.min(Math.max((now[c] / count + 6) / (saved[c] / count + 6), 0.5), 2);
      }
    }
    if (!known.includes(1)) return light;

    // Spread the light into the places you cover, then smooth everything a little.
    const neighbours = (cell) => {
      const x = cell % CELLS_X, list = [];
      if (x > 0) list.push(cell - 1);
      if (x < CELLS_X - 1) list.push(cell + 1);
      if (cell >= CELLS_X) list.push(cell - CELLS_X);
      if (cell < total - CELLS_X) list.push(cell + CELLS_X);
      return list;
    };
    const have = known.slice();
    while (have.includes(0)) {
      const next = have.slice();
      for (let cell = 0; cell < total; cell++) {
        if (have[cell]) continue;
        const near = neighbours(cell).filter((n) => have[n]);
        if (!near.length) continue;
        for (let c = 0; c < 3; c++) light[cell * 4 + c] = near.reduce((s, n) => s + light[n * 4 + c], 0) / near.length;
        next[cell] = 1;
      }
      have.set(next);
    }
    for (let pass = 0; pass < 24; pass++) {
      const old = light.slice();
      for (let cell = 0; cell < total; cell++) {
        if (known[cell] && pass >= 2) continue;   // measured places get only a light smoothing
        const near = neighbours(cell);
        for (let c = 0; c < 3; c++) {
          const around = near.reduce((s, n) => s + old[n * 4 + c], 0) / near.length;
          light[cell * 4 + c] = old[cell * 4 + c] * 0.4 + around * 0.6;
        }
      }
    }
    return light;
  }

  // The AI sometimes misses a bit of you, such as a tuft of hair, which would then hang in
  // the air after you are gone. This adds spots that touch you and clearly are not the room.
  function includeMissed(person, live, room, match) {
    const { data, area, size } = person;
    const FAR = 14;             // how far it may reach past what the AI found, in spots
    const DIFFERENT = 75;       // red + green + blue
    const [shiftX, shiftY] = [match.shift[0] * W, match.shift[1] * H];
    const notRoom = (spot) => {
      const u = area[0] + (((spot % size) + 0.5) / size) * area[2], v = area[1] + ((Math.floor(spot / size) + 0.5) / size) * area[3];
      const x = Math.min(Math.max(Math.floor(u * W), 0), W - 1), y = Math.min(Math.max(Math.floor(v * H), 0), H - 1);
      const cell = (Math.min(Math.floor(v * CELLS_Y), CELLS_Y - 1) * CELLS_X + Math.min(Math.floor(u * CELLS_X), CELLS_X - 1)) * 4;
      const i = (y * W + x) * 4;
      // Compare with the room around this place too, so a small nudge does not look like you.
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const rx = Math.min(Math.max(Math.round(x + shiftX) + dx, 0), W - 1);
          const ry = Math.min(Math.max(Math.round(y + shiftY) + dy, 0), H - 1);
          const r = (ry * W + rx) * 4;
          let difference = 0;
          for (let c = 0; c < 3; c++) difference += Math.abs(live[i + c] - Math.min(room[r + c] * match.light[cell + c], 255));
          if (difference < DIFFERENT) return false;
        }
      }
      return true;
    };
    // Grow outwards from your edge, one spot at a time.
    let edge = [];
    for (let p = 0; p < size * size; p++) {
      if (data[p * 4] < 128) continue;
      const x = p % size;
      if ((x > 0 && data[p * 4 - 4] < 128) || (x < size - 1 && data[p * 4 + 4] < 128) ||
          (p >= size && data[(p - size) * 4] < 128) || (p < size * (size - 1) && data[(p + size) * 4] < 128)) edge.push(p);
    }
    const checked = new Uint8Array(size * size);
    for (let step = 0; step < FAR && edge.length; step++) {
      const next = [];
      for (const p of edge) {
        const x = p % size;
        for (const n of [x > 0 ? p - 1 : -1, x < size - 1 ? p + 1 : -1, p - size, p + size]) {
          if (n < 0 || n >= size * size || checked[n] || data[n * 4] >= 128) continue;
          checked[n] = 1;
          if (!notRoom(n)) continue;
          data.copyWithin(n * 4, p * 4, p * 4 + 4);   // same material as the part it touches
          data[n * 4] = 255;
          next.push(n);
        }
      }
      edge = next;
    }
  }


  globalThis.DustSnapRoom = { shrink, includeMissed, roomSpots, findShift, findLight, CELLS_X, CELLS_Y, W, H };
})();
