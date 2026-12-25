// Takes camera frames in, sends edited frames out.
//
// person-finder.js says which part of the picture is you. That part crumbles into dust,
// starting at your snapping hand (snap-origin.js),
// and a saved picture of your empty room (kept matched to the live one by room-match.js)
// fills the place you leave. The rest of the room stays live.
(() => {
  const SECONDS = 4.4;      // length of one vanish or return
  const TAIL = 0.8;         // extra time for the last dust to drift off
  const END = 1 + TAIL;
  const SIGN_EVERY = 4;     // look for hand signs in every fourth frame
  const PRACTICE = 12;      // unseen drawings that get the graphics card ready
  const TOO_SLOW = 24;      // milliseconds; a frame at 30 per second lasts 33
  const GRID_W = 800;       // dust specks across and down (360,000)
  const GRID_H = 450;

  const { loadPersonFinder } = globalThis.DustSnapPerson;
  const { shrink, includeMissed, roomSpots, findShift, findLight, CELLS_X, CELLS_Y } = globalThis.DustSnapRoom;
  const { MotionWatch, findHand, planSpread, GRID } = globalThis.DustSnapOrigin;
  const { STYLES, styleOf } = globalThis.DustSnapStyles;
  const { SignHold, loadSignFinder } = globalThis.DustSnapSigns;
  const { FULL_PICTURE, MEMORY, SIGNAL, PICTURE, DUST_MOVE, DUST_DRAW } = globalThis.DustSnapShaders;

  // mode: 'visible' -> 'leaving' -> 'gone' -> 'returning' -> 'visible'
  const state = {
    mode: 'visible', startedAt: 0, run: 0, ready: true, room: null, cameras: 0, wantRoom: null,
    finder: null,           // finds you in a frame, once the AI has loaded
    finderFailed: false,
    match: null,            // how the saved room must change to look like the live one
    style: STYLES[0].id,    // the style picked in the panel (styles.js)
    playing: STYLES[0].id,  // the style of the effect running now. A hand sign plays its own
    signsOn: true,          // react to hand signs
    soundOn: true,          // play the sound of each style, also to the call
    quietUntil: 0,          // until then, a snap is probably our own sound
    signFinder: null,       // reads hand signs, once that AI has loaded
    signsFailed: false,
    fingers: null,          // where your fingertips were last seen, and when: { at, time }
    hand: null,             // where the last snap was seen, 0 to 1 across the picture
  };
  const events = new EventTarget();
  const changed = () => events.dispatchEvent(new Event('change'));

  // sound-mixer.js lives in Meet's own part of the page, so it gets its orders as events.
  function sendToMixer(message) {
    document.dispatchEvent(new CustomEvent('dustsnap:sound', { detail: JSON.stringify(message) }));
  }

  function saveRoom(frame) {
    const full = new OffscreenCanvas(frame.displayWidth, frame.displayHeight);
    full.getContext('2d').drawImage(frame, 0, 0, full.width, full.height);
    state.room = { full, small: shrink(full) };
    state.match = null;
    if (state.soundOn) sendToMixer({ prepare: STYLES.map((style) => style.id) });
  }

  // How far through the dissolve we are: 0 = fully visible, END = fully gone.
  function progress(now) {
    if (state.mode === 'visible') return 0;
    if (state.mode === 'gone') return END;
    const t = Math.min((now - state.startedAt) / (SECONDS * 1000), 1);
    return (state.mode === 'leaving' ? t : 1 - t) * END;
  }
  function finishIfDone(now) {
    if (now - state.startedAt < SECONDS * 1000) return;
    if (state.mode === 'leaving') state.mode = 'gone';
    else if (state.mode === 'returning') state.mode = 'visible';
    else return;
    state.quietUntil = now + 800;
    changed();
  }

  const NO_MATCH = { shift: [0, 0], light: new Float32Array(CELLS_X * CELLS_Y * 4).fill(1) };

  // Matches the saved room to this frame. Follows slowly while the room is on show,
  // so its light glides instead of jumping.
  function matchRoom(live, person, newRun) {
    const clear = roomSpots(person);
    const old = state.match;
    const target = newRun || !old ? findShift(live, state.room.small, clear) : old.target;
    const glide = old && !(newRun && state.mode === 'leaving') ? 0.4 : 1;
    const from = old ?? NO_MATCH;
    const shift = from.shift.map((v, i) => v + (target[i] - v) * glide);
    const light = findLight(live, state.room.small, clear, target);
    for (let i = 0; i < light.length; i++) light[i] = from.light[i] + (light[i] - from.light[i]) * glide;
    state.match = { target, shift, light };
  }

  // Where your fingers are, if the hand AI saw them a moment ago.
  function handNow() {
    return state.fingers && performance.now() - state.fingers.time < 500 ? state.fingers.at : null;
  }

  function createRenderer() {
    const canvas = new OffscreenCanvas(16, 16);
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) throw new Error('This browser has WebGL2 turned off');

    function program(vertex, fragment) {
      const prog = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(prog, shader);
      }
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        const logs = gl.getAttachedShaders(prog).map((s) => gl.getShaderInfoLog(s));
        throw new Error('Graphics program failed: ' + logs.join(' '));
      }
      const spots = {};
      return { prog, at: (name) => (spots[name] ??= gl.getUniformLocation(prog, name)) };
    }
    const keep = program(FULL_PICTURE, MEMORY);
    const broken = program(FULL_PICTURE, SIGNAL);
    const picture = program(FULL_PICTURE, PICTURE);
    const dust = program(DUST_MOVE, DUST_DRAW);

    // One texture (image on the graphics card) per slot.
    const SLOT = { live: 0, room: 1, person: 2, memory: 3, matter: 4, light: 5, spread: 6, signal: 7 };
    const textures = {};
    for (const [name, slot] of Object.entries(SLOT)) {
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, (textures[name] = gl.createTexture()));
      for (const [key, value] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    }
    const memoryTarget = gl.createFramebuffer();
    // The glitch draws each picture from the one before, so it needs two and swaps them.
    const signals = [0, 1].map(() => ({ texture: gl.createTexture(), target: gl.createFramebuffer() }));
    let lastBeat = null;
    function upload(slot, image) {
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    }
    function uploadAnswer(slot, answer) {
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, answer.size, answer.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, answer.data);
    }
    function resize(width, height) {
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
      gl.activeTexture(gl.TEXTURE0 + SLOT.memory);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, memoryTarget);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, textures.memory, 0);
      gl.activeTexture(gl.TEXTURE0 + SLOT.signal);
      for (const { texture, target } of signals) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
        for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    const NOBODY = { data: new Uint8Array(4), size: 1, area: [0, 0, 1, 1], box: null };
    let person = NOBODY;
    let matter = NOBODY;      // hair, clothes and skin, as they were at the snap
    let hand = null;          // where the snap was, or null if no hand was in view
    let wind = 1;
    let look = STYLES[0].look;
    let rehearsed = 0;
    let sinceMatch = 0;       // looks since the room was last matched
    let roomShown = null;
    let runSeen = null;
    let tick = 0;
    let rest = 0;             // frames to go before the AI looks again

    // A practice drawing treats the whole picture as you, so every kind of speck is drawn.
    // watch: what moved just before the snap (a MotionWatch).
    return function render(frame, q, watch, practice = false) {
      if (gl.isContextLost()) throw new Error('Graphics card was reset');
      const width = frame.displayWidth, height = frame.displayHeight;
      resize(width, height);
      if (roomShown !== state.room) {
        upload(SLOT.room, state.room.full);
        roomShown = state.room;
      }

      const moving = practice || state.mode !== 'gone';
      const newRun = practice || runSeen !== state.run;
      const began = performance.now();
      // The longer the AI needed last time, the more frames it now sits out (at most three).
      // Your outline barely changes in that time, and the video stays smooth.
      const search = newRun || rest <= 0;
      if (moving) {
        // Without the AI nobody is found, and you simply fade out instead of crumbling.
        if (search) {
          person = state.finder ? state.finder(frame, newRun || person === NOBODY ? null : person) : NOBODY;
          const live = shrink(frame);
          const real = state.match;
          if (newRun || ++sinceMatch >= 4) {
            matchRoom(live, person, newRun);
            sinceMatch = 0;
          }
          if (person.box) includeMissed(person, live, state.room.small, state.match);
          // Pieces the AI missed were counted as room at first. Measure again without them.
          if (newRun) matchRoom(live, person, true);
          // In practice only the timing matters. The camera may have restarted while you are hidden.
          if (practice) state.match = real;
          uploadAnswer(SLOT.person, person);
        }
        if (newRun) {
          matter = person;
          uploadAnswer(SLOT.matter, matter);
          runSeen = practice ? null : state.run;
          // Rehearse every style in turn. For real, a style stays the same until it is over.
          const style = practice ? STYLES[rehearsed++ % STYLES.length] : styleOf(state.playing);
          look = style.look;
          hand = person.box && !practice && style.start === 'hand' ? handNow() ?? findHand(person, watch) : null;
          state.hand = hand;
          // The dust blows away from the hand, across your body.
          wind = hand && hand[0] > person.box[0] + person.box[2] / 2 ? -1 : 1;
          if (practice) {
            // Rehearse the thinking too. Code runs much faster after a few rounds.
            findHand(person, watch);
            planSpread(person, [0.5, 0.5], width / height);
          }
          const spread = planSpread(person, hand, width / height, style.start);
          gl.activeTexture(gl.TEXTURE0 + SLOT.spread);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, GRID, GRID, 0, gl.RED, gl.FLOAT, spread);
        }
      }
      upload(SLOT.live, frame);
      const match = state.match ?? NO_MATCH;
      gl.activeTexture(gl.TEXTURE0 + SLOT.light);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, CELLS_X, CELLS_Y, 0, gl.RGBA, gl.FLOAT, match.light);

      function start(program, values) {
        gl.useProgram(program.prog);
        for (const [name, slot] of Object.entries(SLOT)) gl.uniform1i(program.at(name), slot);
        gl.uniform1f(program.at('aspect'), width / height);
        gl.uniform1f(program.at('q'), q);
        gl.uniform3f(program.at('hand'), hand?.[0] ?? 0, hand?.[1] ?? 0, hand ? 1 : 0);
        gl.uniform1f(program.at('wind'), wind);
        gl.uniform1f(program.at('everything'), practice ? 1 : 0);
        gl.uniform4fv(program.at('personArea'), person.area);
        gl.uniform4fv(program.at('matterArea'), matter.area);
        gl.uniform2fv(program.at('shift'), match.shift);
        for (const [name, value] of Object.entries(look)) {
          if (!Array.isArray(value)) gl.uniform1f(program.at(name), value);
          else if (value.length === 2) gl.uniform2fv(program.at(name), value);
          else gl.uniform3fv(program.at(name), value);
        }
        for (const [name, value] of Object.entries(values)) gl.uniform1f(program.at(name), value);
      }

      gl.viewport(0, 0, width, height);
      gl.disable(gl.BLEND);
      if (moving && !look.glitch) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, memoryTarget);
        start(keep, { flip: -1, keepAll: state.mode === 'returning' || newRun ? 1 : 0 });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      if (moving && look.glitch) {
        const [last, next] = signals;
        const beat = Math.floor(q * 36);
        gl.activeTexture(gl.TEXTURE0 + SLOT.signal);
        gl.bindTexture(gl.TEXTURE_2D, last.texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, next.target);
        start(broken, {
          flip: -1, newBeat: beat === lastBeat ? 0 : 1, restart: !newRun ? 0 : state.mode === 'returning' ? 2 : 1,
        });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, next.texture);
        signals.reverse();
        lastBeat = beat;
      }
      start(picture, { flip: 1, end: END, tick: tick++ });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (moving && !look.glitch) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        start(dust, { tail: TAIL, height, perQ: SECONDS / END });
        gl.uniform2i(dust.at('grid'), GRID_W, GRID_H);
        gl.drawArrays(gl.POINTS, 0, GRID_W * GRID_H);
      }
      const result = new VideoFrame(canvas, { timestamp: frame.timestamp, alpha: 'discard' });
      if (newRun) rest = 0;
      else if (search) rest = Math.min(Math.floor((performance.now() - began) / TOO_SLOW), 3);
      else rest--;
      return result;
    };
  }

  // If drawing fails while you are hidden, show the empty room. Never the live camera.
  function plainRoom(frame) {
    return new VideoFrame(state.room.full, { timestamp: frame.timestamp, alpha: 'discard' });
  }

  async function run(camera, output) {
    const reader = new MediaStreamTrackProcessor({ track: camera }).readable.getReader();
    const writer = output.writable.getWriter();
    let render = null;
    let practised = 0;
    const watch = new MotionWatch();
    const hold = new SignHold();
    let frames = 0;
    state.cameras++;
    changed();
    loadPersonFinder().then((find) => { state.finder = find; changed(); }, (err) => {
      console.warn('[Dust Snap] The person finder did not load:', err);
      state.finderFailed = true;
    }).then(() => loadSignFinder()).then((find) => { state.signFinder = find; }, (err) => {
      console.warn('[Dust Snap] Hand signs did not load:', err);
      state.signsFailed = true;
    }).then(changed);
    try {
      for (;;) {
        const { value: frame, done } = await reader.read();
        if (done) break;
        let out = frame;
        try {
          if (state.wantRoom) {
            saveRoom(frame);
            state.wantRoom();
            state.wantRoom = null;
          }
          if (state.room && practised < PRACTICE && (state.finder || state.finderFailed)) {
            // The first drawings can take over half a second to prepare. Do them now,
            // unseen, so there is no freeze at the moment you snap.
            practised++;
            try {
              render ??= createRenderer();
              render(frame, 0.7, watch, true).close();
            } catch {
              render = null;         // tried again, and reported, when you snap
              practised = PRACTICE;
            }
          }
          const now = performance.now();
          finishIfDone(now);
          // Between effects, keep an eye on what moves, to find your hand when you snap.
          const resting = state.mode === 'visible' || state.mode === 'gone';
          if (state.room && state.finder && resting) {
            if (frames % 3 === 0) watch.add(shrink(frame));
            if (state.signsOn && state.signFinder && practised >= PRACTICE && frames % SIGN_EVERY === 1) {
              const seen = state.signFinder(frame);
              if (seen) state.fingers = { at: seen.at, time: now };
              const sign = hold.update(seen?.sign ?? null, now);
              if (sign) play(STYLES.find((style) => style.sign === sign).id);
            }
            frames++;
          }
          if (state.mode !== 'visible') {
            try {
              render ??= createRenderer();
              out = render(frame, progress(now), watch);
              if (!state.ready) {
                // The first frame takes longest. Start the clock now that it is done,
                // so the flash at the snap is never skipped.
                state.ready = true;
                state.startedAt = performance.now();
                if (state.soundOn) sendToMixer({ style: state.playing, back: state.mode === 'returning' });
              }
            } catch (err) {
              console.warn('[Dust Snap] Effect failed, showing the empty room:', err);
              render = null;
              out = plainRoom(frame);
            }
          }
          await writer.write(out);
        } finally {
          frame.close();
          if (out !== frame) out.close();
        }
      }
    } catch {
      // Meet stopped the video. Nothing left to do.
    } finally {
      reader.cancel().catch(() => {});
      writer.close().catch(() => {});
      state.cameras--;
      changed();
    }
  }

  // Vanish if visible, come back if gone. Returns false if it can't right now.
  function play(style) {
    if (!state.room || !state.cameras) return false;
    if (state.mode === 'visible') state.mode = 'leaving';
    else if (state.mode === 'gone') state.mode = 'returning';
    else return false;
    state.playing = style;
    state.startedAt = performance.now();
    state.run++;
    state.ready = false;
    changed();
    return true;
  }

  document.addEventListener('dustsnap:camera', (event) => {
    const bridge = event.target;
    const camera = bridge.srcObject?.getVideoTracks()[0];
    if (!camera) return;
    const output = new MediaStreamTrackGenerator({ kind: 'video' });
    bridge.srcObject = new MediaStream([output]);
    run(camera, output);
  });

  globalThis.DustSnap = {
    state,
    events,
    // Saves the next camera frame as the empty room.
    captureRoom() {
      return new Promise((resolve) => {
        state.wantRoom = () => { resolve(); changed(); };
      });
    },
    // Plays the picked style.
    toggle: () => play(state.style),
  };
})();
