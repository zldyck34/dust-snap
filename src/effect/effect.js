// Main loop: reads camera frames, runs the effect, writes edited frames.
(() => {
  const SECONDS = 4.4;
  const TAIL = 0.8;         // how long the last dust drifts, in units of q
  const END = 1 + TAIL;
  const SIGN_EVERY = 4;     // frames between hand sign checks
  const PRACTICE = 12;      // warm-up draws
  const TOO_SLOW = 24;      // ms
  const GRID_W = 800;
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
    finder: null,
    finderFailed: false,
    match: null,            // shift and light correction for the saved room
    style: STYLES[0].id,    // picked in the panel
    playing: STYLES[0].id,  // running now; a hand sign plays its own style
    signsOn: true,
    soundOn: true,
    quietUntil: 0,          // ignore snaps until then, they may be our own sound
    signFinder: null,
    signsFailed: false,
    fingers: null,          // last seen fingertips: { at, time }
  };
  const events = new EventTarget();
  const changed = () => events.dispatchEvent(new Event('change'));

  // sound-mixer.js runs in the page's world, so events are the only way to reach it.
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

  // 0 = visible, END = gone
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

  // Eases towards the new match, so the visible room does not jump.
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

    const SLOT = { live: 0, room: 1, person: 2, memory: 3, matter: 4, light: 5, spread: 6, signal: 7 };
    function createTexture(slot) {
      const texture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return texture;
    }
    function createTarget(slot) {
      return { slot, texture: createTexture(slot), framebuffer: gl.createFramebuffer() };
    }
    for (const slot of [SLOT.live, SLOT.room, SLOT.person, SLOT.matter, SLOT.light, SLOT.spread]) createTexture(slot);
    const memory = createTarget(SLOT.memory);
    // The glitch reads its own previous picture, so it alternates between two.
    const signals = [createTarget(SLOT.signal), createTarget(SLOT.signal)];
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
      for (const { slot, texture, framebuffer } of [memory, ...signals]) {
        gl.activeTexture(gl.TEXTURE0 + slot);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    const NOBODY = { data: new Uint8Array(4), size: 1, area: [0, 0, 1, 1], box: null };
    let person = NOBODY;
    let matter = NOBODY;      // hair, clothes and skin at the moment of the snap
    let hand = null;
    let wind = 1;
    let look = STYLES[0].look;
    let rehearsed = 0;
    let sinceMatch = 0;
    let roomShown = null;
    let runSeen = null;
    let tick = 0;
    let rest = 0;             // frames until the next search

    function findPerson(frame, newRun, practice) {
      person = state.finder ? state.finder(frame, newRun || person === NOBODY ? null : person) : NOBODY;
      const live = shrink(frame);
      const realMatch = state.match;
      if (newRun || ++sinceMatch >= 4) {
        matchRoom(live, person, newRun);
        sinceMatch = 0;
      }
      if (person.box) includeMissed(person, live, state.room.small, state.match);
      // The missed pieces were counted as room above, so match again without them.
      if (newRun) matchRoom(live, person, true);
      if (practice) state.match = realMatch;
      uploadAnswer(SLOT.person, person);
    }

    function beginRun(aspect, watch, practice) {
      matter = person;
      uploadAnswer(SLOT.matter, matter);
      runSeen = practice ? null : state.run;
      const style = practice ? STYLES[rehearsed++ % STYLES.length] : styleOf(state.playing);
      look = style.look;
      hand = null;
      if (practice) {
        // Results are thrown away. This only gets the functions compiled.
        findHand(person, watch);
        planSpread(person, [0.5, 0.5], aspect);
      } else if (person.box && style.start === 'hand') {
        hand = handNow() ?? findHand(person, watch);
      }
      wind = hand && hand[0] > person.box[0] + person.box[2] / 2 ? -1 : 1;
      const spread = planSpread(person, hand, aspect, style.start);
      gl.activeTexture(gl.TEXTURE0 + SLOT.spread);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, GRID, GRID, 0, gl.RED, gl.FLOAT, spread);
    }

    // practice: warm-up draw that treats the whole picture as a person, to compile every path.
    return function render(frame, q, watch, practice = false) {
      if (gl.isContextLost()) throw new Error('Graphics card was reset');
      const width = frame.displayWidth, height = frame.displayHeight;
      const aspect = width / height;
      resize(width, height);
      if (roomShown !== state.room) {
        upload(SLOT.room, state.room.full);
        roomShown = state.room;
      }

      const moving = practice || state.mode !== 'gone';
      const newRun = practice || runSeen !== state.run;
      const search = newRun || rest <= 0;
      const began = performance.now();
      if (moving && search) findPerson(frame, newRun, practice);
      if (moving && newRun) beginRun(aspect, watch, practice);

      upload(SLOT.live, frame);
      const match = state.match ?? NO_MATCH;
      gl.activeTexture(gl.TEXTURE0 + SLOT.light);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, CELLS_X, CELLS_Y, 0, gl.RGBA, gl.FLOAT, match.light);

      function use(program, values) {
        gl.useProgram(program.prog);
        for (const [name, slot] of Object.entries(SLOT)) gl.uniform1i(program.at(name), slot);
        gl.uniform3f(program.at('hand'), hand?.[0] ?? 0, hand?.[1] ?? 0, hand ? 1 : 0);
        gl.uniform4fv(program.at('personArea'), person.area);
        gl.uniform4fv(program.at('matterArea'), matter.area);
        gl.uniform2fv(program.at('shift'), match.shift);
        const settings = { aspect, q, wind, everything: practice ? 1 : 0, ...look, ...values };
        for (const [name, value] of Object.entries(settings)) {
          if (!Array.isArray(value)) gl.uniform1f(program.at(name), value);
          else if (value.length === 2) gl.uniform2fv(program.at(name), value);
          else gl.uniform3fv(program.at(name), value);
        }
      }

      function drawMemory() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, memory.framebuffer);
        use(keep, { flip: -1, keepAll: state.mode === 'returning' || newRun ? 1 : 0 });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }

      function drawSignal() {
        const [last, next] = signals;
        const beat = Math.floor(q * 36);
        let restart = 0;
        if (newRun) restart = state.mode === 'returning' ? 2 : 1;
        gl.activeTexture(gl.TEXTURE0 + SLOT.signal);
        gl.bindTexture(gl.TEXTURE_2D, last.texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, next.framebuffer);
        use(broken, { flip: -1, newBeat: beat === lastBeat ? 0 : 1, restart });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, next.texture);
        signals.reverse();
        lastBeat = beat;
      }

      function drawDust() {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        use(dust, { tail: TAIL, height, perQ: SECONDS / END });
        gl.uniform2i(dust.at('grid'), GRID_W, GRID_H);
        gl.drawArrays(gl.POINTS, 0, GRID_W * GRID_H);
      }

      gl.viewport(0, 0, width, height);
      gl.disable(gl.BLEND);
      if (moving && look.glitch) drawSignal();
      else if (moving) drawMemory();
      use(picture, { flip: 1, end: END, tick: tick++ });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (moving && !look.glitch) drawDust();
      const result = new VideoFrame(canvas, { timestamp: frame.timestamp, alpha: 'discard' });

      // On slow machines, reuse the last outline for up to three frames.
      if (newRun) rest = 0;
      else if (search) rest = Math.min(Math.floor((performance.now() - began) / TOO_SLOW), 3);
      else rest--;
      return result;
    };
  }

  // Fallback while hidden. Never return the live frame here.
  function plainRoom(frame) {
    return new VideoFrame(state.room.full, { timestamp: frame.timestamp, alpha: 'discard' });
  }

  async function loadModels() {
    try {
      state.finder = await loadPersonFinder();
    } catch (err) {
      console.warn('[Dust Snap] The person finder did not load:', err);
      state.finderFailed = true;
    }
    changed();
    try {
      state.signFinder = await loadSignFinder();
    } catch (err) {
      console.warn('[Dust Snap] Hand signs did not load:', err);
      state.signsFailed = true;
    }
    changed();
  }

  // Handles the frames of one camera.
  function createEditor() {
    const watch = new MotionWatch();
    const hold = new SignHold();
    let render = null;
    let practised = 0;
    let frames = 0;

    // First draws can take over half a second, so do them before they are needed.
    function warmUp(frame) {
      practised++;
      try {
        render ??= createRenderer();
        render(frame, 0.7, watch, true).close();
      } catch {
        render = null;         // drawEffect retries and reports
        practised = PRACTICE;
      }
    }

    function watchHands(frame, now) {
      if (frames % 3 === 0) watch.add(shrink(frame));
      if (state.signsOn && state.signFinder && practised >= PRACTICE && frames % SIGN_EVERY === 1) {
        const seen = state.signFinder(frame);
        if (seen) state.fingers = { at: seen.at, time: now };
        const sign = hold.update(seen?.sign ?? null, now);
        if (sign) play(STYLES.find((style) => style.sign === sign).id);
      }
      frames++;
    }

    function drawEffect(frame, now) {
      try {
        render ??= createRenderer();
        const out = render(frame, progress(now), watch);
        if (!state.ready) {
          // The first frame is the slowest. Starting the clock after it keeps the flash visible.
          state.ready = true;
          state.startedAt = performance.now();
          if (state.soundOn) sendToMixer({ style: state.playing, back: state.mode === 'returning' });
        }
        return out;
      } catch (err) {
        console.warn('[Dust Snap] Effect failed, showing the empty room:', err);
        render = null;
        return plainRoom(frame);
      }
    }

    return function edit(frame) {
      if (state.wantRoom) {
        saveRoom(frame);
        state.wantRoom();
        state.wantRoom = null;
      }
      if (state.room && practised < PRACTICE && (state.finder || state.finderFailed)) warmUp(frame);
      const now = performance.now();
      finishIfDone(now);
      const resting = state.mode === 'visible' || state.mode === 'gone';
      if (state.room && state.finder && resting) watchHands(frame, now);
      return state.mode === 'visible' ? frame : drawEffect(frame, now);
    };
  }

  async function run(camera, output) {
    const reader = new MediaStreamTrackProcessor({ track: camera }).readable.getReader();
    const writer = output.writable.getWriter();
    const edit = createEditor();
    state.cameras++;
    changed();
    loadModels();
    try {
      for (;;) {
        const { value: frame, done } = await reader.read();
        if (done) break;
        let out = frame;
        try {
          out = edit(frame);
          await writer.write(out);
        } finally {
          frame.close();
          if (out !== frame) out.close();
        }
      }
    } catch {
      // Meet stopped the track.
    } finally {
      reader.cancel().catch(() => {});
      writer.close().catch(() => {});
      state.cameras--;
      changed();
    }
  }

  // Vanish or come back. Does nothing while an effect is running.
  function play(style) {
    if (!state.room || !state.cameras) return;
    if (state.mode === 'visible') state.mode = 'leaving';
    else if (state.mode === 'gone') state.mode = 'returning';
    else return;
    state.playing = style;
    state.startedAt = performance.now();
    state.run++;
    state.ready = false;
    changed();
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
    // Resolves once the next frame is saved as the empty room.
    captureRoom() {
      return new Promise((resolve) => {
        state.wantRoom = () => { resolve(); changed(); };
      });
    },
    toggle: () => play(state.style),
  };
})();
