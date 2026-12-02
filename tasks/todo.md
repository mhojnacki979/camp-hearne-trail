# MFH-CHT16 — Offline audio: all 20 clips + Range-aware cache + download control

Design agreed 2026-12-02: serve Range from cache (keeps native `<audio controls>` and
`preload="metadata"`), plus an explicit "Download audio" control rather than a silent
10 MB eager precache.

## Audio files
- [x] Re-render stop G with the verified date (Dec 17, 1943) — 2:32, $0.46
- [x] Normalize re-rendered G to -16 LUFS / 64k mono, replace G.mp3
- [x] Copy all 20 normalized clips into `assets/audio/`
- [x] Verified: 20 files, 10 MB, spot-checked -16.6/-16.8 LUFS
- [x] NOTE: J.mp3 replaced — was the old female ElevenLabs test render, now Alfred

## Data
- [x] `audio: "assets/audio/<L>.mp3"` on 20 stops in `stops-data.js` (J already had it)
- [x] O and R left WITHOUT audio — asserted in the patch script; confirmed in-browser
- [x] Cache-buster bumped stops-data.js?v=13 -> v=14

## Service worker (`sw.js`)
- [x] New `AUDIO` cache (`ch-audio-v1`), separate from SHELL (bumped to v5)
- [x] Blanket Range bypass replaced: audio ranges sliced from the cached full file;
      every other Range request still bypasses the SW
- [x] Cache miss + online fetches the FULL file, caches the 200, then slices
- [x] Cache miss + offline returns 504 rather than a broken partial
- [x] `message` handler: on-demand bulk cache + progress back to the page
- [x] Full-file response rebuilt so it always advertises `Accept-Ranges: bytes`
      (without it a player can decide the clip is not seekable)

## UI (`index.html`)
- [x] Brass "Download audio for offline use — 20 stops · about 10 MB" row under safety
- [x] Progress bar + "Saving n of 20…", green done state, partial-failure retry text
- [x] Re-reports status on load (showed "1 of 20 saved · tap to finish" mid-test)
- [x] Hidden when `serviceWorker` is unsupported

## Verification — measured in the browser, not assumed
- [x] Cache holds a **200**, never a 206, after repeated slicing (the CHT14 bug)
- [x] mid-range `bytes=100-199` -> 206, 100 bytes, `bytes 100-199/181677`
- [x] open-ended `bytes=0-` -> 206, full length
- [x] suffix `bytes=-500` -> 206, `bytes 181177-181676/181677`
- [x] unsatisfiable -> 416 with `Content-Range: bytes */181677`
- [x] Download control: 20 files, 10.4 MB cached, 0 failed, all status 200
- [x] Online playback: G duration 152.64 s, played, seeked to 120 s, readyState 4
- [x] **OFFLINE (server killed, confirmed by lsof + curl exit 7):** full file 200,
      mid-file seek 206 `bytes 500000-500999/1221549`, played and seeked to 140 s
- [x] Console: only the 416 and 504 from my own deliberate probes
- [x] Committed as MFH-CHT16 — NOT PUSHED

## Still open (not in this commit)
- O and R have no script (docx says see L)
- Cathy to confirm the Dec 17, 1943 date added to G
- Stops over 2 min: G 2:32, E 2:02
