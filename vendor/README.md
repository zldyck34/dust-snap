# Third-party files

Everything in this folder is by Google and licensed under the Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

| File | From |
|---|---|
| `vision_bundle.js`, `vision_wasm_internal.js`, `vision_wasm_internal.wasm` | [`@mediapipe/tasks-vision`](https://www.npmjs.com/package/@mediapipe/tasks-vision) 1.5.0 |
| `selfie_multiclass_256x256.tflite` | [Image Segmenter models](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter) |
| `gesture_recognizer.task` | [Gesture Recognizer models](https://ai.google.dev/edge/mediapipe/solutions/vision/gesture_recognizer) |

## Changes

`vision_bundle.js` was changed: the code that sends usage logs to Google is switched off, and the reference to its source map was removed. The other files are unchanged.
