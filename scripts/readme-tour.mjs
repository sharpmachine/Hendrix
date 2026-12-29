#!/usr/bin/env node
// Redraws the numbered pictures in the README's "Finding your way around". Run it after
// changing how Hendrix looks:  node scripts/readme-tour.mjs
// Needs a Mac with Google Chrome. It runs its own copy of Hendrix with a made-up riff, so
// your riffs and settings are never touched or shown. Numbers are tied to parts of the
// page, so they move with the design, and it stops with an error if a part is gone.
// The README lists what each number means, in the same order as here.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, ".."), DOCS = path.join(ROOT, "docs");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 8093, WIDTH = 1200, HEIGHT = 780;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// [name, the parts to draw one box around, the corner its number sits on]. The name is only for reading and errors.
const place = (name) => `document.querySelector('[data-place="${name}"]').click();`;
const PICTURES = {
  "tour-neck":{
    open:`await until(() => document.querySelector(".note.playing"), "the note to light up"); await wait(1500);`,
    labels:[
      ["Neck, Practice and Riffs", ".places", "top right"],
      ["Simple view and Settings", "#simpleToggle, #settingsBtn", "bottom left"],
      ["Key and scale", "#keyBtn", "top right"],
      ["Tuning", "#tuningBtn", "top right"],
      ["What you're playing", "#detectReadout", "top left"],
      ["The neck", "#neck, #openCol", "top left"],
      ["Visualizer", "#vizStage", "top left"],
      ["Metronome", "#metroToggle, #beatsBtn", "top right"],
      ["Save last and Record", "#riffSave, #riffRecord", "top left"]
    ] },
  "tour-practice":{
    open:place("practice") + ` document.querySelector('.tabs [data-screen="find"]').click(); await wait(1500);`,
    labels:[
      ["Today, Plan, Find the Note and Saved shapes", "nav[aria-label=Practice]", "top right"],
      ["Which notes, and where", "#quizPool, #quizPosition", "top left"],
      ["The note to find", ".quiz-lead, #quizNote, #quizWhere, #quizFeedback", "top left"],
      ["Show me and Skip", "#quizShow, #quizSkip", "top left"],
      ["Slowest notes", ".slowest", "top right"]
    ] },
  "tour-riff":{
    height:1000,                                         // the fretboard and the tab both have to fit
    open:place("riffs") + ` await until(() => document.querySelector("#riffList .name"), "the riff list");
      document.querySelectorAll("#riffList .name")[1].click();
      await until(() => document.querySelector("#riffTab").childElementCount, "the tab"); await wait(1200);`,
    labels:[
      ["Back to the list", "#riffClose", "top right"],
      ["Previous and next", "#riffPrev, #riffNext", "bottom left"],
      ["Export and more", "#riffExportBtn, #riffMore", "top left"],
      ["Fretboard", "#riffNeck", "top left"],
      ["Timeline", "#riffTimeline", "top right"],
      ["Play, loop and speed", "#riffPlay, #riffSpeeds", "bottom right"],
      ["Tab", "#riffTab", "top left"],
      ["Tempo, key and notes", ".riff-side", "top right"]
    ] }
};

// ---------- a note for the microphone, and a riff ----------
function wav(seconds, wave){
  const rate = 48000, count = seconds * rate, b = Buffer.alloc(44 + count * 2);
  b.write("RIFF"); b.writeUInt32LE(36 + count * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(count * 2, 40);
  for(let i = 0; i < count; i++) b.writeInt16LE(Math.round(wave(i / rate) * 32767), 44 + i * 2);
  return b;
}
function heldG(t){ let s = 0; for(let h = 1; h <= 14; h++) s += Math.sin(2 * Math.PI * 98 * h * t) / h ** 1.1; return .22 * s; }

const OPEN = [31, 38, 43, 48, 53, 57, 62];               // 7-string Drop G, the default
const BAR = [[[0,0]], [[0,0]], [[0,3],[1,3],[2,3]], [[0,0]], [[0,0]], [[0,5],[1,5],[2,5]], [[3,3]], [[3,5]]];      // eighths, as [string, fret]
function sampleRiff(work){
  const dir = path.join(work, "riffs", "2026-01-01 12.00.00"), played = [...BAR, ...BAR, ...BAR, ...BAR], step = .25, length = played.length * step;
  fs.mkdirSync(dir, { recursive:true });
  fs.writeFileSync(path.join(work, "quiet.wav"), wav(length, () => 0));
  execFileSync("/usr/bin/afconvert", ["-f", "m4af", "-d", "aac", path.join(work, "quiet.wav"), path.join(dir, "sound.m4a")]);
  const midis = (strokes) => strokes.map(([s, f]) => OPEN[s] + f);
  fs.writeFileSync(path.join(dir, "riff.json"), JSON.stringify({
    name:"Copper Lantern", notes:"", created:"2026-01-01T20:00:00.000Z", media:"sound.m4a", duration:length, loop:[0, length],
    strings:7, tuning:"Drop G", tuning_notes:["G","D","G","C","F","A","D"], open_midi:OPEN, root:"G", scale:"Natural Minor", tempo:120, beats:4, chords:[],
    events:played.flatMap((strokes, i) => midis(strokes).map((midi) => ({ midi, at:i * step, ms:step * 1000, t:i * step, d:step }))),
    tab:{ tempo:120, start:0, feel:4, beats:4, range:[0, length], notes:played.map((strokes, i) => ({ t:i * step, d:step, midis:midis(strokes), at:strokes })) }
  }));
  for(const [day, name] of [["2025-12-31", "Paper Tiger"], ["2026-01-02", "Slow Comet"]]){          // one on each side of it
    const beside = path.join(work, "riffs", day + " 12.00.00"), riff = JSON.parse(fs.readFileSync(path.join(dir, "riff.json")));
    fs.cpSync(dir, beside, { recursive:true });
    fs.writeFileSync(path.join(beside, "riff.json"), JSON.stringify({ ...riff, name, created:day + "T20:00:00.000Z" }));
  }
}

// ---------- drawing on the page ----------
const HELPERS = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (test, what) => { for(let t = 0; t < 10000; t += 100){ if(test()) return; await wait(100); } throw new Error("Gave up waiting for " + what); };`;
function draw(labels){                                    // runs in the page
  labels.forEach(([name, parts, corner], i) => {
    const boxes = parts.split(", ").map((part) => {
      const el = document.querySelector(part), r = el && el.getBoundingClientRect();
      if(!r || !r.width || !r.height) throw new Error(`"${name}" points at ${part}, which isn't on the screen any more`);
      return r;
    });
    const pad = 5, edge = 3, left = Math.max(edge, Math.min(...boxes.map((r) => r.left)) - pad), top = Math.max(edge, Math.min(...boxes.map((r) => r.top)) - pad);
    const right = Math.min(innerWidth - edge, Math.max(...boxes.map((r) => r.right)) + pad), bottom = Math.min(innerHeight - edge, Math.max(...boxes.map((r) => r.bottom)) + pad);
    const box = document.createElement("div"), number = document.createElement("span"), size = 30, inside = (at, end) => Math.max(edge, Math.min(end - edge - size, at - size / 2));
    box.style.cssText = `position:fixed;z-index:9999;box-sizing:border-box;left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px;border:2px solid #FF6F91;border-radius:6px`;
    number.textContent = i + 1;
    number.style.cssText = `position:fixed;z-index:10000;left:${inside(corner.includes("left") ? left : right, innerWidth)}px;top:${inside(corner.includes("top") ? top : bottom, innerHeight)}px;` +
      `width:${size}px;border-radius:50%;background:#FF6F91;color:#1A0A10;font:700 18px/${size}px "IBM Plex Mono",monospace;text-align:center`;
    document.body.append(box, number);
  });
}

