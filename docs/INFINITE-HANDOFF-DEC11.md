# Infinite Audios — handoff (Dec 11, 2026)

Where this round of work stopped, for the next session (or the brother's Claude).
Everything below is pushed and builds green on GitHub ("Build Infinite Audios (Windows .exe)").
Tested by the owner: all good.

## Done this round
- Instrument renames (17 → "Infinite …" names; IDs unchanged).
- Look: instrument cards, keys window, plugin windows, popups (recover / crash on open / unsaved),
  all right-click menus, mixer frame, instrument top bar, Note tools cards, channel rack frame +
  rows (colour capsules, volume number beside each knob), "All" group picker, top-right window
  switcher, Settings (renamed + reordered tabs: Project & safety, Sound card, Recording, Plugin shelf,
  Controllers, Editing, Themes, Updates; card grid on the simple tabs), plugin shelf as cards.
  All in `ui/src/infinite.css` (blocks dated Dec 10/11) + small markup changes.
- Themes: 12 in Settings (new: Nebula Violet, Ember, Rose Gold, Matrix, Studio Gray); every theme
  except Nebula now recolours the `--inf-*` tokens. Daylight exists but is hidden (light theme vs dark redesign).
- Fixes: piano roll opens on C5; Snap/Tools open upward; Key chip opens the key/scale menu;
  playlist tools strip back (grid column bug); plain wheel zooms the playlist (Ctrl = vertical,
  Shift = sideways, Alt = track height); channel rack Delete button + Del key; delete patterns
  (trash per row, last one allowed); Sound Vault "+" only; Windows key works in full screen;
  mixer cables land on the strip under the pointer (measured strip centres); effect windows stay
  on screen after leaving full screen (+ Alt-drag anywhere); popup button overlap (`.ghost` clash → `.quiet`).
- Engine:
  - Freeze track (`Engine::freeze_channel`, `ChanFunc.frozen`; frozen plugin skipped in `plug.rs`).
    Channel right-click › Freeze / Unfreeze.
  - VST3 plugins activated with maxSamplesPerBlock ≥ 1024 (`FLOOR_MAX_BLOCK` in vst3-host
    `effect.rs`) — fixed ZENOLOGY crashing at 32 and plugins silently bypassing.
  - Plugin instruments render in parallel on the RtPool (`PlugBank::render`, pool arg) — 32 buffer works.
  - ASIO: a buffer below the driver's reported minimum is left to the driver (UA Console 32 works).
  - Plugin clone starts as a fresh instance (copying ZENOLOGY's state crashed its editor).
- Channel right-click opens the full channel card directly (no skull wheel step).
- Buffer dropout note in Sound card only when underruns happen.
- Nebula Windows installer look (separate work, `app/windows/`).

## Already in the app (found while checking "new features")
Take lanes + comping, punch-in while playing, count-in, clip gain bump, Convert to MIDI (melody),
project key + auto-vocal, Tune to Reference, low-latency monitoring of the armed insert.

## Left to do (owner's list)
1. Detached windows like FL: every window (mixer first, then piano roll, channel rack, playlist,
   Sound Vault, editors) can pop out as its own OS window (second monitor). Needs a second Tauri
   window + state sync from engine events. Big; one window type per update.
2. FL feel pass: clicking, dragging, zooming, shortcuts — screen by screen.
3. Make the hidden features obvious (Hum to MIDI button, visible take lanes, etc.).
4. Project link sharing (needs a server).
5. Crash protection (plugins out of process) — only if crashes come back.
6. Owner's rules: don't redesign the Playlist or the Sound Vault look; 32 buffer must work;
   templates (design canvas) before big visual changes.

## Notes for whoever continues
- Claude can't compile here; GitHub Actions is the test. Python text-mode edits turned some files
  from CRLF to LF (harmless; GitHub Desktop warns).
- Design templates live on the claude.ai canvas "Infinite Audios redesign templates".
