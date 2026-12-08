# Infinite Audios: project handoff

Give this file to Claude (or to whoever works on the DAW next) at the start of a new chat. It covers what
the app is, how updates get built, the rules we work by, everything changed so far, and what is still to do.

---

## 1. What this is

- **Infinite Audios** ("by MSK") is a DAW (music-making app) that is meant to look and work like **FL Studio**.
- Repo: **nintheyee-hue/msk-daw** on GitHub. It started as a fork of the open-source DAW *Synkopa*, and
  everything user-facing has been renamed to Infinite Audios.
- License: **AGPL-3.0** (inherited from Synkopa). If you sell it, you must offer the source code, and anyone
  can legally remove a paywall from their own copy.

### Tech stack

| Part | Where | Notes |
|---|---|---|
| Audio engine | `crates/engine` (Rust) | synth, hybrid, effects, mixing |
| Audio devices | `crates/audio-io` | cpal 0.18 + ASIO (`--features asio`) |
| Plugin hosting | `crates/vst2`, `vst3`, `lv2`, `plugin-windows` | `plugin-windows/src/header.rs` draws the bar on top of a VST's own window |
| App shell | `app/` (Tauri 2) | `tauri.conf.json`: productName "Infinite Audios", identifier `studio.msk.app` |
| Interface | `ui/src` (SolidJS + TypeScript) | views in `ui/src/views`, state in `ui/src/state`, all CSS in `ui/src/styles.css` |
| Translations | `ui/src/i18n/part-a..d.ts` | every key needs **both** an English (`en`) and a Polish (`pl`) entry, or the build fails |

### How a build happens

1. Code is changed (Claude delivers a zip whose top folder is `msk-daw/`).
2. Extract the zip into `Documents` and replace the files.
3. Commit and push with **GitHub Desktop**.
4. GitHub Actions (`.github/workflows/main.yml`, "Build Infinite Audios") runs tauri-action with
   `--features asio` and produces the Windows NSIS installer as the artifact **Infinite-Audios-windows-installer**.

`tsconfig` has `noUnusedLocals`: an unused import or variable fails the build.

---

## 2. Rules (please keep them)

- **Zips only.** Claude never edits files on the owner's computer. Each update is a zip named
  `infinite-update-N.zip` (latest: **30**) with the root folder `msk-daw/`.
- **Previews ("temps") before zips.** Show a picture of what the change will look like first. If a preview is
  a drawing and not the real window, say so clearly.
- **Supabase:** only the Project URL and the *publishable* key may go in the app. Never put the secret key
  (`sb_secret_…`), the service_role key or the database password in the app or in chat.
- **Stripe:** only the payment link (`https://buy.stripe.com/…`) may be shared. Never `sk_…` or `whsec_…`.
- Owner's taste: FL Studio-like, plain and readable, fewer colours and animations, nothing cramped.

---

## 3. Everything done so far (by area)

### Branding
- Name everywhere: **Infinite Audios** (window title, installer, splash, menus, Rust messages, MIDI port names).
- Logo: infinity ribbon with level bars (`ui/public/infinite-logo.png`, `infinite-mark.png`, `app/icons/*`, `icon.ico`).
- Project file type: `.msk` ("Infinite Audios Project", icon `wave-project.ico`). Internal `.synkopa`
  drafts/recovery/templates were left alone.
- Loading screen (`ui/index.html`): an infinity line that draws itself with the load progress (teal → violet → pink), "INFINITE AUDIOS", tag "BY MSK".

### Login / account
- Login gate (`views/LoginGate.tsx`, `state/auth.ts`). Typing into its boxes works (`.login` is exempt from the
  modal focus trap in `ui/modal.ts`).
- **Secret bypass:** `Ctrl+Shift+Alt+M` on the login screen.
- After login, the interface size is set to **80%** automatically.
- While the login screen shows, playback, sample preview and monitoring are silenced.

### Top bar (design "C, two rows")
- Tools, then the transport deck, then the view toggles, the main volume and the window buttons. Each group
  has a small caption under it, and nothing has a box behind it.
- "1 BAR" was renamed **COUNT-IN**. Record and typing-keyboard popups are picture cards (`views/popupCards.tsx`).
- The status line ("what you just did") is smaller.
- **Update 29:** the tools (Draw, Paint, Delete, Select) also drive the **Piano roll** while it is open. Mute,
  Slip and Slice are Playlist-only, and the status line says so.

