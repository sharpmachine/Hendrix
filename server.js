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
const { pipeline } = require("stream/promises");
const { spaceFrames } = require("./mp4.js");
const { assistantName, newSession, whoIsCalling } = require("./assistants.js");

const PORT = Number(process.argv[2] || process.env.PORT || 8080);
const ROOT = __dirname;
const URL_BASE = `http://localhost:${PORT}`;
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);

// The same tab code as the page, so Claude and the user see the same thing.
["pitch.js","chords.js","tab.js","shapes.js","plan.js"].forEach((name) => require(path.join(__dirname, name)));
const Tab = globalThis.HendrixTab, Plan = globalThis.HendrixPlan, Shapes = globalThis.HendrixShapes;

// ---------- tools ----------
const SCALES = ["Natural Minor","Major","Dorian","Phrygian","Lydian","Mixolydian","Locrian","Harmonic Minor",
  "Melodic Minor","Phrygian Dominant","Double Harmonic Major","Minor Pentatonic","Major Pentatonic","Blues","Whole Tone","Diminished","Chromatic"];
const STRING_NOTE = "Strings are numbered the guitarist's way: 1 is the thinnest/highest, the largest number is the lowest.";
const onOff = (description) => ({ type:"boolean", description });
const tool = (name, description, properties = {}, required = [], readOnly = false) => ({
  name, description,
  inputSchema:{ type:"object", properties, required, additionalProperties:false },
  annotations:{ readOnlyHint:readOnly, destructiveHint:false, openWorldHint:false }
});

const ARTICULATIONS = ["hammer_on","pull_off","slide", ...Tab.MARKS.map(({ id }) => id)];
const BARS = { type:"array", items:{ type:"integer", minimum:1 }, minItems:2, maxItems:2 };

