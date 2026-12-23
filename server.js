#!/usr/bin/env node
// Serves Hendrix and lets Claude drive it.
//
//   Claude --(MCP, POST /mcp)--> this server --(event stream)--> open Hendrix tab
//
// The page does all the work and all the checking; this file only passes calls
// along. No dependencies. Listens on this computer only, and turns away requests
// that come from other websites.
"use strict";
const http = require("http");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { randomUUID } = require("crypto");

const PORT = Number(process.argv[2] || process.env.PORT || 8080);
const ROOT = __dirname;
const URL_BASE = `http://localhost:${PORT}`;
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);

// ---------- tools ----------
const SCALES = ["Natural Minor","Major","Dorian","Phrygian","Lydian","Mixolydian","Locrian","Harmonic Minor",
  "Melodic Minor","Phrygian Dominant","Minor Pentatonic","Major Pentatonic","Blues","Whole Tone","Diminished","Chromatic"];
const STRING_NOTE = "Strings are numbered the guitarist's way: 1 is the thinnest/highest, the largest number is the lowest.";
const onOff = (description) => ({ type:"boolean", description });
const tool = (name, description, properties = {}, required = [], readOnly = false) => ({
  name, description,
  inputSchema:{ type:"object", properties, required, additionalProperties:false },
  annotations:{ readOnlyHint:readOnly, destructiveHint:false, openWorldHint:false }
});

const TOOLS = [
  tool("get_state",
    "See what's on the user's Hendrix guitar fretboard: tuning, key, scale and its notes, chords in the key, position, " +
    "metronome, the note or chord being played right now, and the notes and chords played recently, oldest first. Chords are " +
    "recognised by ear, so treat unusual ones as a best guess. " +
    "Also lists the tuning presets available. " + STRING_NOTE, {}, [], true),
  tool("update",
    "Change anything in Hendrix; pass several fields to change them together. If any value is invalid nothing changes. " +
    "Changing the tuning also moves the root to suit it unless you pass a root.", {
      strings:{ type:"integer", minimum:4, maximum:8, description:"Number of strings. Picks that instrument's usual tuning." },
      tuning:{ description:"A preset name such as \"Drop E\", or a custom tuning as an array of note names from lowest to highest string.",
        anyOf:[{ type:"string" },{ type:"array", items:{ type:"string" } }] },
      root:{ type:"string", description:"Key, e.g. \"E\", \"F#\", \"Bb\"." },
      scale:{ type:"string", enum:SCALES },
      chord:{ type:"string", description:"Highlight a chord of the current key by name (\"Em\", \"Bdim\") or scale degree (\"1\" to \"7\"), or \"none\". Seven-note scales only." },
      position:{ description:"Position 1 to 21 (a four-fret box starting there), or \"full\" for the whole neck.",
        anyOf:[{ type:"integer", minimum:1, maximum:21 },{ type:"string", enum:["full"] }] },
      markers:{ type:"string", enum:["names","degrees"] },
      tempo:{ type:"integer", minimum:30, maximum:300, description:"BPM" },
      beats:{ type:"integer", minimum:1, maximum:8, description:"Beats per measure" },
      accent:onOff("Accent beat 1"),
      metronome:onOff("Start or stop the metronome"),
      note_detection:onOff("Listen to the guitar"),
      visualizer:onOff("Show the live spectrum"),
      wake_interface:onOff("Loop a tone that keeps the audio interface awake. Loud, so only when asked.")
    }),
  tool("show_notes",
    "Put your own notes on the fretboard, over a dimmed scale: a lick, chord shape, arpeggio or target notes. Replaces anything " +
    "shown before. Give exact places in `notes`, or `names` to mark those notes everywhere. Call get_state first if you're " +
    "not sure of the tuning, and check each fret against it. For a lick, set labels to 1, 2, 3… to show the order. " + STRING_NOTE, {
      title:{ type:"string", description:"Short caption shown above the neck", maxLength:80 },
      notes:{ type:"array", maxItems:64, items:{ type:"object", additionalProperties:false, required:["string","fret"], properties:{
        string:{ type:"integer", minimum:1, maximum:9 },
        fret:{ type:"integer", minimum:0, maximum:24 },
        label:{ type:"string", maxLength:3, description:"Text on the marker. Defaults to the note name." },
        emphasis:onOff("Make this one stand out, e.g. the root")
      } } },
      names:{ type:"array", maxItems:12, items:{ type:"string" }, description:"Note names to mark everywhere, e.g. [\"E\",\"G\",\"B\"]. The first stands out." },
      min_fret:{ type:"integer", minimum:0, maximum:24, description:"With `names`, only from this fret" },
      max_fret:{ type:"integer", minimum:0, maximum:24, description:"With `names`, only up to this fret" },
      hide_scale:onOff("Hide the scale completely instead of dimming it")
    }),
  tool("clear_notes", "Remove what show_notes put on the fretboard and bring the scale back."),
  tool("practice",
    "Run Find the Note, a fretboard memory drill: the markers disappear, Hendrix names a note, and the user finds it on the guitar. " +
    "It checks answers and moves on by itself. Use `notes` to drill weak spots found with practice_report. " + STRING_NOTE, {
      action:{ type:"string", enum:["start","stop","skip","reveal"], description:"start also applies new settings to a running drill" },
      pool:{ type:"string", enum:["all","naturals","scale"], description:"Which notes to ask for" },
      notes:{ type:"array", minItems:2, maxItems:12, items:{ type:"string" }, description:"Ask only for these notes, instead of a pool" },
      where:{ description:"\"anywhere\", \"random\" for a random string each time, or one string number",
        anyOf:[{ type:"string", enum:["anywhere","random"] },{ type:"integer", minimum:1, maximum:9 }] }
    }, ["action"]),
  tool("practice_report",
    "How the user is doing at Find the Note: average time, wrong answers and give-ups for each note and string, slowest first.", {
      days:{ type:"integer", minimum:1, maximum:365, description:"Only look this far back. Default 30." }
    }, [], true),
  tool("open_page", "Open Hendrix in the user's default browser. Only needed when another tool says it isn't open.")
];