### Mixer
- Dark and plain, without animated meters or the master clip light. The chain presets menu is a card
  (`ChainMenuCard` in `views/FxChains.tsx`).

### Command palette and shortcuts
- Palette (`views/Palette.tsx`): one list with a "Common" group first, menus renamed and reordered, category chips.
- Shortcuts help: 11 groups as cards (`a.scg.*`).

### Channel Rack
- FL classic rows, less colour (grey and rose step blocks), "Length" control, no skull watermark.
- **Update 29:** the add button is a plain **+**. Its menu has four instrument tiles, then the sounds, Browse
  Samples, and the VST3 instruments.
- **Update 29:** an instrument's plugin window (e.g. ZENOLOGY) **closes when you click anywhere back in the
  DAW**, unless its pin is lit. Clicking the channel name still opens and closes it (`state/pluginWindows.ts`, `startClickAway`).

### Built-in instruments (renamed in update 29)
| Old | New |
|---|---|
| Synthesizer | **Infinite Pulse** |
| Infinite Instruments | **Infinite Live** (pianos, strings, guitars) |
| Hybrid | **Infinite Halo** |
| Music Box | **Infinite Tine** |

All 83 Pulse and Halo sounds have new display names (`ui/src/i18n/names-synth.ts` → `soundNames`, shown through
`soundName()` in `lib/i18n.ts`). The engine keeps the factory names, so old projects and the CLI still work.

### Sampler (studio strip "C")
- Sample chips: Trim / No clicks / Loud / Fit beat / Reverse / Normalize.
- A simple envelope graph and its knobs. Arpeggiator and Echo are their own sections.

### Built-in effects ("plugins")
- Every effect is named **INFINITE (EFFECT)**. Each has its own build (rack, pedal, module, slab, glass or
  console), material, knob type, screen frame and lettering (`views/fxHardware.ts` `HW`, generated from a
  skins table; styles in `styles.css` `[data-form]`, `[data-knob]`, `[data-scr]`).
- **Update 29 (the 1:1 front panels, first batch):** 16 effects use the picture layout: a single header line
  (light, kind, the full name, preset, close), the framed screen, then **one row of big knobs** with no section
  boxes (`FACE` in `views/FxWindow.tsx`, `.fxface` CSS). The batch: Compressor, FET, Limiter, Gate, Saturator,
  De-esser, Filter, Reverb, Delay, Chorus, Phaser, Half-Speed, Vocal Rider, Denoiser, Stereo, Analyzer.
- **Still to do (next batch):** EQ, Voice, Pitch Correct, Warp, Bloom, Master, Patina and Multiband. Their special
  controls (EQ bands, the Voice pad, the Warp drawing) need their own front-panel design.

### VST / external plugins
- **Update 29:** the bar on top of a plugin's own window was redrawn: darker, with a teal accent, a violet edge
  and a teal underline (`crates/plugin-windows/src/header.rs`).
- **Update 29:** the plugin's settings page (its gear) is now a card with the name, maker and an Open/Close
  window button, a search with the parameter count, and parameter rows with teal sliders (`PluginBody` in `FxWindow.tsx`).

### Pattern library
- **Update 29:** right-clicking a pattern shows a card: Open, Rename, Duplicate, Split per sound, Save as MIDI,
  a length stepper, colours and Delete (`PatCard` in `views/popupCards.tsx`).

### Audio settings (FL-style "A")
- Each group sits in its own box, the drivers are buttons, and the buffer size is shown big with a status line.
- **Focusrite note:** with Focusrite Control installed but no Focusrite plugged in, choosing another ASIO device
  (e.g. Universal Audio) fails with "Focusrite USB ASIO is unavailable". The driver list loads in order and this
  can't be safely bypassed. The fix is to uninstall Focusrite Control or plug the Focusrite in. Settings shows a hint about it.
- Vocal monitoring ("Vox"): Settings → Audio → ASIO.

### Update 30
- **Infinite Compressor works like FL's Fruity Compressor.** It is the existing compressor, upgraded in the engine (`crates/engine/src/dsp.rs` `Comp`, `catalog.rs` COMP), so old projects keep working.
  - Ranges: Threshold 0 to −60 dB, Ratio 0.4:1 to 30:1 (below 1:1 it expands), Gain ±30 dB, Attack up to 400 ms, Release 1–4000 ms.
  - New param `knee` (Type): Hard 0 / Medium 6 / Vintage 7 / Soft 15 dB. Medium is the default because that's what the compressor always used. Vintage eases the ratio off above the threshold.
  - New param `tcr` ("Smart release"): stretches the release up to 4× while compression stays deep.
  - The window shows the curve on the left and a 3-column knob grid on the right (`compmain` in `FxWindow.tsx`).
