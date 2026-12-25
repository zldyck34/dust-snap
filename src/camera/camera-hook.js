// Replaces the camera track that Meet gets. Runs in the page's world.
// effect.js runs in the isolated world, so the tracks are passed through a <video> element,
// which both worlds can access.
(() => {
  const realGetUserMedia = MediaDevices.prototype.getUserMedia;
  const Track = MediaStreamTrack.prototype;
  const realStop = Track.stop;
  const realClone = Track.clone;

  // edited track -> { camera, output, live: edited tracks in use }
  const links = new WeakMap();
  // Prevents garbage collection during a call.
  const active = new Set();

  function release(track) {
    const link = links.get(track);
    if (!link) return;
    link.live.delete(track);
    // Turns off the camera light.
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
    // Synchronous: effect.js replaces srcObject before this returns.
    bridge.dispatchEvent(new CustomEvent('dustsnap:camera', { bubbles: true }));
    const output = bridge.srcObject.getVideoTracks()[0];
    bridge.srcObject = null;
    bridge.remove();
    if (!output || output.id === camera.id) return stream;

    // The clone is a plain MediaStreamTrack instead of a generator.
    const edited = realClone.call(output);
    const link = { camera, output, live: new Set([edited]) };
    links.set(edited, link);
    active.add(link);

    // stop() does not fire 'ended', so dispatch it for an unplugged camera.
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

  // The edited track has no camera details of its own.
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
