// Finds you in a camera frame with a small AI model that runs on this computer.
// For every spot it says how likely it is to be a person, hair, clothes or bare skin
// other than the face (hands, arms, neck).
(() => {
  const SIZE = 256;   // the model looks at 256 x 256 pictures
  // The model's own numbering. It also reports clothes (4) and other things (5), but on
  // NVIDIA cards those two come back with garbage in them. The first four are always right,
  // so clothes are worked out as whatever is a person but not hair or skin.
  const BACKGROUND = 0, HAIR = 1, BODY_SKIN = 2, FACE_SKIN = 3;

  let loading = null;

  // Loads the model once. Every camera shares it.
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

    // area: the part of the picture to look at [left, top, width, height], 0 to 1.
    function look(frame, area, previous) {
      const w = frame.displayWidth, h = frame.displayHeight;
      ctx.drawImage(frame, area[0] * w, area[1] * h, area[2] * w, area[3] * h, 0, 0, SIZE, SIZE);
      // Four numbers per spot: person, hair, clothes, bare skin. Fetching them is slow, and the
      // last three are only needed at the snap, so follow-up looks fetch just the first.
      const data = new Uint8Array(SIZE * SIZE * 4);
      segmenter.segmentForVideo(canvas, (clock += 33), (result) => {
        const part = (i) => result.confidenceMasks[i].getAsFloat32Array();
        const background = part(BACKGROUND);
        if (previous) {
          // Mixing in a little of the last answer stops the outline from flickering.
          for (let p = 0, i = 0; p < background.length; p++, i += 4) {
            const now = Math.min(Math.max(1 - background[p], 0), 1) * 255;
            data[i] = now + (previous.data[i] - now) * 0.35;
          }
          return;
        }
        const hair = part(HAIR), body = part(BODY_SKIN), face = part(FACE_SKIN);
        for (let p = 0, i = 0; p < background.length; p++, i += 4) {
          const person = 1 - background[p], skin = body[p] + face[p];
          const values = [person, hair[p], person - hair[p] - skin, body[p]];
          for (let c = 0; c < 4; c++) {
            data[i + c] = Math.min(Math.max(values[c], 0), 1) * 255;
          }
        }
      });
      keepConnected(data);
      return { data, area, size: SIZE };
    }

    // The model sometimes sees a bit of "person" in a poster or a dark corner. Keep the
    // biggest patch and any other large one (a second person, a raised hand). Wipe the rest.
    function keepConnected(data) {
      const total = SIZE * SIZE;
      const patch = new Int32Array(total);       // which patch each spot belongs to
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
      // Leave a small margin around what we keep, for soft edges.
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

    // The box around the person, 0 to 1 across the whole picture. Null if nobody is there.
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

    // Zoom in on the person where possible: a tighter view gives a sharper outline.
    function areaAround(box, frame) {
      const square = Math.min(frame.displayHeight / frame.displayWidth, 1);
      const width = Math.min(Math.max(square, box[2] * 1.4), 1);
      const left = Math.min(Math.max(box[0] + box[2] / 2 - width / 2, 0), 1 - width);
      return [left, 0, width, 1];
    }

    const WHOLE = [0, 0, 1, 1];
    // previous: the last answer for the same camera, or null to start afresh.
    return function find(frame, previous) {
      let found = previous && look(frame, previous.area, previous);
      let box = found && boxOf(found);
      // Start again if you are new, gone, or about to leave the zoomed-in area.
      const nearSide = box && found.area[2] < 1 &&
        ((found.area[0] > 0.001 && box[0] - found.area[0] < 0.015) ||
         (found.area[0] + found.area[2] < 0.999 && found.area[0] + found.area[2] - box[0] - box[2] < 0.015));
      if (!box || nearSide) {
        found = look(frame, WHOLE, null);
        box = boxOf(found);
        if (box) found = look(frame, areaAround(box, frame), null);
      }
      return { ...found, box };
    };
  }

  globalThis.DustSnapPerson = { loadPersonFinder };
})();
