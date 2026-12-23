# Sponge

A private study recorder. Press the sponge to start, and it times your session, records a timelapse from your camera, and dims the screen while you work. Tag what each block of time was for, then see your hours in stats.

Everything stays in your browser on your device. There is no account, no server and no analytics.

**Live:** https://shreyasutar-engi.github.io/sponge/

## Features

- One-tap sessions with pause and resume
- Timelapse recording from the front or back camera, sped up to fit 30, 60 or 90 seconds, with an optional timer and tag overlay
- Dim mode: a black screen with a faint drifting clock, and a wake lock so the phone stays on
- Tags you can switch mid-session, plus an editor to split and retag blocks afterward
- Add time by hand for sessions you didn't record
- Stats: daily goal, streaks, stacked hours per day, time per tag, a 26-week heatmap and time of day
- Timelapse gallery with download and share
- JSON backup export and import
- Installable to your home screen and works offline

## Tips

- On iPhone, open the site in Safari, tap Share, then Add to Home Screen.
- Keep Sponge open while recording. Locking the phone or switching apps pauses the camera. Your time keeps counting, but no frames are captured.
- Export a backup now and then. Clearing your browser's site data erases everything.

## Tech

Plain HTML, CSS and JavaScript. Frames are stored in IndexedDB as you record, then encoded to MP4 with WebCodecs and [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) (MIT, vendored in `vendor/`). Browsers without WebCodecs fall back to MediaRecorder.
