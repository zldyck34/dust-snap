// Plays the effect's sound locally and mixes it into the call. Runs in the page's world.
//
// The outgoing audio track is only replaced while an effect plays. Doing it at the sender,
// after Meet's noise removal, keeps the sound from being filtered out.
(() => {
  const { makeSound, SECONDS } = globalThis.DustSnapSounds;
  delete globalThis.DustSnapSounds;
  const IN_CALL = 0.5;                   // gain
  const HERE = 0.35;

  const calls = new Set();
  const loans = new Map();               // sender -> replaced track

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
  // Meet may change the track during an effect, for example on mute. Meet wins.
  Sender.replaceTrack = function replaceTrack(track) {
    loans.get(this)?.end();
    return realReplace.call(this, track);
  };
  // Hide the replacement from Meet.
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
      const samples = back ? bufferFor(style, false).getChannelData(0).slice().reverse()
        : makeSound(style, ctx.sampleRate);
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
    // Spread out, each takes up to 100 ms.
    styles.forEach((style, i) => setTimeout(() => bufferFor(style, false), 400 + i * 400));
  }

  // Null when muted or not in a call.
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
      // Does not restore the track, the caller does.
      end() {
        if (loans.get(sender) !== loan) return false;
        loans.delete(sender);
        clearInterval(watch);
        setTimeout(() => { voice.disconnect(); volume.disconnect(); mixed.stop(); }, 100);
        return true;
      },
    };
    const giveBack = () => { if (loan.end()) realReplace.call(sender, track).catch(() => {}); };
    // Muting may only disable the track, which fires no event.
    const watch = setInterval(() => { if (!track.enabled || track.readyState !== 'live') giveBack(); }, 50);
    loans.set(sender, loan);
    realReplace.call(sender, mixed).catch(giveBack);
    return giveBack;
  }

  async function play({ style, back }) {
    prepare([]);
    if (ctx.state !== 'running') {
      await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 200))]);
      // A suspended context would mute the voice, so skip the sound.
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
