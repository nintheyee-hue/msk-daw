# FL Studio preset import

Drop an FL Studio preset (`.fst`) or project (`.flp`) on a mixer insert, in the Mixer or the Sound
Vault. FL's own effects come in as their Infinite versions with their settings. Real VST plugins
load as themselves, with their settings when they are VST3. If a plugin is missing, a popup names it.

## How it works

1. **Read** (`app/src/fl_preset.rs`, command `fl_preset_read`). The FL event stream has the header
   `FLhd`, then `FLdt`. Event ids below 64 carry 1 byte, ids below 128 carry 2 bytes, ids below 192
   carry 4 bytes, and the rest carry a varint length. The reader picks out these events:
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
   - A VST3 state (record 53) is u32 1, u32, u32 header size, u32, the header, then records:
     3 holds the component's stream and 4 holds the controller's. These are repacked into Infinite
     Audios' `WAVE-VST3-STATE1` envelope.
2. **Swap** (`importFlPreset` in `ui/src/state/actions.ts`). `FL_SWAP` gives each Fruity plugin's
   Infinite effect. `applyFlSettings` (`ui/src/lib/flSettings.ts`) turns its data words into the
   effect's parameters.
3. **VSTs**. A VST3 is matched by its class id first, then by name (a Waves shell plugin uses the
   name its user sees). It loads with its state. Anything not installed goes into the
   missing-plugins popup.
4. **Placement**. FL insert 1 lands on the insert you dropped on, and the following FL inserts land
   on the inserts after it, in slot order. Each slot's mix knob and on/off come along, and so do
   each insert's fader and pan. Everything is one undo step.

## Mapping table

| FL plugin | Infinite effect | Settings carried over |
|---|---|---|
| Fruity Parametric EQ 2 | Infinite EQ | Every band's frequency (exact FL scale), level (0.01 dB), type, slope (order) and the main level. **Band width** goes through a fitted curve, which still needs checking against FL by ear. |
| Fruity Limiter | Infinite Limiter | Gain, saturation and ceiling (linear ×1000). The compressor and gate sections use defaults for now. |
| Fruity Compressor | MSK Comp (Compressor) | Threshold, ratio, gain, attack, release, type (knee) and TCR. |
| Soundgoodizer | Infinite Maximizer | Mode A–D and amount. |
| Fruity Soft Clipper | Infinite Soft Clipper | Threshold (1..127, 127 = 0 dB) and post (0..160, 128 = 0 dB). |
| Fruity Fast Dist | Infinite Fast Dist | Pre, threshold, A/B, mix and post. |
| Fruity Blood Overdrive | Infinite Blood Overdrive | Pre band, color, pre amp, x100, post filter and post gain. |
| Fruity WaveShaper | Infinite WaveShaper | Uses defaults. The curve's data has not been decoded yet. |
| Fruity Flangus | Infinite Flangus | Order, dry, wet and cross. Depth, speed, delay and spread use defaults. |
| Fruity Reeverb 2 | Infinite Reverb | Uses defaults. |
| Fruity Reeverb | Infinite Reverb Classic | Uses defaults. |
| Fruity Delay / 2 / 3 / Bank | Infinite Delay / 2 / 3 / Bank | Uses defaults. |
| Fruity Chorus / Flanger / Phaser | Infinite Chorus / Flanger / Phaser | Uses defaults. |
| Fruity Multiband Compressor | Infinite Multiband | Uses defaults. |
| Gross Beat | Infinite Time Travel | Uses defaults. |
| Any VST3 | The same plugin | Full state. |
| Any VST2 | The same plugin | Loads without its state. |
| Other FL-only plugins | Not loaded | Named in the popup. |

Every slot gets its **mix knob** and **on/off**. Every insert gets its **fader** and **pan**. The
fader curve was fitted to FL's readouts: 12800 = 0 dB, 16000 = +5.6 dB, and 74.8 % = −6 dB.

## Limitations

- FL does not publish its plugins' data layouts. The ones above come from PyFLP or were read from
  real FL files with known settings. The plugins marked "uses defaults" need a few FL screenshots
  next to their files before they can be decoded. Their numbers are already in the files.
- A VST2's state (FL's chunk wrapper) is not converted yet.
- Instruments in a project (channel plugins) are listed, not loaded.
