const test = require("node:test"), assert = require("node:assert/strict"), path = require("node:path");
["pitch.js","chords.js","tab.js"].forEach((name) => require(path.join(__dirname, "..", name)));
const { findKey, keyText } = globalThis.HendrixTab;

// Eighth notes, one after another, as MIDI numbers.
const key = (...midis) => keyText(findKey({ notes:midis.map((m, i) => ({ t:i * .25, d:.25, w:1, midis:[m] })) }, 0, midis.length * .25));

test("a low E riff with F, G sharp, A and D sharp is double harmonic major", () => {
  assert.match(key(28, 32, 41, 28, 33, 39, 28, 32, 40, 28, 33, 41, 39, 28), /E Double Harmonic Major/);
});
test("a natural minor riff isn't called double harmonic", () => {
  const said = key(28, 30, 31, 33, 28, 35, 36, 38, 28, 31, 30, 28);
  assert.match(said, /E Natural Minor/); assert.doesNotMatch(said, /Double Harmonic/);
});
test("a phrygian riff stays phrygian", () => assert.match(key(28, 29, 31, 28, 33, 35, 36, 38, 29, 28, 31, 28), /E Phrygian$/));
