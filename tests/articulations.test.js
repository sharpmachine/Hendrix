const test = require("node:test"), assert = require("node:assert/strict"), path = require("node:path");
["pitch.js","chords.js","tab.js"].forEach((name) => require(path.join(__dirname, "..", name)));
const Tab = globalThis.HendrixTab;

const OPEN = [28, 35, 40, 45, 50, 55, 59, 64];              // 8-string Drop E, lowest first
// Strokes an eighth note apart: each is a list of [string, fret], placed by the player.
const tab = (...strokes) => ({ tempo:120, start:0, feel:4, beats:4, notes:strokes.map(([at, more], i) => {
  const note = { t:i * .25, d:.25, w:.6, midis:[], added:true, ...more };
  Tab.place(note, at, OPEN);
  return note;
}) });
const items = (t) => Tab.layout(t, OPEN, 4, 0, 60).bars.flatMap((b) => b.items);
const link = (t, i) => items(t)[i].link;
const written = (t) => Tab.text(t, OPEN, ["E","B","E","A","D","G","B","E"], 4, 0, 60);
const legato = { join:"legato" }, slide = { join:"slide" };

test("a join runs from the last note on the same string", () => {
  const t = tab([[[2, 0]]], [[[2, 7]], legato], [[[3, 0]]], [[[3, 8]], legato]);
  assert.deepEqual(link(t, 1), { how:"hammer", from:0, strings:[2] });
  assert.deepEqual(link(t, 3), { how:"hammer", from:2, strings:[3] });
});
test("going down is a pull-off, and a slide is a slide either way", () => {
  const t = tab([[[2, 7]]], [[[2, 5]], legato], [[[2, 3]], slide], [[[2, 5]], slide]);
  assert.deepEqual(items(t).map((n) => n.link && n.link.how), [null, "pull", "slide", "slide"]);
});
test("a drone in between is skipped, and only strings that change fret are joined", () => {
  assert.deepEqual(link(tab([[[3, 5]]], [[[0, 0]]], [[[3, 7]], legato]), 2), { how:"hammer", from:0, strings:[3] });
  assert.deepEqual(link(tab([[[0, 0], [1, 5], [2, 5]]], [[[0, 0], [1, 7], [2, 7]], slide]), 1).strings, [1, 2]);
});
test("with nothing to come from, one made by hand stays and one that was heard goes", () => {
  assert.deepEqual(link(tab([[[2, 7]], legato]), 0), { how:"hammer", from:null, strings:[] });
  assert.equal(link(tab([[[2, 7]]], [[[3, 7]], { slur:true }]), 1), null);
  assert.equal(link(tab([[[2, 7]]], [[[2, 7]], { slur:true }]), 1), null);
});
test("a heard join shows until it's turned off", () => {
  const t = tab([[[2, 5]]], [[[2, 7]], { slur:true }]);
  assert.equal(link(t, 1).how, "hammer");
  t.notes[1].join = null;
  assert.equal(link(t, 1), null);
});
test("fingering keeps a joined note on its string", () => {
  const t = { tempo:120, start:0, feel:4, beats:4, notes:[{ t:0, d:.2, midis:[40] }, { t:.25, d:.2, midis:[47], ...legato }] };
  const [a, b] = items(t);
  assert.equal(a.shape[0][0], b.shape[0][0]); assert.equal(b.link.how, "hammer");
});
test("marks of one kind replace each other and the rest add up", () => {
  const note = {};
  ["bend_half", "vibrato", "bend_full", "pinch_harmonic", "natural_harmonic"].forEach((id) => Tab.mark(note, id, true));
  assert.deepEqual(note.marks, ["bend_full", "vibrato", "natural_harmonic"]);
  Tab.mark(note, "vibrato", false);
  assert.deepEqual(note.marks, ["bend_full", "natural_harmonic"]);
});
test("the copied tab says it all", () => {
  const t = tab([[[2, 0]]], [[[2, 12]], legato], [[[2, 5]], legato], [[[2, 7]], slide], [[[2, 3]], { marks:["pinch_harmonic", "vibrato"] }], [[[2, 0]], { marks:["dead_note"] }]);
  const said = written(t), line = said.split("\n").filter((l) => l.startsWith("E |"))[1];
  assert.match(line, /0--.*h12.*p5.*\/7.*3.*x/);
  assert.match(said, /PH/); assert.match(said, /PH pinch harmonic/); assert.match(said, /~ vibrato/);
  assert.equal(new Set(said.split("\n").filter((l) => l.includes("|")).map((l) => l.length)).size, 1, "the lines stay level");
});
test("Odin gets pinch harmonics, dead notes, hammer-ons and pull-offs", () => {
  const t = tab([[[2, 5]], { marks:["pinch_harmonic"] }], [[[2, 7]], legato], [[[2, 5]], legato], [[[2, 0]], { marks:["dead_note"] }]);
  const bytes = [...Tab.midi(t, OPEN, "x", 0, 60, { from:0, to:4, cuts:[] })], hits = [];
  for(let i = 0; i < bytes.length - 2; i++) if(bytes[i] === 0x90) hits.push(bytes[i+1] + ":" + bytes[i+2]);
  assert.ok(hits.includes("57:127")); assert.ok(hits.includes("13:100")); assert.ok(hits.includes("14:100")); assert.ok(hits.includes("52:10"));
});
