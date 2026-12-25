# How it works

## The journey of a camera frame

1. **Meet asks for the camera.** `camera-hook.js` gets the real camera, and gives Meet an edited video instead.
2. **Most of the time nothing happens.** Frames pass through unchanged. Meanwhile the extension listens for a snap and looks for hand signs.
3. **You snap.** `person-finder.js` marks which part of the picture is you, and what is hair, skin or clothes.
4. **The room is matched.** `room-match.js` adjusts the saved picture of your empty room to the current light and camera position.
5. **The spread is planned.** `snap-origin.js` finds your hand and works out when each part of you breaks off: fingers, arm, then the rest.
6. **The effect is drawn.** `effect.js` runs the programs in `shaders.js` on the graphics card. The live room stays, you break apart, and the saved room fills the gap.
7. **You are gone.** Meet gets only the picture of the empty room. If anything fails now, that picture is still what it gets, never your camera.

Coming back runs the same clock backwards.

## The files

### `src/camera`
| File | What it does |
|---|---|
| `camera-hook.js` | Swaps the camera for the edited video, and turns the camera off when Meet does |

### `src/ai`
| File | What it does |
|---|---|
| `ai-loader.js` | Starts Google's models from the `vendor` folder |
| `person-finder.js` | Finds you, and tells hair, skin and clothes apart |

### `src/triggers`
| File | What it does |
|---|---|
| `snap-detector.js` | Tells a finger snap from typing, claps and talking |
| `snap-ear.js` | Listens to the microphone, and learns your snap |
| `hand-signs.js` | Reads hand signs from the position of the fingers |

### `src/effect`
| File | What it does |
|---|---|
| `styles.js` | The look of each style, as a list of settings. **Start here to change a colour or add a style** |
| `effect.js` | Runs the effect: takes frames in, sends edited frames out |
| `shaders.js` | The drawing programs for the graphics card |
| `snap-origin.js` | Finds the snapping hand, and plans how the dust spreads |
| `room-match.js` | Keeps the saved room looking like the live one |

### `src/sound`
| File | What it does |
|---|---|
| `sound-effects.js` | Makes the sounds from scratch, without recordings |
| `sound-mixer.js` | Adds a sound to your voice, only while an effect plays |

### `src/panel`
| File | What it does |
|---|---|
| `panel.js` | The control panel on the Meet page |

## Good to know before changing something

- **Two separate worlds.** `camera` and `sound` run inside Meet's own page. Everything else runs beside it, where Meet cannot see it. The two sides talk through events named `dustsnap:camera` and `dustsnap:sound`.
- **The order in `manifest.json` matters.** Each file uses things from the files above it.
- **How snaps are recognised.** Each sharp sound is described by its loudness at 16 pitches, and compared with the average of the three snaps you taught it.
- **Why the AI sees zoomed views.** The hand finder misses small hands in a whole camera picture, so it is shown parts of the picture, also turned sideways.
- **How the glitch is made.** Compressed video sends a full picture now and then, and in between only which blocks moved. The glitch applies those moves to the wrong picture, which is what happens when data goes missing.
