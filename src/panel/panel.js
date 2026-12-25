// Control panel on the Meet page.
(() => {
  const { state, events, captureRoom, toggle, ear } = globalThis.DustSnap;
  const COUNTDOWN = 5;

  const CSS = `
    :host { all: initial; }
    .panel {
      position: fixed; left: 16px; bottom: 96px; z-index: 2147483647; width: 232px;
      box-sizing: border-box; max-height: calc(100vh - 112px); overflow-y: auto; padding: 12px;
      scrollbar-width: thin; scrollbar-color: #5c4a38 transparent; border-radius: 14px;
      background: #1d1a17; color: #f4ece2; border: 1px solid #473a2d;
      font: 13px/1.4 "Segoe UI", system-ui, sans-serif;
    }
    .panel[hidden], .body[hidden], .count[hidden], button[hidden] { display: none !important; }
    header { display: flex; align-items: center; justify-content: space-between; }
    header b { font-weight: 600; }
    .body { margin-top: 10px; display: grid; gap: 8px; }
    canvas { width: 100%; height: 72px; object-fit: cover; border-radius: 8px; display: block; }
    canvas[hidden] { display: none; }
    p { margin: 0; color: #c9bba9; }
    button {
      font: inherit; color: inherit; cursor: pointer; border-radius: 9px; text-align: start;
      border: 1px solid #5c4a38; background: transparent; padding: 6px 10px;
      display: flex; justify-content: space-between; gap: 8px;
    }
    button:hover { background: #2b2520; }
    button:focus-visible { outline: 2px solid #ffb066; outline-offset: 2px; }
    button:disabled { opacity: .45; cursor: default; }
    button.main { background: #f08a35; border-color: #f08a35; color: #1d1a17; font-weight: 600; }
    button.main:hover:not(:disabled) { background: #ff9d4b; }
    button.fold { border: 0; padding: 2px 8px; }
    kbd { font: inherit; opacity: .75; }
    .styles { display: grid; grid-template-columns: repeat(5, 1fr); justify-items: center; gap: 4px 0; }
    .styles span { grid-column: 1 / 4; justify-self: start; align-self: center; color: #c9bba9; }
    .styles button.sound { grid-column: 4 / -1; justify-self: end; padding: 2px 8px; font-size: 12px; white-space: nowrap; }
    .styles i { font-style: normal; font-size: 15px; line-height: 1.2; }
    button.swatch { width: 24px; height: 24px; padding: 0; border-radius: 50%; border: 2px solid #1d1a17; outline: 1px solid #5c4a38; }
    button.swatch:hover { outline-color: #f4ece2; }
    button.swatch[aria-pressed=true] { outline: 2px solid #f4ece2; }
    button.swatch:focus-visible { outline: 3px solid #ffb066; }
    .fingers { display: grid; gap: 8px; border-top: 1px solid #473a2d; padding-top: 10px; }
    .fingers p[role=status] { min-height: 1.4em; }
    .count {
      position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;
      display: grid; place-content: center; text-align: center;
      background: rgb(20 16 12 / .55); color: #fff;
      font: 600 24px/1.3 "Segoe UI", system-ui, sans-serif;
    }
    .count span { font-size: 220px; line-height: 1; }
  `;

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  const thumb = el('canvas', { width: 384, height: 216, hidden: true });
  const hint = el('p');
  const roomLabel = el('span');
  const roomButton = el('button', { type: 'button' }, roomLabel, el('kbd', { textContent: 'Alt+B' }));
  const snapLabel = el('span');
  const snapButton = el('button', { type: 'button', className: 'main' }, snapLabel, el('kbd', { textContent: 'Alt+V' }));
  const { STYLES, styleOf } = globalThis.DustSnapStyles;
  const styleName = el('span', { role: 'status' });
  const swatches = STYLES.map(({ id, name, swatch }) => {
    const button = el('button', { type: 'button', className: 'swatch', title: name, ariaLabel: name + ' style' });
    button.style.background = `radial-gradient(circle at 35% 30%, ${swatch.join(', ')})`;
    button.addEventListener('click', () => {
      state.style = id;
      chrome.storage.local.set({ style: id });
      refreshStyle();
    });
    return button;
  });
  const icons = STYLES.map(({ icon }) => el('i', { textContent: icon, ariaHidden: 'true' }));
  const soundButton = el('button', { type: 'button', className: 'sound', title: 'Everyone on the call hears the sound, unless you are muted' });
  soundButton.addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    chrome.storage.local.set({ soundOn: state.soundOn });
    refreshStyle();
  });
  const styleRow = el('div', { className: 'styles' }, styleName, soundButton, ...swatches, ...icons);
  const signHint = el('p');
  const signButton = el('button', { type: 'button' });
  signButton.addEventListener('click', () => {
    state.signsOn = !state.signsOn;
    chrome.storage.local.set({ signsOn: state.signsOn });
    refreshSigns();
  });
  function signHintText() {
    if (state.signsFailed) return 'Hand signs did not load. Refresh the page to try again.';
    if (!state.signsOn) return 'Hand signs are off.';
    if (!state.signFinder) return 'Hand signs are loading…';
    return 'Hold a sign for half a second to play its style. For 👇, stick your thumb out too.';
  }
  function refreshSigns() {
    signHint.textContent = signHintText();
    signButton.textContent = state.signsOn ? 'Turn hand signs off' : 'Turn hand signs on';
  }
  function refreshStyle() {
    const chosen = styleOf(state.style);
    styleName.textContent = chosen.name;
    soundButton.textContent = state.soundOn ? '🔊 Sound on' : '🔇 Sound off';
    swatches.forEach((button, i) => { button.ariaPressed = String(STYLES[i] === chosen); });
  }

  const earHint = el('p', { role: 'status' });
  const teachButton = el('button', { type: 'button' });
  const earButton = el('button', { type: 'button' });
  const fingers = el('div', { className: 'fingers' }, earHint, teachButton, earButton);
  const body = el('div', { className: 'body' }, thumb, hint, roomButton, styleRow, snapButton,
    el('div', { className: 'fingers' }, signHint, signButton), fingers);
  const fold = el('button', { type: 'button', className: 'fold', textContent: '–', ariaLabel: 'Hide controls' });
  const panel = el('div', { className: 'panel', hidden: true },
    el('header', {}, el('b', { textContent: 'Dust Snap' }), fold), body);
  const number = el('span');
  const count = el('div', { className: 'count', hidden: true }, number, el('div', { textContent: 'Step out of the camera' }));

  const host = document.createElement('dust-snap');
  const root = host.attachShadow({ mode: 'closed' });
  root.append(el('style', { textContent: CSS }), panel, count);

  let counting = false;
  let thumbOf = null;

  function hintText() {
    if (!state.room) return `First, save a picture of your room without you in it. You get ${COUNTDOWN} seconds to step out.`;
    if (state.mode === 'gone') return 'You are hidden. Your microphone still works.';
    if (state.finderFailed) return 'The person finder did not load, so you will fade out instead. Refresh the page to try again.';
    return 'Camera moved? Retake the room.';
  }

  const SNAP_LABELS = { visible: 'Vanish', leaving: 'Snapping…', gone: 'Come back', returning: 'Snapping…' };

  function refresh() {
    if (!host.isConnected && document.body) document.body.append(host);
    panel.hidden = state.cameras === 0;
    const moving = state.mode === 'leaving' || state.mode === 'returning';

    roomLabel.textContent = state.room ? 'Retake empty room' : 'Save empty room';
    roomButton.disabled = counting || state.mode !== 'visible';
    snapLabel.textContent = SNAP_LABELS[state.mode];
    snapButton.disabled = counting || moving || !state.room;
    hint.textContent = hintText();

    if (state.room && thumbOf !== state.room) {
      thumb.getContext('2d').drawImage(state.room.full, 0, 0, thumb.width, thumb.height);
      thumb.hidden = false;
      thumbOf = state.room;
    }
  }

  function earHintText() {
    if (ear.problem === 'mic') return 'I can’t use the microphone. Allow it for Meet, then turn finger snap off and on.';
    if (ear.teaching) {
      const retry = ear.problem === 'different' ? 'Those sounded different from each other. Again: ' : '';
      return `${retry}Snap your fingers (${ear.teaching.length} of ${ear.LESSON_SNAPS} heard). Pause between snaps.`;
    }
    if (!ear.lesson) return 'Want to trigger it with a real snap? Teach me yours.';
    return ear.enabled ? 'Listening for your snap.' : 'Finger snap is off.';
  }

  function refreshEar() {
    earHint.textContent = earHintText();
    teachButton.textContent = ear.lesson ? 'Teach my snap again' : 'Teach my snap';
    if (ear.teaching) teachButton.textContent = 'Cancel';
    earButton.textContent = ear.enabled ? 'Turn finger snap off' : 'Turn finger snap on';
    earButton.hidden = (!ear.lesson && ear.problem !== 'mic') || ear.teaching !== null;
  }

  async function takeRoom() {
    if (counting || state.mode !== 'visible' || !state.cameras) return;
    counting = true;
    refresh();
    count.hidden = false;
    for (let n = COUNTDOWN; n > 0; n--) {
      number.textContent = n;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    count.hidden = true;
    // No frame arrives if the camera was turned off meanwhile.
    await Promise.race([captureRoom(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    state.wantRoom = null;
    counting = false;
    refresh();
  }

  function snap() {
    if (!counting) toggle();
  }

  roomButton.addEventListener('click', takeRoom);
  snapButton.addEventListener('click', snap);
  teachButton.addEventListener('click', () => (ear.teaching ? ear.cancelLesson() : ear.startLesson()));
  earButton.addEventListener('click', () => ear.setEnabled(!ear.enabled));
  fold.addEventListener('click', () => {
    body.hidden = !body.hidden;
    fold.textContent = body.hidden ? '+' : '–';
    fold.ariaLabel = body.hidden ? 'Show controls' : 'Hide controls';
  });
  window.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || event.repeat) return;
    const action = { KeyV: snap, KeyB: takeRoom }[event.code];
    if (!action || !state.cameras) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    action();
  }, true);

  events.addEventListener('change', refresh);
  events.addEventListener('change', refreshSigns);
  events.addEventListener('ear', refreshEar);
  events.addEventListener('snap', snap);
  refreshEar();
  refreshStyle();
  chrome.storage.local.get(['style', 'signsOn', 'soundOn']).then((saved) => {
    if (saved.style) state.style = styleOf(saved.style).id;
    state.signsOn = saved.signsOn ?? true;
    state.soundOn = saved.soundOn ?? true;
    refreshStyle();
    refreshSigns();
  });
})();
