// Turns a saved riff into tab. Used by the page, and by server.js for Claude.
//
//   transcribe  the recording -> when each note was picked and what it was
//   findTempo   those times   -> beats per minute and where a beat falls
//   finger      the notes     -> a string and fret for each
//   layout      all of it     -> bars, for drawing or for plain text
//
// Audio says which note was played but not where on the neck, so `finger` picks
// the easiest way to play it, working around any places the player has fixed.
(function(global){
  "use strict";

  var Pitch = global.HendrixPitch, Chords = global.HendrixChords;
  var FRETS = 24;

  // ---------- picking ----------
  var HOP = 256, SIZE = 1024;

  // Pick strokes: sudden rises across many bands at once. Low strings ringing
  // together also swell and fade, but slowly, in few bands, and mostly low down, so
  // each band is compared with the loudest it and its neighbours were just before,
  // and the upper bands count for more.
  var PICK = { bands:36, low:130, back:4, squash:350, low_weight:.45, over:1.45, floor:.085 };
  function onsets(x, rate){
    var frames = Math.max(0, Math.floor((x.length - SIZE) / HOP) + 1), flux = new Float32Array(frames), loud = new Float32Array(frames);
    var bands = PICK.bands, level = [], coef = [], weight = [], total = 0, win = new Float32Array(SIZE), part = new Float32Array(SIZE), k, b, f, i;
    for(b=0;b<bands;b++){
      var hz = PICK.low * Math.pow(7000/PICK.low, b/(bands-1));
      coef.push(2 * Math.cos(2 * Math.PI * hz / rate));
      weight.push(PICK.low_weight + (1 - PICK.low_weight) * Math.min(1, Math.max(0, Math.log2(hz/200) / 2.5)));
      total += weight[b];
    }
    for(k=0;k<SIZE;k++) win[k] = .5 - .5 * Math.cos(2 * Math.PI * k / SIZE);
    for(f=0;f<frames;f++){
      var e = 0, now = new Float32Array(bands);
      for(k=0;k<SIZE;k++){ part[k] = x[f*HOP+k] * win[k]; e += part[k]*part[k]; }
      loud[f] = Math.sqrt(e / SIZE);
      for(b=0;b<bands;b++){                              // Goertzel: one frequency at a time, no FFT needed
        var s1 = 0, s2 = 0, c = coef[b];
        for(k=0;k<SIZE;k++){ var s = part[k] + c*s1 - s2; s2 = s1; s1 = s; }
        now[b] = Math.sqrt(Math.max(0, s1*s1 + s2*s2 - c*s1*s2)) * 4 / SIZE;
      }
      level.push(now);
    }
    // Relative to how loud this recording gets, so quiet players work too.
    var peak = 0, out = [], sec = HOP / rate;
    for(f=0;f<frames;f++) peak = Math.max(peak, loud[f]);
    if(!peak) return { list:[], loud:loud, sec:sec, gate:1 };
    level.forEach(function(row){ for(b=0;b<bands;b++) row[b] = Math.log(1 + PICK.squash * row[b] / peak); });
    for(f=PICK.back;f<frames;f++){
      var rise = 0, was = level[f-PICK.back], now2 = level[f];
      for(b=0;b<bands;b++) rise += weight[b] * Math.max(0, now2[b] - Math.max(was[b], b ? was[b-1] : 0, b < bands-1 ? was[b+1] : 0));
      flux[f] = rise / total;
    }
    var gate = Math.max(.0004, peak * .02), gap = Math.round(.055 / sec);
    for(f=2;f<frames-2;f++){
      var top = true, near = [], after = 0;
      for(i=Math.max(0, f-5);i<=Math.min(frames-1, f+5);i++) if(flux[i] > flux[f] || (flux[i] === flux[f] && i < f)) top = false;
      if(!top) continue;
      for(i=Math.max(0, f-24);i<Math.min(frames, f+25);i++) near.push(flux[i]);
      near.sort(function(a, b){ return a - b; });
      if(flux[f] < near[near.length >> 1] * PICK.over + PICK.floor) continue;
      for(i=f;i<Math.min(frames, f+10);i++) after = Math.max(after, loud[i]);
      if(after < gate) continue;
      var last = out[out.length-1];
      if(last && f - last.f < gap){ if(flux[f] > last.w){ last.f = f; last.w = flux[f]; } continue; }
      out.push({ f:f, w:flux[f] });
    }
    return { list:out.map(function(o){ return { t:(o.f*HOP + SIZE*.35) / rate, w:o.w }; }), loud:loud, sec:sec, gate:gate };
  }

  function midiOf(hz){ return 69 + 12 * Math.log2(hz / 440); }
  function middle(list){ return list.slice().sort(function(a, b){ return a - b; })[list.length >> 1]; }

  // Reads x (one channel, floats) and returns [{ t, d, midis, slur? }], times in
  // seconds from the start of x. midis is empty when a pick stroke had no clear pitch.
  // `lowest` is the lowest open string. `pause` is awaited now and then so a page
  // stays responsive.
  async function transcribe(x, rate, lowest, pause){
    var on = onsets(x, rate), n = Pitch.windowSize(rate), buf = new Float32Array(n);
    var analyser = new Chords.Analyser(rate), wide = new Float32Array(analyser.n), notes = [], i, k;
    var end = x.length / rate;

    // The single pitch at time t, using nothing from before `from`.
    function pitchAt(t, from){
      var stop = Math.min(x.length, Math.round(t * rate)), start = Math.max(0, stop - n, Math.round(from * rate));
      if(stop - start < n * .3) return null;
      buf.fill(0);
      buf.set(x.subarray(start, stop), n - (stop - start));
      var hz = Pitch.detect(buf, rate);
      return hz ? midiOf(hz) : null;
    }
    function silentFrom(from, to){
      for(var f=Math.round(from/on.sec)+6;f*on.sec<to && f<on.loud.length;f++) if(on.loud[f] < on.gate * .5) return f * on.sec;
      return to;
    }
    // Damping the strings makes a click too, but the sound drops instead of growing.
    function letGo(at){
      var f = Math.round(at/on.sec), was = 0, now = 0;
      for(var i=4;i<10;i++){ was += on.loud[f-i] || 0; now += on.loud[f+i] || 0; }
      return now < was * .5;
    }
    var parts = on.list.map(function(o, i){
      var next = on.list[i+1] ? on.list[i+1].t : end;
      return { t:o.t, w:o.w, next:next, stop:silentFrom(o.t, next) };
    });
    for(i=0;i<parts.length;i++){
      var p = parts[i], len = p.stop - p.t, reads = [];
      for(var t=p.t+.06;t<=Math.max(p.t+.061, p.stop-.004);t+=.03){
        var m = pitchAt(t, p.t - .003);
        if(m !== null) reads.push({ t:t, m:m });
        if(reads.length >= 40) break;
      }
      p.reads = reads;
      p.pitch = reads.length ? Math.round(middle(reads.slice(0, 5).map(function(r){ return r.m; }))) : null;
      if(pause && i % 8 === 7) await pause(i / parts.length * .6);
    }
    for(i=0;i<parts.length;i++){
      p = parts[i];
      // Chords need a longer look, so borrow from the strokes after it if they sound the same.
      var stop = p.stop;
      for(k=i+1;k<parts.length && stop - p.t < .34 && parts[k].pitch === p.pitch && parts[k].t - stop < .02;k++) stop = parts[k].stop;
      var from = Math.round((p.t + .008) * rate), count = Math.min(analyser.n, Math.round((stop - p.t - .008) * rate), x.length - from);
      var chord = null;
      if(count > rate * .07){
        wide.fill(0);
        var pad = (analyser.n - count) >> 1, edge = Math.min(count >> 2, Math.round(rate * .02));
        for(k=0;k<count;k++) wide[pad+k] = x[from+k] * Math.min(1, (k+1)/edge, (count-k)/edge);
        chord = Chords.match(analyser.notes(wide), null, Chords.TAB);
      }
      var isChord = chord && chord.midis.length > 1 && !(p.pitch !== null && p.pitch >= chord.midis[0]);
      if(isChord){
        var bass = chord.midis[0], held = chord.midis;
        // Anything above the octave in a power chord is an overtone.
        if(chord.suffix === "5") held = held.filter(function(m){ return m <= bass + 12; });
        // Low down, the 3rd overtone of each string is strong enough to pass for a note.
        else if(bass < 40) held = held.filter(function(m){ return held.indexOf(m - 19) < 0 && held.indexOf(m - 26) < 0; });
        notes.push({ t:p.t, d:p.stop - p.t, midis:held, w:p.w });
      } else if(p.pitch !== null && p.pitch < lowest){
        // Lower than the guitar goes: a power chord, whose notes together repeat at
        // the rate of a note an octave below the root.
        notes.push({ t:p.t, d:p.stop - p.t, midis:[p.pitch + 12, p.pitch + 19], w:p.w, short:true });
      }
      else if(p.pitch === null){ if(p.w > .35 && p.next - p.t > .09 && !letGo(p.t)) notes.push({ t:p.t, d:p.stop - p.t, midis:[], w:p.w }); }
      else {
        // Hammer-ons, pull-offs and slides change the pitch without a pick stroke.
        var cur = { t:p.t, d:0, midis:[p.pitch], w:p.w }, streak = 0;
        notes.push(cur);
        p.reads.forEach(function(r, j){
          var m = Math.round(r.m), jump = Math.abs(m - cur.midis[0]);
          if(!jump || jump > 7 || Math.abs(r.m - m) > .3){ streak = 0; return; }
          streak = j && Math.round(p.reads[j-1].m) === m ? streak + 1 : 1;
          if(streak < 2) return;
          var at = p.reads[j-1].t - .045;
          if(at - cur.t < .05) return;
          cur.d = at - cur.t;
          cur = { t:at, d:0, midis:[m], w:p.w * .5, slur:true };
          notes.push(cur);
          streak = 0;
        });
        cur.d = p.stop - cur.t;
      }
      if(pause && i % 8 === 7) await pause(.6 + i / parts.length * .4);
    }
    // The same power chord heard with and without its octave is most likely the
    // same shape each time, so go with the majority.
    var shapes = {};
    function kind(o){ return o.midis.length > 1 && o.midis.length < 4 && o.midis[1] === o.midis[0] + 7 ? o.midis[0] : null; }
    notes.forEach(function(o){ var k = kind(o); if(k !== null && !o.short){ var c = shapes[k] = shapes[k] || [0, 0]; c[o.midis.length === 3 ? 1 : 0]++; } });
    notes.forEach(function(o){
      var k = kind(o);
      if(k !== null && !o.short && shapes[k][0] && shapes[k][1]) o.midis = shapes[k][1] >= shapes[k][0] ? [k, k+7, k+12] : [k, k+7];
    });
    // Short power chords borrow their full shape from the same chord nearby.
    notes.forEach(function(o){
      if(!o.short) return;
      var near = null;
      notes.forEach(function(c){
        if(!c.short && c.midis.length > 1 && c.midis[0] === o.midis[0] && c.midis[1] === o.midis[1] &&
           (!near || Math.abs(c.t - o.t) < Math.abs(near.t - o.t))) near = c;
      });
      if(near) o.midis = near.midis;
    });
    return notes.map(function(o){
      var r = { t:Math.round(o.t*1000)/1000, d:Math.round(Math.max(.03, o.d)*1000)/1000, midis:o.midis, w:Math.round(o.w*100)/100 };
      if(o.slur) r.slur = true;
      return r;
    });
  }

  // ---------- palm mutes ----------
  // The palm kills a string's upper overtones first. So a moment after the stroke a
  // muted note has only its low end left, while an open one is still bright. Needs
  // the dry signal: distortion puts the overtones back. Notes higher than `high`
  // are left alone, as they lose their overtones quickly anyway.
  var MUTE = { low:400, from:700, to:4000, at:[.12, .16], high:52, level:-23, fade:5 };
  function filter(x, kind, hz, rate){
    var w = 2*Math.PI*hz/rate, c = Math.cos(w), al = Math.sin(w)/Math.SQRT2, a0 = 1 + al, y = new Float32Array(x.length);
    var b1 = (kind === "low" ? 1 - c : -1 - c)/a0, b0 = Math.abs(b1)/2, a1 = -2*c/a0, a2 = (1 - al)/a0, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for(var i=0;i<x.length;i++){
      var v = b0*x[i] + b1*x1 + b0*x2 - a1*y1 - a2*y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }
  // How bright each stroke in x is a moment after it's picked, in dB, and how much
  // brighter it began. null when it's too short to tell. Times are from the start of x.
  function brightness(x, rate, notes){
    return notes.map(function(n){
      var start = Math.round((n.t - .02)*rate), part = x.subarray(Math.max(0, start), Math.round((n.t + .2)*rate)), lead = n.t - Math.max(0, start)/rate;
      var late = n.d >= MUTE.at[1] + .01 ? MUTE.at : [Math.max(.03, n.d - .05), n.d - .01];
      if(late[1] - late[0] < .015 || part.length < (lead + late[1])*rate) return null;
      var low = filter(part, "low", MUTE.low, rate), top = filter(filter(part, "high", MUTE.from, rate), "low", MUTE.to, rate);
      function ratio(a, b){
        var l = 1e-12, h = 1e-12;
        for(var i=Math.round((lead + a)*rate);i<Math.round((lead + b)*rate);i++){ l += low[i]*low[i]; h += top[i]*top[i]; }
        return 10*Math.log10(h/l);
      }
      var now = ratio(late[0], late[1]);
      return { late:now, faded:ratio(.01, .05) - now };
    });
  }
  // Marks the palm muted notes with pm:true. Marks made by hand (pmFixed) are kept.
  function palmMutes(x, rate, notes, offset){
    var shown = brightness(x, rate, notes.map(function(n){ return { t:n.t - (offset || 0), d:n.d }; }));
    var can = notes.map(function(n, i){ return !!shown[i] && !n.gone && !n.slur && n.midis.length > 0 && n.midis[0] <= MUTE.high; });
    // Guitars and pickups differ, so if the strokes fall into two groups near the
    // usual level, split them in the gap.
    var level = MUTE.level, widest = 4, seen = shown.filter(function(s, i){ return can[i]; }).map(function(s){ return s.late; }).sort(function(a, b){ return a - b; });
    for(var i=1;i<seen.length;i++){
      var mid = (seen[i] + seen[i-1])/2;
      if(seen[i] - seen[i-1] > widest && Math.abs(mid - MUTE.level) < 4){ widest = seen[i] - seen[i-1]; level = mid; }
    }
    notes.forEach(function(n, i){
      if(n.pmFixed) return;
      if(can[i] && shown[i].late < level && shown[i].faded > MUTE.fade) n.pm = true; else delete n.pm;
    });
  }

  // ---------- tempo ----------
  // How well the strokes fall on a grid of `step` seconds, 0 to 1, and its phase.
  function grid(notes, step){
    var re = 0, im = 0, sum = 0;
    notes.forEach(function(n){ var a = 2*Math.PI*n.t/step; re += n.w*Math.cos(a); im += n.w*Math.sin(a); sum += n.w; });
    return { fit:sum ? Math.hypot(re, im)/sum : 0, phase:(Math.atan2(im, re)/(2*Math.PI)*step + step) % step };
  }
  // `known` is the metronome's tempo, if it was running. Returns { tempo, start, feel, sure }:
  // start is a time a beat falls on, feel is how many steps a beat is divided into (4 or 3).
  function findTempo(notes, known){
    notes = notes.filter(function(n){ return !n.slur; }).map(function(n){ return { t:n.t, w:Math.sqrt(n.w || 1) }; });
    if(!notes.length) return { tempo:known || 120, start:0, feel:4, sure:!!known };
    if(notes.length < 4) return { tempo:known || 120, start:notes[0].t, feel:4, sure:!!known };
    var best = null, span = notes[notes.length-1].t - notes[0].t;
    function score(bpm){
      var beat = 60/bpm, one = grid(notes, beat), two = grid(notes, beat/2);
      [4, 3].forEach(function(feel){
        var fine = grid(notes, beat/feel);
        // A fine grid fits anything, so the coarser ones count too, and ordinary tempos are favoured.
        var s = fine.fit * (feel === 4 ? 1 : .93) + .45 * (feel === 4 ? two.fit : one.fit) + .35 * one.fit;
        s *= Math.exp(-.5 * Math.pow(Math.log2(bpm/115) / .75, 2));
        if(!best || s > best.s) best = { s:s, bpm:bpm, feel:feel, fit:fine.fit };
      });
    }
    if(known) score(known);
    else {
      var step = Math.min(.5, 3 / Math.max(3, span));     // longer riffs pin the tempo down more tightly
      for(var bpm=60;bpm<=200;bpm+=step) score(bpm);
      var near = best.bpm;
      for(bpm=near-step;bpm<=near+step;bpm+=step/10) score(bpm);
      if(Math.abs(best.bpm - Math.round(best.bpm)) < .35){
        var whole = grid(notes, 60/Math.round(best.bpm)/best.feel).fit;
        if(whole > best.fit - .03) best.bpm = Math.round(best.bpm);
      }
    }
    // The riff most likely starts on a beat, unless most of its weight says otherwise.
    var beat = 60/best.bpm, sub = beat/best.feel, fine = grid(notes, sub);
    var first = notes[0].t, start = fine.phase + Math.round((first - fine.phase)/sub)*sub;
    var top = null;
    for(var i=0;i<best.feel;i++){
      var at = start + i*sub, on = 0;
      notes.forEach(function(n){ var off = Math.abs(((n.t - at)/beat % 1 + 1.5) % 1 - .5); if(off < .5/best.feel) on += n.w; });
      if(i === 0) on *= 1.8;
      if(!top || on > top.on) top = { on:on, at:i ? at - beat : at };
    }
    return { tempo:Math.round(best.bpm*10)/10, start:Math.round(top.at*1000)/1000, feel:best.feel, sure:!!known || (best.fit > .75 && notes.length >= 8) };
  }

  // ---------- key ----------
  // `lean` favours the more common scales when the notes fit several equally well.
  var KEYS = [
    { name:"Natural Minor",     iv:[0,2,3,5,7,8,10], lean:.06 },
    { name:"Major",             iv:[0,2,4,5,7,9,11], lean:.05 },
    { name:"Phrygian",          iv:[0,1,3,5,7,8,10], lean:.03 },
    { name:"Dorian",            iv:[0,2,3,5,7,9,10], lean:.02 },
    { name:"Mixolydian",        iv:[0,2,4,5,7,9,10], lean:.02 },
    { name:"Harmonic Minor",    iv:[0,2,3,5,7,8,11], lean:.01 },
    { name:"Phrygian Dominant", iv:[0,1,4,5,7,8,10], lean:0 },
    { name:"Lydian",            iv:[0,2,4,6,7,9,11], lean:-.01 },
    { name:"Locrian",           iv:[0,1,3,5,6,8,10], lean:-.05 },
    { name:"Double Harmonic Major", iv:[0,1,4,5,7,8,11], lean:-.02 }
  ];
  var MINOR_NAMES = ["C","C♯","D","E♭","E","F","F♯","G","G♯","A","B♭","B"], MAJOR_NAMES = ["C","D♭","D","E♭","E","F","F♯","G","A♭","A","B♭","B"];

  // Suggests what key a riff is in, or as much as can honestly be said:
  //   { home, options:[{ root, scale }, …], clear }
  // home is the note it centers on (null if there isn't one). options are the keys
  // that fit, best first; none if the notes don't settle into a scale. clear means
  // the first is well ahead of the rest.
  function findKey(tab, from, to){
    var all = new Array(12).fill(0), roots = new Array(12).fill(0), sum = 0, count = 0, first = null, last = null, low = 999;
    tab.notes.forEach(function(n){
      if(!n.midis.length || !kept(tab, n, from, to)) return;
      var w = Math.sqrt(Math.min(n.d, 1.5)) * (.6 + Math.min(1, n.w || .5)), power = n.midis.length > 1 && n.midis[1] - n.midis[0] === 7;
      var seen = {};
      n.midis.forEach(function(m, i){
        var pc = m % 12;
        if(seen[pc]) return;
        seen[pc] = true;
        // The fifth of a power chord follows its root around, in key or not.
        var share = i === 0 ? w : w * (power && i === 1 ? .2 : .6);
        all[pc] += share; sum += share;
      });
      roots[n.midis[0] % 12] += w;
      if(first === null) first = n.midis[0] % 12;
      last = n.midis[0] % 12;
      count++;
      low = Math.min(low, n.midis[0]);
    });
    if(!sum) return { home:null, options:[], clear:false };
    var most = Math.max.apply(null, roots), found = [], center = [];
    for(var pc=0;pc<12;pc++){
      var pull = .5 * roots[pc]/most + (pc === first ? .14 : 0) + (pc === last ? .1 : 0) + (pc === low % 12 ? .12 : 0);
      center.push({ pc:pc, pull:pull });
      if(roots[pc] < most * .2) continue;
      KEYS.forEach(function(k){
        var inside = 0, colour = 0;
        k.iv.forEach(function(iv){ inside += all[(pc + iv) % 12]; });
        inside /= sum;
        // Hearing the third, and the second or sixth, is what tells these scales apart.
        [k.iv[2], k.iv[1], k.iv[5]].forEach(function(iv, i){ if(all[(pc + iv) % 12] > sum * .03) colour += i ? .02 : .06; });
        if(inside >= .84) found.push({ pc:pc, inside:inside,        // a few stray notes are allowed
          root:(k.iv[2] === 3 ? MINOR_NAMES : MAJOR_NAMES)[pc], scale:k.name, score:pull + inside*1.6 + colour + k.lean });
      });
    }
    center.sort(function(a, b){ return b.pull - a.pull; });
    found.sort(function(a, b){ return b.score - a.score; });
    var kinds = all.filter(function(v){ return v > sum * .03; }).length;
    var home = center[0].pull - center[1].pull > .08 ? MINOR_NAMES[center[0].pc] : null;
    if(kinds < 4 || count < 6) found = [];          // a few notes fit dozens of keys
    var options = found.filter(function(f){ return f.score > found[0].score - .13; }).slice(0, 3);
    return { home:options.length ? options[0].root : home, options:options.map(function(f){ return { root:f.root, scale:f.scale }; }),
      clear:options.length > 0 && kinds >= 6 && found[0].inside >= .95 && (found.length === 1 || found[0].score - found[1].score > .1) };
  }
  function keyText(key){
    var said = key.options.map(function(o){ return o.root + " " + o.scale; });
    if(said.length) return (key.clear ? "Key: " : said.length > 1 ? "Key could be " : "Key: probably ") + (key.clear ? said[0] : said.join(" or "));
    return key.home ? "Centers on " + key.home + ", no clear key" : "No clear key";
  }

  // ---------- fingering ----------
  // `open` is each string's open note, lowest string first, as are string indexes.
  function places(midi, open){
    var out = [];
    open.forEach(function(o, s){ if(midi - o >= 0 && midi - o <= FRETS) out.push([s, midi - o]); });
    return out;
  }
  function chordShapes(midis, open){
    var shapes = [];
    (function add(i, shape, lo, hi){
      if(shapes.length > 400) return;
      if(i === midis.length){ shapes.push(shape); return; }
      places(midis[i], open).forEach(function(p){
        var last = shape[shape.length-1];
        if(last && p[0] <= last[0]) return;
        var l = p[1] ? Math.min(lo, p[1]) : lo, h = p[1] ? Math.max(hi, p[1]) : hi;
        if(h - l > 4) return;
        add(i + 1, shape.concat([p]), l, h);
      });
    })(0, [], 99, 0);
    return shapes;
  }
  function shapesFor(note, open){
    if(note.at) return [note.at];                         // fixed by the player
    if(!note.midis.length) return [[]];
    if(note.midis.length === 1) return places(note.midis[0], open).map(function(p){ return [p]; });
    // If it can't be held as heard, a doubled octave was probably an overtone.
    var midis = note.midis.slice().sort(function(a, b){ return a - b; });
    for(;;){
      var shapes = chordShapes(midis, open);
      if(shapes.length || midis.length === 1) return shapes;
      var drop = -1;
      for(var i=midis.length-1;i>0 && drop<0;i--) if(midis.slice(0, i).some(function(m){ return (midis[i]-m) % 12 === 0; })) drop = i;
      midis.splice(drop < 0 ? midis.length-1 : drop, 1);
    }
  }
  function shapeCost(shape){
    var cost = 0;
    for(var i=1;i<shape.length;i++) cost += (shape[i][0] - shape[i-1][0] - 1) * .6;     // skipped strings
    var fretted = shape.filter(function(p){ return p[1]; }).map(function(p){ return p[1]; });
    if(fretted.length > 1) cost += (Math.max.apply(null, fretted) - Math.min.apply(null, fretted)) * .3;
    // Open strings go with chords near the nut, not with a hand further up.
    if(fretted.length && fretted.length < shape.length) cost += Math.max(0, Math.min.apply(null, fretted) - 4) * .4;
    return cost;
  }
  // ---------- articulations ----------
  // `join` on a note says how it's reached from the one before it on its string without
  // picking: "legato" (a hammer-on going up, a pull-off going down), "slide", or null for
  // picked. Unset, it's whatever was heard. `marks` lists the rest, by the ids here. `code`
  // is what the tab shows, and marks that share a `group` replace each other.
  var MARKS = [
    { id:"slide_in",         label:"Slide in",         code:"" },
    { id:"slide_out",        label:"Slide out",        code:"" },
    { id:"bend_half",        label:"Bend ½",           code:"↑½", group:"bend" },
    { id:"bend_full",        label:"Bend full",        code:"↑1", group:"bend" },
    { id:"vibrato",          label:"Vibrato",          code:"~" },
    { id:"tap",              label:"Tap",              code:"T" },
    { id:"pinch_harmonic",   label:"Pinch harmonic",   code:"PH", group:"harmonic" },
    { id:"natural_harmonic", label:"Natural harmonic", code:"NH", group:"harmonic" },
    { id:"dead_note",        label:"Dead note",        code:"" },
    { id:"let_ring",         label:"Let ring",         code:"LR" },
    { id:"tremolo",          label:"Tremolo picking",  code:"TP" },
    { id:"accent",           label:"Accent",           code:">" },
    { id:"staccato",         label:"Staccato",         code:"•" }
  ];
  var JOINS = { hammer:{ label:"Hammer-on", code:"H" }, pull:{ label:"Pull-off", code:"P" }, slide:{ label:"Slide", code:"S" } };
  function joinOf(note){ return note.join !== undefined ? note.join : note.slur ? "legato" : null; }
  function has(note, id){ return (note.marks || []).indexOf(id) >= 0; }
  function mark(note, id, on){
    var group = MARKS.filter(function(m){ return m.id === id; })[0].group;
    var left = (note.marks || []).filter(function(m){ return m !== id && !(on && group && MARKS.some(function(o){ return o.id === m && o.group === group; })); });
    if(on) left.push(id);
    note.marks = MARKS.map(function(m){ return m.id; }).filter(function(m){ return left.indexOf(m) >= 0; });
  }
  // Where each joined note comes from: { how, from, strings }, `from` being the earlier note's
  // place in the list and `strings` those that change fret. A drone in between is skipped for
  // joins made by hand. With nothing to come from, a heard join is dropped (it was a misreading)
  // and one made by hand has no strings.
  function links(notes, shapes){
    return notes.map(function(note, i){
      var join = joinOf(note), byHand = note.join !== undefined;
      if(!join || !shapes[i].length) return null;
      for(var k=i-1;k>=Math.max(0, i - (byHand ? 4 : 1));k--){
        var strings = shapes[i].filter(function(p){ return shapes[k].some(function(q){ return q[0] === p[0] && q[1] !== p[1]; }); }).map(function(p){ return p[0]; });
        if(!strings.length) continue;
        var fret = function(shape){ return shape.filter(function(p){ return p[0] === strings[0]; })[0][1]; };
        return { how:join === "slide" ? "slide" : fret(shapes[i]) > fret(shapes[k]) ? "hammer" : "pull", from:k, strings:strings };
      }
      return byHand ? { how:join === "slide" ? "slide" : "hammer", from:null, strings:[] } : null;
    });
  }

  // Finds the least hand movement over the whole riff. Returns a shape, [[string, fret], …], per note.
  function finger(notes, open){
    var layers = [], prev = null;
    notes.forEach(function(note, i){
      var gap = i ? note.t - notes[i-1].t : 1;
      var layer = shapesFor(note, open).map(function(shape){
        var frets = shape.map(function(p){ return p[1]; }).filter(Boolean);
        var lo = frets.length ? Math.min.apply(null, frets) : null, hi = frets.length ? Math.max.apply(null, frets) : null;
        var best = null;
        (prev || [{ cost:0, hand:null, shape:[] }]).forEach(function(from, k){
          var hand = from.hand, cost = from.cost;
          if(lo !== null){
            if(hand === null) hand = lo;
            var barre = frets.filter(function(f){ return f === lo; }).length > 1;    // one finger flat across, so the hand is right there
            var move = barre ? Math.abs(hand - lo) * .6 : Math.max(0, hand - lo, hi - (hand + 3));
            if(move) hand = barre || hand > lo ? lo : Math.max(1, hi - 3);
            cost += move * (gap > .6 ? .5 : 1) + (move ? .4 : 0) + hand * .05;
            if(shape.length === 1) cost += .02 * lo;
          } else if(shape.length && hand !== null && hand > 5) cost += .3;
          if(shape.length && from.shape.length) cost += Math.abs(shape[0][0] - from.shape[0][0]) * .12;
          // A hammer-on, pull-off or slide stays on its string.
          if(joinOf(note) && shape.length && from.shape.length && !shape.some(function(p){ return from.shape.some(function(q){ return q[0] === p[0] && q[1] !== p[1]; }); })) cost += 3;
          // Chords usually move as one shape along the same strings.
          if(shape.length > 1 && from.shape.length > 1 && shape[0][0] !== from.shape[0][0]) cost += .8;
          if(best === null || cost < best.cost) best = { cost:cost, hand:hand, from:k };
        });
        return { shape:shape, cost:best.cost + shapeCost(shape), hand:best.hand, from:best.from };
      });
      if(!layer.length) layer = [{ shape:[], cost:0, hand:null, from:0 }];
      layers.push(layer);
      prev = layer;
    });
    var out = [], at = 0;
    if(prev) prev.forEach(function(s, k){ if(s.cost < prev[at].cost) at = k; });
    for(var i=layers.length-1;i>=0;i--){ out[i] = layers[i][at].shape; at = layers[i][at].from; }
    return out;
  }
  // Puts a note exactly where the player says, [[string, fret], …], and takes its
  // pitches from there. What was heard is kept, so `unplace` can go back to it.
  function place(note, at, open){
    if(!note.heard && !note.added) note.heard = note.midis;
    note.at = at.slice().sort(function(a, b){ return a[0] - b[0]; });
    note.midis = note.at.map(function(p){ return open[p[0]] + p[1]; }).sort(function(a, b){ return a - b; });
  }
  function unplace(note){
    if(note.heard) note.midis = note.heard;
    delete note.at; delete note.heard;
  }
  // The same pitches, that many strings up or down the neck, or null if they don't fit.
  function restring(shape, by, open){
    var moved = shape.map(function(p){ var s = p[0] + by; return [s, open[p[0]] + p[1] - open[s]]; });
    return moved.every(function(p){ return p[1] >= 0 && p[1] <= FRETS; }) ? moved : null;       // off the edge is NaN, so it fails too
  }
  // Other ways to play one note or chord, easiest first.
  function options(note, open){
    return shapesFor({ midis:note.midis }, open).sort(function(a, b){
      var f = function(s){ return shapeCost(s) + s.reduce(function(m, p){ return m + p[1]; }, 0) / s.length * .2; };
      return f(a) - f(b);
    });
  }

  // ---------- deleted bars ----------
  // Bars deleted from the middle are kept in tab.cuts as [from, to] in seconds, and
  // the recording is left alone. Everything after a cut moves up to close the gap.
  function cutsIn(tab, from, to){
    return (tab.cuts || []).filter(function(c){ return c[1] > from + .001 && c[0] < to - .001; }).sort(function(a, b){ return a[0] - b[0]; });
  }
  function closeUp(cuts, t){          // a time in the recording -> with the gaps closed
    var out = t;
    cuts.forEach(function(c){ if(t > c[0]) out -= Math.min(t, c[1]) - c[0]; });
    return out;
  }
  function openUp(cuts, t, end){      // and back. Right on a cut, `end` means the side before it.
    cuts.forEach(function(c){ if(t > c[0] + (end ? 1e-3 : -1e-3)) t += c[1] - c[0]; });
    return t;
  }
  function kept(tab, n, from, to){
    return !n.gone && n.t >= from - .03 && n.t < to && !(tab.cuts || []).some(function(c){ return n.t >= c[0] && n.t < c[1]; });
  }
  function round(t){ return Math.round(t*1000)/1000; }
  // The loop that leaves only bars i to j of a layout.
  function keepBars(plan, loop, i, j){
    var bars = plan.bars, before = bars.slice(0, i).reduce(function(all, b){ return all.concat(b.items); }, []).pop();
    var after = bars.slice(j + 1).reduce(function(all, b){ return all.concat(b.items); }, [])[0];
    var from = i > 0 ? Math.max(loop[0], bars[i].from + .03, before ? before.t + .04 : 0) : loop[0];
    var to = j < bars.length - 1 ? Math.min(loop[1], bars[j].to + .03, after ? after.t - .01 : Infinity) : loop[1];
    return [round(from), round(to)];
  }
  // Deletes bars i to j and returns the loop: bars at either end just shorten it.
  function dropBars(tab, plan, loop, i, j){
    var last = plan.bars.length - 1;
    if(i === 0 && j === last) throw new Error("That's every bar in the tab.");
    if(i === 0) return keepBars(plan, loop, j + 1, last);
    if(j === last) return keepBars(plan, loop, 0, i - 1);
    var cut = [round(plan.bars[i].from), round(plan.bars[j].to)];
    tab.cuts = (tab.cuts || []).filter(function(c){
      if(c[1] < cut[0] - .002 || c[0] > cut[1] + .002) return true;
      cut = [Math.min(c[0], cut[0]), Math.max(c[1], cut[1])];
    }).concat([cut]).sort(function(a, b){ return a[0] - b[0]; });
    tab.fixed = true;                 // the cut fits these bars, so don't guess the tempo again
    return loop;
  }

  // The parts of a recording left after keeping, or dropping, everything from a to b.
  function pieces(length, a, b, drop){
    a = Math.max(0, a); b = Math.min(length, b);
    return (drop ? [[0, a], [b, length]] : [[a, b]]).map(function(p){ return p.map(round); }).filter(function(p){ return p[1] - p[0] > .02; });
  }

  // ---------- bars ----------
  // tab: { notes, tempo, start, feel, cuts }, start being the first beat of a bar.
  // Only notes between from and to are included. Bars are numbered from 1, at the
  // one holding the first note. Each has `from` and `to`, where it can be cut without
  // losing a note played a little early. time() does the same for any slot from the start,
  // and slot() goes back: the slot nearest a time.
  function layout(tab, open, beats, from, to){
    var step = 60/tab.tempo/tab.feel, perBar = beats*tab.feel, notes = [], cuts = cutsIn(tab, from, to), start = closeUp(cuts, tab.start);
    tab.notes.forEach(function(n, i){ if(kept(tab, n, from, to)) notes.push(Object.assign({ index:i }, n)); });
    var shapes = finger(notes, open), joined = links(notes, shapes), bars = [], first = null, taken = {};
    notes.forEach(function(n, i){
      var t = closeUp(cuts, n.t) - start, slot = Math.round(t/step);
      if(taken[slot] !== undefined && taken[slot + 1] === undefined && t > slot*step) slot++;    // two strokes, one slot
      while(taken[slot] !== undefined && slot < taken.last + 1) slot++;
      taken[slot] = i; taken.last = slot;
      var bar = Math.floor(slot/perBar);
      if(first === null) first = bar;
      while(bars.length <= bar - first){
        var at = start + (first + bars.length)*perBar*step;
        bars.push({ number:bars.length + 1, t:openUp(cuts, at), from:openUp(cuts, at - step/2), to:openUp(cuts, at + (perBar - .5)*step, true), items:[] });
      }
      bars[bar - first].items.push({ index:n.index, slot:slot - bar*perBar, t:n.t, d:n.d, pm:!!n.pm, marks:n.marks || [],
        link:joined[i] && { how:joined[i].how, from:joined[i].from === null ? null : notes[joined[i].from].index, strings:joined[i].strings },
        fixed:!!n.at, shape:shapes[i], midis:n.midis, chord:n.midis.length > 1 ? Chords.name(n.midis) : null });
    });
    return { bars:bars, perBar:perBar, step:step, cuts:cuts,
      time:function(slot, end){ return openUp(cuts, start + ((first || 0)*perBar + slot - .5)*step, end); },
      slot:function(t){ return Math.round((closeUp(cuts, t) - start)/step) - (first || 0)*perBar; } };
  }

  // The chord names to write above one row of bars: [{ item, bar, label, line }].
  // A name isn't repeated until something outside that chord is played. Names that
  // would run into each other go on a higher line. `place` gives an item's position
  // and `width` a label's, in the same units.
  function chordNames(bars, label, place, width){
    var out = [], ends = [], last = null;
    bars.forEach(function(bar, b){
      bar.items.forEach(function(n){
        if(!n.midis.length) return;
        if(!n.chord){
          if(last && !n.midis.every(function(m){ return last.pcs.indexOf(m % 12) >= 0; })) last = null;
          return;
        }
        var said = label(n.chord);
        if(last && last.said === said) return;
        last = { said:said, pcs:n.midis.map(function(m){ return m % 12; }) };
        var at = place(n, b), line = 0;
        while(ends[line] > at) line++;
        ends[line] = at + width(said);
        out.push({ item:n, bar:b, label:said, line:line });
      });
    });
    return out;
  }
  var SHARPS = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
  function plainChord(c){ return SHARPS[c.root] + c.suffix + (c.bass === c.root ? "" : "/" + SHARPS[c.bass]); }

  function text(tab, open, names, beats, from, to, label){
    var plan = layout(tab, open, beats, from, to), rows = [], perRow = plan.perBar > 16 ? 1 : 2, used = {};
    // h7 hammered, p5 pulled, /7 or \5 slid to, and the same signs for sliding in or out.
    function written(item, p){
      var fret = has(item, "dead_note") ? "x" : String(p[1]), link = item.link, before = "";
      if(link && link.strings.indexOf(p[0]) >= 0){
        var was = plan.bars.reduce(function(all, b){ return all.concat(b.items); }, []).filter(function(o){ return o.index === link.from; })[0];
        var up = p[1] > was.shape.filter(function(q){ return q[0] === p[0]; })[0][1];
        before = link.how !== "slide" ? (up ? "h" : "p") : up ? "/" : "\\";
      } else if(has(item, "slide_in")) before = "/";
      return before + fret + (has(item, "slide_out") && (before + fret).length < 3 ? "\\" : "");
    }
    for(var r=0;r<plan.bars.length;r+=perRow){
      var lines = open.map(function(_, s){ return (names[s] + "  ").slice(0, 2) + "|"; }), head = "   ", mutes = "PM ", codes = [];
      plan.bars.slice(r, r + perRow).forEach(function(bar){
        head += (bar.number + " ".repeat(80)).slice(0, plan.perBar*3 + 1);
        for(var slot=0;slot<plan.perBar;slot++){
          var item = bar.items.filter(function(x){ return x.slot === slot; })[0];
          mutes += item && item.pm ? "m  " : "   ";
          if(item) MARKS.filter(function(m){ return m.code && has(item, m.id); }).forEach(function(m, k){
            codes[k] = (codes[k] || "").padEnd(3 + (plan.bars.indexOf(bar) - r)*(plan.perBar*3 + 1) + slot*3) + m.code;
            used[m.id] = m.code + " " + m.label.toLowerCase();
          });
          open.forEach(function(_, s){
            var cell = "";
            if(item && !item.midis.length) cell = s === 0 ? "x" : "";
            else if(item) item.shape.forEach(function(p){ if(p[0] === s) cell = written(item, p); });
            lines[s] += (cell + "---").slice(0, 3);
          });
        }
        lines = lines.map(function(l){ return l + "|"; });
        mutes += " ";
      });
      var col = function(n, b){ return 3 + b*(plan.perBar*3 + 1) + n.slot*3; }, above = [];
      chordNames(plan.bars.slice(r, r + perRow), label || plainChord, col, function(s){ return s.length + 1; }).forEach(function(c){
        above[c.line] = (above[c.line] || "").padEnd(col(c.item, c.bar)) + c.label;
      });
      rows.push(above.reverse().map(function(l){ return l + "\n"; }).join("") + head.replace(/\s+$/, "") + "\n" + lines.reverse().join("\n") + (mutes.indexOf("m") > 0 ? "\n" + mutes.replace(/\s+$/, "") : "") + codes.map(function(c){ return "\n" + c; }).join(""));
    }
    var key = MARKS.map(function(m){ return used[m.id]; }).filter(Boolean);
    return rows.join("\n\n") + (key.length ? "\n\n" + key.join(", ") : "");
  }

  // ---------- export ----------
  // The whole bars an export covers, in seconds: the loop, with one bar before it so
  // the first stroke isn't cut off. It can start before the recording does. Times have
  // the deleted bars closed up; `pieces` is what that is in the recording.
  function span(tab, open, from, to){
    var plan = layout(tab, open, tab.beats, from, to), bar = plan.perBar*plan.step;
    if(!plan.bars.length) return null;
    var start = plan.bars[0].t - bar, end = start + Math.ceil((closeUp(plan.cuts, to) - start)/bar - .02)*bar, pieces = [], at = start, left = end - start;
    plan.cuts.forEach(function(c){ pieces.push([at, c[0]]); left -= c[0] - at; at = c[1]; });
    pieces.push([at, at + left]);
    return { from:start, to:end, cuts:plan.cuts, pieces:pieces };
  }
  // How Solemn Tones' Odin III reads MIDI. It sounds an octave below the notes it is
  // sent, its lowest is F#, and velocity picks the technique: 127 is a pinch harmonic,
  // 35-126 normal picking, 25-34 a palm mute, 15-24 a tighter one, 14 and under a dead mute.
  var ODIN = { up:12, low:42, soft:50, hard:120, muted:[26, 34], dead:10, pinch:127, hammer:13, pull:14 };
  // Notes below Odin's range would be silent, so the whole stroke goes up another octave.
  function odinNotes(midis){
    var up = ODIN.up, low = Math.min.apply(null, midis);
    while(low + up < ODIN.low) up += 12;
    return midis.map(function(m){ return m + up; });
  }
  function exported(tab, from, to){ return tab.notes.filter(function(n){ return kept(tab, n, from, to); }); }
  function tooLow(tab, from, to){ return exported(tab, from, to).filter(function(n){ return n.midis.some(function(m){ return m + ODIN.up < ODIN.low; }); }).length; }
  // A standard MIDI file for Odin, with the notes at the times they were played.
  function midi(tab, open, name, from, to, span){
    var PPQ = 960, tick = function(t){ return Math.max(0, Math.round((t - span.from)*tab.tempo/60*PPQ)); }, events = [];
    // The tab has the last word: a chord sounds as it's written there.
    var notes = exported(tab, from, to), shapes = finger(notes, open), joined = links(notes, shapes);
    notes = notes.map(function(n, i){
      var t = closeUp(span.cuts, n.t);
      n = Object.assign({}, n, { t:t, d:closeUp(span.cuts, n.t + n.d) - t });
      return shapes[i].length ? Object.assign({}, n, { midis:shapes[i].map(function(p){ return open[p[0]] + p[1]; }).sort(function(a, b){ return a - b; }) }) : n;
    });
    notes.forEach(function(n, i){
      var end = Math.min(n.t + Math.max(.05, n.d), notes[i+1] ? notes[i+1].t : span.to), on = tick(n.t), off = Math.max(on + 30, tick(end));
      var range = n.pm ? ODIN.muted : [ODIN.soft, ODIN.hard];
      var hit = Math.round(range[0] + (range[1] - range[0])*Math.max(0, Math.min(1, n.w === undefined ? .6 : n.w)));
      if(has(n, "pinch_harmonic")) hit = ODIN.pinch;
      if(!n.midis.length || has(n, "dead_note")) hit = ODIN.dead;       // an x in the tab
      var link = joined[i];
      if(link && link.from !== null){             // held under the note, it makes Odin hammer on or pull off. Slides are played the same way
        var before = shapes[link.from].filter(function(p){ return p[0] === link.strings[0]; })[0][1], after = shapes[i].filter(function(p){ return p[0] === link.strings[0]; })[0][1];
        var key = after > before ? ODIN.hammer : ODIN.pull;
        events.push([Math.max(0, on - 10), 1, 0x90, key, 100], [off, 0, 0x80, key, 0]);
      }
      odinNotes(n.midis.length ? n.midis : [open[0]]).forEach(function(m){ events.push([on, 1, 0x90, m, hit], [off, 0, 0x80, m, 0]); });
    });
    events.sort(function(a, b){ return a[0] - b[0] || a[1] - b[1]; });       // ends before starts
    var out = [], now = 0, label = Array.from(new TextEncoder().encode(name)).slice(0, 120), beat = Math.round(6e7/tab.tempo);
    function wait(ticks){
      var parts = [ticks & 127];
      while(ticks >>= 7) parts.unshift(ticks & 127 | 128);
      parts.forEach(function(b){ out.push(b); });
    }
    out.push(0, 0xFF, 3, label.length); label.forEach(function(b){ out.push(b); });
    out.push(0, 0xFF, 0x58, 4, tab.beats, 2, 24, 8, 0, 0xFF, 0x51, 3, beat >> 16, beat >> 8 & 255, beat & 255);
    events.forEach(function(e){ wait(e[0] - now); now = e[0]; out.push(e[2], e[3], e[4]); });
    wait(Math.max(0, tick(span.to) - now)); out.push(0xFF, 0x2F, 0);
    var n = out.length;
    return new Uint8Array([77,84,104,100, 0,0,0,6, 0,0, 0,1, PPQ >> 8, PPQ & 255, 77,84,114,107, n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255].concat(out));
  }

  global.HendrixTab = { palmMutes:palmMutes, brightness:brightness, span:span, midi:midi, tooLow:tooLow, transcribe:transcribe, findTempo:findTempo, finger:finger, place:place, unplace:unplace, restring:restring, options:options, MARKS:MARKS, JOINS:JOINS, mark:mark, has:has, joinOf:joinOf, links:links, layout:layout, cutsIn:cutsIn, keepBars:keepBars, dropBars:dropBars, pieces:pieces, chordNames:chordNames, text:text, findKey:findKey, keyText:keyText, onsets:onsets, PICK:PICK };
})(typeof window !== "undefined" ? window : globalThis);
