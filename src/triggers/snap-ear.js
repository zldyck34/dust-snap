// Listens to the microphone for your finger snap. The sound stays in this tab and is
// thrown away at once. The mic is only open while your camera is on and snapping is on.
(() => {
  const { state, events } = globalThis.DustSnap;
  const { SnapListener, learnSnap, isSnap } = globalThis.DustSnapSound;
  const LESSON_SNAPS = 3;

  const ear = {
    lesson: null,      // what your snap sounds like
    enabled: true,
    teaching: null,    // sounds heard so far in a lesson, or null
    problem: null,     // 'mic' or 'different'
    LESSON_SNAPS,
    startLesson() {
      ear.teaching = [];
      ear.problem = null;
      update();
    },
    cancelLesson() {
      ear.teaching = null;
      update();
    },
    setEnabled(on) {
      ear.enabled = on;
      ear.problem = null;
      chrome.storage.local.set({ enabled: on });
      update();
    },
  };
  globalThis.DustSnap.ear = ear;

  let session = null;

  function update() {
    const wanted = state.cameras > 0 && ear.problem !== 'mic' &&
      (ear.teaching !== null || (ear.lesson !== null && ear.enabled));
    if (wanted && !session) listen();
    else if (!wanted && session) close(session);
    events.dispatchEvent(new Event('ear'));
  }

  function close(current) {
    if (session === current) session = null;
    current.closed = true;
    current.mic?.getTracks().forEach((track) => track.stop());
  }

  async function listen() {
    const current = (session = { closed: false, mic: null });
    try {
      // Our own copy of the mic. Meet's cleans up sharp noises, which would erase a snap.
      current.mic = await navigator.mediaDevices.getUserMedia({
        audio: { noiseSuppression: false, autoGainControl: false, echoCancellation: true },
      });
      if (current.closed) return close(current);
      const [track] = current.mic.getAudioTracks();
      const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
      let listener = null;
      for (;;) {
        const { value: audio, done } = await reader.read();
        if (done) break;
        const samples = new Float32Array(audio.numberOfFrames);
        audio.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
        listener ??= new SnapListener(audio.sampleRate);
        audio.close();
        for (const sound of listener.push(samples)) hear(sound);
      }
      if (!current.closed) throw new Error('The microphone was disconnected');
    } catch (err) {
      if (current.closed) return;
      console.warn('[Dust Snap] Cannot listen for snaps:', err);
      close(current);
      ear.problem = 'mic';
      ear.teaching = null;
      update();
    }
  }

  function hear(sound) {
    if (ear.teaching) {
      ear.teaching.push(sound);
      if (ear.teaching.length === LESSON_SNAPS) {
        const lesson = learnSnap(ear.teaching);
        ear.problem = lesson ? null : 'different';
        ear.teaching = lesson ? null : [];
        if (lesson) {
          ear.lesson = lesson;
          ear.enabled = true;
          chrome.storage.local.set({ lesson, enabled: true });
        }
      } else {
        ear.problem = null;
      }
      update();
    } else if (ear.lesson && ear.enabled && performance.now() > state.quietUntil && isSnap(sound, ear.lesson)) {
      events.dispatchEvent(new Event('snap'));
    }
  }

  events.addEventListener('change', update);
  chrome.storage.local.get(['lesson', 'enabled']).then((saved) => {
    ear.lesson ??= saved.lesson ?? null;
    ear.enabled = saved.enabled ?? true;
    update();
  });
})();
