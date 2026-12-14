<p align="center"><img src="assets/app-icon.png" alt="" width="94"></p>

# OpenTheDAW

OpenTheDAW is a local-first digital audio workstation. Draw a chord in the piano roll, record a take, or ask the assistant to make a bass line funkier. Listen to the edit, compare it with the original, and decide what to keep.

The desktop editor runs in Electron. A separate C++20 engine uses JUCE for audio devices, synthesis, effects, recording and rendering.

**0.3.0 developer preview** · macOS on Apple Silicon is the tested target. The build and platform adapters also target Windows. Windows hardware and installer support still need validation.

![Midnight Drive, the included demo, with track effects and the local assistant](assets/screens/studio.png)

## First minute

1. Open OpenTheDAW and press **Space** to play *Midnight Drive*. Click the ruler to seek. Press **Home** to return to the beginning.
2. Double-click a colored note clip. Press **Shift + L** to loop the selected clip or **K** for the metronome. Click an empty cell to draw a note. Drag the note to move it or its right edge to resize it.
3. Drag a handle in the velocity lane. Drag a box or Shift-click to select several notes, then drag a bar to keep their dynamic differences. Use **Ramp** to set a crescendo or diminuendo. Enter **85** in the Velocity field to give them all the same value. **[** and **]** adjust by one, or by ten with Shift. The headphones button toggles note audition when stopped.
4. Press **Cmd + K** or **Ctrl + K**, type `Make it funkier` and press Enter. Drag **Groove strength** to adjust the feel. Click **Listen** and switch between A and B to compare. Choose **Apply** or **Discard**. An applied proposal takes one undo step.
5. Choose **Effects** to insert an effect, or use the channel settings to route a track through a bus. **Export** writes a full mix, a track stem or MIDI.
6. Use the project menu to save, reopen or start a project. Press **?** to see the shortcuts.

![A chord selected in the piano roll with editable velocity handles](assets/screens/piano.png)

## Build and run

Use Node.js 22.12 or later, npm, CMake 3.24 or later, and a C++20 toolchain. On macOS install the Xcode command line tools. On Windows use Visual Studio with Desktop development with C++ and the Windows SDK. Ninja is optional. The first build downloads a pinned JUCE release and Electron. If you use `uv` on macOS, `uv venv .build/tools/cmake && uv pip install --python .build/tools/cmake/bin/python cmake==3.31.6 ninja==1.11.1.4` installs the build tools inside the repository.

```sh
git clone https://github.com/sendminder/openthedaw.git
cd openthedaw
npm ci
npm run dev
```

Run `npm start` after a build. `npm run build:app` rebuilds the editor, main process, preload bridge, MCP adapter and icons. `npm run build:engine` rebuilds the native executable. `npm run package` places a local bundle for the current OS and architecture under `release/<version>/`. The macOS bundle uses a local ad hoc signature and has not been notarized. `npm run source` creates a ZIP with the source, lockfile, tests, licenses and documentation.

## What works

| Area | In this preview |
| --- | --- |
| Arrangement | Move and split clips. Duplicate or remove clips and tracks. Merge tracks as editable clips or stereo audio. Snap, zoom, tempo, mute, solo, pan, gain, one level of buses and a master chain |
| Notes | Drums, bass, electric keys, lead and pad. Draw notes, shift pitches, adjust duration and velocity, quantize, copy and paste. Audio files stay audio |
| Media | WAV, AIFF, FLAC, MP3, Ogg and PPQ MIDI imports. Mono recording from input channel one. Stereo 24-bit WAV at 48 kHz and type 1 MIDI export |
| Effects | EQ, compressor, sample peak limiter, echo and the tempo-synced Pocket gate. Stereo VST3 effect hosting with manual registration and normalized parameter controls |
| Projects | Portable `.otdproject` folders, automatic recovery of committed edits, bounded undo and redo, SHA-256 media checks |
| Assistant | English and Korean offline commands, optional Codex and Claude Code plans, A/B previews, structured edit batches, MCP over stdio and interactive CLI sessions |

