# Dust Snap for Google Meet

**Snap your fingers on a Google Meet call and crumble into dust. Snap again and fly back together.**

![Ember: glowing cracks spread from the hand while the body turns to dust](docs/images/ember.jpg)

A browser extension for Brave, Chrome and other Chromium browsers. Everyone on the call sees and hears the effect. It all runs on your own computer.

## Pick a style

| | | |
|---|---|---|
| ![Ember](docs/images/ember.jpg) | **Ember**<br>Cracks, dust and sparks | 🫰 Finger snap |
| ![Blue energy](docs/images/blue-energy.jpg) | **Blue energy**<br>You stream upwards in blue sparks | 🤟 |
| ![Black smoke](docs/images/black-smoke.jpg) | **Black smoke**<br>Smoke swallows you from below | Upside-down L: index finger down, thumb out |
| ![Golden sand](docs/images/golden-sand.jpg) | **Golden sand**<br>You turn to sand and pour down | 👎 |
| ![Digital glitch](docs/images/digital-glitch.jpg) | **Digital glitch**<br>You break up like a bad video call | ✌️ |

Each hand sign plays its own style. A finger snap or `Alt+V` plays the one you picked in the panel. The pictures show a drawn test person.

## Install

1. Click **Code > Download ZIP** at the top of this page and unzip it.
2. Open `brave://extensions` or `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder, the one with `manifest.json` in it.
4. Refresh Google Meet if it is already open.

Keep the folder where it is, because the browser runs the extension from there.

## Use

1. Join a Meet with your camera on. A small Dust Snap panel appears at the bottom left. Only you see it, unless you share that tab.
2. Press `Alt+B` and step out of view. After 5 seconds it saves a picture of your empty room.
3. Click **Teach my snap** and snap three times. You do this only once.
4. Snap, or hold up a hand sign for half a second.

To come back, do the same again.

## If something goes wrong

| Problem | Try this |
|---|---|
| The background looks wrong | The camera moved. Press `Alt+B` again. |
| It clashes with another effect | Turn off Meet's own background effects. |
| Your snap is missed | Click **Teach my snap again** from where you normally sit. |
| 👎 is missed | Turn your wrist so your curled fingers do not face the camera. |
| It goes off by accident | Turn off hand signs or finger snap in the panel. |
| Nobody hears the sound | You may be muted. The sound is sent only while you are not. |

Your microphone stays on while you are hidden, and everybody in the picture turns to dust, not only you.

## Privacy

Your video, your voice and the picture of your room stay in the browser tab. The extension sends them nowhere. Meet gets the edited video, as it normally gets your camera. Google's MediaPipe library normally reports usage statistics to Google, and that is switched off here.

## For developers

```
manifest.json   what the browser loads, and in which order
src/            the code of the extension
  camera/       gives Meet the edited video in place of the camera
  ai/           finds you in the picture
  triggers/     recognises finger snaps and hand signs
  effect/       draws the styles
  sound/        makes the sounds and adds them to the call
  panel/        the small control panel
tests/          automatic tests
docs/           how it works, and the pictures above
vendor/         Google's MediaPipe files
```

[How it works](docs/how-it-works.md) explains the journey of a camera frame and what each file does.

There is nothing to build. Change a file, click reload on the extensions page and refresh Meet. Run the tests with [Node.js](https://nodejs.org) 22 or newer:

```
npm test
```

## License

[MIT](LICENSE). The files in `vendor` are by Google, under the [Apache License 2.0](vendor/README.md). This project is not made or endorsed by Google.