// ---------- taking the pictures ----------
const work = fs.mkdtempSync(path.join(os.tmpdir(), "hendrix-tour-")), running = [];
async function photograph(name, { open, labels, height = HEIGHT }){
  const profile = path.join(work, name), portFile = path.join(profile, "DevToolsActivePort");
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "--mute-audio",
    "--autoplay-policy=no-user-gesture-required", "--force-color-profile=srgb", "--disable-features=AudioServiceSandbox",
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.join(work, "note.wav")}`, "about:blank"], { stdio:"ignore" });
  running.push(chrome);
  for(let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  await sleep(200);
  const port = fs.readFileSync(portFile, "utf8").split("\n")[0];
  const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page");
  const socket = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map();
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => { const m = JSON.parse(data), done = waiting.get(m.id); if(done){ waiting.delete(m.id); done(m); } };
  let next = 1;
  const send = async (method, params = {}) => {
    const id = next++, reply = await new Promise((resolve) => { waiting.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
    if(reply.error) throw new Error(reply.error.message);
    return reply.result;
  };
  const run = async (body) => {
    const r = await send("Runtime.evaluate", { expression:`(async () => {${HELPERS}${body}})()`, awaitPromise:true, returnByValue:true, userGesture:true });
    if(r.exceptionDetails) throw new Error(`${name}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  };
  await send("Emulation.setDeviceMetricsOverride", { width:WIDTH, height, deviceScaleFactor:2, mobile:false });
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source:
    `{ let n = 7; Math.random = () => (n = n * 16807 % 2147483647) / 2147483647; }      // the same drill note every time
    localStorage.setItem("hendrix_riffs", '{"camera":"none"}');` });
  await send("Page.navigate", { url:`http://localhost:${PORT}/` });
  for(let i = 0; i < 100 && !await run(`return document.readyState === "complete" && location.port === "${PORT}"`).catch(() => false); i++) await sleep(100);
  await run(`await document.fonts.ready; ${open}`);
  await run(`(${draw})(${JSON.stringify(labels)})`);
  const { data } = await send("Page.captureScreenshot", { format:"webp", quality:88 });
  return Buffer.from(data, "base64");
}

try{
  fs.writeFileSync(path.join(work, "note.wav"), wav(30, heldG));
  sampleRiff(work);
  const server = spawn(process.execPath, ["server.js", String(PORT)], { cwd:ROOT, stdio:["ignore", "ignore", "inherit"],
    env:{ ...process.env, HOME:work, HENDRIX_RIFFS:path.join(work, "riffs"), HENDRIX_GUITAR:path.join(work, "guitar"), HENDRIX_PROJECTS:path.join(work, "projects") } });
  running.push(server);
  for(let i = 0; !await fetch(`http://localhost:${PORT}/`).then((r) => r.ok, () => false); i++){
    if(i > 50 || server.exitCode !== null) throw new Error("Hendrix didn't start");
    await sleep(100);
  }
  const names = Object.keys(PICTURES), shots = await Promise.all(names.map((name) => photograph(name, PICTURES[name])));
  names.forEach((name, i) => { fs.writeFileSync(path.join(DOCS, name + ".webp"), shots[i]); console.log(`docs/${name}.webp`); });
} finally {
  await Promise.all(running.map((p) => p.exitCode !== null ? null : new Promise((resolve) => { p.on("exit", resolve); p.kill(); })));
  fs.rmSync(work, { recursive:true, force:true, maxRetries:5, retryDelay:200 });
}
