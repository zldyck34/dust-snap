// Finds the person in a frame. For every spot of a 256 x 256 grid it returns four bytes:
// person, hair, clothes, bare skin (without the face).
(() => {
  const SIZE = 256;
  // The model also has clothes (4) and other (5), but reading those returns garbage on
  // NVIDIA cards. Clothes are derived from the rest instead.
  const BACKGROUND = 0, HAIR = 1, BODY_SKIN = 2, FACE_SKIN = 3;

  const toByte = (v) => Math.min(Math.max(v, 0), 1) * 255;

  let loading = null;

  function loadPersonFinder() {
    loading ??= globalThis.DustSnapAI.loadTask('ImageSegmenter', 'selfie_multiclass_256x256.tflite', {
      canvas: new OffscreenCanvas(SIZE, SIZE),
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    }).then(createFinder);
    return loading;
  }

  function createFinder(segmenter) {
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const ctx = canvas.getContext('2d');
    let clock = 0;

    // area: [left, top, width, height], 0 to 1
    function look(frame, area, previous) {
      const w = frame.displayWidth, h = frame.displayHeight;
      ctx.drawImage(frame, area[0] * w, area[1] * h, area[2] * w, area[3] * h, 0, 0, SIZE, SIZE);
      const data = new Uint8Array(SIZE * SIZE * 4);
      segmenter.segmentForVideo(canvas, (clock += 33), (result) => {
        const part = (i) => result.confidenceMasks[i].getAsFloat32Array();
        const background = part(BACKGROUND);
        if (previous) {
          // Reading masks back is slow, and only the first look needs the materials.
          // Blending with the last mask reduces flicker.
          for (let p = 0, i = 0; p < background.length; p++, i += 4) {
            const now = toByte(1 - background[p]);
            data[i] = now + (previous.data[i] - now) * 0.35;
          }
          return;
        }
        const hair = part(HAIR), body = part(BODY_SKIN), face = part(FACE_SKIN);
        for (let p = 0, i = 0; p < background.length; p++, i += 4) {
          const person = 1 - background[p], skin = body[p] + face[p];
          const values = [person, hair[p], person - hair[p] - skin, body[p]];
          for (let c = 0; c < 4; c++) {
            data[i + c] = toByte(values[c]);
          }
        }
      });
      keepConnected(data);
      return { data, area, size: SIZE };
    }

    // Drops small false positives such as posters. Large separate patches stay, they can be
    // a second person or a raised hand.
    function keepConnected(data) {
      const total = SIZE * SIZE;
      const patch = new Int32Array(total);
      const sizes = [0];
      const stack = new Int32Array(total);
      for (let first = 0; first < total; first++) {
        if (patch[first] || data[first * 4] < 60) continue;
        const name = sizes.length;
        let waiting = 0, count = 0;
        stack[waiting++] = first;
        patch[first] = name;
        while (waiting) {
          const p = stack[--waiting], x = p % SIZE;
          count++;
          for (const n of [x > 0 ? p - 1 : -1, x < SIZE - 1 ? p + 1 : -1, p - SIZE, p + SIZE]) {
            if (n < 0 || n >= total || patch[n] || data[n * 4] < 60) continue;
            patch[n] = name;
            stack[waiting++] = n;
          }
        }
        sizes.push(count);
      }
      const enough = Math.max(...sizes) * 0.08;
      // Keep a margin for soft edges.
      const near = new Uint8Array(total);
      for (let p = 0; p < total; p++) {
        if (!patch[p] || sizes[patch[p]] < enough) continue;
        const x = p % SIZE, y = (p - x) / SIZE;
        const inner = x > 0 && x < SIZE - 1 && patch[p - 1] && patch[p + 1] && patch[p - SIZE] && patch[p + SIZE];
        if (inner) { near[p] = 1; continue; }
        for (let yy = Math.max(y - 4, 0); yy <= Math.min(y + 4, SIZE - 1); yy++) {
          near.fill(1, yy * SIZE + Math.max(x - 4, 0), yy * SIZE + Math.min(x + 4, SIZE - 1) + 1);
        }
      }
      for (let p = 0; p < total; p++) if (!near[p]) data.fill(0, p * 4, p * 4 + 4);
    }

    // Bounding box in picture coordinates, or null.
    function boxOf({ data, area }) {
      let left = SIZE, right = -1, top = SIZE, bottom = -1;
      for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          if (data[(y * SIZE + x) * 4] < 140) continue;
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          if (y > bottom) bottom = y;
        }
      }
      if (right - left < 6 || bottom - top < 6) return null;
      return [
        area[0] + (left / SIZE) * area[2], area[1] + (top / SIZE) * area[3],
        ((right - left + 1) / SIZE) * area[2], ((bottom - top + 1) / SIZE) * area[3],
      ];
    }

    // A tighter crop gives a sharper outline.
    function areaAround(box, frame) {
      const square = Math.min(frame.displayHeight / frame.displayWidth, 1);
      const width = Math.min(Math.max(square, box[2] * 1.4), 1);
      const left = Math.min(Math.max(box[0] + box[2] / 2 - width / 2, 0), 1 - width);
      return [left, 0, width, 1];
    }

    // True when the person is about to move out of a cropped side.
    function leavesArea([left, , width], area) {
      const areaRight = area[0] + area[2];
      return (area[0] > 0.001 && left - area[0] < 0.015) || (areaRight < 0.999 && areaRight - left - width < 0.015);
    }

    const WHOLE = [0, 0, 1, 1];
    // previous: last result for this camera, or null
    return function find(frame, previous) {
      let found = previous && look(frame, previous.area, previous);
      let box = found && boxOf(found);
      if (!box || leavesArea(box, found.area)) {
        found = look(frame, WHOLE, null);
        box = boxOf(found);
        if (box) found = look(frame, areaAround(box, frame), null);
      }
      return { ...found, box };
    };
  }

  globalThis.DustSnapPerson = { loadPersonFinder };
})();
