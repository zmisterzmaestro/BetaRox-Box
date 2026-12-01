# BetaRox

BetaRox is a standalone browser-based music editor in the BeepBox family. It builds on the open-source work of GoldBox, JummBox, and BeepBox, including John Nesky's original project.

## Channel names

Click or tap **Channel name** beside a track. Press Enter or tap elsewhere to save, or Escape to cancel. Labels stay with their channels when reordered and are included in native JSON exports. Open the numbered channel menu to move a single channel, or use the Edit menu or Ctrl/⌘ + ↑/↓ to move the selected channels.

**File → Copy BetaRox Song URL** includes labels. **File → Copy URL Without Channel Names** shares the same music and tuning with blank labels.

## Instrument effects

The Effects menu groups switches under Note behavior, Synthesis and Post effects. A checkmark shows an effect is active. Post-effect controls follow the signal chain from Distortion and Bitcrusher through EQ, Pan, Chorus, Echo and Reverb. The Long (BR) layout uses compact controls on screens 1,000 pixels wide or narrower.

## Audio export

WAV and MP3 follow the selected bars and repeats, including tempo and next-bar automation. Releases, echo and reverb continue across repeat boundaries. The file ends at the selected boundary, so an effect still decaying there will be cut short. Export uses the song’s master gain and reports clipping independently of the editor’s monitoring volume.

MP3 encoding runs in the browser. After the editor has loaded and cached the encoder, export works offline. MP3 files can include encoder delay and padding. Use WAV when exact sample length matters.

## MIDI export

Muted channels are skipped. Drumset rows use the existing General MIDI mapping and share MIDI channel 10. Simultaneous hits on the same key share the strongest velocity and longest duration. A later hit on an occupied key ends the earlier hit before retriggering. BetaRox reports these collisions and names any tracks omitted after the 15 melodic channels are filled. For patterns with multiple melodic layers, export keeps the first melodic layer and reports the affected tracks.

MIDI carries note timing, velocity, pitched note expression and bends, and fixed arpeggio rates. Use a BetaRox song or audio export to retain native timbres and effects.

## MusicXML export

The editor exports pitched parts at concert pitch, including octave offsets from the first instrument assigned to each pattern. The sixteenth and thirty-second options choose the timing grid. Songs set to a triplet grid keep triplet subdivisions, and the compound option maps each editor beat to a dotted quarter for songs without a native meter profile. Native meter profiles supply their own time signature and grouping. Export reports notes moved by the grid and notes shortened or dropped because they overlap.

## Develop

Requires Node.js.

```sh
npm run setup
npm run build
npm run preview
```

The build assembles the editor site in `_site/`. The site Worker can forward server-side API requests to the separate BetaSoundLabs service through a Cloudflare Service Binding. API implementation and credentials do not belong in this repository.

## Project layout

- `goldbox/` — the editor and synthesizer source used by BetaRox.
- `site/` — the BetaRox landing page and acknowledgments.
- `worker/` — the site Worker and password gate.

The upstream MIT notice is retained at `goldbox/LICENSE.md`.

## Preset sources

BetaRox includes selected presets adapted from [UltraBox](https://github.com/ultraabox/ultrabox_typescript) and [Slarmoo's Box](https://github.com/slarmoo/slarmoosbox), alongside the GoldBox, JummBox, and BeepBox work described above. Their MIT license notices and contributor credits are documented in the source repositories.
