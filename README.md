<p align="center">
  <img src="favicon.svg" width="88" alt="Hendrix logo">
</p>

<h1 align="center">Hendrix</h1>

<p align="center">
  <strong>A guitar practice app that listens.</strong><br>
  See scales, chords and the notes you're playing across the whole neck, on 4–8 string guitars and basses.<br>
  Catch the riff you just played, get it back as tab, and run it all by MIDI or through an AI agent.
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Hendrix showing C natural minor on a 7-string in Drop G, with the Cm chord highlighted across all 24 frets">
</p>

---

Hendrix started as a scale chart for guitars that most charts ignore, and grew into the thing you leave open while you play.

- **It knows your instrument.** Any of 17 scales on your string count and your tuning, across all 24 frets.
- **It hears you.** Notes, intervals and chords light up on the neck as you play them.
- **It keeps your ideas.** Play something good, *then* press Save last. You get the video, the sound, the tempo, the key and a draft tab you can loop, slow down and correct.
- **It gets riffs into your DAW.** Export audio and MIDI, a video clip, or a ready-made Logic Pro project.
- **It works with your hands full.** Hit a MIDI pad, or ask an AI agent for "an A minor sweep on the top three strings".

It runs on your own computer: a web page and a small Node server, with no account, no build step and no packages to install. A few extras, such as Logic projects, the separate DI signal and recording your own guitar, need a Mac.

## What it does

### Finding your way around
The metronome, **Save last** and **Record** are along the bottom on every screen.

**Neck** is where you play.

<p align="center">
  <img src="docs/tour-neck.webp" alt="The Neck screen with nine numbered areas, explained in the list below">
</p>

1. **Neck, Practice and Riffs:** the three places in the app.
2. **Simple view and Settings:** hide the controls, or open the settings.
3. **Key and scale:** click it to change them, highlight a chord, pick a neck position, switch between names and degrees, or print.
4. **Tuning:** click it for the number of strings, tuning presets and custom tunings.
5. **What you're playing:** the note, interval or chord Hendrix hears.
6. **The neck:** your scale, with the notes you play lit up in teal.
7. **Visualizer:** your sound, live. Double-click it to fill the screen.
8. **Metronome:** start, tempo, tap tempo and beats.
9. **Save last and Record:** keep what you just played, or record on purpose.

**Practice** has today's practice, your plan, Find the Note and the shapes you've saved.

<p align="center">
  <img src="docs/tour-practice.webp" alt="The Practice screen with five numbered areas, explained in the list below">
</p>

1. **Today, Plan, Find the Note and Saved shapes:** the four parts of Practice.
2. **What to drill:** which notes to ask for, on which string, and in which position.
3. **The question:** the note to find, and whether you got it.
4. **Show me and Skip:** see the answer, or move on.
5. **Your slowest notes:** with a button to practice just those.

**Riffs** has everything you've recorded, with search. This is one opened up.

<p align="center">
  <img src="docs/tour-riff.webp" alt="An open riff with eight numbered areas, explained in the list below">
</p>

1. **Riffs:** back to the list.
2. **Previous and next:** step through your riffs. The arrow keys do it too.
3. **Export and ···:** send it to Logic, save audio, MIDI or a video clip, trim silence, or delete it.
4. **Fretboard:** where the riff is played. Its notes are ringed, and each lights up as it plays.
5. **Timeline:** drag across it to choose the part to loop.
6. **Play, loop and speed:** as slow as 25%, at the same pitch. Space plays and pauses.
7. **Tab:** drag across it to loop beats. Click a string and type a fret to fix it.
8. **Tempo, key and notes:** correct the tempo, see which keys fit, and write down how it's played.