const TOOLS = [
  tool("get_state",
    "See what's on the user's Hendrix guitar fretboard: which screen they're on, tuning, key, scale and its notes, chords in the key, position, " +
    "metronome, the note, interval or chord being played right now, and those played recently, oldest first. Chords are " +
    "recognised by ear, so treat unusual ones as a best guess. " +
    "Also lists the tuning presets available. " + STRING_NOTE, {}, [], true),
  tool("update",
    "Change anything in Hendrix; pass several fields to change them together. If any value is invalid nothing changes. " +
    "Changing the tuning also moves the root to suit it unless you pass a root. Changes to the neck bring the Neck screen up.", {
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
      note_detection:onOff("The microphone. Off means Hendrix hears nothing: no notes on the neck, no visualizer, and nothing kept for save_riff."),
      visualizer_fullscreen:onOff("Make the visualizer fill the screen, or put it back. Browsers only allow true full screen " +
        "just after a click or key press, so it may fill the browser window instead; the reply says which."),
      simple_view:onOff("The simple view hides the controls and enlarges the neck. It comes on by itself while you're in use, so only " +
        "set this when the user asks to see the controls (false) or hide them (true)."),
      midi_controller:onOff("Whether the user's MIDI knobs and pads control Hendrix. By default they stop by themselves while Logic Pro is open; turning this on overrides that."),
      wake_interface:onOff("Loop a tone that keeps the audio interface awake. Loud, so only when asked.")
    }),
  tool("show_shape",
    "Show a chord, arpeggio or run by name, on the neck and as tab. Hendrix works out the frets for the current tuning, so prefer this " +
    "to show_notes whenever the thing has a name. Replaces anything shown before, and the user can press Save to Practice to keep it. For another way to play it, call again with the next `shape`, up to shapes_available. " + STRING_NOTE, {
      kind:{ type:"string", enum:["chord","arpeggio","run"] },
      chord:{ type:"string", maxLength:20, description:"For a chord or arpeggio, e.g. \"E7#9\", \"Am(maj7)\", \"F#m7b5\", \"G5\", \"C/E\"" },
      root:{ type:"string", description:"For a run. Defaults to the current key." },
      scale:{ type:"string", enum:SCALES, description:"For a run. Defaults to the current scale." },
      pattern:{ type:"string", enum:["up","down","up_down","thirds","groups_of_3","groups_of_4"], description:"Order for an arpeggio or run. Default up." },
      position:{ type:"integer", minimum:0, maximum:21, description:"Fret to play near. Defaults to the position shown, or the easiest place." },
      strings:{ ...BARS, description:"Only use these strings, [first, last], e.g. [1, 3] for a three-string sweep" },
      notes_per_string:{ type:"integer", minimum:1, maximum:5, description:"Default 3 for runs in seven-note scales, otherwise whatever is under the hand" },
      shape:{ type:"integer", minimum:1, maximum:99, description:"Which way of playing it, 1 being the easiest or most usual" },
      view:{ type:"string", enum:["both","neck"], description:"Default both the neck and tab" },
      hide_scale:onOff("Hide the scale behind it. Default true.")
    }, ["kind"]),
  tool("show_notes",
    "Put your own notes on the fretboard, over a dimmed scale: a lick, chord shape, arpeggio or target notes. Replaces anything " +
    "shown before. Give exact places in `notes`, or `names` to mark those notes everywhere. Call get_state first if you're " +
    "not sure of the tuning, and check each fret against it. For a lick, set labels to 1, 2, 3… to show the order. " + STRING_NOTE, {
      title:{ type:"string", description:"A short name for it, used if the user saves it", maxLength:80 },
      notes:{ type:"array", maxItems:64, items:{ type:"object", additionalProperties:false, required:["string","fret"], properties:{
        string:{ type:"integer", minimum:1, maximum:8 },
        fret:{ type:"integer", minimum:0, maximum:24 },
        label:{ type:"string", maxLength:3, description:"Text on the marker. Defaults to the note name." },
        emphasis:onOff("Make this one stand out, e.g. the root")
      } } },
      names:{ type:"array", maxItems:12, items:{ type:"string" }, description:"Note names to mark everywhere, e.g. [\"E\",\"G\",\"B\"]. The first stands out." },
      min_fret:{ type:"integer", minimum:0, maximum:24, description:"With `names`, only from this fret" },
      max_fret:{ type:"integer", minimum:0, maximum:24, description:"With `names`, only up to this fret" },
      tab:{ type:"string", enum:["in_order","together"], description:"Also write `notes` as tab: one after another in the order given, or as one chord" },
      hide_scale:onOff("Hide the scale completely instead of dimming it")
    }),
  tool("play_shape",
    "Play what show_shape or show_notes put on the neck, out loud with a plucked string, so the user can hear it and play along. The notes light up as they go. " +
    "It follows the metronome's tempo: set that, or start the metronome, with update. With the metronome running it comes in on beat 1.", {
      action:{ type:"string", enum:["start","stop"] },
      loop:onOff("Repeat it until stopped"),
      notes_per_beat:{ type:"integer", minimum:1, maximum:4, description:"1 quarter notes, 2 eighths, 3 triplets, 4 sixteenths" }
    }, ["action"]),
  tool("clear_notes", "Remove what show_notes put on the fretboard and bring the scale back."),
  tool("practice",
    "Run Find the Note, a fretboard memory drill, on the Practice screen: the markers disappear, Hendrix names a note, and the user finds it on the guitar. " +
    "It checks answers and moves on by itself. Use `notes` to drill weak spots found with practice_report. " + STRING_NOTE, {
      action:{ type:"string", enum:["start","stop","skip","reveal"], description:"start also applies new settings to a running drill" },
      pool:{ type:"string", enum:["all","naturals","scale"], description:"Which notes to ask for" },
      notes:{ type:"array", minItems:2, maxItems:12, items:{ type:"string" }, description:"Ask only for these notes, instead of a pool" },
      where:{ description:"\"anywhere\", \"random\" for a random string each time, or one string number",
        anyOf:[{ type:"string", enum:["anywhere","random"] },{ type:"integer", minimum:1, maximum:8 }] },
      position:{ description:"Keep to one neck position: its first fret, covering four frets (1 also has the open strings). \"any\" for the whole neck",
        anyOf:[{ type:"string", enum:["any"] },{ type:"integer", minimum:1, maximum:21 }] }
    }, ["action"]),
  tool("practice_report",
    "How the user is doing at Find the Note: average time, wrong answers and give-ups for each note and string, slowest first.", {
      days:{ type:"integer", minimum:1, maximum:365, description:"Only look this far back. Default 30." }
    }, [], true),
  tool("get_plan",
    "The user's practice plan: what today is about and its steps, this week day by day, the weekly check, how long they've practiced, and the chord changes they're working on with their best counts. " +
    "Use it for \"what's today's practice?\", and before changing the plan.", {
      date:{ type:"string", description:"Another day, e.g. 2027-01-11. Default today." },
      all_weeks:onOff("Also list every week of the plan")
    }, [], true),
  tool("update_plan",
    "Change the practice plan. Do one thing per call. Everything here can be undone with `undo`, except once another change has been made.", {
      swap:{ type:"array", items:{ type:"string" }, minItems:2, maxItems:2, description:"Two weeks trade theory topics: a date in each, e.g. [\"2027-01-11\",\"2027-01-18\"]. The course, song and fretboard notes stay on their dates." },
      move:{ type:"string", enum:["wait_a_week","back_to_last_week"], description:"For missed time. wait_a_week starts this week's plan next week instead; back_to_last_week does last week's plan now. Later weeks follow until the next catch-up week." },
      check:{ type:"string", enum:["passed","repeat"], description:"How the week's check went. repeat does its theory again next week. `week` picks another week." },
      song:{ type:"string", maxLength:120, description:"The song for this week, or for `week`. \"\" clears it." },
      edit:{ type:"object", additionalProperties:false, description:"Reword `week`. Only what's given changes.", properties:{
        theory:{ type:"object", description:"Any of title, first (the first theory day), second (the second), check, show, ask, as in write_plan" },
        course:{ type:"object", description:"title, and text if it needs one" },
        notes:{ type:"object", description:"title, and ask if Find the Note should be narrowed" } } },
      week:{ type:"string", description:"Any date in the week meant, for check, song and edit. Default this week." },
      undo:onOff("Take back the last change")
    }),
  tool("write_plan",
    "Write a whole new practice plan, replacing the one there is (the old one is kept in a folder). Only when the user asks for a new plan; use update_plan for changes. " +
    "Each week has a theory topic, a course item, what to drill for fretboard notes, and a song.", {
      title:{ type:"string", maxLength:120 },
      starts:{ type:"string", description:"A Monday, e.g. 2027-01-04. Weeks follow on from it." },
      days:{ type:"array", minItems:7, maxItems:7, description:"What each day is for, Monday first", items:{ type:"object", additionalProperties:false, required:["steps"], properties:{
        label:{ type:"string", description:"e.g. \"Theory, riff and check\"" },
        focus:{ type:"string", enum:["theory","course","notes","song","other"] },
        part:{ type:"string", enum:["first","second"], description:"Which half of the theory topic the day uses" },
        steps:{ type:"array", maxItems:12, description:"Empty for a day off", items:{ type:"object", additionalProperties:false, required:["kind","minutes"], properties:{
          kind:{ type:"string", enum:Object.keys(Plan.KINDS), description:"notes runs Find the Note, changes runs the chord change drill" },
          minutes:{ type:"integer", minimum:1, maximum:240 }, title:{ type:"string" }, text:{ type:"string" } } } } } } },
      weeks:{ type:"array", minItems:1, maxItems:260, items:{ type:"object", additionalProperties:false, properties:{
        theory:{ type:"object", description:"{ title, unit, first, second, check, catch_up, show, ask }. Weeks with the same unit are grouped. catch_up marks a spare week that a moved plan can use up. " +
          "show puts notes on the neck: { names:[first stands out], strings:[1 is thinnest], max_fret }" },
        course:{ type:"object", description:"{ title, text, catch_up }" },
        notes:{ type:"object", description:"{ title, text, catch_up, ask:{ pool:all|naturals|scale, or names:[…], strings:[1 is thinnest] } }" },
        song:{ type:"string" }, idea:{ type:"string", description:"What kind of song would go with this week" } } } }
    }, ["starts","days","weeks"]),
  tool("practice_session",
    "Run a day's practice on the Practice screen: a timer for each step, with the neck, Find the Note or the chord change drill as the step needs.", {
      action:{ type:"string", enum:["start","pause","resume","done","stop"], description:"done finishes the step and goes on to the next. stop leaves, keeping the time so far." },
      date:{ type:"string", description:"With start: another day's practice. Default today." },
      step:{ type:"integer", minimum:1, maximum:12, description:"With start: the step to begin at. Default the first one not done." }
    }, ["action"]),
  tool("chord_changes",
    "The chord change drill: two chords, one change a bar with the metronome, a minute at a time. Hendrix listens for clean switches, speeds up after 8 in a row and slows down after 3 misses. " +
    "Also keeps the list of pairs. The user likes some pairs more than others, so check the list with get_plan before adding. " + STRING_NOTE, {
      action:{ type:"string", enum:["start","stop","add_one","add","remove"], description:"start begins a minute. add_one counts a clean switch Hendrix missed. add and remove change the list." },
      from:{ type:"string", maxLength:20, description:"The first chord, e.g. \"Gdim(add9)\". With start, leave both out to go on with the last pair." },
      to:{ type:"string", maxLength:20 },
      from_shape:{ type:"array", minItems:2, maxItems:8, items:{ type:"object" }, description:"With add: exactly how to play it, [{ string, fret }]. Without it Hendrix picks a shape for the tuning." },
      to_shape:{ type:"array", minItems:2, maxItems:8, items:{ type:"object" } },
      group:{ type:"string", maxLength:60, description:"With add: the heading it goes under" },
      why:{ type:"string", maxLength:120, description:"With add: a few words on what makes it worth playing" },
      tempo:{ type:"integer", minimum:30, maximum:200, description:"BPM to go on from, for \"slow it down\". Works in the middle of a round." }
    }, ["action"]),
  tool("record_riff",
    "Record a riff on purpose, for when the user says they're about to play one: start when they're ready, stop to save it. " +
    "For something they've already played, use save_riff. Stops and saves by itself after ten minutes.", {
      action:{ type:"string", enum:["start","stop","discard"], description:"stop saves it, discard doesn't" },
      name:{ type:"string", maxLength:100, description:"With stop. Leave out unless the user gives one: it gets a random working title, which is in the reply" },
      notes:{ type:"string", maxLength:4000, description:"With stop. Anything worth remembering, e.g. how it's played" }
    }, ["action"]),
  tool("save_riff",
    "Save what the user just played (the last minute or two, with video if a camera is on), or the recording if one is being made. Use it as soon as they say something " +
    "like \"save that\". Hendrix always keeps the last minute or two while its microphone is on, so there's nothing to turn on first.", {
      name:{ type:"string", maxLength:100, description:"Leave out unless the user gives one: it gets a random working title, which is in the reply" },
      notes:{ type:"string", maxLength:4000, description:"Anything worth remembering, e.g. how it's played" }
    }),
  tool("list_riffs", "The user's saved riffs, newest first, with name, notes, date, tuning and tempo. " +
    "`likely_key` is worked out from the notes (missing until a riff has been opened once); `set_to` is only what Hendrix was showing at the time.", {
      search:{ type:"string", description:"Only riffs with this in the name, notes, tuning or key" }
    }, [], true),
  tool("get_riff", "One saved riff in full, with the notes and chords Hendrix heard and when (seconds from the start). " +
    "`loop` is the part that matters; the rest is whatever came before it. `tab` is a draft of the loop: the pitches come from " +
    "the recording, but the strings and frets are a guess at the easiest fingering unless marked fixed, so the user should check them " +
    "against the video. An m under a note means it was palm muted, and h7, p5 and /7 or \\5 are a hammer-on, a pull-off and slides. `articulations` in tab_notes has the rest. `comments` are corrections the user left on particular notes: make them with update_tab, then resolve them, and ask if one isn't clear. `tab_notes` lists what's in it, numbered for update_tab. " + STRING_NOTE,
    { id:{ type:"string" } }, ["id"], true),
  tool("update_riff", "Rename a saved riff or replace its notes.", {
      id:{ type:"string" }, name:{ type:"string", maxLength:100 }, notes:{ type:"string", maxLength:4000 }
    }, ["id"]),
  tool("update_tab", "Correct a riff's tab. When a note is moved to another string, the notes around it are re-fingered to suit, " +
    "so fix one or two and look again before fixing more. Bars can be trimmed off or deleted too, which cuts the video and sound to match and takes a few seconds; the original is kept. " +
    "Returns the new tab, with its bars numbered from 1 again. " + STRING_NOTE, {
      id:{ type:"string" },
      keep_bars:{ ...BARS, description:"Trim the riff to just these bars: [first, last]" },
      trim_to_loop:onOff("Trim the riff to just its loop, the part the tab covers"),
      delete_bars:{ ...BARS, description:"Delete these bars, [first, last], and close the gap" },
      restore_bars:onOff("Bring back everything trimmed or deleted, keeping corrections to the tab"),
      tempo:{ type:"number", minimum:30, maximum:400, description:"BPM. Halve or double it if the rhythm is right but written too fast or slow." },
      beat_one:{ type:"number", description:"A time in seconds where a bar starts" },
      beats:{ type:"integer", minimum:1, maximum:12, description:"Beats per bar" },
      feel:{ type:"string", enum:["straight","triplet"] },
      resolve_comments:{ type:"array", maxItems:200, items:{ type:"integer", minimum:0 }, description:"Numbers of the user's comments you've dealt with, to clear them" },
      notes:{ type:"array", maxItems:200, items:{ type:"object", additionalProperties:false, required:["note"], properties:{
        note:{ type:"integer", minimum:0, description:"Its number in tab_notes" },
        frets:{ type:"array", minItems:1, maxItems:8, description:"Exactly where it's played", items:{ type:"object", additionalProperties:false,
          required:["string","fret"], properties:{ string:{ type:"integer", minimum:1, maximum:8 }, fret:{ type:"integer", minimum:0, maximum:24 } } } },
        remove:onOff("Take it out of the tab"),
        palm_mute:onOff("Whether it's palm muted"),
        articulations:{ type:"array", maxItems:12, items:{ type:"string", enum:ARTICULATIONS }, description:"Every way it's played, replacing what was there; [] for plainly picked. " +
          "hammer_on, pull_off and slide go on the note they land on, and come from the note before it on the same string: whether it's a hammer-on or a pull-off follows from the frets." },
        automatic:onOff("Undo earlier corrections to where it's played")
      } } }
    }, ["id"]),
  tool("open_riff", "Open a saved riff on the Riffs screen and play it on a loop, following along on the neck and in its tab. " +
    "Also changes the speed or loop of the one that's open.", {
      id:{ type:"string" },
      speed:{ type:"number", minimum:0.25, maximum:1, description:"1 is full speed. The pitch stays the same." },
      from:{ type:"number", minimum:0, description:"Loop start, in seconds" },
      to:{ type:"number", minimum:0, description:"Loop end, in seconds" },
      play:onOff("Default true")
    }, ["id"]),
  tool("close_riff", "Stop playback, put the riff away and go back to the neck, when the user is done with a riff or asks to close or hide " +
    "playback. The tuning and key they had before come back. Nothing is deleted. To only pause, use open_riff with play false."),
  tool("open_page", "Open Hendrix in the user's default browser. Only needed when another tool says it isn't open.")
];

