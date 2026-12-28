# Preset file import

Drop a preset file on a mixer insert, in the Mixer or from the Sound Vault: FL Studio's own
(`.fst`, or a whole `.flp`) or one a plugin saved (`.vstpreset`, `.fxp`, `.fxb`). FL's own effects
come in as their Infinite versions with their settings. VST plugins load as themselves with their
settings. Whatever cannot be loaded is named in a popup, with the reason.

Saved FX chains (`.wavechain`) take their own path: `app/src/fx_chains.rs`.

## How it works

1. **Read** (`app/src/fl_preset.rs`, command `fl_preset_read`). The FL event stream has the header
   `FLhd`, then `FLdt`. Event ids below 64 carry 1 byte, ids below 128 carry 2 bytes, ids below 192
   carry 4 bytes (event `172` is the exception: 3 bytes), and the rest carry a varint length. Bytes
   8–9 of the header say what the file is: 0 a project, `0x20` a channel, `0x30`/`0x31` one plugin,
   `0x40`/`0x41` a mixer track. The reader picks out these events:
   - `21`: the channel's type (0 sampler, 4 audio clip), and `196` its sound file.
   - `201`: the plugin's internal name. A `Fruity Wrapper` is a VST.
   - `203`: the name the user gave the plugin.
   - `212`: the plugin header. Bytes 4–8 hold the mixer slot.
   - `213`: the plugin's data. For a stock plugin this is its settings, sent to the UI as 32-bit
     words. For a VST it is a list of (u32 id, u64 size, bytes) records: 54 name, 55 path,
     56 vendor, 52 VST3 class id, 53 state.
   - `236`: one per mixer insert, so the count of these events is the insert number.
   - `225`: the mixer parameters, in 12-byte records (u32, u8 id, u8, u16 where, i32 value).
     `where` is a base for the file plus insert × 64 plus slot. Id 0 is slot on/off. Id 1 is the
     slot's mix knob (12800 = 100 %). Id 192 is the fader (12800 = 0 dB). Id 193 is pan (±6400).
     Ids 208–210 and 216–218 are the gains and frequencies of the insert's own three-band EQ.
   - A VST3 state (record 53) is u32 1, u32, u32 header size, u32, the header, then records:
     3 holds the component's stream and 4 holds the controller's. These are repacked into the
     app's `WAVE-VST3-STATE1` envelope.
   - A VST2 state (record 53) is i32 −9, u8, i32 −2, u32 chunk size, two more u32, then the chunk.
     A size of 0 means the plugin has no chunk: a u32 count and that many f32 parameter values
     follow instead. Both are repacked into the `MSK2` envelope (`crates/vst2-host/src/plugin.rs`).
2. **Swap** (`importFlPreset` in `ui/src/state/actions.ts`). `FL_SWAP` gives each Fruity plugin's
   Infinite effect. `applyFlSettings` (`ui/src/lib/flSettings.ts`) turns its data words into the
   effect's parameters. When it cannot read them the effect opens at our defaults, and the popup
   says so.
3. **VSTs**. A VST3 is matched by its class id first, then by name (a Waves shell plugin uses the
   name its user sees); `ui/src/lib/presetMatch.ts`. It loads with its state.
4. **Placement**. A mixer-track preset replaces the insert's effects: FL insert 1 lands on the insert
   you dropped on, and the following FL inserts land on the inserts after it, in slot order. Each
   slot's mix knob and on/off come along, and so do each insert's fader, pan and own EQ (the strip
   EQ). A preset of one plugin is added to the insert. An instrument or a sampler preset becomes a
   channel. Everything is one undo step.

## Mapping table

