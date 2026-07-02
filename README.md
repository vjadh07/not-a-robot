# not a robot

A CAPTCHA from the year 2030. Clicking the checkbox is not enough anymore.

You click "I'm not a robot" and get rejected, because clicks can be faked. The site
then asks for level 4 biometric verification. You frame your face with your hands,
pinch to take the photo, and watch it get shredded into a 3x3 grid like the squares
in a real image captcha. Then you have 60 seconds to drag the pieces of your own
face back together, in the air, with pinch gestures. No mouse.

If you make it, you close your fist to submit and get a Certificate of Humanity as
a PNG. It is valid for 24 hours. Humanity must be re-proven daily.

Everything runs in the browser. No backend, no build step, no install.

## Run it

The camera needs a secure context and the app uses ES modules, so it has to run
from a local server, not from a double clicked file. Localhost counts as secure.

```
python3 -m http.server 8000
```

Then open http://localhost:8000 and click the checkbox.

First load downloads the hand tracking model (about 10 MB) from Google's CDN, so
you need internet the first time.

## The gestures

| Gesture | What it does |
|---|---|
| Pinch with both hands | Frames the photo. Hold it and the countdown starts |
| Pinch with one hand on a square | Grabs it. Move your hand and release to drop |
| Closed fist (hold) | Submits your proof of humanity at the end |

A square locks with a green check when it lands in its correct spot, like ticking
a captcha tile. Dropping a square on another one swaps them.

The pinch is measured relative to your hand size, so it works the same whether
you sit close or far. A small ring follows each hand so you always see where
you are pointing, tiles light up when you can grab them, and the chip in the
corner tells you what the system thinks you are doing. Sounds are synthesized
in the browser and there is a mute toggle in the footer.

## How it works

- [MediaPipe hand landmarker](https://developers.google.com/mediapipe) reads 21
  hand landmarks per hand from the webcam, every frame
- Canvas 2D draws the mirrored video, the grid, the pieces and the hand skeleton
- The photobooth look is a grayscale pass with crunched contrast, grain and faint
  scanlines, done on raw pixel data
- The certificate is drawn on an offscreen canvas and downloaded as a PNG
- Plain ES modules, no frameworks

## Credit

The hand tracked photo puzzle idea comes from
[this reel](https://www.instagram.com/p/DZ1YQ4HtCHy/) by
[@mishu.ksv](https://www.instagram.com/mishu.ksv/)
([mishu006/Puzzle](https://github.com/mishu006/Puzzle)). Their version is a
photobooth that saves a photo strip. The captcha-from-2030 framing, the timer,
the verdicts and the certificate are the twist I added on top.

## Troubleshooting

**Black screen or no camera.** Close other apps that might be holding the camera
(Zoom, Teams, a browser tab). Then reload.

**The model never loads.** Check that cdn.jsdelivr.net and storage.googleapis.com
are reachable from your network.

**Pinch is flaky.** More light helps a lot. Keep your hand inside the frame and
bring your thumb and index finger fully together.

Works best in Chrome or Edge on a laptop. Firefox works. Safari is moody about
cameras, as usual.