const INSTRUCTIONS =
  "Hendrix is the user's guitar fretboard app, open in a browser tab. They're usually holding a guitar and talking to you, " +
  "so act right away and keep replies to a sentence or two. When explaining something on the neck, show it with show_shape " +
  "(chords, arpeggios and runs by name) or show_notes rather than reading out fret numbers. Users may call you Hendrix.";

// ---------- open tabs ----------
const tabs = new Map();      // client id -> { res, activeAt }
const waiting = new Map();   // call id -> { resolve, reject, timer }

function currentTab(){
  let best = null;
  for(const tab of tabs.values()) if(!best || tab.activeAt > best.activeAt) best = tab;
  return best;
}
function callPage(name, args, wait = 8000){
  const tab = currentTab();
  if(!tab) return Promise.reject(new Error("Hendrix isn't open in a browser. Use open_page, wait a moment, then try again."));
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error("Hendrix didn't answer. The tab may be asleep: ask the user to click on it."));
    }, wait);
    waiting.set(id, { resolve, reject, timer });
    tab.res.write(`data: ${JSON.stringify({ id, name, args })}\n\n`);
  });
}

const tell = (tab, name, args = {}) => tab.res.write(`data: ${JSON.stringify({ id:null, name, args })}\n\n`);
// Lets the page the user is looking at know Claude is in use; it simplifies itself.
function tellCurrent(name){
  const tab = currentTab();
  if(tab) tell(tab, name);
}
// The page's light shows the name of the assistant that used Hendrix last. One that has only just
// connected takes its place once the other has been quiet as long as the page's simple view waits.
const QUIET = 15*60000;
let assistant = null, assistantUsedAt = 0;
function noteAssistant(name, using){
  if(!using && Date.now() - assistantUsedAt < QUIET) return;
  if(using) assistantUsedAt = Date.now();
  if(name === assistant) return;
  assistant = name;
  for(const tab of tabs.values()) tell(tab, "assistant", { name });
}
// Pages stop listening to the MIDI controller while Logic is open, so they're told when that changes.
let logicOpen = false, logicTimer = null;
function checkLogic(){
  if(logicTimer || !tabs.size) return;
  logicTimer = setTimeout(() => { logicTimer = null; checkLogic(); }, 3000);
  execFile("/usr/bin/pgrep", ["-x", "Logic Pro"], (err) => {      // it fails when there's no such program
    if(!err === logicOpen) return;
    logicOpen = !err;
    for(const tab of tabs.values()) tell(tab, "logic_open", { open:logicOpen });
  });
}

async function callTool(name, args){
  if(name === "list_riffs"){
    const want = String(args.search || "").toLowerCase();
    const riffs = (await listRiffs()).map(({ events, chords, loop, tab, open_midi, tuning_notes, root, scale, ...rest }) => ({ ...rest, set_to:`${root} ${scale}`, ...(tab ? { likely_key:Tab.keyText(Tab.findKey(tab, loop[0], loop[1])), comments_to_fix:(tab.comments || []).length || undefined } : {}) }))
      .filter((r) => !want || JSON.stringify([r.name, r.notes, r.tuning, r.set_to, r.likely_key]).toLowerCase().includes(want));
    return { count:riffs.length, riffs:riffs.slice(0, 100) };
  }
  if(name === "get_riff"){
    const { tab, open_midi, ...riff } = await readRiff(args.id);
    const { root, scale, ...rest } = riff;
    return { ...rest, set_to:`${root} ${scale}`, ...describeTab({ ...riff, tab, open_midi }) };
  }
  if(name === "update_riff"){
    const { events, chords, tab, ...riff } = await updateRiff(args.id, { name:args.name, notes:args.notes });
    tellPages(args.id);
    return riff;
  }
  if(name === "update_tab"){
    const riff = await readRiff(args.id);
    if([args.keep_bars, args.trim_to_loop, args.delete_bars, args.restore_bars].filter(Boolean).length > 1) throw new Error("Do one of keep_bars, trim_to_loop, delete_bars and restore_bars at a time.");
    correctTab(riff, args);
    const pieces = args.trim_to_loop ? [riff.loop] : barPieces(riff, args);       // before saving anything, so a wrong bar number changes nothing
    let result = await updateRiff(args.id, { tab:riff.tab });
    if(pieces) result = await cutRiff(args.id, pieces);
    if(args.restore_bars && riff.pieces) result = await uncutRiff(args.id, true);
    tellPages(args.id);
    return describeTab(result);
  }
  if(name === "get_plan") return describePlan(await practiceState(), args);
  if(name === "update_plan") return updatePlan(args);
  if(name === "write_plan") return describePlan(await changePractice("write", { plan:args }), {});
  if(name === "chord_changes" && (args.action === "add" || args.action === "remove")){
    const now = await changePractice(args.action === "add" ? "add_change" : "remove_change", args.action === "add" ?
      { from:{ name:args.from, shape:args.from_shape }, to:{ name:args.to, shape:args.to_shape }, group:args.group, why:args.why } : { from:args.from, to:args.to });
    return { chord_changes:now.record.changes.map(describePair) };
  }
  if(name === "save_riff" || name === "record_riff") return callPage(name, args, 60000);
  if(name === "open_riff") return callPage(name, { ...args, riff:await readRiff(args.id) });
  if(name !== "open_page") return callPage(name, args);
  if(currentTab()) return { message:"Hendrix is already open." };
  await new Promise((resolve, reject) => execFile("open", [URL_BASE], (err) => err ? reject(err) : resolve()));
  for(let i = 0; i < 40 && !currentTab(); i++) await new Promise((r) => setTimeout(r, 200));
  if(!currentTab()) throw new Error("The browser was asked to open Hendrix, but the page hasn't connected yet.");
  return { message:"Hendrix is open. Browsers block sound until the user clicks on the page once." };
}

// ---------- MCP (streamable HTTP; assistants.js has the sessions) ----------
const VERSIONS = ["2025-06-18","2025-03-26","2024-11-05"];

async function handleRpc(msg, caller){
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
      noteAssistant(caller, true);
      tellCurrent("claude_active");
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
      if(size > 1e7){ reject(new Error("Too large")); req.destroy(); } else parts.push(c);
    });
    req.on("end", () => { try{ resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))); }catch(e){ reject(new Error("Invalid JSON")); } });
    req.on("error", reject);
  });
}

const TYPES = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".svg":"image/svg+xml",
  ".png":"image/png", ".webp":"image/webp", ".gz":"application/gzip",
  ".wasm":"application/wasm", ".flac":"audio/flac", ".nam":"application/json; charset=utf-8", ".json":"application/json; charset=utf-8" };
const FILES = new Set(["index.html","pitch.js","chords.js","listen.js","shapes.js","guitar.js","sampler.js","riffs.js","tab.js","plan.js","midi-map.js","favicon.svg"]);
const HISTORY = /^evolution\/(index\.html|data\.js|shots\/[\w-]+\.webp)$/;      // the flip book in Settings
const GUITAR = /^guitar\/(engine|amps|notes)\/[\w-]+\.(js|wasm|nam|json|flac)$/;

function serveFile(req, res, pathname){
  const name = pathname.slice(1).replace(/^$|^evolution\/$/, "$&index.html");
  if(!FILES.has(name) && !HISTORY.test(name) && !GUITAR.test(name)) return send(res, 404, "Not found");
  const file = path.join(ROOT, name);
  fs.stat(file, (err, stat) => {
    if(err) return send(res, err.code === "ENOENT" ? 404 : 500, `Can't read ${name}: ${err.code}`);
    const modified = stat.mtime.toUTCString();
    // Always re-checked, so edits show up on reload, but unchanged files aren't resent.
    const headers = { "Content-Type":TYPES[path.extname(name)], "Cache-Control":"no-cache", "Last-Modified":modified,
      "Cross-Origin-Resource-Policy":"same-origin" };      // another website can't load these, as a script for one
    if(req.headers["if-modified-since"] === modified){ res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, { ...headers, "Content-Length":stat.size });
    if(req.method === "HEAD") return res.end();
    fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
  });
}

// ---------- riffs ----------
// Each riff is a folder in ~/Movies/Hendrix Riffs holding riff.json, the video (or
// just the sound) and the DI, all ordinary files that open without Hendrix.
const RIFFS = process.env.HENDRIX_RIFFS || path.join(os.homedir(), "Movies", "Hendrix Riffs");
const RIFF_ID = /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( \d+)?$/;
const MEDIA = { "video.mp4":"video/mp4", "video.webm":"video/webm", "sound.m4a":"audio/mp4", "sound.webm":"audio/webm", "di.wav":"audio/wav" };
const fsp = fs.promises;