### The fretboard
- **4, 5, 6, 7 and 8 strings**, with tuning presets for each — standard, drop, and down-tuned (Drop G 7-string, Drop E 8-string, DADGAD, Open G, bass tunings and more) — plus a fully **custom tuning**, string by string.
- **17 scales:** major and natural minor, all seven modes, harmonic and melodic minor, Phrygian dominant, double harmonic major, major and minor pentatonic, blues, whole tone, diminished, and chromatic — in all 12 keys.
- **Chord highlighting:** click any diatonic triad (Cm, D°, E♭…) and watch its tones light up everywhere on the neck, with the chord's root ringed.
- **Positions:** pick 1st through 21st position and everything outside that four-fret box fades back, so you can drill one shape at a time.
- **Note, interval and chord detection:** plug in and play, and the note you're playing lights up everywhere it exists on the neck, including notes outside the scale. Play two notes and it names the interval. Strum and it names the chord: power chords, triads, sus, sixths, sevenths, ninths and the dissonant ones (7♯9, 7♭9, m(maj7), maj7♯11, 5(♭9)…), with the bass note if it isn't the root. Works best from a clean signal. Minor 2nds are the hardest for it to hear.
- **Shapes on request:** ask your [AI agent](#ai-agents-mcp) for a chord, arpeggio or run ("show me E7♯9 around the seventh fret", "an A minor sweep on the top three strings", "this scale in thirds") and it appears on the neck and as tab. Hendrix works out the frets for your tuning, and ‹ › step through other ways to play it. *Save to Practice* keeps it under **Practice → Saved shapes**, and one click there opens it in Practice, in its own tuning and key, ready to play. Your own tuning comes back when you leave it.
- **Real guitar sound:** play runs and chords with recordings of a real guitar, clean or through an amp, and switch amps while they play. See [Guitar sounds](#guitar-sounds).
- **Your own guitar:** Settings → Guitar sampling records your guitar one note at a time through your interface's [DI signal](#di-signal). It shows the string and fret, checks the note, trims and saves it, and moves on by itself. A 138-note pass covers an 8-string, with palm mutes, and runs and chords use whatever you've recorded so far. Click a spot on its neck to hear what you recorded there, through any of the amps, and re-record just the ones you don't like.
- **DI signal:** if your interface or modeler sends your dry guitar on a channel of its own, note detection can listen to that instead of the processed tone, so distortion and delay don't confuse it (on a Mac). See [DI signal](#di-signal).
- **Find the Note:** under Practice, for learning the fretboard. Hendrix hides the markers and names a note, you find it, and it checks your answer and times you. Quiz yourself on all 12 notes, naturals, or the current scale, anywhere, on one string, or on a random string each time, and in any neck position or just one. Your slowest notes are listed below, with a button to drill just those.
- **Tuning-aware key:** picking a tuning sets the root to match it — Drop G starts in G, Drop E in E.
- **Remembers your setup:** tuning, key, scale, position, chord, and metronome settings survive a reload.
- **Hear it and play along:** press *Play* under a chord, arpeggio or run to hear it at the metronome's tempo, with each note lighting up as it sounds. Pick a clean guitar, one of three amps or a simple plucked string, loop it, choose how many notes to a beat, and start the metronome to keep time. Once you've recorded palm mutes of your own, *Palm mute* plays it muted.
- **Names or degrees:** label every dot as a note name or as a scale degree (1, ♭3, 5…).
- **Print it:** a clean, ink-friendly landscape sheet for the music stand.

### Practice tools
- **A practice plan:** tell your [AI agent](#ai-agents-mcp) what you want to learn and how much time you have, and it writes a plan week by week: theory, a course, a song and fretboard notes. Drag a theory topic onto another week to swap them, start a week later, change any cell, and undo it if you didn't mean to. The plan and your results are ordinary files in `Music/Hendrix Practice`.
- **Today:** what to practice, step by step, with a timer. Each step puts what you need on the neck, and Hendrix keeps what you did. Once a week it asks whether you can do that week's check, and repeats the topic if not.
- **Chord changes:** two chords, one change a bar, a minute at a time. The chord to play is lit and the next one is gray. Hendrix listens for clean switches, speeds up 5 BPM after 8 in a row and slows down after 3 misses. It hears that you changed to the right chord, not whether every finger was right. Your counts are kept, so you can see them climb.
- **Settings:** the gear icon at the top right holds the audio input, microphone switch, note detection, visualizer, camera, guitar sampling, AI assistant and MIDI options, and the app history.
- **Metronome** from 30–300 BPM with plus and minus buttons (hold one to go 10 at a time), tap tempo, 1–8 beats per measure, an optional accented downbeat, and a look-ahead Web Audio scheduler that stays locked in time.
- **Live visualizer** powered by [audioMotion-analyzer](https://github.com/hvianna/audioMotion-analyzer). Plug your guitar into your interface and watch your playing as rainbow bars, one per semitone, labeled with note names. Four styles, adjustable sensitivity and smoothing, and full screen with a double-click. Play back a riff and it shows the riff instead.

<p align="center">
  <img src="docs/visualizer.png" alt="The live spectrum visualizer showing rainbow bars labeled with note names">
</p>

- **Wake Interface:** some USB audio interfaces nod off during silence and swallow the first few seconds of sound. When the input goes completely dead while you're around, Hendrix plays a few short tones to wake it by itself. You can turn that off in Settings, and one button (or MIDI pad) still loops the tone until you stop it.

### Riff capture
<p align="center">
  <img src="docs/riff.png" alt="An open riff in Hendrix: the notes on a timeline, loop and speed controls, and the tab with chord names above it">
</p>

There are two ways to keep a riff:

- **Record**, when you know you're about to play one. Press **Record** (or hit a MIDI pad, or tell your agent "record this"), play, then press **Stop** and it's saved. *Discard* throws away a bad take. A recording can last ten minutes, then it stops and saves itself.
- **Save last**, for when you play something good and weren't recording. Hendrix always keeps the last minute or two in memory, and the button shows how much; press it (or hit a MIDI pad, or tell your agent "save that") *after* you've played it. Anything you don't save is thrown away.

What you get, and what you can do with it:

- **See how you played it:** each riff has video of your hands if you pick a camera in Settings, your processed sound, the DI if you use it, and the tuning, key, tempo, notes and chords.
- **See it on the neck:** the fretboard sits above the timeline and the tab, in the riff's tuning. Every place the looped part is played is ringed, on the string the tab says, and the notes light up as the riff plays. Correct the tab and the neck follows.
- **Play it back:** Space plays and pauses, and Return goes back to the beginning, as in a DAW. The arrows at the top, or the arrow keys, go to the previous or next riff in your list, and keep playing if you were. In the list, the arrow keys pick a riff and Return opens it.
- **Relearn it:** drag across the tab to loop whole beats, or click a bar number to loop the bar. The part you picked stays lit while the rest dims. Drag the handle at either end or Shift-click to stretch it, and press Esc to clear it. Slow it to 75, 50 or 25% without changing the pitch. Hendrix starts with the last thing you played already looped, and switches to the riff's tuning while it's open.
- **Tempo and tab:** Hendrix works out the tempo and drafts a tab of the looped part. Pitches come from the recording; the fingering is a best guess, since sound alone can't say which string you used. Halve or double the tempo and set where the bar starts if the rhythm looks off, then copy the tab as text.
- **Fix the tab from the keyboard:** click a string in the tab and type the fret. Click an empty place to add a note Hendrix missed.
  - The arrow keys go from stroke to stroke and string to string. Option with left or right goes one place at a time, to reach the empty ones.
  - ⌘ with up or down plays the same notes on the next string. ⌘ with left or right moves them earlier or later.
  - Option with up or down moves them a fret. Delete removes the note, and ⌘ Delete the whole chord.
- **Fix it from the menu:** click a chord or note, drag across several, or click a bar number to take whole bars, then right-click (or press *Edit selection*). The menu does all of that too, and lets you pick where it's played, type the frets, mark how it's played, or select every copy of a chord to fix them all at once. Shift-click or Shift and the arrow keys stretch the selection. If it's easier to explain, leave a comment there and ask your agent to fix the comments on that riff. Names, playback, exports and Logic projects all follow the tab.
- **Trim it:** select the part you want in the tab, or drag across the notes in the timeline, then press *Trim to loop* to cut the rest away. Or from the tab's menu, keep only what's selected, trim everything before or after it, or delete bars from the middle. The saved video, sound and DI are cut to match. *Undo* (⌘Z) steps back, and *Restore full recording* brings everything back at any time, because the untrimmed recording stays in an `Original` folder inside the riff's own. Delete that folder if you want the space back. This works on a Mac; deleting bars from the middle also needs `scripts/build-cut.sh` run once. Without them only the tab is trimmed, and playback skips the deleted bars.
- **Key:** Hendrix suggests the keys that fit the looped part, up to three, and says so when there's no clear one (power chords often leave it open). Click one to see it on the neck.
- **Export:** *Export → Audio + MIDI* makes a folder with the amp sound, the DI and a MIDI file of the looped part, ready to drag into Logic or another DAW. They all start one bar before the riff, so they line up if you drop them at the same place in a project set to the riff's tempo. The MIDI keeps your timing; it isn't quantized. It's written for Solemn Tones' Odin III: an octave up, with velocities that Odin plays as normal picking, dead notes as dead mutes, pinch harmonics as pinch harmonics, and hammer-ons, pull-offs and slides on the hammer-on and pull-off keyswitches. The other articulations stay in the tab. Odin has nothing below F#, so lower strokes go up one more octave, and Hendrix tells you how many. Palm mutes play as Odin's palm mutes.
- **Chord names** appear above the tab wherever the chord changes, taken from the notes in the tab, so correcting a chord corrects its name.
- **How each note is played:** right-click a note, or select several, and pick under *How it's played*: hammer-on or pull-off, slide, slide in or out, half or full bend, vibrato, tap, pinch or natural harmonic, dead note, let ring, tremolo picking, accent, staccato or palm mute. Rest the pointer on a note to read what's on it.
  - A hammer-on, pull-off or slide goes on the note it lands on. The arc runs from the note before it on the same string, and whether it's a hammer-on (H) or a pull-off (P) follows from the frets. Select a whole run to join it in one go.
  - Hendrix hears some hammer-ons and pull-offs by itself. Click the button again to remove one it got wrong.
  - Your agent can mark them too, so you can say which notes they are instead.
- **Palm mutes:** strokes marked PM under the tab were palm muted. Hendrix hears it in the DI, where the palm kills the bright overtones first, so riffs without a DI aren't marked. Very fast strokes can be missed, and only notes up to the E below middle C are checked. Click a note and use *Palm mute* in its menu to correct it; your corrections are kept.
- **Video clip** (also under Export): saves the selected beats or bars, or the looped part, as a video with its sound, ready to share. Clips go in a `Clips` folder inside the riff's own, and Finder opens to show the file. This works on a Mac, for riffs recorded as MP4.
- **Logic project** (also under Export): makes the same files, then a project in `~/Music/Logic` named after the riff, at its tempo and time signature, with the MIDI on *Odin Gtrs*, the DI on *Gtr Tracking* and the amp sound on *Helix Amp*. It works Logic's menus for you, so leave the mouse and keyboard alone for the half minute it takes. If something goes wrong it says so and opens the files in Finder to drag in. To set it up:
  - Save an empty Logic project with those three tracks as `~/Library/Application Support/Hendrix/Riff Template.logicx`. Put the playhead at bar 1 and turn on *File > Project Settings > Assets > Copy audio files into project*, so later exports can't change its audio.
  - Run `scripts/build-logic.sh`, then allow *Hendrix Logic* in System Settings > Privacy & Security > Accessibility. macOS forgets this whenever the helper is rebuilt: remove it from the list with the minus button and add it again.
- **Working titles:** new riffs get a random name like *Copper Lantern*, so they're easy to tell apart and to ask an agent for. Rename them whenever you like.
- **Resting:** after ten minutes without playing, the camera and recorder rest until your next note.
- **Stay in frame:** whenever the camera is on, its live picture floats in a corner of the window. Drag it to another corner, or click it to enlarge it. It steps aside while a riff is open. To leave the camera out altogether, choose *No camera* in Settings.
- **No dead air:** silence at both ends is trimmed when a riff is saved (on a Mac).
- **Write it down:** add notes on position and fingering. They save as you type.
- **Your files:** everything is stored on your computer, in `Movies/Hendrix Riffs`, as ordinary video, audio and JSON files. Deleted riffs go to a `Deleted` folder inside it.

### MIDI controller
Nearly every control can be driven from a MIDI keyboard or pad controller (built and tested with an Akai MPK). Hendrix uses **MIDI learn**, so there's nothing to configure by hand — click **Learn**, move a knob or hit a pad, done. Mappings are saved in your browser.

- **Knobs:** tempo, string count, tuning, scale, position, beats per measure, highlighted chord.
- **Pads:** metronome start/stop, tap tempo, wake interface, accent on/off, names/degrees, record, save riff.
- **Root Keys:** flip it on and just play a note — any C on the keyboard sets the root to C, any F♯ to F♯. No per-key mapping.
- **Listen to:** by default Hendrix ignores the virtual MIDI ports DAWs create (Logic's control-surface messages use the same numbers as many pads). Pick a specific port, or all of them, in Settings.
- **With Logic Pro:** Hendrix lets go of the controller while Logic Pro is open, so your pads don't drive both. Turn that off in Settings, or switch the controller off and on there yourself.

### AI agents (MCP)
Hendrix includes an [MCP](https://modelcontextprotocol.io) server, so any AI agent that supports MCP can see and control the page: Claude, Codex, Cursor, or one you build yourself. Ask for things in your own words: *"put me in Drop E, E Phrygian, 140 BPM"*, *"show me an Em arpeggio near the fifth fret"*, *"drill me on the notes I'm slowest at"*. With an agent you can talk to, your hands never leave the guitar.

| An agent can… | Tools |
| --- | --- |
| See what's on screen and the notes and chords you just played | `get_state` |
| Change the tuning, key, scale, metronome and other settings | `update` |
| Put chords, arpeggios, runs or its own notes on the neck, and play them | `show_shape` `show_notes` `play_shape` `clear_notes` |
| Record, or save what you just played | `record_riff` `save_riff` |
| Find, play back and close your riffs | `list_riffs` `get_riff` `open_riff` `close_riff` |
| Rename riffs, and correct or trim their tabs | `update_riff` `update_tab` |
| Run Find the Note and review your results | `practice` `practice_report` |
| Write your practice plan, read it and change it | `write_plan` `get_plan` `update_plan` |
| Run a day's practice, and the chord change drill | `practice_session` `chord_changes` |
| Open Hendrix in your browser (Mac) | `open_page` |

#### Connect your agent
Start Hendrix first ([Quick start](#quick-start)). The server speaks streamable HTTP and needs no key or sign-in:

```
http://localhost:8080/mcp
```

**Claude Code**

```bash
claude mcp add --scope user --transport http hendrix http://localhost:8080/mcp
```

**Codex**, in `~/.codex/config.toml`:

```toml
[mcp_servers.hendrix]
url = "http://localhost:8080/mcp"
```

**Cursor**, in `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "hendrix": { "url": "http://localhost:8080/mcp" }
  }
}
```

**Anything else that takes a web address:** add the address above as an HTTP server.

**Agents that start a command instead**, such as chats in the Claude desktop app: use the included bridge, with your own paths (`which node` gives the first). In the Claude desktop app this goes in Settings → Developer → Edit Config, inside `mcpServers`; then quit and reopen the app.

```json
"hendrix": {
  "command": "/opt/homebrew/bin/node",
  "args": ["/path/to/Hendrix/scripts/mcp-bridge.js"]
}
```

The server only accepts connections from your own computer, so the agent has to run there too. One that runs only in the cloud can't reach it.

#### While an agent is in control
Hendrix switches to a **simple view**: it hides the controls you can ask for instead. The key, scale and tuning menus, what you're playing and the visualizer stay, and the tempo shows while the metronome runs. The metronome bar stays too while a run or chord is on the neck, so you can change how fast it plays. The sliders button at the top right switches it on or off yourself; it's lit while it's on. The controls also come back after 15 minutes without the agent, or if you just ask. To stop it coming on by itself, see Settings → AI assistant.

The light at the top right shows the name of the agent that used Hendrix last, such as Claude or Codex. Some hints in the app say "Claude" whichever agent you connect.

## Quick start

```bash
git clone https://github.com/sharpmachine/Hendrix.git
cd Hendrix
node server.js
```

Then open **http://localhost:8080** in Chrome, Edge, Arc, or another Chromium browser.

**Or let your coding agent do it.** Open it in the Hendrix folder and say *"Set up Hendrix for me"*. [`AGENTS.md`](AGENTS.md) tells it how, including how to find your audio interface.

No Node? `python3 -m http.server 8080` works too, without the agent connection, riff capture, the DI signal or guitar sampling.

> **Why a server instead of double-clicking the file?** Browsers only grant microphone access — needed for note detection and the visualizer — to pages served over `http://localhost` or HTTPS. Opened straight from disk, the fretboard still works, but note detection and the visualizer won't.

## Make it your own

Hendrix is meant to be changed. There's no build step: edit a file, reload the page, and you'll see it. Changes to `server.js` need the server restarted.

**Change the design.** [`design/Hendrix.fig`](design/Hendrix.fig) has every screen, plus the components, colors and type they're made of.

1. Open it in Figma: on the file browser, choose *Import* and pick the file, or drag it in. FigCraft opens it too. It uses two free Google fonts, [Barlow Condensed](https://fonts.google.com/specimen/Barlow+Condensed) and [IBM Plex Mono](https://fonts.google.com/specimen/IBM+Plex+Mono).
2. Change what you like. Buttons, menus and markers are components, so editing one on the *Components* page changes it on every screen.
3. Give the result to your coding agent. Point it at the design through your design app's MCP server, or export the screens you changed as pictures, and open the agent in the Hendrix folder. For example: *"Here's my new version of the Neck screen. Update index.html to match it, and leave how everything works alone."*

**Change it without a design file.** Tell your agent what you want in plain words. Colors and fonts are the variables at the top of the styles in [`index.html`](index.html), and the starting MIDI mapping is in [`midi-map.js`](midi-map.js).

After changing how the app looks, `node scripts/readme-tour.mjs` redraws the numbered pictures in this README (on a Mac, with Chrome). The design file is exported from a FigCraft original with `scripts/export-design.mjs`.

## Guitar sounds

The guitar and amp sounds come from a `guitar` folder that isn't in this repository, because the amp captures aren't ours to share. Without it, runs and chords use the built-in plucked string. To make your own:

- `guitar/engine`: `index.js`, `nam-worklet.js` and `nam-engine.wasm` from the `dist` folder of [neural-amp-modeler-wasm](https://www.npmjs.com/package/neural-amp-modeler-wasm).
- `guitar/amps`: three [Neural Amp Modeler](https://www.neuralampmodeler.com) captures, named `5150.nam`, `5150-boost.nam` and `jcm800.nam`. Use full-rig captures, with the cabinet included.
- `guitar/notes`: clean recordings of single notes, with a `notes.json` listing each one's `file`, `midi` pitch, `cents` out of tune and `gain`. Ours are the public domain [FreePats direct electric guitar](https://freepats.zenvoid.org/ElectricGuitar/clean-electric-guitar.html).

Notes you record in Settings → Guitar sampling are saved in `~/Music/Hendrix Guitar` and used first.

## DI signal

A DI is your guitar's dry signal, before any amp or effects. Hendrix hears notes, chords and palm mutes best from it, and guitar sampling needs it. It's optional: everything else works from whatever input you pick in Settings.

Many interfaces and modelers send the DI to the computer on a USB channel of its own, next to the processed sound. Browsers only pass on an interface's first two channels, so a small Mac helper app, Hendrix Audio, reads the DI channel and `server.js` streams it to the page.

1. Build the helper once. This needs Apple's command line tools:

   ```bash
   scripts/build-audio.sh
   ```

2. In **Settings → Audio → DI signal**, pick your interface and the channel that carries the DI. The manual says which. A Line 6 Helix uses 7, for example. If your guitar goes straight into the interface with no processing, it's the input you plug into.
3. Under **Note detection**, set **Listens to** to *DI signal*, and allow the microphone when macOS asks.

The visualizer stays on the normal input. The helper only runs while a page is listening, and Hendrix reconnects by itself if the interface is unplugged or restarted.

## Good to know

- **Browser:** Web MIDI needs a Chromium-based browser (Chrome, Edge, Arc, Brave). The fretboard itself works anywhere.
- **Picking your interface in Arc:** Arc hides the list of audio inputs from web pages, so the input dropdown only offers "System default". Choose your interface in **macOS System Settings → Sound → Input** instead — Hendrix shows the name of the input it's hearing in Settings.
- **First load:** the page pulls its visualizer library and its fonts from a CDN, so the first load needs an internet connection.
- **Listening starts by itself:** note detection, the visualizer and the last-minute recorder turn on when the page opens, unless you've turned the microphone off in Settings. The browser asks for the microphone the first time, and may need one click on the page before audio flows.
- **Audio from MIDI pads:** browsers won't start audio until you've clicked or typed on the page once. Do that first and the metronome will start from a pad every time.

## Under the hood

Nearly everything lives in [`index.html`](index.html), with live listening in [`listen.js`](listen.js), which uses note detection (the YIN pitch algorithm) from [`pitch.js`](pitch.js) and chord detection from [`chords.js`](chords.js), chord shapes and runs in [`shapes.js`](shapes.js), guitar and amp playback in [`guitar.js`](guitar.js), guitar sampling in [`sampler.js`](sampler.js), the riff recorder in [`riffs.js`](riffs.js), tempo and tab in [`tab.js`](tab.js), the rules of the practice plan in [`plan.js`](plan.js), the web and MCP server in [`server.js`](server.js) (plain Node, no packages), the names of connected agents in [`assistants.js`](assistants.js), the bridge for agents that start a command in [`scripts/mcp-bridge.js`](scripts/mcp-bridge.js), the Mac helpers for the DI, cutting riffs and Logic projects in [`native`](native), and the default controller mapping in [`midi-map.js`](midi-map.js): vanilla JavaScript, the Web Audio API for the metronome and wake tone, the Web MIDI API with a data-driven MIDI-learn system, and [audioMotion-analyzer](https://github.com/hvianna/audioMotion-analyzer) for the visualizer.

---

<p align="center"><em>Named for the guitarist who made the fretboard look easy.</em></p>
