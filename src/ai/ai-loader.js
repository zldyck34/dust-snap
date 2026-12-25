// Loads MediaPipe models from the vendor folder, one at a time.
(() => {
  // MediaPipe deletes ModuleFactory after the first model.
  const starter = globalThis.ModuleFactory;
  const file = (name) => chrome.runtime.getURL('vendor/' + name);
  let queue = Promise.resolve();

  function loadTask(kind, model, options) {
    const job = queue.then(async () => {
      const response = await fetch(file(model));
      const modelAssetBuffer = new Uint8Array(await response.arrayBuffer());
      globalThis.ModuleFactory = starter;
      return Vision[kind].createFromOptions(
        // Loaded by manifest.json already, hence no path.
        { wasmLoaderPath: '', wasmBinaryPath: file('vision_wasm_internal.wasm') },
        { ...options, baseOptions: { modelAssetBuffer, delegate: 'GPU' } },
      );
    });
    queue = job.catch(() => {});
    return job;
  }

  globalThis.DustSnapAI = { loadTask };
})();
