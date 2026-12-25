// Recognises hand signs held up to the camera. The AI model runs on this computer. It finds
// 21 points on your hand, and the signs are worked out from those.
(() => {
  const SURE = 0.6;             // how certain the model must be
  const HOLD = 550;             // milliseconds a sign must be held
  const LET_GO = 400;           // milliseconds without it before it can trigger again
  const GAP = 300;              // shorter gaps than this do not interrupt a hold
  const USED = new Set(['ILoveYou', 'Inverted_L', 'Thumb_Down', 'Victory']);

  // Reads a sign from which fingers are straight and where they point. The model's own
  // labels are often unsure, and it does not know the inverted L at all.
  function signFromFingers(points, aspect) {
    const at = (i) => [points[i].x * aspect, points[i].y];
    const apart = (a, b) => Math.hypot(at(a)[0] - at(b)[0], at(a)[1] - at(b)[1]);
    const direction = (from, to) => {
      const length = apart(from, to) || 1e-6;
      return [(at(to)[0] - at(from)[0]) / length, (at(to)[1] - at(from)[1]) / length];
    };
    const alike = (a, b) => a[0] * b[0] + a[1] * b[1];   // 1 = same direction, 0 = square, -1 = opposite
    const palm = apart(0, 9);

    // Knuckles of the index, middle, ring and little finger. Tip and middle joint follow them.
    const straight = [5, 9, 13, 17].map((k) => apart(k, k + 3) > palm * 0.55 && apart(0, k + 3) > apart(0, k + 1) * 1.1);
    const curled = [5, 9, 13, 17].map((k) => apart(0, k + 3) < apart(0, k + 1) * 0.97);
    const [index, middle, ring, little] = straight;
    const only = (...up) => [0, 1, 2, 3].every((f) => (up.includes(f) ? straight[f] : curled[f]));

    const across = direction(5, 17);          // from the index finger towards the little one
    const thumb = direction(2, 4), first = direction(5, 8);
    const thumbOut = apart(4, 5) > palm * 0.4 && alike(thumb, across) < -0.5;

    if (index && only(0) && first[1] > 0.8 && thumbOut && Math.abs(alike(first, thumb)) < 0.64) return 'Inverted_L';
    if (index && middle && only(0, 1) && first[1] < -0.7 && apart(8, 12) > apart(5, 9) * 1.5) return 'Victory';
    if (index && little && only(0, 3) && first[1] < -0.7 && thumbOut) return 'ILoveYou';
    if (!ring && only() && thumb[1] > 0.8 && apart(2, 4) > palm * 0.4 && at(4)[1] > Math.max(...[5, 9, 13, 17].map((k) => at(k)[1]))) return 'Thumb_Down';
    return null;
  }

  // Turns the model's answer into { sign, at }. sign is null for a hand showing nothing we
  // use, at is where the fingertips are. Null if there is no hand.
  function readSign(result, aspect) {
    const points = result.landmarks[0];
    if (!points) return null;
    const middle = (axis) => (points[4][axis] + points[8][axis] + points[12][axis]) / 3;
    const guess = result.gestures[0]?.[0];
    let sign = signFromFingers(points, aspect);
    if (!sign && guess && guess.score >= SURE && USED.has(guess.categoryName)) sign = guess.categoryName;
    return { sign, at: [middle('x'), middle('y')] };
  }

  // Decides when a sign has been held on purpose. Give it every reading, with the time.
  class SignHold {
    #sign = null;               // the sign being held
    #since = 0;
    #last = 0;                  // when it was last seen
    #waiting = false;           // already triggered: wait until the hand lets go
    #emptySince = null;

    update(sign, now) {
      if (!USED.has(sign)) sign = null;
      if (this.#waiting) {
        // Only readings that show no sign count as letting go. Silence does not, because
        // nobody looks at your hand while an effect is playing.
        if (sign) this.#emptySince = null;
        else if (now - (this.#emptySince ??= now) >= LET_GO) this.#waiting = false;
        return null;
      }
      if (!sign) return null;
      if (sign !== this.#sign || now - this.#last > GAP) {
        this.#sign = sign;
        this.#since = now;
      }
      this.#last = now;
      if (now - this.#since < HOLD) return null;
      this.#sign = null;
      this.#waiting = true;
      this.#emptySince = null;
      return sign;
    }
  }

  // The hand finder shrinks whatever it is shown to a tiny square, so in a whole camera
  // picture it misses small hands. It also misses some hands that are not upright, such as a
  // thumb down seen from the palm side. So show it square parts of the picture, also turned.
  // A view is a square: its left and width are parts of the picture's width, its top and
  // height parts of the picture's height. It may stick out. turn is in degrees.
  function viewsFor(aspect) {
    const square = (left, width) => ({ left, width, top: (1 - width * aspect) / 2, height: width * aspect });
    const width = Math.min(1 / aspect, 1);
    if (width > 0.95) return [0, 90, -90].map((turn) => ({ ...square(0, 1), turn }));
    const parts = [square(0, width), square(1 - width, width), square((1 - width) / 2, width)];
    return [
      ...[square(0, 1), ...parts].map((view) => ({ ...view, turn: 0 })),
      ...[90, -90].flatMap((turn) => parts.map((view) => ({ ...view, turn }))),
    ];
  }

  // Where a point of a view is in the whole picture.
  function toPicture(point, view) {
    const angle = (-view.turn * Math.PI) / 180;
    const x = point.x - 0.5, y = point.y - 0.5;
    return {
      x: view.left + (x * Math.cos(angle) - y * Math.sin(angle) + 0.5) * view.width,
      y: view.top + (x * Math.sin(angle) + y * Math.cos(angle) + 0.5) * view.height,
      z: point.z,
    };
  }

  // Goes through the views, two at a time, until look(view) finds a hand. Stays with that
  // view while it can read a sign there. The points on a hand need a few looks to settle, so
  // an unreadable hand gets three more. Then it is probably cut off or upside down: move on.
  function createScanner(views, look) {
    let next = 0, current = null, patience = 0;
    return () => {
      if (current) {
        const found = look(current);
        if (found?.sign) patience = 3;
        else patience -= found ? 1 : 2;
        if (patience <= 0) current = null;
        return found;
      }
      for (let i = 0; i < Math.min(2, views.length); i++) {
        const view = views[next++ % views.length];
        const found = look(view);
        if (found) {
          current = view;
          patience = 3;
          return found;
        }
      }
      return null;
    };
  }

  let loading = null;
  // Loads the model once and returns look(frame): what your hand shows in this frame.
  function loadSignFinder() {
    loading ??= (async () => {
      const recognizer = await globalThis.DustSnapAI.loadTask('GestureRecognizer', 'gesture_recognizer.task', {
        canvas: new OffscreenCanvas(16, 16), runningMode: 'VIDEO', numHands: 1, minHandDetectionConfidence: 0.3,
      });
      const SIZE = 360;
      const canvas = new OffscreenCanvas(SIZE, SIZE);
      const ctx = canvas.getContext('2d');
      let clock = 0;
      // The first hand it sees takes a third of a second. Show it a pretend one now, so your
      // video does not freeze when you first raise your hand.
      ctx.font = '260px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
      ctx.fillStyle = '#a89d8a';
      ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.fillText('\u{1F590}\u{1F3FD}', 20, 280);
      for (let i = 0; i < 4; i++) recognizer.recognizeForVideo(canvas, (clock += 33));

      let scan = null, scanAspect = 0, frame = null;
      function look(view) {
        const w = frame.displayWidth, h = frame.displayHeight;
        ctx.fillRect(0, 0, SIZE, SIZE);
        ctx.save();
        ctx.translate(SIZE / 2, SIZE / 2);
        ctx.rotate((view.turn * Math.PI) / 180);
        ctx.drawImage(frame, view.left * w, view.top * h, view.width * w, view.height * h, -SIZE / 2, -SIZE / 2, SIZE, SIZE);
        ctx.restore();
        const result = recognizer.recognizeForVideo(canvas, (clock += 33));
        if (!result.landmarks[0]) return null;
        return readSign({
          landmarks: [result.landmarks[0].map((point) => toPicture(point, view))],
          // The model's labels only make sense if it saw the hand the right way up.
          gestures: view.turn === 0 ? result.gestures : [],
        }, w / h);
      }
      return (latest) => {
        frame = latest;
        const aspect = frame.displayWidth / frame.displayHeight;
        if (aspect !== scanAspect) {
          scan = createScanner(viewsFor(aspect), look);
          scanAspect = aspect;
        }
        return scan();
      };
    })();
    return loading;
  }

  globalThis.DustSnapSigns = { SignHold, readSign, viewsFor, toPicture, createScanner, loadSignFinder };
})();