function riffDir(id){
  if(typeof id !== "string" || !RIFF_ID.test(id)) throw new Error("There's no riff with that id.");
  return path.join(RIFFS, id);
}
async function readRiff(id){
  const dir = riffDir(id);
  try{ return { ...JSON.parse(await fsp.readFile(path.join(dir, "riff.json"), "utf8")), id }; }
  catch(err){ throw new Error(err.code === "ENOENT" ? "There's no riff with that id." : `Can't read that riff: ${err.message}`); }
}
async function writeRiff(id, riff){
  const file = path.join(riffDir(id), "riff.json");
  await fsp.writeFile(file + ".part", JSON.stringify(riff, null, 1));
  await fsp.rename(file + ".part", file);
}
async function listRiffs(){
  let names;
  try{ names = await fsp.readdir(RIFFS); }catch(err){ if(err.code === "ENOENT") return []; throw err; }
  const riffs = await Promise.all(names.filter((n) => RIFF_ID.test(n)).sort().reverse().map((n) => readRiff(n).catch(() => null)));
  return riffs.filter((r) => r && r.media);   // no media means the save never finished
}
async function createRiff(riff){
  const d = new Date(), two = (n) => String(n).padStart(2, "0");
  const base = `${d.getFullYear()}-${two(d.getMonth()+1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
  await fsp.mkdir(RIFFS, { recursive:true });
  for(let n = 1; ; n++){
    const id = n === 1 ? base : `${base} ${n}`;
    try{ await fsp.mkdir(path.join(RIFFS, id)); }catch(err){ if(err.code === "EEXIST") continue; throw err; }
    const { media, di, ...rest } = riff;
    await writeRiff(id, { ...rest, created:d.toISOString() });
    return { id };
  }
}
async function updateRiff(id, change){
  const riff = await readRiff(id);
  if(typeof change.name === "string" && change.name.trim()) riff.name = change.name.trim().slice(0, 100);
  if(typeof change.notes === "string") riff.notes = change.notes.slice(0, 4000);
  if(change.tab !== undefined) riff.tab = checkTab(change.tab);
  if(Array.isArray(change.loop) && change.loop.length === 2 && change.loop.every(Number.isFinite)) riff.loop = change.loop;
  const { id:_, ...rest } = riff;
  await writeRiff(id, rest);
  return riff;
}
async function receiveMedia(req, id, name){
  const riff = await readRiff(id), file = path.join(riffDir(id), name);
  try{ await pipeline(req, fs.createWriteStream(file + ".part")); }
  catch(err){ await fsp.rm(file + ".part", { force:true }); throw err; }
  await fsp.rename(file + ".part", file);
  if(name === "di.wav") riff.di = name; else riff.media = name;
  const { id:_, ...rest } = riff;
  await writeRiff(id, rest);
}
function checkTab(tab){
  const num = Number.isFinite, ok = tab && num(tab.tempo) && tab.tempo >= 30 && tab.tempo <= 400 && num(tab.start) &&
    (tab.feel === 3 || tab.feel === 4) && Number.isInteger(tab.beats) && tab.beats >= 1 && tab.beats <= 12 &&
    Array.isArray(tab.notes) && tab.notes.length <= 20000 && tab.notes.every((n) => n && num(n.t) && num(n.d) && Array.isArray(n.midis) &&
      n.midis.every(Number.isInteger) && (!n.at || (Array.isArray(n.at) && n.at.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isInteger)))) &&
      (n.join === undefined || [null, "legato", "slide"].includes(n.join)) && (n.marks === undefined || (Array.isArray(n.marks) && n.marks.every((m) => Tab.MARKS.some(({ id }) => id === m)))));
  const cuts = tab && tab.cuts;
  if(cuts !== undefined && !(Array.isArray(cuts) && cuts.length <= 200 && cuts.every((c) => Array.isArray(c) && c.length === 2 && c.every(num) && c[1] > c[0])))
    throw new Error("That isn't a valid tab.");
  const said = tab && tab.comments, times = (list) => Array.isArray(list) && list.length <= 5000 && list.every(num);
  if(!ok || (said !== undefined && !(Array.isArray(said) && said.length <= 200 && said.every((c) => c && times(c.at) && typeof c.text === "string" && c.text.length <= 500))))
    throw new Error("That isn't a valid tab.");
  return tab;
}
// A note moved by hand remembers when it was heard, which has to follow any trim.
const heardAt = (n, moved) => n.heardAt === undefined ? n : { ...n, heardAt:moved(n.heardAt) };
const NOTE_NAMES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
const pitch = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);
function describeTab(riff){
  const { tab, open_midi:open } = riff;
  if(!tab) return { tab:null, tab_note:"No tab yet. Use open_riff: the page writes it the first time a riff is opened, which takes a few seconds." };
  const plan = Tab.layout(tab, open, tab.beats, riff.loop[0], riff.loop[1]);
  return {
    tab:Tab.text(tab, open, riff.tuning_notes, tab.beats, riff.loop[0], riff.loop[1]),
    likely_key:Tab.keyText(Tab.findKey(tab, riff.loop[0], riff.loop[1])),
    tab_tempo:tab.tempo, tab_tempo_certain:!!(tab.sure || tab.fixed), beats_per_bar:tab.beats, feel:tab.feel === 3 ? "triplet" : "straight",
    comments:(tab.comments || []).map((c, i) => ({ comment:i, text:c.text, notes:c.at.map((t) => tab.notes.findIndex((n) => !n.gone && Math.abs(n.t - t) < .03)).filter((n) => n >= 0) })),
    tab_notes:plan.bars.flatMap((bar) => bar.items.map((n) => ({
      note:n.index, bar:bar.number, beat:Math.round((1 + n.slot / tab.feel) * 100) / 100, time:Math.round(n.t * 100) / 100,
      pitches:n.midis.map(pitch), frets:n.shape.map(([s, fret]) => ({ string:open.length - s, fret })), palm_mute:n.pm || undefined, articulations:articulationsOf(n), fixed:n.fixed || undefined
    })))
  };
}
function articulationsOf(n){
  const all = [...(n.link ? [{ hammer:"hammer_on", pull:"pull_off", slide:"slide" }[n.link.how]] : []), ...n.marks];
  return all.length ? all : undefined;
}
function articulate(note, all){
  const wrong = all.find((id) => !ARTICULATIONS.includes(id));
  if(wrong !== undefined) throw new Error(`There's no articulation called ${wrong}. Use ${ARTICULATIONS.join(", ")}.`);
  note.join = all.includes("slide") ? "slide" : all.includes("hammer_on") || all.includes("pull_off") ? "legato" : null;
  note.marks = [];
  for(const { id } of Tab.MARKS) if(all.includes(id)) Tab.mark(note, id, true);
}
function correctTab(riff, args){
  const { tab, open_midi:open } = riff;
  if(!tab) throw new Error("This riff has no tab yet. Open it with open_riff first.");
  if(args.tempo !== undefined){ tab.tempo = args.tempo; tab.fixed = true; }
  if(args.beat_one !== undefined){ tab.start = args.beat_one; tab.fixed = true; }
  if(args.beats !== undefined) tab.beats = args.beats;
  if(args.feel !== undefined){ tab.feel = args.feel === "triplet" ? 3 : 4; tab.fixed = true; }
  for(const fix of args.notes || []){
    const n = tab.notes[fix.note];
    if(!n) throw new Error(`There's no note ${fix.note} in this tab.`);
    if(fix.remove) n.gone = true;
    if(fix.automatic) Tab.unplace(n);
    if(fix.palm_mute !== undefined){ n.pm = fix.palm_mute; n.pmFixed = true; }
    if(fix.articulations) articulate(n, fix.articulations);
    if(fix.frets){
      const at = fix.frets.map(({ string, fret }) => [open.length - string, fret]).sort((a, b) => a[0] - b[0]);
      if(at.some(([s, fret]) => !(s >= 0 && s < open.length && fret >= 0 && fret <= 24)) || new Set(at.map((p) => p[0])).size !== at.length)
        throw new Error(`Note ${fix.note}: this guitar has strings 1 to ${open.length}, frets 0 to 24, and one note per string.`);
      Tab.place(n, at, open);
      delete n.gone;
    }
  }
  if(args.restore_bars) delete tab.cuts;
  if(args.resolve_comments) tab.comments = (tab.comments || []).filter((c, i) => !args.resolve_comments.includes(i));
}
// The parts of the recording to keep for keep_bars or delete_bars.
function barPieces(riff, args){
  const name = args.delete_bars ? "delete_bars" : "keep_bars", range = args[name];
  if(!range) return null;
  const { bars } = Tab.layout(riff.tab, riff.open_midi, riff.tab.beats, riff.loop[0], riff.loop[1]), [i, j] = range;
  if(!(i >= 1 && j >= i && j <= bars.length)) throw new Error(`${name}: this tab has bars 1 to ${bars.length}.`);
  if(args.delete_bars && i === 1 && j === bars.length) throw new Error("That's every bar in the tab.");
  return Tab.pieces(riff.duration, bars[i-1].from, bars[j-1].to, !!args.delete_bars);
}
// Lets open pages know a riff was changed from outside.
function tellPages(id){
  for(const tab of tabs.values()) tab.res.write(`data: ${JSON.stringify({ id:null, name:"riff_changed", args:{ id } })}\n\n`);
}
// Cuts a riff down to [from, to] seconds. macOS's own avconvert does it without
// re-encoding. Nothing is replaced until every new file is ready.
async function trimRiff(id, { from, to }){
  const riff = await readRiff(id), dir = riffDir(id);
  if(!(Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to - from >= .5 && from < riff.duration)) throw new Error("That's not a part of this riff.");
  to = Math.min(to, riff.duration);
  const ready = [], temp = (name) => path.join(dir, "trimmed-" + name);
  try{
    await cutMedia(path.join(dir, riff.media), temp(riff.media), [[from, to]]);
    ready.push(riff.media);
    if(riff.di){
      const wav = await fsp.readFile(path.join(dir, riff.di)), rate = wav.readUInt32LE(24);
      const cut = wav.subarray(44 + Math.round(from*rate)*2, 44 + Math.round(to*rate)*2), head = Buffer.from(wav.subarray(0, 44));
      head.writeUInt32LE(36 + cut.length, 4); head.writeUInt32LE(cut.length, 40);
      await fsp.writeFile(temp(riff.di), Buffer.concat([head, cut]));
      ready.push(riff.di);
    }
  }catch(err){
    for(const name of [riff.media, riff.di]) if(name) await fsp.rm(temp(name), { force:true });
    throw err;
  }
  for(const name of ready) await fsp.rename(temp(name), path.join(dir, name));
  const shift = (t) => Math.round((t - from) * 1000) / 1000, length = Math.round((to - from) * 100) / 100;
  const move = (list) => (list || []).map((e) => ({ ...e, t:shift(e.t) })).filter((e) => e.t + e.d > 0 && e.t < length);
  riff.duration = length;
  riff.events = move(riff.events); riff.chords = move(riff.chords);
  if(riff.loop) riff.loop = [Math.max(0, shift(riff.loop[0])), Math.min(length, shift(riff.loop[1]))];
  if(!riff.loop || riff.loop[1] - riff.loop[0] < .3) riff.loop = [0, length];
  if(riff.tab) riff.tab = { ...riff.tab, start:shift(riff.tab.start), range:riff.tab.range && riff.tab.range.map(shift), notes:move(riff.tab.notes).map((n) => heardAt(n, shift)),
    cuts:(riff.tab.cuts || []).map((c) => c.map(shift)), comments:(riff.tab.comments || []).map((c) => ({ ...c, at:c.at.map(shift) })) };
  const { id:_, ...rest } = riff;
  await writeRiff(id, rest);
  return riff;
}
// ----- trimming that can be undone -----
// The first time a riff is trimmed by hand, its recording goes in an Original folder
// beside it, along with history.json: the riff as it was before each trim. Every cut is
// made from the original, so trimming again never loses quality. `pieces` in a riff are
// the parts of the original it's made of, in seconds.
const CUTTER = path.join(os.homedir(), "Library/Application Support/Hendrix/HendrixCut");
const run = (file, args) => new Promise((resolve, reject) => execFile(file, args, { timeout:180000 },
  (err, _, said) => err ? reject(new Error("The recording couldn't be cut" + (said && said.trim() ? ": " + said.trim().slice(0, 200) : "."))) : resolve()));
