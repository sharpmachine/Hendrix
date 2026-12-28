// The practice plan: what each week and day is about, and the rules for moving it around.
// Used by the page and by server.js, so the user and Claude always see the same plan.
//
//   { title, days:[Monday … Sunday], weeks:[{ starts, theory, course, notes, song }] }
//
// `theory`, `course` and `notes` are columns that slide on their own: when a week is
// missed, each one moves down and swallows its own next catch-up week. A song belongs to
// the week it was picked for, so it never moves. Everything here is plain data in, plain
// data out; dates are "2027-01-04" and always the user's own calendar.
(function(global){
  "use strict";

  var COLUMNS = ["theory","course","notes"], DAYS = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
  var DAY_NAMES = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
  var MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  // What a step of a day can be. `from` is the column its text comes from when it has none of its own.
  var KINDS = {
    warmup:{ title:"Warm-up" },
    notes:{ title:"Fretboard notes", from:"notes" },
    theory:{ title:"Theory", from:"theory" },
    course:{ title:"Course", from:"course" },
    changes:{ title:"Chord changes" },
    song:{ title:"Your song" },
    other:{ title:"Practice" }
  };

  // ---------- dates ----------
  function toDate(day){ var p = day.split("-"); return new Date(+p[0], p[1] - 1, +p[2], 12); }       // noon, so no clock change can move it a day
  function toDay(date){ return date.getFullYear() + "-" + ("0" + (date.getMonth() + 1)).slice(-2) + "-" + ("0" + date.getDate()).slice(-2); }
  function addDays(day, n){ var d = toDate(day); d.setDate(d.getDate() + n); return toDay(d); }
  function weekday(day){ return (toDate(day).getDay() + 6) % 7; }                                   // 0 is Monday
  function shortDay(day){ var d = toDate(day); return MONTHS[d.getMonth()] + " " + d.getDate(); }
  function isDay(day){ return typeof day === "string" && /^\d{4}-\d\d-\d\d$/.test(day) && toDay(toDate(day)) === day; }

  // ---------- reading it ----------
  // The week a day falls in. Before the plan starts that's the first one, after it ends the last.
  function weekAt(plan, day){
    var at = 0;
    plan.weeks.forEach(function(w, i){ if(w.starts <= day) at = i; });
    return at;
  }
  function findWeek(plan, day){
    if(!isDay(day)) throw new Error('"' + day + '" isn\'t a date. Write it like 2027-01-11.');
    var at = weekAt(plan, day);
    if(day < plan.weeks[at].starts || day > addDays(plan.weeks[at].starts, 6)) throw new Error("The plan runs from " + shortDay(plan.weeks[0].starts) + " to " + shortDay(addDays(plan.weeks[plan.weeks.length-1].starts, 6)) + ".");
    return at;
  }
  // Settled weeks stay where they are: they're over, or their check has been answered.
  function settled(plan, at, today){ return at < weekAt(plan, today) || !!plan.weeks[at].theory.passed || !!plan.weeks[at].theory.repeated; }

  // Everything needed to practice on one day. `off` means there's nothing planned.
  function dayPlan(plan, day){
    var at = weekAt(plan, day), week = plan.weeks[at];
    if(day < week.starts) day = week.starts;
    if(day > addDays(week.starts, 6)) day = addDays(week.starts, 6);
    var d = weekday(day), what = plan.days[d], entry = week[what.focus], theory = week.theory;
    var off = !what.steps.length || !!(entry && entry.off);
    var checkDay = lastTheoryDay(plan);
    return {
      day:day, week:at + 1, weeks:lastWeek(plan), starts:week.starts, label:what.label, focus:what.focus, off:off,
      title:off ? (entry && entry.off ? entry.title : what.label) : what.focus === "song" ? week.song || "Pick a song" : entry ? entry.title : what.label,
      song:week.song, idea:week.idea || "",
      steps:off ? [] : what.steps.map(function(s){
        var kind = KINDS[s.kind], from = kind.from && week[kind.from];
        return { kind:s.kind, minutes:s.minutes, title:s.title || kind.title,
          text:from ? from[what.part || "first"] || from.text || [from.title, s.text].filter(Boolean).join(". ") : s.text || "",
          show:from && from.show || null, ask:from && from.ask || null };
      }),
      check:theory.check && !theory.off ? { text:theory.check, day:DAY_NAMES[checkDay], today:d === checkDay, passed:theory.passed || null, repeated:!!theory.repeated } : null
    };
  }
  function lastWeek(plan){ var last = plan.weeks.length; while(last > 1 && plan.weeks[last-1].theory.off) last--; return last; }      // not counting weeks off at the end
  function lastTheoryDay(plan){ var last = 0; plan.days.forEach(function(d, i){ if(d.focus === "theory") last = i; }); return last; }
  function weekDays(plan, day){
    var week = plan.weeks[weekAt(plan, day)];
    return plan.days.map(function(d, i){
      var entry = week[d.focus];
      return { day:addDays(week.starts, i), name:DAYS[i], off:!d.steps.length || !!(entry && entry.off),
        text:entry && entry.off ? entry.title : d.focus === "song" ? week.song || d.label : d.focus === "course" && d.label.indexOf(",") < 0 ? d.label + ", " + entry.title : d.label };
    });
  }
  // The stretches of weeks that make up each unit, for the bar and the headings.
  function units(plan){
    var out = [];
    plan.weeks.forEach(function(w, i){
      var name = w.theory.unit || "", last = out[out.length-1];
      if(last && last.name === name) last.weeks++; else out.push({ name:name, from:i, weeks:1 });
    });
    return out;
  }

  // ---------- changing it ----------
  // Puts entries in at a week and moves what was there down, each column stopping at its
  // next catch-up week. Without one left, the plan runs a week longer.
  function insert(plan, at, columns, make){
    columns.forEach(function(name){
      var list = plan.weeks.map(function(w){ return w[name]; }), fresh = make(list, name);
      fresh.unit = list[Math.min(at, list.length - 1)].unit;
      list.splice(at, 0, fresh);
      var spare = list.findIndex(function(e, i){ return i > at && e.catch_up; });
      if(spare > -1) list.splice(spare, 1);
      while(plan.weeks.length < list.length) plan.weeks.push(blankWeek(plan));
      plan.weeks.forEach(function(w, i){ if(i < list.length) w[name] = list[i]; });
    });
  }
  function blankWeek(plan){
    var last = plan.weeks[plan.weeks.length-1];
    return { starts:addDays(last.starts, 7), theory:{ title:"", unit:last.theory.unit }, course:{ title:"" }, notes:{ title:"" }, song:"" };
  }
  function again(entry){ var copy = JSON.parse(JSON.stringify(entry)); delete copy.passed; delete copy.repeated; delete copy.catch_up; return copy; }

  // Each change edits the plan it's given and returns what it did, in words for the Undo line.
  var CHANGES = {
    // Two weeks trade theory topics. The units stay where they are, so their headings don't break up.
    swap:function(plan, a, today){
      var i = findWeek(plan, a.a), j = findWeek(plan, a.b), one = plan.weeks[i], two = plan.weeks[j];
      if(i === j) throw new Error("Those are the same week.");
      [i, j].forEach(function(at){ if(settled(plan, at, today)) throw new Error("The week of " + shortDay(plan.weeks[at].starts) + " is finished, so it stays where it is."); });
      var kept = one.theory, unit = kept.unit;
      one.theory = two.theory; two.theory = kept;
      two.theory.unit = one.theory.unit; one.theory.unit = unit;
      var ends = [one.starts, two.starts].sort();
      return "Swapped " + shortDay(ends[0]) + " and " + shortDay(ends[1]);
    },
    // This week's plan waits until next week.
    wait:function(plan, a, today){
      insert(plan, weekAt(plan, today), COLUMNS, function(){ return { title:"Week off", off:true }; });
      return "Moved the plan a week";
    },
    // Last week's plan happens this week instead, and this week's follows it.
    redo:function(plan, a, today){
      var at = weekAt(plan, today);
      if(!at || today < plan.weeks[0].starts) throw new Error("There's no earlier week to go back to.");
      insert(plan, at, COLUMNS, function(list){ return again(list[at-1]); });
      return "Went back to last week's plan";
    },
    // The check, answered. A week that's repeated moves only the theory: the course and songs carry on.
    passed:function(plan, a, today){
      var theory = plan.weeks[a.week ? findWeek(plan, a.week) : weekAt(plan, today)].theory;
      if(theory.repeated) throw new Error("That week is already down to repeat. Undo that first.");
      theory.passed = today;
      return "Passed " + theory.title;
    },
    repeat:function(plan, a, today){
      var at = a.week ? findWeek(plan, a.week) : weekAt(plan, today), theory = plan.weeks[at].theory;
      if(theory.repeated) throw new Error("That week is already down to repeat.");
      insert(plan, at + 1, ["theory"], function(){ return again(theory); });
      theory.repeated = true; delete theory.passed;
      return theory.title + " comes round again next week";
    },
    song:function(plan, a, today){
      var week = plan.weeks[a.week ? findWeek(plan, a.week) : weekAt(plan, today)];
      week.song = words(a.song, 120, "song");
      return week.song ? "Picked " + week.song : "Cleared the song";
    },
    // Rewording one week. Only what's given changes.
    edit:function(plan, a){
      var week = plan.weeks[findWeek(plan, a.week)];
      COLUMNS.forEach(function(name){ if(a[name] !== undefined) week[name] = entry(Object.assign({}, week[name], a[name]), name); });
      if(a.song !== undefined) week.song = words(a.song, 120, "song");
      return "Changed the week of " + shortDay(week.starts);
    }
  };
  function change(plan, name, args, today){
    if(!Object.prototype.hasOwnProperty.call(CHANGES, name)) throw new Error('Unknown change "' + name + '".');
    if(!isDay(today)) throw new Error("Which day is it? Give today's date.");
    var next = JSON.parse(JSON.stringify(plan));
    return { said:CHANGES[name](next, args || {}, today), plan:next };
  }

  // ---------- checking one that comes from outside ----------
  function words(value, most, what){
    if(value === undefined || value === null) return "";
    if(typeof value !== "string") throw new Error("The " + what + " must be text.");
    return value.trim().slice(0, most);
  }
  function whole(value, lo, hi, what){
    if(!Number.isInteger(value) || value < lo || value > hi) throw new Error(what + " must be a whole number from " + lo + " to " + hi + ".");
    return value;
  }
  function strings(value, what){
    if(!Array.isArray(value) || !value.length || value.length > 8) throw new Error(what + " must be a list of string numbers.");
    return value.map(function(n){ return whole(n, 1, 8, "Each of the " + what); });
  }
  function entry(e, name){
    if(typeof e === "string") e = { title:e };
    if(!e || typeof e !== "object") throw new Error("Each week needs a " + name + " entry.");
    var out = { title:words(e.title, 160, name + " title") };
    ["first","second","text","check","unit"].forEach(function(k){ var t = words(e[k], 1200, k); if(t) out[k] = t; });
    ["catch_up","off","repeated"].forEach(function(k){ if(e[k]) out[k] = true; });
    if(isDay(e.passed)) out.passed = e.passed;
    if(e.show){
      if(!Array.isArray(e.show.names) || !e.show.names.length || e.show.names.length > 12) throw new Error("show needs 1 to 12 note names.");
      out.show = { names:e.show.names.map(function(n){ return words(n, 3, "note name"); }) };
      if(e.show.strings) out.show.strings = strings(e.show.strings, "strings to show");
      if(e.show.max_fret !== undefined) out.show.max_fret = whole(e.show.max_fret, 1, 24, "max_fret");
    }
    if(e.ask){
      if(["all","naturals","scale"].indexOf(e.ask.pool || "all") < 0) throw new Error("ask.pool must be all, naturals or scale.");
      out.ask = { pool:e.ask.pool || "all" };
      if(e.ask.names){
        if(!Array.isArray(e.ask.names) || e.ask.names.length < 2 || e.ask.names.length > 12) throw new Error("ask.names must be 2 to 12 note names.");
        out.ask.names = e.ask.names.map(function(n){ return words(n, 3, "note name"); });
      }
      if(e.ask.strings) out.ask.strings = strings(e.ask.strings, "strings to ask about");
    }
    return out;
  }
  function check(plan){
    if(!plan || !Array.isArray(plan.days) || plan.days.length !== 7) throw new Error("A plan needs seven days, Monday first.");
    if(!Array.isArray(plan.weeks) || !plan.weeks.length || plan.weeks.length > 260) throw new Error("A plan needs 1 to 260 weeks.");
    var starts = plan.starts || plan.weeks[0].starts;
    if(!isDay(starts) || weekday(starts) !== 0) throw new Error("The plan has to start on a Monday, written like 2027-01-04.");
    return {
      title:words(plan.title, 120, "title"),
      days:plan.days.map(function(d){
        if(!d || !Array.isArray(d.steps) || d.steps.length > 12) throw new Error("Each day needs a list of steps, which can be empty for a day off.");
        var focus = d.focus || "other";
        if(COLUMNS.concat("song", "other").indexOf(focus) < 0) throw new Error("A day's focus must be theory, course, notes, song or other.");
        return { label:words(d.label, 80, "day label") || KINDS[focus].title, focus:focus, part:d.part === "second" ? "second" : "first",
          steps:d.steps.map(function(s){
            if(!Object.prototype.hasOwnProperty.call(KINDS, s.kind)) throw new Error("A step's kind must be one of " + Object.keys(KINDS).join(", ") + ".");
            return { kind:s.kind, minutes:whole(s.minutes, 1, 240, "A step's minutes"), title:words(s.title, 80, "step title"), text:words(s.text, 600, "step text") };
          }) };
      }),
      weeks:plan.weeks.map(function(w, i){
        var out = { starts:addDays(starts, 7*i), song:words(w.song, 120, "song") }, idea = words(w.idea, 300, "song idea");
        if(idea) out.idea = idea;
        COLUMNS.forEach(function(name){ out[name] = entry(w[name] || { title:"" }, name); });
        return out;
      })
    };
  }

  // ---------- chord changes ----------
  // The tempo follows the playing: up after enough clean switches in a row, down after a few misses.
  var RAMP = { start:50, step:5, clean:8, misses:3, lowest:30, highest:200, goal:30 };
  function ramp(state, clean){
    var next = { bpm:state.bpm, clean:clean ? state.clean + 1 : 0, missed:clean ? 0 : state.missed + 1 };
    if(next.clean >= RAMP.clean) return { bpm:Math.min(RAMP.highest, state.bpm + RAMP.step), clean:0, missed:0 };
    if(next.missed >= RAMP.misses) return { bpm:Math.max(RAMP.lowest, state.bpm - RAMP.step), clean:0, missed:0 };
    return next;
  }
  // Where to begin a pair: slow the first time, then a little under where it was left.
  function rampStart(rounds){
    var last = rounds && rounds[rounds.length-1];
    return { bpm:last ? Math.max(RAMP.start, last.bpm - 2*RAMP.step) : RAMP.start, clean:0, missed:0 };
  }
  // The best count of each day, oldest first, with the best of all marked.
  function bests(rounds){
    var days = [], top = null;
    (rounds || []).forEach(function(r){
      var last = days[days.length-1];
      if(last && last.day === r.day) last.count = Math.max(last.count, r.count); else days.push({ day:r.day, count:r.count });
    });
    days.forEach(function(d){ if(!top || d.count >= top.count) top = d; });
    if(top) top.best = true;
    return days;
  }

  global.HendrixPlan = { COLUMNS:COLUMNS, DAYS:DAYS, KINDS:KINDS, RAMP:RAMP, toDay:toDay, isDay:isDay, addDays:addDays, weekday:weekday, shortDay:shortDay,
    weekAt:weekAt, findWeek:findWeek, settled:settled, dayPlan:dayPlan, weekDays:weekDays, units:units, change:change, check:check, ramp:ramp, rampStart:rampStart, bests:bests };
})(typeof window !== "undefined" ? window : globalThis);