- **Channel Rack + menu:** a designed panel (`addChannelMenu` in `patternShared.tsx`) with a search over every instrument, sound and plugin, big tiles, and plugins as a grid. The + is labelled "Add a channel" and has room above it.
- **Menus as cards:** the audio/pattern clip menu, the ruler (markers) menu and the insert menu use `cardMenu()` in `views/popupCards.tsx`. It makes the same items into grouped buttons, puts danger items at the bottom, and keeps submenus as rows, so every action is unchanged. Audio clips get an "Open clip" button, and the ruler lists the song's markers to jump to.
- **Detach (⧉), like FL:** every popup can become a floating panel (`detachMenu` in `state/ui.ts`, the `U.detached` list, rendered in `ui/Menu.tsx`). It's dragged by its bar and closed with ✕.
- **Clip window (double-click a vocal):** tabs for Sample, Time & pitch, Fades and More, under one waveform (`SampleEditor.tsx`, `clipTab`).
- **Metronome right-click:** the sounds as picture cards, plus Metronome and Count-in switches. A metronome volume and "only while recording" would need engine work, so they weren't built.
- **Channel loop fix** (`setChannelLoop` in `lib/pattern.ts`):
  - Loop no longer deletes the steps after the loop. The engine doesn't play them while the loop is on, and they come back when it's off.
  - A loop over empty steps lights step 1, so "Loop 2 steps" on an empty hat gives a hat every 2 steps.
  - The Loop menu shows a ▮▯ picture for each option and has "Light every N steps".
- **Top bar:**
  - The logo opens Instagram (`links::INSTAGRAM_URL`, command `open_instagram`).
  - The teal **GUIDE** button opens the guide site (`links::DOCS_URL` = `https://nintheyee-hue.github.io/msk-daw/guide/`). Help ▸ User guide opens it too.
- **Guide website:** `docs/guide/index.html`. To put it online: GitHub repo → Settings → Pages → Deploy from a branch → `main`, folder `/docs`.

---

## 4. To do / ideas on the list

1. **Metronome volume and "only while recording"** need engine support (not built yet).
1. **Plugin front panels, batch 2:** EQ, Voice, Pitch Correct, Warp, Bloom, Master, Patina, Multiband.
2. **Payments** (planned, not built): one-time **$7.99**. Trial mode blocks **Save / Save as** with an "Unlock" window.
   - The plan: a Stripe Payment Link carrying `client_reference_id` = the account id, and a Supabase Edge Function webhook that marks the account as paid in a table.
   - Waiting on the owner's Stripe payment link.
3. A simpler, FL-like **Piano roll and Playlist** look (previews first).
4. Maybe: move the sampler's Fine knob to a slider by the keyboard.
5. Maybe: rename the remaining Synkopa references in the website and docs.
6. Tempo accuracy was raised once and then dropped by the owner. Revisit if it comes up.

## 5. Known loose ends

- Some unit tests probably no longer match the new menus, because they look for old item labels. CI doesn't run
  them. Candidates: `automationMenus.test`, `ccLearn.test`, `lfoDialog.test`, `PluginBody.instrument.test`,
  `Palette.test`, `ChannelRack.test` (the "+ Channel" text), `SampleEditor` tests, and the `plugin-windows` header tests (colours).
- There are no `node_modules` in Claude's workspace, so only syntax checks (`tsc --noResolve`) and `rustfmt` were
  run on each update, not full builds. A failed GitHub Actions build log says exactly what to fix.

---

## 6. How to ask for the next update (copy this into a new chat)

> I'm working on **Infinite Audios**, my DAW (GitHub: nintheyee-hue/msk-daw, a Synkopa fork, Tauri 2 + Rust + SolidJS).
> Read `docs/INFINITE-AUDIOS-HANDOFF.md` in the repo first. Rules: give me a zip (`infinite-update-N.zip`, root
> folder `msk-daw/`), show me a preview before the zip and tell me if it's only a drawing, and never put Supabase
> secret keys or Stripe secret keys in the app. The next update number is **31**. What I want: …
