// Works out where to play a chord, an arpeggio or a run in any tuning, so Claude can
// ask for "E7#9" or "three-note-per-string runs" without working out frets itself.
//
//   parse     "E7#9"  -> its root and intervals
//   voicings  those   -> playable shapes, easiest first
//   path      notes   -> one way through them across the strings, in one position
//   order     a path  -> the order to play it in: up, down, thirds…
//
// Strings are counted from the lowest, 0. A spot is [string, fret].
(function(global){
  "use strict";

  var FRETS = 24, REACH = 4;                 // a hand covers four frets, five at a stretch
  var KINDS = [
    ["", [0,4,7], "maj major"], ["m", [0,3,7], "min minor -"], ["5", [0,7], "power"],
    ["°", [0,3,6], "dim diminished o"], ["+", [0,4,8], "aug augmented"],
    ["sus2", [0,2,7], ""], ["sus4", [0,5,7], "sus"], ["(♭5)", [0,6], "b5 tritone"],
    ["6", [0,4,7,9], "maj6"], ["m6", [0,3,7,9], "min6"], ["6/9", [0,4,7,9,14], "69 6add9"],
    ["7", [0,4,7,10], "dom7"], ["maj7", [0,4,7,11], "M7 major7 Δ Δ7"], ["m7", [0,3,7,10], "min7 minor7 -7"],
    ["m(maj7)", [0,3,7,11], "mmaj7 minmaj7 mM7"], ["m7♭5", [0,3,6,10], "ø ø7 halfdim min7b5 m7b5"], ["°7", [0,3,6,9], "dim7 o7 diminished7"],
    ["+7", [0,4,8,10], "aug7 7#5 7+"], ["+maj7", [0,4,8,11], "maj7#5 augmaj7"], ["7♭5", [0,4,6,10], "7b5"], ["7sus4", [0,5,7,10], "7sus"],
    ["add9", [0,4,7,14], "add2"], ["m(add9)", [0,3,7,14], "madd9 minadd9"], ["°(add9)", [0,3,6,14], "dimadd9 dim(add9) oadd9"], ["add11", [0,4,7,17], "add4"],
    ["9", [0,4,7,10,14], "dom9"], ["maj9", [0,4,7,11,14], "M9 major9"], ["m9", [0,3,7,10,14], "min9 minor9"],
    ["7♭9", [0,4,7,10,13], ""], ["7♯9", [0,4,7,10,15], "hendrix"], ["maj7♯11", [0,4,7,11,18], "maj#11 lydian"], ["7♯11", [0,4,7,10,18], ""],
    ["11", [0,7,10,14,17], ""], ["m11", [0,3,7,10,14,17], "min11"], ["13", [0,4,7,10,14,21], ""],
    ["5(♭9)", [0,7,13], "5b9"], ["5(♭6)", [0,7,8], "5b6"], ["5(♯11)", [0,6,7], "5#11 5(#4)"]
  ];
  var DEGREE = { 0:"1", 1:"♭2", 2:"2", 3:"♭3", 4:"3", 5:"4", 6:"♭5", 7:"5", 8:"♭6", 9:"6", 10:"♭7", 11:"7", 13:"♭9", 14:"9", 15:"♯9", 17:"11", 18:"♯11", 21:"13" };
  var PCS = { C:0, D:2, E:4, F:5, G:7, A:9, B:11 };

  function squash(s){ return s.replace(/♯/g, "#").replace(/♭/g, "b").replace(/[()\s]/g, ""); }
  function noteName(s){
    var m = /^([A-Ga-g])(#|♯|b|♭)?$/.exec(s.trim());
    return m ? { pc:(PCS[m[1].toUpperCase()] + (/[#♯]/.test(m[2] || "") ? 1 : m[2] ? 11 : 0)) % 12, name:m[1].toUpperCase() + (/[#♯]/.test(m[2] || "") ? "♯" : m[2] ? "♭" : "") } : null;
  }
  // "Eb7#9", "F#m7b5", "Am/C". null when it isn't a chord with a name here.
  function parse(text){
    var m = /^\s*([A-G](?:#|♯|b|♭)?)(.*)$/.exec(String(text).replace(/^\s*[a-g]/, function(c){ return c.toUpperCase(); }));
    if(!m) return null;
    var rest = m[2].trim(), bass = null, slash = /^(.*)\/\s*([A-Ga-g](?:#|♯|b|♭)?)$/.exec(rest);
    if(slash){ bass = noteName(slash[2]); rest = slash[1].trim(); }
    var exact = squash(rest), loose = exact.toLowerCase().replace(/chord$/, ""), found = null;
    [exact, loose].forEach(function(want, pass){
      if(found) return;
      found = KINDS.filter(function(k){
        return [k[0]].concat(k[2].split(" ").filter(Boolean)).some(function(a){ a = squash(a); return (pass ? a.toLowerCase() : a) === want; });
      })[0] || null;
    });
    if(!found) return null;
    var root = noteName(m[1]);
    return { root:root.pc, rootName:root.name, suffix:found[0], iv:found[1], bass:bass ? bass.pc : root.pc,
      name:root.name + found[0] + (bass && bass.pc !== root.pc ? "/" + bass.name : "") };
  }
  // The name of a chord note, counted from the root: 1, ♭3, ♯9…
  function degree(iv, pc, root){
    var away = (pc - root + 12) % 12;
    var own = iv.filter(function(v){ return v % 12 === away; })[0];
    return DEGREE[own === undefined ? away : own];
  }

  // How many fingers a shape takes, or Infinity. One finger can lie across a fret as long
  // as nothing under it is meant to ring open or lower.
  function fingers(spots){
    var down = spots.filter(function(p){ return p[1] > 0; });
    if(!down.length) return 0;
    var low = Math.min.apply(null, down.map(function(p){ return p[1]; })), high = Math.max.apply(null, down.map(function(p){ return p[1]; }));
    if(high - low >= REACH + (low > 9 ? 1 : 0)) return Infinity;
    var at = down.filter(function(p){ return p[1] === low; }), across = at.length > 1 && !spots.some(function(p){ return p[1] === 0 && p[0] > at[0][0]; });
    var need = down.length - (across ? at.length - 1 : 0);
    if(need <= 4) return need;
    // A second finger lying across the top three strings or fewer, as in an A-shape barre.
    var rest = down.filter(function(p){ return p[1] !== low; }), row = rest.length > 1 && rest.every(function(p){ return p[1] === rest[0][1]; }) &&
      rest[rest.length-1][0] - rest[0][0] === rest.length - 1;
    return across && row ? 2 : Infinity;
  }

  // Playable shapes for a chord, easiest first. open: the pitch of each open string,
  // lowest first. near: a fret to stay close to, or null.
  function voicings(chord, open, near){
    var pcs = chord.iv.map(function(v){ return (chord.root + v) % 12; }), found = [], seen = {};
    var fifth = (chord.root + 7) % 12, must = pcs.filter(function(pc){ return !(pcs.length > 3 && pc === fifth); });
    // Six and seven notes don't fit in a hand: the ninth and eleventh can go too.
    if(pcs.length > 5) must = must.filter(function(pc){ return pc !== (chord.root + 2) % 12; });
    if(must.indexOf(chord.bass) < 0) must = must.concat(chord.bass);
    var want = pcs.indexOf(chord.bass) < 0 ? pcs.concat(chord.bass) : pcs;
    for(var low=0;low<open.length;low++) for(var bassFret=0;bassFret<=17;bassFret++){
      if((open[low] + bassFret) % 12 !== chord.bass) continue;
      for(var base=Math.max(1, bassFret-3);base<=Math.max(1, bassFret || 5);base++){
        if(bassFret && (bassFret < base || bassFret > base + 3)) continue;
        (function grow(s, spots){
          var have = spots.map(function(p){ return (open[p[0]] + p[1]) % 12; });
          if(spots.length >= Math.min(3, must.length) && must.every(function(pc){ return have.indexOf(pc) >= 0; })) keep(spots);
          if(s >= open.length || spots.length >= 6) return;
          var skipped = s - spots[spots.length-1][0] - 1;
          if(skipped < 1 && !spots.skip){ var next = spots.slice(); next.skip = true; grow(s + 1, next); }   // one muted string at most
          var tries = [0]; for(var f=base;f<base+4;f++) tries.push(f);
          tries.forEach(function(f){
            if(want.indexOf((open[s] + f) % 12) < 0) return;
            if(f === 0 && base > 5) return;
            if(open[s] + f <= open[spots[spots.length-1][0]] + spots[spots.length-1][1]) return;       // no doubled or crossed notes
            var more = spots.concat([[s, f]]); more.skip = spots.skip;
            if(fingers(more) <= 4) grow(s + 1, more);
          });
        })(low + 1, [[low, bassFret]]);
      }
    }
    function keep(spots){
      var key = spots.join(";");
      if(seen[key]) return;
      seen[key] = true;
      var frets = spots.map(function(p){ return p[1]; }), down = frets.filter(Boolean), at = down.length ? Math.min.apply(null, down) : 0;
      var pitches = spots.map(function(p){ return open[p[0]] + p[1]; }), count = {}, cost = 0;
      pitches.forEach(function(p){ count[p % 12] = (count[p % 12] || 0) + 1; });
      cost += fingers(spots) * .5 + (Math.max.apply(null, down.concat(at)) - at) * .4;
      cost += spots.skip ? 1.2 : 0;
      if(pcs.length > 2) cost -= Math.min(spots.length, 6) * .75; else cost += Math.abs(spots.length - 3) * 1.5;      // fuller is better, but power chords are three notes
      if(chord.iv.indexOf(7) >= 0 && !count[fifth]) cost += .4;
      for(var pc in count) if(+pc !== chord.root && +pc !== fifth) cost += (count[pc] - 1) * .5;                     // doubled thirds and sevenths stick out
      // Ninths, elevenths and thirteenths belong on top, above the third.
      chord.iv.forEach(function(v){
        if(v < 12) return;
        var own = pitches.filter(function(p){ return p % 12 === (chord.root + v) % 12; });
        if(!own.length) return;
        if(own[0] - pitches[0] < 12) cost += 3;
        else if(own[0] === pitches[pitches.length-1]) cost -= 1.5;
      });
      // Close notes turn to mud down low.
      for(var i=1;i<pitches.length;i++) if(pitches[i-1] < 45 && pitches[i] - pitches[i-1] < 5) cost += 2.5;
      if(pitches[0] < 38 && pcs.length > 2) cost += (38 - pitches[0]) * .25;
      cost += near === null || near === undefined ? at * .14 : Math.abs((at || 1) - near) * .8;
      if(near !== null && near !== undefined && near > 4 && frets.indexOf(0) >= 0) cost += 3;
      found.push({ spots:spots.slice(), at:at, cost:cost });
    }
    found.sort(function(a, b){ return a.cost - b.cost; });
    // Leave out the ones that are just another with a string missing.
    var out = [];
    found.forEach(function(v){
      if(out.length < 12 && !out.some(function(o){
        var a = o.spots.map(String), b = v.spots.map(String), small = a.length < b.length ? a : b, big = small === a ? b : a;
        return small.every(function(x){ return big.indexOf(x) >= 0; }) || (Math.abs(o.at - v.at) < 2 && small.filter(function(x){ return big.indexOf(x) >= 0; }).length >= small.length - 1);
      })) out.push(v);
    });
    return out;
  }

  // One way up through a set of notes, lowest string to highest, near a fret. `per` is how
  // many notes to play on each string; without it, whatever lies under the hand.
  function path(pcs, root, open, near, per){
    var out = [], pitch = null, s, f;
    function has(p){ return pcs.indexOf(((p % 12) + 12) % 12) >= 0; }
    if(!per){
      for(s=0;s<open.length;s++){
        for(f=near;f<=Math.min(FRETS, near + REACH);f++){
          var p = open[s] + f;
          if(!has(p) || (pitch !== null && p <= pitch)) continue;
          // The stretch fret is only for notes the next string doesn't have under the hand.
          if(f === near + REACH && s + 1 < open.length && p - open[s+1] >= Math.max(0, near - 1)) continue;
          out.push([s, f]); pitch = p;
        }
      }
      if(out.length > 1) return out;
    }
    per = per || 2;
    f = near;
    for(s=0;s<open.length;s++){
      var from = pitch === null ? open[s] + near : pitch + 1, here = 0;
      for(p=from;here<per && p<=open[s]+FRETS;p++) if(has(p) && p >= open[s]){ out.push([s, p - open[s]]); pitch = p; here++; }
    }
    return out;
  }
  // Starts a path on its root, unless that would leave next to nothing.
  function fromRoot(spots, open, root){
    var i = spots.findIndex(function(p){ return (open[p[0]] + p[1]) % 12 === root; });
    return i > 0 && spots.length - i >= 5 ? spots.slice(i) : spots;
  }

  var ORDERS = {
    up:function(n){ return n.map(function(_, i){ return i; }); },
    down:function(n){ return n.map(function(_, i){ return n.length - 1 - i; }); },
    up_down:function(n){ return ORDERS.up(n).concat(ORDERS.down(n).slice(1)); },
    thirds:function(n){ var o = []; for(var i=0;i+2<n.length;i++) o.push(i, i + 2); return o.concat(n.length - 2, n.length - 1).filter(function(i){ return i >= 0; }); },
    groups_of_3:function(n){ var o = []; for(var i=0;i+2<n.length;i++) o.push(i, i+1, i+2); return o; },
    groups_of_4:function(n){ var o = []; for(var i=0;i+3<n.length;i++) o.push(i, i+1, i+2, i+3); return o; }
  };
  function order(spots, pattern){ return ORDERS[pattern || "up"](spots).map(function(i){ return spots[i]; }); }

  global.HendrixShapes = { parse:parse, degree:degree, voicings:voicings, fingers:fingers, path:path, fromRoot:fromRoot, order:order, KINDS:KINDS, ORDERS:Object.keys(ORDERS) };
})(typeof window !== "undefined" ? window : globalThis);
