# Sydney Camera Alert

A phone web app that shows Sydney's red light speed and fixed speed cameras on an offline street map. When you come within 400 m of one, it turns the screen red, beeps, speaks a warning and vibrates. It works offline once installed.

![Screens](screenshots.png)

## Using it

1. Open the app's https address in Chrome on your Android phone.
2. Tap the menu (⋮) and choose **Add to Home screen** or **Install app**. Chrome downloads about 32 MB, including the map, so it works with no signal afterwards.
3. Open it from the home screen and tap **Start driving mode**. Allow location access when asked.
4. Mount the phone and leave the app open on screen. It keeps the screen awake.

**Settings** let you change the warning distance (200 to 700 m), choose camera types (mobile camera sites are off by default because their positions are approximate), and turn the voice and vibration on or off. **Test alert** shows what a warning looks and sounds like.

## Limits

- **It only works while the app is on screen.** Android stops web apps from using location when the screen is off or another app is in front.
- **It can't appear on Android Auto.** Android Auto only runs approved native apps. The beep and voice play through the phone's audio, which usually comes out of the car speakers when the phone is connected.
- **The camera data is from 2021 and 2022** (Transport for NSW open data, CC BY 4.0). Newer cameras are missing. Point-to-point cameras are not included.
- It warns based on distance only, so a camera on a nearby parallel road can also trigger a warning. Each warning clears once you have passed the camera.

This app is a reminder only. Always drive to the speed limit.

## Files

`index.html` and `app.js` hold the app, `sw.js` handles offline caching, `data/cameras.json` holds the camera list, and `map/sydney.pmtiles.part0` and `.part1` hold the OpenStreetMap street map, split in two to stay under Cloudflare's 25 MB file limit. `lib/` holds MapLibre GL JS, PMTiles and the Protomaps basemap styles. `glyphs/` holds the Noto Sans map label font.
