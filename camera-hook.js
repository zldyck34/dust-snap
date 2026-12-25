// Runs inside Meet's own page. When Meet asks for the camera, we get the real
// camera, hand it to effect.js, and give Meet the edited video instead.
//
// effect.js lives in a separate "world" (same page, separate variables), so the
// two scripts pass the video through a temporary <video> element they can both see.
(() => {
  const realGetUserMedia = MediaDevices.prototype.getUserMedia;
  const Track = MediaStreamTrack.prototype;
  const realStop = Track.stop;
  const realClone = Track.clone;

  // edited track -> { camera: the real track, live: edited tracks still in use }
  const links = new WeakMap();
  // Links with a live camera. Keeps them from being garbage-collected mid-call.
  const active = new Set();

  function release(track) {
    const link = links.get(track);
    if (!link) return;
    link.live.delete(track);
    // Last user gone: turn the real camera off, so its light goes off too.
    if (link.live.size === 0) {
      realStop.call(link.camera);
      realStop.call(link.output);
      active.delete(link);
    }
  }

  function swapInEffect(stream) {
    const camera = stream.getVideoTracks()[0];
    if (!camera) return stream;

    const bridge = document.createElement('video');
    bridge.style.display = 'none';
    bridge.srcObject = new MediaStream([camera]);
    document.documentElement.append(bridge);
    // effect.js handles this event immediately and replaces bridge.srcObject.
    bridge.dispatchEvent(new CustomEvent('dustsnap:camera', { bubbles: true }));
    const output = bridge.srcObject.getVideoTracks()[0];
    bridge.srcObject = null;
    bridge.remove();
    if (!output || output.id === camera.id) return stream;

    // A clone is an ordinary camera track, which is the type Meet expects.
    const edited = realClone.call(output);
    const link = { camera, output, live: new Set([edited]) };
    links.set(edited, link);
    active.add(link);

    // Camera unplugged or taken away: tell Meet, as a real camera would.
    camera.addEventListener('ended', () => {
      for (const track of [...link.live]) {
        const alreadyEnded = track.readyState === 'ended';
        realStop.call(track);
        if (!alreadyEnded) track.dispatchEvent(new Event('ended'));
      }
      realStop.call(link.output);
      link.live.clear();
      active.delete(link);
    });

    return new MediaStream([...stream.getAudioTracks(), edited]);
  }

  MediaDevices.prototype.getUserMedia = async function getUserMedia(constraints) {
    const stream = await realGetUserMedia.call(this, constraints);
    try {
      return swapInEffect(stream);
    } catch (err) {
      console.warn('[Dust Snap] Using the normal camera:', err);
      return stream;
    }
  };

  Track.stop = function stop() {
    realStop.call(this);
    release(this);
  };

  Track.clone = function clone() {
    const copy = realClone.call(this);
    const link = links.get(this);
    if (link && copy.readyState === 'live') {
      links.set(copy, link);
      link.live.add(copy);
    }
    return copy;
  };

  MediaStream.prototype.clone = function clone() {
    return new MediaStream(this.getTracks().map((track) => track.clone()));
  };

  // Meet asks a track about its camera (name, size). Answer from the real one.
  for (const name of ['getSettings', 'getCapabilities', 'getConstraints', 'applyConstraints']) {
    const real = Track[name];
    if (!real) continue;
    Track[name] = function (...args) {
      return real.apply(links.get(this)?.camera ?? this, args);
    };
  }
  const label = Object.getOwnPropertyDescriptor(Track, 'label');
  Object.defineProperty(Track, 'label', {
    ...label,
    get() {
      return label.get.call(links.get(this)?.camera ?? this);
    },
  });
})();
