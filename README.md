# Dust Snap for Google Meet

Snap your fingers on a Google Meet call and crumble into dust. Snap again and fly back together.

A browser extension for Brave, Chrome and other Chromium browsers. It edits your camera picture before Meet gets it, so everyone on the call sees the effect. Each style also has its own sound, which everyone hears. Everything runs on your own computer.

## Styles

| Style | Hand sign | What happens |
|---|---|---|
| Ember | 🫰 finger snap | Glowing cracks spread from your hand, and you break into flakes, dust and sparks |
| Blue energy | 🤟 | Electric cracks, then you stream upwards in blue sparks |
| Black smoke | upside-down L (index finger down, thumb out) | Smoke swallows you from the bottom up |
| Golden sand | 👎 | You turn to sand and pour down |
| Digital glitch | ✌️ | You break up like a failing video call |

Coming back plays the style in reverse. A finger snap or `Alt+V` plays whichever style is picked in the panel, and each hand sign plays its own.

## Install

1. Click **Code > Download ZIP** above and unzip it, or clone this repository.
2. Open `brave://extensions` or `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder.
4. Refresh Google Meet if it is already open.

The browser runs the extension from that folder, so keep the folder where it is.

## Use

1. Join a Meet with your camera on. The Dust Snap panel appears at the bottom left. Only you can see it, unless you share that tab.
2. Press `Alt+B` and step out of view. After 5 seconds it saves a picture of your empty room.
3. Click **Teach my snap** and snap three times. This is needed only once.
4. Snap, hold up a hand sign for half a second, or press `Alt+V`.

### Tips

- Keep the camera still. If it moves a lot, press `Alt+B` again.
- Turn off Meet's own background effects.
- Your microphone stays on while you are hidden.
- The sound is sent only while you are unmuted. Turn it off with **Sound on** in the panel.
- Everybody in the picture turns to dust, not only you.
- 👎 is found less reliably when your curled fingers face the camera.

## Privacy

- Video, sound and the picture of your room stay in the browser tab. The extension sends them nowhere except, as usual, your edited video to Meet.
- The snap listener keeps a fraction of a second of sound in memory. Only a short description of how your snap sounds is saved.
- Google's MediaPipe library normally sends usage statistics to Google. That is switched off in the copy included here.

## How it works

- `camera-hook.js` hands Meet the edited video in place of the camera.
- `person-finder.js` finds you in the picture, and tells hair, skin and clothes apart.
- `room-match.js` keeps the saved room matched to the live light and camera position.
- `snap-origin.js` finds your snapping hand and plans how the dust spreads through your body.
- `snap-detector.js` and `snap-ear.js` recognise the sound of your snap.
- `hand-signs.js` reads hand signs.
- `sound-effects.js` makes the sounds from scratch, without recordings. `sound-mixer.js` adds them to your voice, only while an effect plays.
- `styles.js`, `shaders.js` and `effect.js` draw the effect on the graphics card with WebGL2.

Run the tests with Node.js:

```
node --test tests/*.test.mjs
```

## Credits

Person and hand recognition use [MediaPipe](https://github.com/google-ai-edge/mediapipe) by Google, under the Apache License 2.0. See [vendor/README.md](vendor/README.md).

This project is not made or endorsed by Google.

## License

[MIT](LICENSE), except for the files in `vendor`, which are by Google and stay under the [Apache License 2.0](vendor/LICENSE).