**Project files.** Open `project.json` inside a saved folder. Keep the entire folder together when moving it. The app stores original media, normalized audio and plug-in state separately. A saved track with an available VST3 effect also gets a pre-fader audio snapshot. A matching snapshot can play on another machine without that plug-in. Missing effects on the master or a bus are bypassed with a warning. Legacy `.otd` projects import into a new copy. Old generated parts are reconstructed, and WebM takes require conversion.

**Timing.** Projects use 4/4, one tempo, 960 ticks per quarter and 48 kHz stereo processing. Tempo changes preserve imported audio duration and adjust note timing. The mixer renders stems from the project start after track effects, pan and gain, before bus and master processing. Stems ignore mute and solo. The metronome plays only on the monitor output. The sample peak and RMS readings are in dBFS. They do not measure loudness in LUFS or true peak.

**Current limits.** Up to 64 tracks, 16 buses, 30 minutes and a 768 MiB decoded source cache. Playback requires a 48 kHz output. MIDI supports note events, with fixed project tempo. External MIDI devices, tempo maps, MIDI CC, pitch bend, audio transcription, VST instruments, manufacturer plug-in windows and dynamic plug-in latency changes are outside this preview.

## Working with assistants

### Local commands

The default mode works offline without an account. It recognizes a fixed vocabulary in English and Korean, including common misspellings. Type `help` for examples. Press **Up** in an empty prompt to edit your previous command. Click the preview title to review the changes.

| Try this in the demo | What happens |
| --- | --- |
| `More funky` or `좀 더 펑키하게` | Adjust the selected pattern’s timing, note lengths and velocities. Held notes can become rhythmic repeats. Pitches stay the same. On recorded audio, preview a Pocket gate on the track. |
| `Make selected notes funkier` | Limit the groove to the notes you selected in the piano roll. |
| `Make Bass warmer` | Adjust the tone of the existing bass patterns. |
| `Merge tracks` | Pick the tracks in Assistant or reply with numbers such as `1 and 2`. |
| `Merge drums and bass as audio` | Preview a stereo render of those two tracks. |
| `Remove track` or `2번 트랙 삭제` | Preview removal of the selected track or track 2. |
| `Show Bass notes` or `Zoom to bars 5–8` | Change the workspace view immediately. |
| `Velocity 65 to 110` | Draw a velocity ramp across the current note clip. |
| `Bass -6 dB; Pan Lead 30% right` | Review both mix changes together. |
| `Add 4 bars of funky drums` | Generate a new track with editable notes. |

Select multiple track headers with **Cmd/Ctrl + click** or a range with **Shift + click**. **Keep clips** puts every clip on one track with the first chosen track’s volume, pan, effects and routing. Overlapping clips stay individually editable. **Stereo audio** renders the selected tracks with their own processing, levels and pan before bus and master processing. The render ignores mute and solo. The new track keeps a shared destination or goes to Master if the destinations differ. Submit a stereo merge on its own.

![An editable groove proposal in the assistant beside the piano roll](assets/screens/assistant.png)

Use **+ → Generate a pattern** to choose the instrument, mood, key, scale, swing and variation. Try `Piano in Eb major with 64% swing`. You can also paste a JSON array into Assistant. This example generates a track and processes it as one proposal.

```json
[
  { "op": "generate", "as": "air", "kind": "pad", "mood": "dreamy", "bar": 9, "bars": 4 },
  { "op": "mix", "track": "$air", "db": -8, "pan": 0.2 },
  { "op": "effect", "track": "$air", "type": "echo", "params": { "Mix": 18 } }
]
```

### Optional AI planning

