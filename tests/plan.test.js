// node --test
"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
require("../plan.js");
const Plan = globalThis.HendrixPlan;

// Five weeks from Monday Jan 4, 2027. Theory can catch up in week 4, the course in week 3, notes never.
function sample(){
  const step = (kind) => [{ kind:"warmup", minutes:5 }, { kind, minutes:50 }];
  return Plan.check({
    starts:"2027-01-04",
    days:[{ label:"Theory", focus:"theory", steps:step("theory") }, { label:"Course", focus:"course", steps:step("course") }, { label:"Your song", focus:"song", steps:step("song") },
      { label:"Theory, riff and check", focus:"theory", part:"second", steps:step("theory") }, { label:"Course", focus:"course", steps:step("course") }, { label:"Your song", focus:"song", steps:step("song") }, { label:"Off", steps:[] }],
    weeks:[
      { theory:{ title:"T1", unit:"U1", first:"learn 1", second:"riff 1", check:"check 1" }, course:"C1", notes:"N1", song:"Song A" },
      { theory:{ title:"T2", unit:"U1" }, course:"C2", notes:"N2" },
      { theory:{ title:"T3", unit:"U2" }, course:{ title:"Catch-up", catch_up:true }, notes:"N3" },
      { theory:{ title:"Review", unit:"U2", catch_up:true }, course:"C3", notes:"N4" },
      { theory:{ title:"T5", unit:"U2" }, course:"C4", notes:"N5" }]
  });
}
const column = (plan, name) => plan.weeks.map((w) => name === "song" ? w.song : w[name].title);

test("a day has its own title, steps and text", () => {
  const plan = sample(), mon = Plan.dayPlan(plan, "2027-01-04"), thu = Plan.dayPlan(plan, "2027-01-07");
  assert.equal(mon.title, "T1"); assert.equal(mon.steps[1].text, "learn 1"); assert.equal(mon.check.today, false);
  assert.equal(thu.steps[1].text, "riff 1"); assert.deepEqual([thu.check.day, thu.check.today], ["Thursday", true]);
  assert.equal(Plan.dayPlan(plan, "2027-01-06").title, "Song A");
  assert.equal(Plan.dayPlan(plan, "2027-01-13").title, "Pick a song");
  assert.equal(Plan.dayPlan(plan, "2027-01-10").off, true);
});
test("before the plan starts, the first day is up next", () => {
  assert.equal(Plan.dayPlan(sample(), "2026-12-28").day, "2027-01-04");
});
test("swapping trades the theory only, and leaves the units alone", () => {
  const { plan, said } = Plan.change(sample(), "swap", { a:"2027-01-11", b:"2027-01-18" }, "2027-01-05");
  assert.deepEqual(column(plan, "theory"), ["T1","T3","T2","Review","T5"]);
  assert.deepEqual(column(plan, "course"), ["C1","C2","Catch-up","C3","C4"]);
  assert.deepEqual(plan.weeks.map((w) => w.theory.unit), ["U1","U1","U2","U2","U2"]);
  assert.equal(said, "Swapped Jan 11 and Jan 18");
});
test("finished weeks can't be swapped", () => {
  assert.throws(() => Plan.change(sample(), "swap", { a:"2027-01-04", b:"2027-01-18" }, "2027-01-12"), /finished/);
  const passed = Plan.change(sample(), "passed", {}, "2027-01-07").plan;
  assert.throws(() => Plan.change(passed, "swap", { a:"2027-01-04", b:"2027-01-18" }, "2027-01-08"), /finished/);
});
test("waiting a week slides each column into its own catch-up, and songs stay put", () => {
  const { plan } = Plan.change(sample(), "wait", {}, "2027-01-05");
  assert.deepEqual(column(plan, "theory"), ["Week off","T1","T2","T3","T5",""]);
  assert.deepEqual(column(plan, "course"), ["Week off","C1","C2","C3","C4",""]);
  assert.deepEqual(column(plan, "notes"), ["Week off","N1","N2","N3","N4","N5"]);
  assert.equal(plan.weeks[5].starts, "2027-02-08");
  assert.equal(plan.weeks[0].song, "Song A");
});
test("going back does last week's plan again now", () => {
  const { plan } = Plan.change(sample(), "redo", {}, "2027-01-11");
  assert.deepEqual(column(plan, "theory"), ["T1","T1","T2","T3","T5",""]);
  assert.throws(() => Plan.change(sample(), "redo", {}, "2027-01-05"), /earlier week/);
});
test("repeating a week moves the theory only, once", () => {
  const { plan } = Plan.change(sample(), "repeat", {}, "2027-01-07");
  assert.deepEqual(column(plan, "theory"), ["T1","T1","T2","T3","T5"]);
  assert.deepEqual(column(plan, "course"), ["C1","C2","Catch-up","C3","C4"]);
  assert.throws(() => Plan.change(plan, "repeat", {}, "2027-01-07"), /already/);
  assert.equal(plan.weeks[1].theory.repeated, undefined);
});
test("a change leaves the plan it was given alone", () => {
  const plan = sample(), before = JSON.stringify(plan);
  Plan.change(plan, "wait", {}, "2027-01-05");
  assert.equal(JSON.stringify(plan), before);
});
test("a plan from outside is checked", () => {
  assert.throws(() => Plan.check({ days:[], weeks:[] }), /seven days/);
  assert.throws(() => Plan.check({ ...sample(), starts:"2027-01-05" }), /Monday/);
  assert.deepEqual(Plan.check(sample()), sample());
});
test("dates survive the clocks changing", () => {
  assert.equal(Plan.addDays("2027-03-08", 7), "2027-03-15");
  assert.equal(Plan.addDays("2027-11-01", 7), "2027-11-08");
});
test("the tempo goes up after 8 clean in a row and down after 3 misses", () => {
  const play = (state, hits) => [...hits].reduce((s, h) => Plan.ramp(s, h === "x"), state);
  const start = Plan.rampStart([]);
  assert.equal(start.bpm, 50);
  assert.equal(play(start, "xxxxxxx").bpm, 50);
  assert.equal(play(start, "xxxxxxxx").bpm, 55);
  assert.equal(play(start, "xxxx-xxxx").bpm, 50);
  assert.equal(play(start, "--x--").bpm, 50);
  assert.equal(play(start, "---").bpm, 45);
  assert.equal(play({ bpm:30, clean:0, missed:0 }, "---").bpm, 30);
});
test("a pair picks up a little slower than it was left", () => {
  assert.equal(Plan.rampStart([{ bpm:80 }]).bpm, 70);
  assert.equal(Plan.rampStart([{ bpm:55 }]).bpm, 50);
});
test("counts are the best of each day", () => {
  assert.deepEqual(Plan.bests([{ day:"2027-01-06", count:9 }, { day:"2027-01-06", count:14 }, { day:"2027-01-09", count:12 }]),
    [{ day:"2027-01-06", count:14, best:true }, { day:"2027-01-09", count:12 }]);
});
