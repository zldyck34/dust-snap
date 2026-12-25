// Starts Google's MediaPipe models, one after another. Everything comes from the vendor
// folder inside this extension. Nothing is fetched from the internet.
(() => {
  // MediaPipe throws its engine starter away after the first model, so keep hold of it.
  const starter = globalThis.ModuleFactory;
  const file = (name) => chrome.runtime.getURL('vendor/' + name);
  let queue = Promise.resolve();

  function loadTask(kind, model, options) {
    const job = queue.then(async () => {
      const response = await fetch(file(model));
      const modelAssetBuffer = new Uint8Array(await response.arrayBuffer());
      globalThis.ModuleFactory = starter;
      return Vision[kind].createFromOptions(
        // The starter script is already in place (see manifest.json), so no path for it.
        { wasmLoaderPath: '', wasmBinaryPath: file('vision_wasm_internal.wasm') },
        { ...options, baseOptions: { modelAssetBuffer, delegate: 'GPU' } },
      );
    });
    queue = job.catch(() => {});
    return job;
  }

  globalThis.DustSnapAI = { loadTask };
})();