Install and sign in to [Codex CLI](https://developers.openai.com/codex/noninteractive/) or [Claude Code](https://code.claude.com/docs/en/cli-reference) separately. In Assistant, click **Local commands**, choose a provider, then send your request. If a local command fails, **Try with an agent** lets you review the text before sending. Opening a project defaults to local commands.

The selected CLI receives your request, channel names, mix settings, clip timing and up to 256 notes from the current clip. This data can go to the provider and count toward account usage. The planner does not attach recordings or plug-in state. It uses temporary object IDs and returns a validated proposal for review. Cancel an in-flight request to stop planning. A response for an older revision cannot overwrite later changes. On Windows, inline planning requires a native CLI executable.

### Interactive terminals and MCP

Open **Terminal**, choose a CLI and press **Start**. OpenTheDAW attaches its [MCP adapter](packages/mcp/stdio.ts) to that session without editing global CLI settings. The interactive terminal runs with your local account and the CLI's own permissions.

The [tool definitions](packages/mcp/tools.ts) cover project and note inspection, preview, apply, discard, undo, workspace focus, audio analysis, short WAV excerpts and stem search and placement. Use `project_inspect` first. Submit edits against the current project ID and revision with a fresh request ID. Use IDs for existing objects and `$alias` for new tracks in the same batch. Bar 1 starts at tick zero. Note ticks are relative to the clip.

Connected tools can inspect project data, measure levels and show previews. Applying edits and sharing audio require separate opt-ins in **Assistant settings**. Both reset when switching projects. A WAV response is limited to ten seconds per request. A CLI may send tool results to its provider, and its model may not accept audio. Numeric analysis remains available without WAV sharing.

## Stem libraries

Click the cloud button beside **Tracks**. Open a direct HTTPS audio URL or a catalog URL. The app accepts same-origin catalog media, checks size and SHA-256, and rejects redirects. Individual files are limited to 120 MiB. Direct audio links do not provide a reference hash. Check the source license before using a stem.

Use **Export → Stem pack** to render one aligned WAV for each track and generate a `catalog.json` with credit, usage terms, tempo, file sizes and hashes. To share a pack, serve the folder from your own HTTPS origin and give collaborators the link to `catalog.json`. Only share media you have permission to distribute.

Keep media in a separate bucket or static site from the app source. The library is user-hosted. No server, account or uploading is required for local recording or composition. MCP can search the library you opened and propose placement of stems you already downloaded.

## Engineering

| Path | Responsibility |
| --- | --- |
| [packages/model](packages/model) | Validated project, edit commands, device registry, composer and [offline command handlers](packages/model/intent) |
| [packages/session](packages/session) | One serialized writer, preview branches, revision checks and undo |
| [packages/protocol](packages/protocol) | Typed desktop requests and notifications |
| [packages/mcp](packages/mcp) | Tool schemas and stdio process |
| [apps/desktop](apps/desktop) | Electron main, [optional CLI planners](apps/desktop/main/planner), restricted preload and renderer components |
| [engine](engine) | JUCE devices, live and offline mixer, recording, DSP, media and VST3 |

To add an effect, define its ID, controls, ranges and defaults in [devices.ts](packages/model/devices.ts), implement its DSP in [Effects.cpp](engine/src/Effects.cpp), then test neutral settings, bypass, bounds and saved state. The rack and command validation share the registry. For a new edit, add the schema in [commands.ts](packages/model/commands.ts) and apply it in [edit.ts](packages/model/edit.ts). External file and plug-in insertion stays in trusted desktop adapters.

The design notes remain in Korean. See [architecture](docs/ARCHITECTURE.md), [engineering](docs/ENGINEERING.md), [design](docs/DESIGN.md) and the [prototype review](docs/REVIEW.md). The README describes the running preview. The design notes also cover planned work.

## Verification

```sh
npm run validate
```

This builds the app, runs TypeScript tests, compiles a local VST3 test effect, runs native audio and file tests, and drives an isolated Electron window. The desktop tests use a virtual recording input and mock CLI programs. They do not access a real microphone or submit prompts to an AI service. Screenshots are written to `.build/ui-tests/`.

## License

OpenTheDAW is offered under [AGPL-3.0-only](LICENSE). The build uses [JUCE](https://github.com/juce-framework/JUCE/blob/9.0.7/LICENSE.md) under its AGPL option. See the [Lucide license](LUCIDE-LICENSE) for interface icons. Users supply their own plug-ins and media.
