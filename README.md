# ft

Send files across an air gap with a screen and a camera.

The sending machine shows the files as a stream of QR codes. The receiving
device films the screen and rebuilds them. Nothing else connects the two: no
network, cable, Bluetooth or USB stick.

## Get it

| For | Use |
| --- | --- |
| Receiving in any browser | <https://theaob.github.io/ft/> (works offline after the first visit) |
| Receiving on Android | `ft-receiver.apk` from the [latest release](https://github.com/theaob/ft/releases/latest) |
| Sending from the offline machine | `ft-publisher.html` from the [latest release](https://github.com/theaob/ft/releases/latest) |

`ft-publisher.html` is a single file of about 40 KB. Carry it to the offline
machine once and open it in a browser; there is nothing to install. The hosted
page can send too, and can itself be downloaded as one file, which lets an
offline machine with a webcam receive.

## Use it

1. On the sender, choose the files. The codes start playing.
2. On the receiver, start the camera and fill the picture with the code.
3. When the receiver says it has the file, save it and stop the sender.

You can start filming at any moment, look away and come back. Missed codes do not
need to be shown again; any later ones make up for them.

The sender has four presets, and controls for anything in between:

| Preset | Speed | 1 MB takes | Needs |
| --- | --- | --- | --- |
| Steady (default) | about 8 kB/s | 2 min | any reasonable view |
| Fast | about 75 kB/s | 14 s | full screen, camera close and straight |
| Color | about 150 kB/s | 7 s | the same, and no night light or other screen tint |
| Color max | about 225 kB/s | 5 s | the same, and a very sharp picture |

These are the speeds if no code is missed and the receiver is quick enough to
read every one. All but Steady have been tested with a simulated 1080p camera,
not yet with real phones, so start with Steady and step up. The color presets
need version 1.1 or later on the receiver. The hard limit is 256 MB after
compression.

## What it protects

- The pages carry a content security policy that blocks their scripts from making
  network requests. The Android app does not have the internet permission.
- Every file is checked against its SHA-256 before it can be saved. Both screens
  show that hash and a short transfer id to compare.
- **Transfers are not encrypted.** Anyone who can film the screen can rebuild
  the files. Encrypt sensitive files before sending them.
- The hash shows that a file arrived intact, not who sent it.

## How it works

The files are packed together, compressed, and cut into blocks. First every
block is shown once. After that, each code is a random GF(256) combination of the
blocks in a group of up to 256, so any codes from a group, as many as it has
blocks, are enough to solve for it.

Color codes are three QR codes drawn on top of each other in red, green and blue
light. The receiver measures from each picture how the camera has mixed the
colors, undoes that, and reads the three separately.

The formats are described at the top of
[`envelope.js`](src/envelope.js), [`fountain.js`](src/fountain.js),
[`packet.js`](src/packet.js) and [`color.js`](src/color.js).

## Develop

Needs Node 22 or later.

```bash
npm ci
npm test        # the protocol, under packet loss
npm run build   # writes dist/
npm run e2e     # browser to browser through a simulated camera; needs Playwright
```

`android/build.sh` builds the APK with the Android SDK's command-line tools, and
`android/test.mjs` drives a debug build on an emulator.

### Publish

- **Site:** in the repository's settings, under Pages, set the source to GitHub
  Actions. Every push to `main` then deploys.
- **Release:** set the version in `package.json`, then push a matching tag such as
  `v1.0.1`, or publish a release with that tag on GitHub. The files are attached
  once the tests pass.
- **APK signing:** Android only installs an update signed with the same key as
  the installed app. Without a key of your own, each release is signed with a
  throwaway one and the old app must be uninstalled first. To fix that, create a
  key and save it as the repository secrets `ANDROID_KEYSTORE` (the file in
  base64) and `ANDROID_KEYSTORE_PASSWORD`:

  ```bash
  keytool -genkeypair -keystore ft.p12 -storetype PKCS12 -alias ft -keyalg RSA -keysize 3072 -validity 10000 -dname CN=ft
  ```