| FL plugin | Opens as | Settings carried over |
|---|---|---|
| Fruity Parametric EQ 2 (state versions 2–8) | Infinite EQ | Every band's frequency, level, type and slope, and the main level. Band width goes through a fitted curve. |
| Fruity Parametric EQ | Infinite EQ | The same, from its seven bands. |
| Fruity Compressor | Compressor | Everything: threshold, ratio, gain, attack, release, and type (the last four types are the first four with TCR). |
| Fruity Limiter (versions 5–7) | Infinite Limiter | Levels, threshold, knee, ratio (below 1:1 expands), curves, gate level and threshold, tab. **Times keep our defaults.** |
| Fruity Multiband Compressor | Infinite Multiband | Everything. |
| Maximus | Infinite Maximus | Crossovers, LMH mix, and each band's pre, post, ceiling and mode. The drawn compression curve, attack and release keep our defaults. The oldest files are laid out differently and are skipped. |
| Soundgoodizer | Infinite Maximizer | Mode A–D and amount. |
| Fruity Soft Clipper | Infinite Soft Clipper | Threshold and post. |
| Fruity Fast Dist | Infinite Fast Dist | Pre, threshold, A/B, mix and post. |
| Fruity Blood Overdrive | Infinite Blood Overdrive | Pre band, color, pre amp, x100, post filter and post gain. |
| Fruity Reeverb 2 | Infinite Reverb | Everything but the modulation speed. |
| Fruity Reeverb | Infinite Reverb Classic | Everything. |
| Fruity Delay / Delay 2 / Delay 3 / Delay Bank | Infinite Delay / 2 / 3 / Bank | Everything our versions have a knob for. |
| Fruity Chorus / Flanger / Phaser | Infinite Chorus / Flanger / Phaser | Everything. |
| Fruity Flangus | Infinite Flangus | Order, depth, spread, dry, wet and cross. Speed and delay keep our defaults. |
| Fruity Balance / Stereo Enhancer | Stereo | Pan, volume, separation and phase inversion. The phase offset has no knob here. |
| Fruity Stereo Shaper | Infinite Stereo Shaper | The four matrix levels and pre/post. Delay and phase keep our defaults. |
| Fruity Peak Controller | Infinite Peak Controller | Everything. |
| Pitcher | Tune | The key and scale, when its note switches make one we have. |
| Fruity WaveShaper, Gross Beat, EQUO, Fruity Love Philter, Fruity Squeeze, Fruity Vocoder, Vocodex | The closest effect of ours | None: they open at our defaults. |
| Fruity Convolver (state versions 11–15) | Infinite Convolver | Everything heard in FL's presets: the impulse, both curves, dry, wet, delay, stretch, self-convolution, EQ amount, normalize and both separations. Its pan, separation and all-purpose curves have no counterpart; no preset we have uses them. |
| Any VST2 or VST3 | The same plugin | Its full state. |
| Other FL-only plugins | Not loaded | Named in the popup. |

Every slot gets its **mix knob** and **on/off**. Every insert gets its **fader**, **pan** and
**strip EQ**. The fader curve was fitted to FL's readouts: 12800 = 0 dB, 16000 = +5.6 dB, and 74.8 % = −6 dB.

## Limitations

- FL does not publish its plugins' data layouts. The field order comes from public file-format notes
  (fileformats.org, PyFLP, DawVert), and the units from FL's factory presets, whose names or known
  defaults give the value away. `ui/src/lib/flSettings.test.ts` pins them down.
- These scales are a best reading and still need a measurement in FL itself: the Limiter's levels
  (linear ×1000, but Maximus uses 50 per dB) and times, Maximus's times, Flanger and Phaser depths,
  and the width of an EQ band.
- The Convolver's delay and stretch have no published scale. The delay is taken as milliseconds and
  the stretch as half to twice the length. An impulse saved inside the preset is written to
  `Impulses` beside the FX chains. One that is only named is looked up in FL's own folders and next to
  the preset, never on another computer.
- Matching settings is not the same as matching sound. Each Infinite effect is our own design, so
  the same numbers can still sound a little different.
- An instrument inside a whole project (`.flp`) is listed, not loaded.