const INSTRUCTIONS =
  "Hendrix is the user's guitar fretboard app, open in a browser tab. They're usually holding a guitar and talking to you, " +
  "so act right away and keep replies to a sentence or two. When explaining something on the neck, show it with show_notes " +
  "rather than reading out fret numbers. Users may call you Hendrix.";

// ---------- open tabs ----------
const tabs = new Map();      // client id -> { res, activeAt }
const waiting = new Map();   // call id -> { resolve, reject, timer }

function currentTab(){
  let best = null;
  for(const tab of tabs.values()) if(!best || tab.activeAt > best.activeAt) best = tab;
  return best;
}
function callPage(name, args){
  const tab = currentTab();
  if(!tab) return Promise.reject(new Error("Hendrix isn't open in a browser. Use open_page, wait a moment, then try again."));
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error("Hendrix didn't answer. The tab may be asleep: ask the user to click on it."));
    }, 8000);
    waiting.set(id, { resolve, reject, timer });
    tab.res.write(`data: ${JSON.stringify({ id, name, args })}\n\n`);
  });
}

async function callTool(name, args){
  if(name !== "open_page") return callPage(name, args);
  if(currentTab()) return { message:"Hendrix is already open." };
  await new Promise((resolve, reject) => execFile("open", [URL_BASE], (err) => err ? reject(err) : resolve()));
  for(let i = 0; i < 40 && !currentTab(); i++) await new Promise((r) => setTimeout(r, 200));
  if(!currentTab()) throw new Error("The browser was asked to open Hendrix, but the page hasn't connected yet.");
  return { message:"Hendrix is open. Browsers block sound until the user clicks on the page once." };
}

// ---------- MCP (streamable HTTP, stateless) ----------
const VERSIONS = ["2025-06-18","2025-03-26","2024-11-05"];

