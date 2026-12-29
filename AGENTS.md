# Hendrix, for coding agents

Hendrix is a guitar practice app: one web page (`index.html` plus a few plain JavaScript files) and a small Node server (`server.js`). There are no packages to install and no build step. The [README](README.md) says what it does and how each part works. This file is for setting it up and changing it.

## Setting it up for someone

Do the first two steps for everyone. Ask before the rest: each one is optional, and most need a Mac.

1. **Start it.** Run `node server.js` and open http://localhost:8080 in Chrome or another Chromium browser. If the port is taken, pass another: `node server.js 8090`. The person has to allow the microphone themselves, and click the page once before sound works.
2. **Connect yourself.** The server is also an MCP server at `http://localhost:8080/mcp`. See "Connect your agent" in the README. After that you can see and change the page with its tools.
3. **Set up their audio interface** (Mac). Don't assume a particular one.
   - List what's connected, with the number of input channels:
     ```bash
     system_profiler SPAudioDataType
     ```
   - Ask which one the guitar goes through if there's more than one, and work out which channel carries the DI, the dry guitar before any amp or effects. If the guitar goes straight in with no processing, it's the input it's plugged into. If the interface has its own amps and effects, the DI is often on a separate USB channel: look it up in the manual for that model. A Line 6 Helix uses 7, for example.
   - Build the helper that reads it. This needs Apple's command line tools:
     ```bash
     scripts/build-audio.sh
     ```
   - The choice is saved in the browser, so have the person make it: **Settings → Audio → DI signal**, pick the interface and channel, then set **Note detection → Listens to** to *DI signal*. macOS asks once to let Hendrix Audio use the microphone.
   - Check it: ask them to play a note, then call `get_state`. It lists what was just played.
4. **Start it at login** (Mac). Copy `scripts/com.sharpmachine.hendrix.plist` to `~/Library/LaunchAgents`, and change the paths inside it, which are the author's, to this computer's Node, Hendrix folder and log file. Then load it with `launchctl bootstrap gui/$(id -u) <the copy>`.
5. **Trimming riffs from the middle** (Mac): run `scripts/build-cut.sh` once.
6. **Logic Pro projects** (Mac): run `scripts/build-logic.sh`, then follow "Logic project" in the README. The person has to make the template and allow the Accessibility permission.
7. **Real guitar and amp sounds:** the `guitar` folder isn't in the repository. "Guitar sounds" in the README says what goes in it. Without it, runs play with a plucked string.
8. **MIDI controller:** nothing to do in code. They click *Learn* in Settings → MIDI controller and move a knob or hit a pad.

## Changing it

- **Where things are:** "Under the hood" in the README lists the files. Colors and fonts are the variables at the top of the styles in `index.html`.
- **Seeing a change:** reload the page. Changes to `server.js`, `assistants.js`, `plan.js`, `shapes.js`, `chords.js` or `tab.js` need the server restarted.
- **After changing `assistants.js`, `plan.js` or `tab.js`:** run `node --test tests/*.test.js`.
- **From a design:** `design/Hendrix.fig` has every screen but Today, Plan and the practice timer. If the person has changed it, read it through their design app's MCP server, or ask for pictures of the screens they changed. Match the look and keep how things work.
- **After changing how it looks:** `node scripts/readme-tour.mjs` redraws the README's numbered pictures (Mac, with Chrome).

## Their recordings

Riffs in `~/Movies/Hendrix Riffs`, guitar samples in `~/Music/Hendrix Guitar` and the practice plan and results in `~/Music/Hendrix Practice` can't be replaced. Never test against them. Start a second copy with folders of its own:

```bash
HENDRIX_RIFFS=/tmp/riffs HENDRIX_GUITAR=/tmp/guitar HENDRIX_PRACTICE=/tmp/practice node server.js 8081
```
