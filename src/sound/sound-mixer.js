// Plays the sound of an effect to you and to everyone on the call. Runs inside Meet's page.
//
// Your microphone is left alone almost all the time. Only while an effect plays, Meet's
// audio is swapped for "your voice + the sound", and right after that swapped back. This
// happens at the last step before sending, so Meet's noise removal does not erase the sound.
(() => {
  const { makeSound, SECONDS } = globalThis.DustSnapSounds;
  delete globalThis.DustSnapSounds;      // leave nothing behind in Meet's page
  const IN_CALL = 0.5;                   // volume for the others
  const HERE = 0.35;                     // volume for you

  const calls = new Set();               // open connections of this page
  const loans = new Map();               // sender -> what we borrowed from it

  for (const name of ['addTrack', 'addTransceiver', 'setLocalDescription', 'setRemoteDescription']) {
    const real = RTCPeerConnection.prototype[name];
    RTCPeerConnection.prototype[name] = function (...args) {
      calls.add(this);
      return real.apply(this, args);
    };
  }

  const Sender = RTCRtpSender.prototype;
  const realReplace = Sender.replaceTrack;
  const realTrack = Object.getOwnPropertyDescriptor(Sender, 'track');
  // If Meet changes its audio during an effect, for example when you mute, Meet wins.
  Sender.replaceTrack = function replaceTrack(track) {
    loans.get(this)?.end();
    return realReplace.call(this, track);
  };
  // Meanwhile Meet keeps seeing its own audio track here, not ours.
  Object.defineProperty(Sender, 'track', {
    ...realTrack,
    get() {
      return loans.get(this)?.track ?? realTrack.get.call(this);
    },
  });

  let ctx = null;
  let playing = 0;
  const buffers = new Map();

  function bufferFor(style, back) {
    const key = style + (back ? '<' : '>');
    if (!buffers.has(key)) {
      // Coming back is the same sound the other way round, so it is made only once.
      const samples = back ? bufferFor(style, false).getChannelData(0).slice().reverse()
        : makeSound(style, ctx.sampleRate, false);
      const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buffer.copyToChannel(samples, 0);
      buffers.set(key, buffer);
    }
    return buffers.get(key);
  }

  function prepare(styles) {
    if (ctx) return;
    ctx = new AudioContext({ latencyHint: 'interactive' });
    ctx.suspend();
    // One at a time with pauses, so Meet does not stutter.
    styles.forEach((style, i) => setTimeout(() => bufferFor(style, false), 400 + i * 400));
  }

  // The audio Meet is sending right now, or null if you are muted or not in a call.
  function findVoice() {
    for (const call of calls) {
      if (call.connectionState === 'closed') { calls.delete(call); continue; }
      for (const sender of call.getSenders()) {
        const { track } = sender;
        if (track?.kind === 'audio' && track.enabled && !track.muted && track.readyState === 'live' && !loans.has(sender)) {
          return { sender, track };
        }
      }
    }
    return null;
  }

  function lend({ sender, track }, sound) {
    const voice = ctx.createMediaStreamSource(new MediaStream([track]));
    const volume = new GainNode(ctx, { gain: IN_CALL });
    const mix = new MediaStreamAudioDestinationNode(ctx, { channelCount: 1, channelCountMode: 'explicit' });
    voice.connect(mix);
    sound.connect(volume).connect(mix);
    const [mixed] = mix.stream.getAudioTracks();

    const loan = {
      track,
      // Stops our part. Whoever calls this puts the right track back.
      end() {
        if (loans.get(sender) !== loan) return false;
        loans.delete(sender);
        clearInterval(watch);
        setTimeout(() => { voice.disconnect(); volume.disconnect(); mixed.stop(); }, 100);
        return true;
      },
    };
    const giveBack = () => { if (loan.end()) realReplace.call(sender, track).catch(() => {}); };
    // Muting can also just switch the track off. Then the sound must stop as well.
    const watch = setInterval(() => { if (!track.enabled || track.readyState !== 'live') giveBack(); }, 50);
    loans.set(sender, loan);
    realReplace.call(sender, mixed).catch(giveBack);
    return giveBack;
  }

  async function play({ style, back }) {
    prepare([]);
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 200))]);
      // Without a running mixer your voice would go silent. Better no sound effect.
      if (ctx.state !== 'running') return;
    }
    const sound = new AudioBufferSourceNode(ctx, { buffer: bufferFor(style, back) });
    sound.connect(new GainNode(ctx, { gain: HERE })).connect(ctx.destination);
    const voice = findVoice();
    const giveBack = voice && lend(voice, sound);
    sound.start();
    playing++;
    setTimeout(() => {
      giveBack?.();
      if (--playing === 0) setTimeout(() => { if (playing === 0) ctx.suspend(); }, 200);
    }, SECONDS * 1000 + 100);
  }

  document.addEventListener('dustsnap:sound', (event) => {
    try {
      const message = JSON.parse(event.detail);
      if (message.prepare) prepare(message.prepare);
      else play(message);
    } catch (err) {
      console.warn('[Dust Snap] No sound:', err);
    }
  });
})();