async function handleRpc(msg){
  const reply = (result) => ({ jsonrpc:"2.0", id:msg.id, result });
  const fail = (code, message) => ({ jsonrpc:"2.0", id:msg && msg.id !== undefined ? msg.id : null, error:{ code, message } });
  if(!msg || msg.jsonrpc !== "2.0") return fail(-32600, "Invalid request");
  if(msg.id === undefined || typeof msg.method !== "string") return null;   // notification or response
  const params = msg.params || {};
  switch(msg.method){
    case "initialize":
      return reply({
        protocolVersion:VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],
        capabilities:{ tools:{} },
        serverInfo:{ name:"hendrix", title:"Hendrix", version:"1.0.0" },
        instructions:INSTRUCTIONS
      });
    case "ping": return reply({});
    case "tools/list": return reply({ tools:TOOLS });
    case "tools/call": {
      if(!TOOLS.some((t) => t.name === params.name)) return fail(-32602, `Unknown tool: ${params.name}`);
      try{
        const result = await callTool(params.name, params.arguments || {});
        return reply({ content:[{ type:"text", text:JSON.stringify(result) }] });
      }catch(err){
        return reply({ content:[{ type:"text", text:err.message }], isError:true });
      }
    }
    default: return fail(-32601, `Unknown method: ${msg.method}`);
  }
}

// ---------- HTTP ----------
function send(res, status, body, headers = {}){
  const isText = typeof body === "string";
  res.writeHead(status, { "Content-Type":isText ? "text/plain; charset=utf-8" : "application/json", ...headers });
  res.end(isText ? body : JSON.stringify(body));
}
function readJson(req){
  return new Promise((resolve, reject) => {
    if(!/^application\/json\b/.test(req.headers["content-type"] || "")) return reject(new Error("Expected JSON"));
    let size = 0; const parts = [];
    req.on("data", (c) => {
      size += c.length;
      if(size > 1e6){ reject(new Error("Too large")); req.destroy(); } else parts.push(c);
    });
    req.on("end", () => { try{ resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))); }catch(e){ reject(new Error("Invalid JSON")); } });
    req.on("error", reject);
  });
}

const TYPES = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".svg":"image/svg+xml",
  ".png":"image/png", ".gz":"application/gzip" };
const FILES = new Set(["index.html","pitch.js","chords.js","midi-map.js","favicon.svg","vosk-model-small-en-us-0.15.tar.gz"]);

function serveFile(req, res, pathname){
  const name = pathname === "/" ? "index.html" : pathname.slice(1);
  if(!FILES.has(name)) return send(res, 404, "Not found");
  const file = path.join(ROOT, name);
  fs.stat(file, (err, stat) => {
    if(err) return send(res, err.code === "ENOENT" ? 404 : 500, `Can't read ${name}: ${err.code}`);
    const modified = stat.mtime.toUTCString();
    // Always re-checked, so edits show up on reload, but unchanged files aren't resent.
    const headers = { "Content-Type":TYPES[path.extname(name)], "Cache-Control":"no-cache", "Last-Modified":modified };
    if(req.headers["if-modified-since"] === modified){ res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, { ...headers, "Content-Length":stat.size });
    if(req.method === "HEAD") return res.end();
    fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  });
}

// ---------- guitar DI ----------
// Browsers only hand over an interface's first two channels, and the Helix's dry
// signal is on 7 and 8. The Hendrix Audio app (native/HendrixAudio.swift) reads
// it and sends it here over a private socket, and it's passed on to the page as
// raw 32-bit float samples. The app runs only while a page is listening.
const DI = { device:"HELIX", channel:7 };
const DI_APP = path.join(os.homedir(), "Library/Application Support/Hendrix/Hendrix Audio.app");

