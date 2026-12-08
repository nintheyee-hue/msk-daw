# Infinite Audios redesign: working notes

Mockups (approved): https://claude.ai/artifact/9D3CDpFRBo5893STGuzmg3 ("Infinite Audios redesign temps").
Goal: every screen 1:1 with its board. Values (colours, sizes, fonts) are copied from the boards.

## Picks
- Playlist: 9A (classic, warm charcoal). Channel rack: A (classic rows). Piano: B (floating card).
- Instrument player: A (library + player), with renamed labels (names still to be given by the user).
- Approved as drawn: main window (1), add-channel menu (3), menus/mixer EQ/detach (5), effect picker + library (6), synth + sampler (8).

## How the code is organised
- `ui/src/infinite.css` holds the redesign (loaded after `styles.css` in `main.tsx`). Selectors start with
  `:root:root:root:root` so they outrank the older MSK skin. Palette tokens: `--inf-*`.
- Fonts: Inter + JetBrains Mono in `ui/public/fonts` (OFL licenses beside them).
- Device icons: `ui/src/ui/skullArt.ts` now draws a colour bar instead of a skull (one place for all).
- Playlist grid/ruler: `views/playlistDraw.ts` (CALM palette = 9A), `ui/timeRuler.ts` (RULER colours).
- Playlist track header: `LaneHeader` in `views/Playlist.tsx` (`inf-lane-*` classes).
- Channel rack steps: `views/patternDraw.ts` (stepOff / stepOn, STEP_R 4); sizes in `state/pattern.ts` (RACK_ROW 30, RACK_LEFT 244).
- Add-channel menu tiles: `AddTiles` in `views/popupCards.tsx` (`inf-tile*`); category line icons in `ui/menuIcons.ts`.

## Done
- Batch 1: aura removed, splash 1.2 s, 90% zoom (one-time move), status pill, no skulls, "+" add button,
  add-menu tile overlap fixed (class clash with the mixer's `.addtile`), library pick cancels on click-off,
  rack EQ and mixer EQ open separately (`rackEqOpen` pref), piano roll reopens >= 75% x 70%, rows 20px.
- Batch 2 part 1: playlist 9A, channel rack A, add-channel menu (board 3) + category icons.
- Redesign batch (update 34):
  - top bar (board 1): one capsule row; the playlist edit tools moved to the playlist strip (`inf-pltools-r`);
  - on-screen piano B (`PianoPop.tsx`): two octaves, held-chord name, octave arrows, typing toggle, drag to detach;
  - piano roll right-click (`RollToolTiles` + `setPaneMenuExtra('roll')`, `inf-rollmenu`);
  - mixer "..." = view panel (`MixViewPanel`, `inf-mixmenu`);
  - effect picker brand = Infinite mark;
  - library filters (board 6): One-shots / Loops with counts, separate Key and BPM chips, Favorites
    (store: `fitKey`, `fitBpm`, `favOnly`; the old `fits` is migrated to both);
  - playlist background panel (`views/PlBgPanel.tsx`, View menu → "Playlist background…"): the picture is its own
    layer `.inf-plbgpic` under the see-through lanes; fade / blur / fill-fit / keep while recording live in `state/plBg.ts`;
  - instrument player 7A (`KeysPanel.tsx` face): side list, 52-bar range strip (white keys A0..C8), 46 px knobs (`Knob size="xl"`);
    the card library is still there (side-list title / instrument name opens it);
  - `ValueCell` in `ui/Knob.tsx`: board 7B/8 cell (name, value, bar) with the knob gestures;
  - synth board 8 (`SynthPanel.tsx`): the OSC tab is now MAIN, three columns (sources / filter + amp / macros, LFO 1,
    unison, voice + output); MOD and FX tabs unchanged; glows removed from the plots;
  - sampler board 8 (`SampleEditor.tsx` `ChannelSample` → `top`): name line, One-shot / Loop / Slice, 130 px waveform,
    8 cells (pitch, fine, attack, decay, sustain, release, fade in, fade out; envelope cells turn the envelope on).

- Update 34b: the fit-view button (corner icon, playlist + piano roll) now has a magnifier icon and is a toggle:
  click = whole song / pattern, click again = back to the view before (it was read as a window button that "did nothing").
  "Hold left = drag" dropped by the user.

## To do (order agreed with the user)
1. Check the user's screenshots of update 34 against the boards; fix differences.
   Instrument renames (user to send the names).
2. Mixer EQ live spectrum (needs a per-insert analysis tap in `crates/engine/src/analysis.rs` + telemetry).
   New drum sounds (808, snare, hats), MSK Comp as a built-in effect, ASIO question.

## Checking without node_modules
The workspace has no npm access. Type-check by diffing `tsc --noEmit` errors (types: []) against the
user's previous version; only new errors matter. The user builds on GitHub Actions (`main.yml`, push to main).