const span = (pieces) => pieces.reduce((sum, [a, b]) => sum + b - a, 0);
// A time before cutting -> after. Times in a removed part land on the join.
function through(pieces, t){
  let out = 0;
  for(let i = 0; i < pieces.length; i++){
    const [a, b] = pieces[i];
    if(t < a && i > 0) return out;
    if(t <= b || i === pieces.length - 1) return out + t - a;
    out += b - a;
  }
  return out;
}
function back(pieces, t){
  for(let i = 0; i < pieces.length; i++){
    const [a, b] = pieces[i];
    if(t < b - a || i === pieces.length - 1) return a + t;
    t -= b - a;
  }
}
// What `inner`, cut out of the result of `outer`, is in the original.
function nest(outer, inner){
  const out = [];
  for(const [from, to] of inner){
    let at = 0;
    for(const [a, b] of outer){
      const lo = Math.max(from, at), hi = Math.min(to, at + b - a), last = out[out.length - 1];
      if(hi - lo > .001){
        const piece = [a + lo - at, a + hi - at];
        if(last && Math.abs(last[1] - piece[0]) < .002) last[1] = piece[1]; else out.push(piece);
      }
      at += b - a;
    }
  }
  return out.map((p) => p.map((t) => Math.round(t * 1000) / 1000));
}
async function cutMedia(from, to, pieces, cut = cutFile){
  const media = await fsp.readFile(from), even = path.join(path.dirname(to), "even-" + path.basename(from));
  if(!spaceFrames(media)) return cut(from, to, pieces);
  try{ await fsp.writeFile(even, media); await cut(even, to, pieces); } finally { await fsp.rm(even, { force:true }); }
}
async function cutFile(from, to, pieces){
  if(pieces.length === 1) await run("/usr/bin/avconvert", ["--source", from, "--output", to, "--preset", "PresetPassthrough",
    "--start", pieces[0][0].toFixed(3), "--duration", (pieces[0][1] - pieces[0][0]).toFixed(3), "--replace"]);
  else {
    if(!fs.existsSync(CUTTER)) throw new Error("Taking out the middle needs a helper: run scripts/build-cut.sh.");
    await run(CUTTER, [from, to, ...pieces.flat().map((t) => t.toFixed(3))]);
  }
  if(!(await fsp.stat(to)).size) throw new Error("The recording couldn't be cut.");
}
async function cutDI(from, to, pieces){
  const wav = await fsp.readFile(from), rate = wav.readUInt32LE(24), fade = Math.round(rate * .004);
  const parts = pieces.map(([a, b], k) => {
    const part = Buffer.from(wav.subarray(44 + Math.round(a*rate)*2, 44 + Math.round(b*rate)*2)), n = part.length >> 1;
    for(let i = 0; i < Math.min(fade, n); i++){
      if(k > 0) part.writeInt16LE(Math.round(part.readInt16LE(i*2) * i/fade), i*2);
      if(k < pieces.length - 1) part.writeInt16LE(Math.round(part.readInt16LE((n-1-i)*2) * i/fade), (n-1-i)*2);
    }
    return part;
  });
  const data = Buffer.concat(parts), head = Buffer.from(wav.subarray(0, 44));
  head.writeUInt32LE(36 + data.length, 4); head.writeUInt32LE(data.length, 40);
  await fsp.writeFile(to, Buffer.concat([head, data]));
}
const originals = (id) => path.join(riffDir(id), "Original");
async function readHistory(id){
  try{ return JSON.parse(await fsp.readFile(path.join(originals(id), "history.json"), "utf8")); }
  catch(err){ if(err.code === "ENOENT") return []; throw err; }
}
async function writeHistory(id, history){
  const file = path.join(originals(id), "history.json");
  await fsp.writeFile(file + ".part", JSON.stringify(history));
  await fsp.rename(file + ".part", file);
}
// Makes a riff's files afresh from `pieces` of its original, or puts the original back if
// that's all of it. `ready` runs once they're made, just before they replace the old ones.
async function remake(id, riff, pieces, ready){
  const dir = riffDir(id), kept = fs.existsSync(path.join(originals(id), riff.media)) ? originals(id) : dir;
  const files = [riff.media, riff.di].filter(Boolean), temp = (name) => path.join(dir, "trimmed-" + name);
  try{
    for(const name of files){
      if(!pieces) await fsp.copyFile(path.join(kept, name), temp(name));
      else if(name === riff.di) await cutDI(path.join(kept, name), temp(name), pieces);
      else await cutMedia(path.join(kept, name), temp(name), pieces);
    }
    await ready();
  }catch(err){
    for(const name of files) await fsp.rm(temp(name), { force:true });
    throw err;
  }
  for(const name of files) await fsp.rename(temp(name), path.join(dir, name));
}
const cutting = new Set();
async function oneAtATime(id, work){
  if(cutting.has(id)) throw new Error("This riff is already being trimmed.");
  cutting.add(id);
  try{ return await work(); } finally { cutting.delete(id); }
}
const save = async (id, riff) => { const { id:_, ...rest } = riff; await writeRiff(id, rest); return riff; };