function streamDI(res){
  if(!fs.existsSync(DI_APP)) return send(res, 501, "The Hendrix Audio helper isn't installed. Run scripts/build-audio.sh");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hendrix-"));   // readable by this user only
  const socketPath = path.join(dir, "di");
  let conn = null, done = false;
  const finish = (status, message) => {
    if(done) return;
    done = true;
    clearTimeout(timer);
    listener.close();
    if(conn) conn.destroy();
    fs.rm(dir, { recursive:true, force:true }, () => {});
    if(res.headersSent) res.end(); else if(!res.destroyed) send(res, status, message);
  };
  const timer = setTimeout(() => finish(503, "The Hendrix Audio helper didn't start"), 10000);
  const listener = net.createServer((c) => {
    if(conn || done) return c.destroy();
    conn = c;
    clearTimeout(timer);   // from here it may be waiting for the user to allow the microphone
    let head = Buffer.alloc(0);
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf(10);
      if(end < 0) return;
      c.off("data", onData);
      let info;
      try{ info = JSON.parse(head.subarray(0, end).toString("utf8")); }catch(err){ return finish(503, "The Hendrix Audio helper sent something unexpected"); }
      if(info.error) return finish(503, info.error);
      res.writeHead(200, { "Content-Type":"application/octet-stream", "Cache-Control":"no-store",
        "X-Sample-Rate":String(info.rate), "X-Device":encodeURIComponent(`${info.device} DI (channel ${DI.channel})`) });
      res.socket.setNoDelay(true);
      res.write(head.subarray(end + 1));
      c.pipe(res);
    };
    c.on("data", onData);
    c.on("error", () => {});
    c.on("close", () => finish(503, "The Hendrix Audio helper stopped"));
  });
  res.on("close", () => finish());
  listener.on("error", (err) => finish(503, err.message));
  listener.listen(socketPath, () => {
    execFile("open", ["-n", "-g", DI_APP, "--args", socketPath, DI.device, String(DI.channel)],
      (err) => { if(err) finish(503, "Can't open the Hendrix Audio helper"); });
  });
}

async function handle(req, res){
  // Other websites must not reach this, directly or by pointing their own
  // domain name at this computer.
  const origin = req.headers.origin;
  if(!HOSTS.has(req.headers.host) || (origin && !HOSTS.has(origin.replace(/^http:\/\//, "")))) return send(res, 403, "Forbidden");
  const url = new URL(req.url, URL_BASE);

  if(url.pathname === "/mcp"){
    if(req.method !== "POST") return send(res, 405, "Method not allowed", { Allow:"POST" });
    let msg;
    try{ msg = await readJson(req); }
    catch(err){ return send(res, 400, { jsonrpc:"2.0", id:null, error:{ code:-32700, message:err.message } }); }
    const answer = await handleRpc(msg);
    if(answer) return send(res, 200, answer);
    res.writeHead(202); return res.end();
  }

  if(url.pathname === "/di" && req.method === "GET"){
    // Other sites can request a URL without an Origin header, but can't add this one.
    if(req.headers["x-hendrix"] !== "1") return send(res, 403, "Forbidden");
    return streamDI(res);
  }

  if(url.pathname === "/bridge/events" && req.method === "GET"){
    const id = url.searchParams.get("tab");
    if(!id) return send(res, 400, "Missing tab");
    res.writeHead(200, { "Content-Type":"text/event-stream", "Cache-Control":"no-store" });
    res.write(": connected\n\n");
    const tab = { res, activeAt:url.searchParams.get("visible") === "1" ? Date.now() : 0 };
    tabs.set(id, tab);
    const beat = setInterval(() => res.write(": still here\n\n"), 25000);
    res.on("close", () => { clearInterval(beat); if(tabs.get(id) === tab) tabs.delete(id); });
    return;
  }
  if(url.pathname === "/bridge/active" && req.method === "POST"){
    const { tab } = await readJson(req);
    if(tabs.has(tab)) tabs.get(tab).activeAt = Date.now();
    res.writeHead(204); return res.end();
  }
  if(url.pathname === "/bridge/reply" && req.method === "POST"){
    const { id, result, error } = await readJson(req);
    const call = waiting.get(id);
    if(call){
      waiting.delete(id); clearTimeout(call.timer);
      if(error) call.reject(new Error(String(error))); else call.resolve(result);
    }
    res.writeHead(204); return res.end();
  }

  if(req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
  serveFile(req, res, url.pathname);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => { if(!res.headersSent) send(res, 400, err.message); else res.end(); });
});
server.on("error", (err) => { console.error(`Can't start on port ${PORT}: ${err.message}`); process.exit(1); });
server.listen(PORT, "127.0.0.1", () => console.log(`Hendrix is at ${URL_BASE} (MCP at ${URL_BASE}/mcp)`));
