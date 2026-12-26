// Records a guitar one note at a time: which notes to ask for, hearing when one is
// played, and checking it's the right one. The page does the talking (Guitar sampling in Settings).
(function(global){
  "use strict";
  var TAKES = 2, STEP = 3;                               // every third fret, twice each
  var RING = 4, MUTE = .7;                               // how many seconds of it to keep

  // The notes to record, in playing order. `open` is the pitch of each string, lowest first.
  // Every string ringing, then palm mutes on the low strings, where they get used.
  function plan(open){
    var list = [], count = open.length;
    function add(i, last, muted){
      for(var fret=0;fret<=last;fret+=STEP) for(var take=1;take<=TAKES;take++){
        list.push({ id:"s" + (count - i) + "-f" + fret + (muted ? "-mute-" : "-ring-") + take,
          string:count - i, fret:fret, open:open[i], midi:open[i] + fret, muted:muted, take:take });
      }
    }
    open.forEach(function(p, i){ add(i, i === count - 1 ? 24 : 12, false); });
    open.slice(0, Math.max(1, count - 3)).forEach(function(p, i){ add(i, 12, true); });
    return list;
  }

  function rms(x, from, to){
    var s = 0;
    for(var i=from;i<to;i++) s += x[i]*x[i];
    return Math.sqrt(s / Math.max(1, to - from));
  }

  // Hears single notes in a steady stream of samples. push() returns null, "start" as a note
  // begins, or { samples } or { problem } once it's over. After that, it waits for quiet.
  function Catcher(rate){
    this.rate = rate; this.hop = Math.round(rate / 100);
    this.part = new Float32Array(this.hop); this.filled = 0;
    this.noise = .001; this.level = 0;
    this.before = [];                                    // the last moments, so the pick isn't cut off
    this.wait();
  }
  Catcher.prototype.wait = function(){ this.state = "settling"; this.calm = 0; this.kept = null; };
  Catcher.prototype.push = function(samples, note){
    var result = null;
    for(var i=0;i<samples.length;i++){
      this.part[this.filled++] = samples[i];
      if(this.filled < this.hop) continue;
      this.filled = 0;
      result = this.step(this.part.slice(), note) || result;
    }
    return result;
  };
  Catcher.prototype.step = function(x, note){
    var level = this.level = rms(x, 0, x.length);
    if(this.state !== "ringing") this.noise = Math.max(.00002, level < this.noise ? this.noise*.8 + level*.2 : this.noise*1.003);
    var quiet = Math.max(this.noise*4, .0015);
    if(this.state === "ringing") return this.ring(x, level, quiet, note);
    this.before.push(x); if(this.before.length > 5) this.before.shift();
    if(this.state === "settling"){
      this.calm = level < quiet ? this.calm + 1 : 0;
      if(this.calm >= 15) this.state = "ready";
      return null;
    }
    if(level < quiet*2) return null;
    this.state = "ringing"; this.kept = this.before; this.before = []; this.loud = []; this.top = 0;
    return "start";
  };
  Catcher.prototype.ring = function(x, level, quiet, note){
    var muted = note.muted, least = muted ? .12 : note.fret > 12 ? .7 : 1.2;       // high notes die away sooner
    this.kept.push(x); this.loud.push(level);
    var n = this.loud.length, self = this, seconds = n / 100;
    function around(at){ var s = 0; for(var i=at-5;i<at;i++) s += self.loud[i]; return s / 5; }      // steadier than one step, which is shorter than a low note's cycle
    var now = n >= 5 ? around(n) : level;
    this.top = Math.max(this.top, now);
    if(n > 40 && now > around(n - 12)*2 && now > this.top*.25) return this.done({ problem:"twice" });
    var long = seconds >= (muted ? MUTE : RING) + .06;
    if(!long && (n < 10 || now > quiet)) return null;
    if(muted && seconds >= .5 && around(50) > this.top*.4) return this.done({ problem:"rang" });
    if(seconds < least) return this.done({ problem:muted ? "faint" : "short" });
    var all = new Float32Array(this.kept.length*this.hop);
    this.kept.forEach(function(part, i){ all.set(part, i*self.hop); });
    return this.done({ samples:all });
  };
  Catcher.prototype.done = function(result){ this.wait(); return result; };

  // How alike the sound is to itself `lag` samples later, 1 being identical.
  function match(x, lag){
    var c = 0, a = 0, b = 0;
    for(var i=0;i+lag<x.length;i++){ c += x[i]*x[i+lag]; a += x[i]*x[i]; b += x[i+lag]*x[i+lag]; }
    return a && b ? c / Math.sqrt(a*b) : 0;
  }
  function bestLag(x, from, to){
    var best = -1, at = from;
    for(var lag=from;lag<=to;lag++){ var m = match(x, lag); if(m > best){ best = m; at = lag; } }
    var l = match(x, at - 1), r = match(x, at + 1), bend = l - 2*best + r;
    return { lag:at + (bend < 0 ? .5*(l - r)/bend : 0), match:best };
  }
  function hzOf(midi){ return 440*Math.pow(2, (midi - 69)/12); }

  // Checks a caught note against the one asked for. Returns { problem } or the trimmed
  // samples with how far out of tune it is (cents) and how much to turn it up or down (gain).
  function check(samples, rate, note){
    var peak = 0, i;
    for(i=0;i<samples.length;i++) peak = Math.max(peak, Math.abs(samples[i]));
    if(peak > .985) return { problem:"loud" };
    for(i=0;i<samples.length && Math.abs(samples[i]) < peak*.08;) i++;
    var start = Math.max(0, i - Math.round(rate*.002)), x = samples.slice(start, start + Math.round(rate*(note.muted ? MUTE : RING)));
    var seg = note.muted ? x.subarray(Math.round(rate*.04), Math.round(rate*.3)) : x.subarray(Math.round(rate*.2), Math.round(rate*.8));
    var period = rate / hzOf(note.midi), near = Math.pow(2, 6.5/12);
    // Within half an octave either way. A whole octave out would be 12 frets away, so nobody does that by mistake.
    var found = bestLag(seg, Math.floor(period/near), Math.ceil(period*near));
    var off = 12*Math.log2(period / found.lag);
    if(found.match < .5) return { problem:"unclear" };
    if(Math.abs(off) > .6) return { problem:"wrong", heard:Math.round(note.midi + off) };
    // Again over several cycles at once, which is far more exact.
    var many = Math.max(1, Math.floor(Math.min(rate*.08, seg.length*.4) / found.lag)), slack = Math.max(2, found.lag*.02*Math.min(many, 5));
    var fine = bestLag(seg, Math.round(found.lag*many - slack), Math.round(found.lag*many + slack));
    var cents = 1200*Math.log2(period*many / fine.lag);
    if(Math.abs(cents) > 45) return { problem:"tuning", cents:Math.round(cents) };
    var fade = Math.min(x.length, Math.round(rate*(note.muted ? .05 : .3)));
    for(i=0;i<fade;i++) x[x.length - 1 - i] *= i/fade;
    for(i=0;i<48 && i<x.length;i++) x[i] *= i/48;
    return { samples:x, cents:Math.round(cents*10)/10, gain:Math.round(Math.min(20, Math.max(.2, .25 / rms(x, 0, Math.round(rate*.15))))*100)/100 };
  }

  global.HendrixSampler = { plan:plan, Catcher:Catcher, check:check };
})(typeof window !== "undefined" ? window : globalThis);