// Leaves only `pieces`, [[from, to], …] in seconds, of a riff and everything known about it.
function cutRiff(id, pieces){
  return oneAtATime(id, async () => {
    const before = await readRiff(id), length = before.duration;
    checkPieces(pieces, length);
    // Bars that were only hidden, because the recording couldn't be cut then, go too.
    for(const [a, b] of before.tab && before.tab.cuts || [])
      pieces = pieces.flatMap(([from, to]) => [[from, Math.min(to, a)], [Math.max(from, b), to]].filter((p) => p[1] - p[0] > .001));
    if(!pieces.length || span(pieces) < .5) throw new Error("That would leave almost nothing.");
    const whole = nest(before.pieces || [[0, length]], pieces), history = await readHistory(id);
    let riff;
    await remake(id, before, whole, async () => {
      if(!history.length){
        await fsp.mkdir(originals(id), { recursive:true });
        for(const name of [before.media, before.di]) if(name) await fsp.copyFile(path.join(riffDir(id), name), path.join(originals(id), name));
      }
      riff = await readRiff(id);                           // the name or notes may have changed meanwhile
      await writeHistory(id, history.concat([riff]));
    });
    const t = (x) => Math.round(through(pieces, x) * 1000) / 1000, inside = (x) => pieces.some(([a, b]) => x >= a && x < b), end = Math.round(span(pieces) * 100) / 100;
    const move = (list) => (list || []).filter((e) => inside(e.t) || inside(e.t + e.d - .01)).map((e) => ({ ...e, t:t(e.t), d:Math.round((t(e.t + e.d) - t(e.t)) * 1000) / 1000 }));
    riff = { ...riff, duration:end, pieces:whole, events:move(riff.events), chords:move(riff.chords) };
    const loop = (riff.loop || [0, length]).map((x) => Math.max(0, Math.min(end, t(x))));
    riff.loop = loop[1] - loop[0] < .3 ? [0, end] : loop;
    if(riff.tab){
      const { cuts, ...tab } = riff.tab;
      riff.tab = { ...tab, start:t(tab.start), range:tab.range && tab.range.map(t), fixed:true,        // the tempo was good enough to cut by
        notes:tab.notes.filter((n) => inside(n.t)).map((n) => ({ ...heardAt(n, t), t:t(n.t), d:Math.max(.02, Math.round((t(n.t + n.d) - t(n.t)) * 1000) / 1000) })),
        comments:(tab.comments || []).map((c) => ({ ...c, at:c.at.filter(inside).map(t) })).filter((c) => c.at.length) };
    }
    return save(id, riff);
  });
}
// Undoes the last trim, or with `all`, every one. Undoing one puts the riff back exactly
// as it was. Undoing all keeps corrections made to the tab since.
function uncutRiff(id, all){
  return oneAtATime(id, async () => {
    const now = await readRiff(id), history = await readHistory(id);
    if(!history.length) throw new Error("This riff hasn't been trimmed.");
    const was = all ? history[0] : history.pop(), first = all || !history.length;
    await remake(id, now, first ? null : was.pieces, async () => { if(!first) await writeHistory(id, history); });
    const riff = { ...was, id, name:now.name, notes:now.notes };
    if(all && riff.tab && now.tab){
      const pieces = now.pieces, { tempo, feel, beats, fixed } = now.tab, near = (t) => riff.tab.notes.findIndex((n) => Math.abs((n.heardAt === undefined ? n.t : n.heardAt) - t) < .012);
      riff.tab = { ...riff.tab, tempo, feel, beats, fixed, start:Math.round(back(pieces, now.tab.start) * 1000) / 1000, notes:riff.tab.notes.slice() };
      delete riff.tab.cuts;
      for(const n of now.tab.notes){
        const t = Math.round(back(pieces, n.t) * 1000) / 1000, moved = n.heardAt !== undefined, i = near(moved ? back(pieces, n.heardAt) : t), was = riff.tab.notes[i];
        if(was) riff.tab.notes[i] = moved ? { ...n, t, d:was.d, heardAt:was.heardAt === undefined ? was.t : was.heardAt } : { ...n, t:was.t, d:was.d };
        else if(n.added) riff.tab.notes.push({ ...n, t });
      }
      riff.tab.notes.sort((a, b) => a.t - b.t);
      const gone = (c) => !c.at.some((t) => pieces.some(([a, b]) => t >= a && t < b));
      riff.tab.comments = (riff.tab.comments || []).filter(gone).concat((now.tab.comments || []).map((c) => ({ ...c, at:c.at.map((t) => Math.round(back(pieces, t) * 1000) / 1000) })));
    }
    await save(id, riff);
    if(first) await fsp.rm(originals(id), { recursive:true, force:true });       // it's back where it was
    return riff;
  });
}
function serveMedia(req, res, id, name){
  const file = path.join(riffDir(id), name);
  fs.stat(file, (err, stat) => {
    if(err) return send(res, 404, "Not found");
    const headers = { "Content-Type":MEDIA[name], "Accept-Ranges":"bytes", "Cache-Control":"no-cache" };
    let start = 0, end = stat.size - 1, status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");   // needed for jumping around in a video
    if(range && (range[1] || range[2])){
      if(range[1]){ start = Number(range[1]); if(range[2]) end = Math.min(end, Number(range[2])); }
      else start = Math.max(0, stat.size - Number(range[2]));
      if(start > end) return send(res, 416, "Out of range", { "Content-Range":`bytes */${stat.size}` });
      status = 206; headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
    }
    res.writeHead(status, { ...headers, "Content-Length":end - start + 1 });
    if(req.method === "HEAD") return res.end();
    const stream = fs.createReadStream(file, { start, end });
    stream.on("error", () => res.destroy()).pipe(res);
    res.on("close", () => stream.destroy());
  });
}
// Part of a riff as a video to share. It's encoded afresh, since a quick cut leaves hidden
// frames at the start that some apps show.
async function clipFile(from, to, pieces){
  if(fs.existsSync(CUTTER)) await run(CUTTER, [from, to, ...pieces.flat().map((t) => t.toFixed(3))]);
  else if(pieces.length > 1) throw new Error("Leaving out the deleted bars needs a helper: run scripts/build-cut.sh.");
  else await run("/usr/bin/avconvert", ["--source", from, "--output", to, "--preset", "PresetHighestQuality",
    "--start", pieces[0][0].toFixed(3), "--duration", (pieces[0][1] - pieces[0][0]).toFixed(3), "--replace"]);
  if(!(await fsp.stat(to)).size) throw new Error("The video couldn't be made.");
}
function checkPieces(pieces, length){
  if(!(Array.isArray(pieces) && pieces.length && pieces.length <= 200 && pieces.every((p, i) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
    p[0] >= 0 && p[1] > p[0] && p[1] <= length + .1 && (!i || p[0] >= pieces[i-1][1])))) throw new Error("That's not a part of this riff.");
}
async function makeClip(id, pieces){
  const riff = await readRiff(id), dir = path.join(riffDir(id), "Clips"), name = fileName(riff);
  if(riff.media !== "video.mp4") throw new Error(/^video/.test(riff.media) ? "Only MP4 recordings can be made into clips, and this one is WebM." : "This riff has no video.");
  checkPieces(pieces, riff.duration);
  await fsp.mkdir(dir, { recursive:true });
  const temp = path.join(dir, `.part-${randomUUID()}.mp4`);
  try{
    await cutMedia(path.join(riffDir(id), riff.media), temp, pieces, clipFile);
    let file = path.join(dir, name + ".mp4");                    // earlier clips are kept
    for(let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${name} ${n}.mp4`);
    await fsp.rename(temp, file);
    if(!process.env.HENDRIX_RIFFS) execFile("/usr/bin/open", ["-R", file], () => {});      // not while testing
    return { saved:path.basename(file) };
  } finally { await fsp.rm(temp, { force:true }); }
}
// Files for Logic or any other DAW, made by the page, in a folder beside the riff.
const EXPORTS = { "di.wav":" DI.wav", "amp.wav":" Amp.wav", "riff.mid":" MIDI.mid" };
const fileName = (riff) => riff.name.replace(/[\/:\\\0-\x1f]/g, "-").replace(/^\.+/, "").trim().slice(0, 80) || "Riff";
async function exportFile(req, id, kind){
  const riff = await readRiff(id), dir = path.join(riffDir(id), "For Logic"), name = fileName(riff);
  await fsp.mkdir(dir, { recursive:true });
  const temp = path.join(dir, ".part-" + kind);
  try{
    await pipeline(req, fs.createWriteStream(temp));
    for(const old of await fsp.readdir(dir)) if(!old.startsWith(".") && old.endsWith(EXPORTS[kind])) await fsp.rm(path.join(dir, old));     // from before a rename
    await fsp.rename(temp, path.join(dir, name + EXPORTS[kind]));
  }catch(err){ await fsp.rm(temp, { force:true }); throw err; }
  return { saved:name + EXPORTS[kind] };
}
// A new Logic project from a cleaned copy of the user's template, with the exported
// files put on its tracks by the Hendrix Logic app (native/HendrixLogic.swift).
const SUPPORT = path.join(os.homedir(), "Library/Application Support/Hendrix");
const LOGIC_APP = path.join(SUPPORT, "Hendrix Logic.app"), TEMPLATE = path.join(SUPPORT, "Riff Template.logicx");
const PROJECTS = process.env.HENDRIX_PROJECTS || path.join(os.homedir(), "Music/Logic");
const TRACKS = [["riff.mid", "Odin Gtrs"], ["di.wav", "Gtr Tracking"], ["amp.wav", "Helix Amp"]];     // the MIDI sets the tempo, so it's first
let logicBusy = false;
async function logicProject(id){
  if(!fs.existsSync(TEMPLATE)) throw Object.assign(new Error("There's no Riff Template.logicx in " + SUPPORT), { status:503 });
  if(!fs.existsSync(LOGIC_APP)) throw Object.assign(new Error("The Hendrix Logic helper isn't installed. Run scripts/build-logic.sh"), { status:503 });
  if(logicBusy) throw Object.assign(new Error("Hendrix is already setting up a project"), { status:409 });
  logicBusy = true;
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), "hendrix-logic-"));
  try{
    const name = fileName(await readRiff(id)), from = path.join(riffDir(id), "For Logic"), jobs = [];
    for(const [kind, track] of TRACKS){
      const file = path.join(from, name + EXPORTS[kind]);
      if(fs.existsSync(file)) jobs.push(file, track);
    }
    if(!jobs.length) throw Object.assign(new Error("Export the riff first"), { status:409 });
    let project = path.join(PROJECTS, name + ".logicx");
    for(let n = 2; fs.existsSync(project); n++) project = path.join(PROJECTS, `${name} ${n}.logicx`);
    await fsp.mkdir(PROJECTS, { recursive:true });
    // cp -p keeps the hidden file extension, which Logic otherwise shows in the window's title.
    await new Promise((resolve, reject) => execFile("/bin/cp", ["-Rp", TEMPLATE, project], (err) => err ? reject(new Error("Couldn't copy the template")) : resolve()));
    const report = path.join(temp, "result.json");
    await new Promise((resolve) => execFile("/usr/bin/open", ["-n", "-W", LOGIC_APP, "--args", report, project, ...jobs], { timeout:300000 }, resolve));
    let result;
    try{ result = JSON.parse(await fsp.readFile(report, "utf8")); }catch(err){ result = { error:"The Hendrix Logic helper stopped" }; }
    if(result.seen){ console.error("Logic:", result.error + "\n" + result.seen.join("\n")); delete result.seen; }
    if(result.error) execFile("/usr/bin/open", [from], () => {});                                     // the rest can be dragged in
    if(result.code === "permission") execFile("/usr/bin/open", ["-a", "Logic Pro", project], () => {});
    return { ...result, project };
  }finally{ logicBusy = false; await fsp.rm(temp, { recursive:true, force:true }); }
}
async function handleRiffs(req, res, pathname){
  let parts;
  try{ parts = pathname.split("/").slice(2).map(decodeURIComponent); }catch(err){ return send(res, 400, "Bad address"); }
  const [id, name] = parts, read = req.method === "GET" || req.method === "HEAD";
  if(parts.length === 0 && read) return send(res, 200, await listRiffs(), { "Cache-Control":"no-store" });
  if(parts.length === 0 && req.method === "POST") return send(res, 200, await createRiff(await readJson(req)));
  if(parts.length === 1 && req.method === "POST") return send(res, 200, await updateRiff(id, await readJson(req)));
  if(parts.length === 1 && req.method === "DELETE"){
    // Not really deleted: moved to a folder the user can empty.
    const bin = path.join(RIFFS, "Deleted");
    await fsp.mkdir(bin, { recursive:true });
    await fsp.rename(riffDir(id), path.join(bin, id));
    return send(res, 200, { deleted:id });
  }
  if(parts.length === 2 && name === "trim" && req.method === "POST") return send(res, 200, await trimRiff(id, await readJson(req)));
  if(parts.length === 2 && name === "cut" && req.method === "POST") return send(res, 200, await cutRiff(id, (await readJson(req)).pieces));
  if(parts.length === 2 && name === "clip" && req.method === "POST") return send(res, 200, await makeClip(id, (await readJson(req)).pieces));
  if(parts.length === 2 && name === "uncut" && req.method === "POST") return send(res, 200, await uncutRiff(id, !!(await readJson(req)).all));
  if(parts.length === 3 && name === "export" && Object.hasOwn(EXPORTS, parts[2]) && req.method === "PUT") return send(res, 200, await exportFile(req, id, parts[2]));
  if(parts.length === 2 && name === "logic" && req.method === "POST") return send(res, 200, await logicProject(id));
  if(parts.length === 2 && name === "export" && req.method === "POST"){
    const dir = path.join(riffDir(id), "For Logic");
    await fsp.access(dir);
    if(!process.env.HENDRIX_RIFFS) execFile("/usr/bin/open", [dir], () => {});      // not while testing
    return send(res, 200, { folder:dir });
  }
  if(parts.length === 2 && Object.hasOwn(MEDIA, name)){
    if(read) return serveMedia(req, res, id, name);
    if(req.method === "PUT"){ await receiveMedia(req, id, name); return send(res, 200, { saved:name }); }
  }
  return send(res, 404, "Not found");
}

// ---------- the user's own guitar ----------
// Notes recorded in Settings, used to play runs and chords. A folder of ordinary WAVs, with
// guitar.json saying what each one is: { open:[midi, …], tuning, notes:{ id:{ midi, open, muted, cents, gain } } }.
const GUITAR_DIR = process.env.HENDRIX_GUITAR || path.join(os.homedir(), "Music", "Hendrix Guitar");
const NOTE_ID = /^s\d{1,2}-f\d{1,2}-(ring|mute)-\d$/;
async function readGuitar(){
  try{ return JSON.parse(await fsp.readFile(path.join(GUITAR_DIR, "guitar.json"), "utf8")); }
  catch(err){ if(err.code === "ENOENT") return { open:null, notes:{} }; throw err; }
}
async function writeGuitar(guitar){
  const file = path.join(GUITAR_DIR, "guitar.json");
  await fsp.writeFile(file + ".part", JSON.stringify(guitar, null, 1));
  await fsp.rename(file + ".part", file);
}
let guitarTurn = Promise.resolve();                        // one change at a time, so no note is lost from the list
function changeGuitar(work){ return guitarTurn = guitarTurn.catch(() => {}).then(work); }

async function handleGuitar(req, res, url){
  const id = url.pathname.slice("/my-guitar/".length).replace(/\.wav$/, ""), read = req.method === "GET" || req.method === "HEAD";
  if(!id){
    if(read) return send(res, 200, await readGuitar(), { "Cache-Control":"no-store" });
    if(req.method === "POST"){                             // a new guitar. The old one is kept in Deleted, which the user can empty
      const { open, tuning } = await readJson(req);
      if(!Array.isArray(open) || open.length < 4 || open.length > 9 || !open.every((m) => Number.isInteger(m) && m > 10 && m < 90)) return send(res, 400, "That isn't a tuning.");
      return send(res, 200, await changeGuitar(async () => {
        const old = await readGuitar();
        if(old.open){
          const bin = path.join(GUITAR_DIR, "Deleted", new Date().toISOString().slice(0, 19).replace(/:/g, "."));
          await fsp.mkdir(bin, { recursive:true });
          for(const f of await fsp.readdir(GUITAR_DIR)) if(f === "guitar.json" || f.endsWith(".wav")) await fsp.rename(path.join(GUITAR_DIR, f), path.join(bin, f));
        }
        await fsp.mkdir(GUITAR_DIR, { recursive:true });
        const guitar = { open, tuning:String(tuning || "").slice(0, 60), notes:{} };
        await writeGuitar(guitar);
        return guitar;
      }));
    }
    return send(res, 405, "Method not allowed");
  }
  if(!NOTE_ID.test(id)) return send(res, 404, "Not found");
  const file = path.join(GUITAR_DIR, id + ".wav");
  if(read){
    try{ const wav = await fsp.readFile(file); res.writeHead(200, { "Content-Type":"audio/wav", "Cache-Control":"no-store" }); return res.end(wav); }
    catch(err){ return send(res, err.code === "ENOENT" ? 404 : 500, "Can't read that note."); }
  }
  if(req.method !== "PUT") return send(res, 405, "Method not allowed");
  const num = (name) => Number(url.searchParams.get(name)), note = { midi:num("midi"), open:num("open"), muted:id.includes("-mute-"), cents:num("cents"), gain:num("gain") };
  if(!Object.values(note).every((v) => typeof v === "boolean" || Number.isFinite(v)) || !(note.midi > 10 && note.gain > 0)) return send(res, 400, "That isn't a note.");
  const part = file + "." + randomUUID() + ".part";
  try{
    await pipeline(req, fs.createWriteStream(part));
    await changeGuitar(async () => {
      const guitar = await readGuitar();
      if(!guitar.open) throw new Error("There's no guitar to add that note to.");
      await fsp.rename(part, file);
      guitar.notes[id] = note;
      await writeGuitar(guitar);
    });
  }catch(err){ await fsp.rm(part, { force:true }); throw err; }
  return send(res, 200, { saved:id });
}

// ---------- the practice plan ----------
// Two files that open without Hendrix. plan.json is what's ahead, and record.json what's been
// practiced, so undoing a change to the plan can't undo any practice. Only this file writes them:
// the page and Claude both send changes here, and every open page is told what they look like now.
const PRACTICE_DIR = process.env.HENDRIX_PRACTICE || path.join(os.homedir(), "Music", "Hendrix Practice");
const today = () => Plan.toDay(new Date());

async function readPractice(name, fallback){
  try{ return JSON.parse(await fsp.readFile(path.join(PRACTICE_DIR, name), "utf8")); }
  catch(err){ if(err.code === "ENOENT") return fallback; throw new Error(`Can't read ${name}: ${err.message}`); }
}
async function writePractice(name, value){
  const file = path.join(PRACTICE_DIR, name);
  await fsp.mkdir(path.dirname(file), { recursive:true });
  await fsp.writeFile(file + ".part", JSON.stringify(value, null, 1));
  await fsp.rename(file + ".part", file);
}
async function practiceState(){
  const [plan, record, undo] = await Promise.all([readPractice("plan.json", null), readPractice("record.json", {}), readPractice("undo.json", null)]);
  return { plan, record:{ days:{}, changes:[], ...record }, undo:undo && undo.said || null };
}

// Exactly where a chord is played: [{ string, fret }], strings counted from the thinnest.
function checkShape(shape){
  if(shape === undefined || shape === null) return null;
  if(!Array.isArray(shape) || shape.length < 2 || shape.length > 8) throw new Error("A chord shape needs 2 to 8 notes.");
  const used = new Set();
  return shape.map((n) => {
    if(!n || !Number.isInteger(n.string) || n.string < 1 || n.string > 8 || !Number.isInteger(n.fret) || n.fret < 0 || n.fret > 24 || used.has(n.string)) throw new Error("Each note of a shape needs its own string, 1 to 8, and a fret, 0 to 24.");
    used.add(n.string);
    return { string:n.string, fret:n.fret };
  });
}
function checkChord(chord){
  const parsed = Shapes.parse(chord && chord.name || "");
  if(!parsed) throw new Error(`"${chord && chord.name}" isn't a chord Hendrix knows. Write it like "Gm(add9)", "Ebm(maj7)" or "F#dim7".`);
  return { name:parsed.name, shape:checkShape(chord.shape) };
}
const pairName = (pair) => `${pair.from.name} to ${pair.to.name}`;
function findPair(record, args){
  const same = (name) => (Shapes.parse(name || "") || {}).name;
  const pair = record.changes.find((c) => args.id ? c.id === args.id : c.from.name === same(args.from) && c.to.name === same(args.to));
  if(!pair) throw new Error("That chord change isn't on the list. It has: " + (record.changes.map(pairName).join(", ") || "nothing yet") + ".");
  return pair;
}
const text = (value, most) => typeof value === "string" ? value.trim().slice(0, most) : "";

// What can happen to the record. Each edits the one it's given.
const RECORD = {
  // Time spent on one step of a day, and whether that finished it. `seconds` is how long it really took.
  practiced(record, { day, step, seconds, done, found, riff }){
    if(!Plan.isDay(day) || !Number.isInteger(step) || step < 0 || step > 11 || !(seconds >= 0 && seconds < 86400)) throw new Error("That isn't a practice step.");
    const steps = (record.days[day] = record.days[day] || { steps:{} }).steps;
    const before = steps[step] || { seconds:0 };
    steps[step] = { ...before, seconds:before.seconds + Math.round(seconds), done:!!(done || before.done) };
    if(found && found.count > 0) steps[step].found = { count:Math.round(found.count), average:Math.round(found.average*10)/10, slowest:(found.slowest || []).slice(0, 2).map((n) => text(n, 3)) };
    if(riff && RIFF_ID.test(riff.id)) steps[step].riff = { id:riff.id, name:text(riff.name, 100) };
  },
  add_change(record, { from, to, group, why }){
    const pair = { id:randomUUID().slice(0, 8), from:checkChord(from), to:checkChord(to), group:text(group, 60) || "Yours", why:text(why, 120), rounds:[] };
    if(pair.from.name === pair.to.name) throw new Error("Those are the same chord.");
    if(record.changes.some((c) => pairName(c) === pairName(pair))) throw new Error(pairName(pair) + " is already on the list.");
    if(record.changes.length >= 200) throw new Error("The list is full. Remove some first.");
    record.changes.push(pair);
  },
  remove_change(record, args){
    const pair = findPair(record, args);
    record.changes = record.changes.filter((c) => c !== pair);
    record.removed = [...(record.removed || []), pair].slice(-50);      // with its counts, in case it's wanted back
  },
  round(record, { id, count, bpm }){
    const pair = findPair(record, { id });
    if(!Number.isInteger(count) || count < 0 || count > 1000 || !Number.isInteger(bpm) || bpm < 30 || bpm > 300) throw new Error("That isn't a count.");
    pair.rounds.push({ day:today(), count, bpm });
  }
};

let practiceTurn = Promise.resolve();                      // one change at a time, so none is lost
function changePractice(name, args = {}){
  return practiceTurn = practiceTurn.catch(() => {}).then(async () => {
    const { plan, record } = await practiceState();
    let said = "";
    if(Object.hasOwn(RECORD, name)){
      RECORD[name](record, args);
      await writePractice("record.json", record);
    } else if(name === "undo"){
      const undo = await readPractice("undo.json", null);
      if(!undo) throw new Error("There's nothing to undo.");
      await writePractice("plan.json", undo.plan);
      await fsp.rm(path.join(PRACTICE_DIR, "undo.json"), { force:true });
    } else if(name === "write"){
      const next = Plan.check(args.plan);
      if(plan) await writePractice(`Earlier plans/${new Date().toISOString().slice(0, 19).replace(/:/g, ".")}.json`, plan);
      await writePractice("plan.json", next);
      await fsp.rm(path.join(PRACTICE_DIR, "undo.json"), { force:true });
    } else {
      if(!plan) throw new Error("There's no practice plan yet. Make one with write_plan.");
      const next = Plan.change(plan, name, args, today());
      said = next.said;
      await writePractice("undo.json", { said, plan });
      await writePractice("plan.json", next.plan);
    }
    const now = await practiceState();
    for(const tab of tabs.values()) tell(tab, "practice_changed", now);
    return { ...now, said };
  });
}

// ---------- the plan, for Claude ----------
function describePair(pair){
  const best = pair.rounds.reduce((top, r) => !top || r.count > top.count ? r : top, null), last = pair.rounds[pair.rounds.length-1];
  return { from:pair.from.name, to:pair.to.name, group:pair.group, why:pair.why || undefined, best_in_a_minute:best ? best.count : null, last_tempo:last ? last.bpm : null };
}
function describePlan({ plan, record, undo }, args){
  const changes = record.changes.map(describePair);
  if(!plan) return { plan:null, note:"There's no practice plan yet. Talk it through with the user, then make one with write_plan.", chord_changes:changes };
  const day = args.date === undefined ? today() : args.date;
  if(args.date !== undefined) Plan.findWeek(plan, day);
  const at = Plan.dayPlan(plan, day), done = (d, i) => !!((record.days[d] || { steps:{} }).steps[i] || {}).done;
  return {
    today:today(), starts_later:day < plan.weeks[0].starts || undefined,
    practice:{ ...at, steps:at.steps.map(({ show, ask, ...s }, i) => ({ ...s, done:done(at.day, i) })) },
    this_week:Plan.weekDays(plan, at.day).map((d) => ({ ...d, practiced_minutes:Math.round(Object.values((record.days[d.day] || { steps:{} }).steps).reduce((t, s) => t + s.seconds, 0) / 60) })),
    can_undo:undo, chord_changes:changes,
    ...(args.all_weeks ? { weeks:plan.weeks.map((w) => ({ starts:w.starts, unit:w.theory.unit, theory:w.theory.title, course:w.course.title, notes:w.notes.title, song:w.song || null, passed:!!w.theory.passed })) } : {})
  };
}
async function updatePlan(args){
  const asked = ["swap","move","check","song","edit","undo"].filter((k) => args[k] !== undefined && args[k] !== false);
  if(asked.length !== 1) throw new Error("Do one thing at a time: swap, move, check, song, edit or undo.");
  const what = asked[0], week = args.week;
  if(what === "edit" && !week) throw new Error("Which week? Give any date in it as `week`.");
  const now = await (what === "swap" ? changePractice("swap", { a:args.swap[0], b:args.swap[1] }) :
    what === "move" ? changePractice(args.move === "wait_a_week" ? "wait" : "redo") :
    what === "check" ? changePractice(args.check === "passed" ? "passed" : "repeat", { week }) :
    what === "song" ? changePractice("song", { song:args.song, week }) :
    what === "edit" ? changePractice("edit", { ...args.edit, week }) : changePractice("undo"));
  return { done:now.said || "Undone", ...describePlan(now, { all_weeks:["swap","move","undo"].includes(what) }) };
}

async function handlePractice(req, res){
  if(req.method === "GET") return send(res, 200, await practiceState(), { "Cache-Control":"no-store" });
  if(req.method !== "POST") return send(res, 405, "Method not allowed");
  const { change, args } = await readJson(req);
  return send(res, 200, await changePractice(String(change), args));
}

// ---------- guitar DI ----------
// Browsers only hand over an interface's first two channels, and the dry signal is
// often on a later one. The Hendrix Audio app (native/HendrixAudio.swift) reads the
// channel picked in Settings and sends it here over a private socket, and it's passed
// on to the page as raw 32-bit float samples. The app runs only while a page is listening.
const DI_APP = path.join(os.homedir(), "Library/Application Support/Hendrix/Hendrix Audio.app");

// Everything on this Mac with an audio input: [{ name, channels }].
async function listInterfaces(){
  const found = JSON.parse(await new Promise((resolve, reject) => execFile("/usr/sbin/system_profiler", ["SPAudioDataType", "-json"], { timeout:10000, maxBuffer:4e6 },
    (err, out) => err ? reject(new Error("Couldn't list this Mac's audio interfaces.")) : resolve(out))));
  return found.SPAudioDataType.flatMap((group) => group._items || []).filter((d) => d.coreaudio_device_input > 0)
    .map((d) => ({ name:d._name, channels:d.coreaudio_device_input }));
}

function streamDI(res, device, channel){
  if(!device || device.length > 200 || !Number.isInteger(channel) || channel < 1 || channel > 256) return send(res, 400, "Choose your interface under Settings → Audio → DI signal");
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
        "X-Sample-Rate":String(info.rate), "X-Device":encodeURIComponent(`${info.device} DI (channel ${channel})`) });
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
    execFile("open", ["-n", "-g", DI_APP, "--args", socketPath, device, String(channel)],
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
    const hello = msg && msg.method === "initialize", caller = hello ? assistantName((msg.params || {}).clientInfo) : whoIsCalling(req.headers);
    if(hello) noteAssistant(caller, false);
    const answer = await handleRpc(msg, caller);
    if(answer) return send(res, 200, answer, hello ? { "Mcp-Session-Id":newSession(caller) } : {});
    res.writeHead(202); return res.end();
  }

  if(url.pathname === "/riffs" || url.pathname.startsWith("/riffs/")) return handleRiffs(req, res, url.pathname);

  if(url.pathname.startsWith("/my-guitar/")) return handleGuitar(req, res, url);

  if(url.pathname === "/practice") return handlePractice(req, res);

  if((url.pathname === "/di" || url.pathname === "/di/interfaces") && req.method === "GET"){
    // Other sites can request a URL without an Origin header, but can't add this one.
    if(req.headers["x-hendrix"] !== "1") return send(res, 403, "Forbidden");
    if(url.pathname === "/di") return streamDI(res, url.searchParams.get("device"), Number(url.searchParams.get("channel")));
    if(process.platform !== "darwin") return send(res, 501, "The DI signal needs a Mac");
    return send(res, 200, { interfaces:await listInterfaces(), helper:fs.existsSync(DI_APP) }, { "Cache-Control":"no-store" });
  }

  if(url.pathname === "/bridge/events" && req.method === "GET"){
    const id = url.searchParams.get("tab");
    if(!id) return send(res, 400, "Missing tab");
    res.writeHead(200, { "Content-Type":"text/event-stream", "Cache-Control":"no-store" });
    res.write(": connected\n\n");
    const tab = { res, activeAt:url.searchParams.get("visible") === "1" ? Date.now() : 0 };
    tabs.set(id, tab);
    const beat = setInterval(() => res.write("event: beat\ndata: 1\n\n"), 10000);
    tell(tab, "logic_open", { open:logicOpen });
    tell(tab, "assistant", { name:assistant });
    checkLogic();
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
