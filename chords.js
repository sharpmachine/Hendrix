// Chord detection for the "Note detection" feature.
//
// 1. The spectrum of the last ~340 ms is folded onto a scale of thirds of a semitone.
// 2. It's explained as a mix of guitar notes, each with its own overtones
//    (non-negative matrix factorisation with fixed note shapes). That separates a
//    played third from the one that's always present in a low string's overtones.
// 3. The notes found are matched against chord types, using the lowest note and
//    the current key to choose between chords that share the same notes.
(function(global){
  "use strict";

  var LO = 28, HI = 81;                    // E1 to A5
  var NOTES = HI - LO + 1, PER = 3;        // bands per semitone
  var BAND_LO = LO - 1, BANDS = (103 - BAND_LO) * PER;
  var PARTIALS = 14, ROUNDS = 40;

  var TYPES = [
    { suf:"5",    iv:[0,7],       cost:0 },
    { suf:"",     iv:[0,4,7],     cost:0 },
    { suf:"m",    iv:[0,3,7],     cost:0 },
    { suf:"°",    iv:[0,3,6],     cost:.03 },
    { suf:"+",    iv:[0,4,8],     cost:.05 },
    { suf:"sus2", iv:[0,2,7],     cost:.03 },
    { suf:"sus4", iv:[0,5,7],     cost:.03 },
    { suf:"7",    iv:[0,4,7,10],  cost:.02 },
    { suf:"maj7", iv:[0,4,7,11],  cost:.02 },
    { suf:"m7",   iv:[0,3,7,10],  cost:.02 },
    { suf:"m7♭5", iv:[0,3,6,10],  cost:.04 },
    { suf:"°7",   iv:[0,3,6,9],   cost:.05 },
    { suf:"6",    iv:[0,4,7,9],   cost:.05 },
    { suf:"m6",   iv:[0,3,7,9],   cost:.06 },
    { suf:"add9", iv:[0,2,4,7],   cost:.03 },
    { suf:"m(add9)", iv:[0,2,3,7], cost:.04 },      // the last of the PLAIN ones
    // The dissonant ones
    { suf:"5(♭9)", iv:[0,1,7],     cost:.05 },
    { suf:"5(♭6)", iv:[0,7,8],     cost:.05 },
    { suf:"5(♯11)", iv:[0,6,7],    cost:.05 },
    { suf:"m(maj7)", iv:[0,3,7,11], cost:.03 },
    { suf:"+7",   iv:[0,4,8,10],  cost:.05 },
    { suf:"+maj7", iv:[0,4,8,11], cost:.06 },
    { suf:"7sus4", iv:[0,5,7,10], cost:.04 },
    { suf:"add11", iv:[0,4,5,7],  cost:.05 },
    { suf:"9",    iv:[0,2,4,7,10], cost:.04 },
    { suf:"m9",   iv:[0,2,3,7,10], cost:.04 },
    { suf:"maj9", iv:[0,2,4,7,11], cost:.04 },
    { suf:"7♭9",  iv:[0,1,4,7,10], cost:.04 },
    { suf:"7♯9",  iv:[0,3,4,7,10], cost:.04 },
    { suf:"maj7♯11", iv:[0,4,6,7,11], cost:.05 }
  ];

  function hzOf(midi){ return 440 * Math.pow(2, (midi - 69) / 12); }
  function windowSize(sampleRate){ return sampleRate > 50000 ? 32768 : 16384; }

  // In-place radix-2 FFT.
  function fft(re, im, cos, sin){
    var n = re.length, i, j = 0, k, t;
    for(i=1;i<n;i++){
      for(k = n >> 1; j & k; k >>= 1) j ^= k;
      j ^= k;
      if(i < j){ t = re[i]; re[i] = re[j]; re[j] = t; }   // the input is real, so im is all zero here
    }
    for(var size=2; size<=n; size<<=1){
      var half = size >> 1, step = n / size;
      for(i=0;i<n;i+=size) for(k=0;k<half;k++){
        var a = i + k, b = a + half, c = cos[k*step], s = sin[k*step];
        var x = re[b]*c + im[b]*s, y = im[b]*c - re[b]*s;
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
      }
    }
  }

  // Tables for one sample rate.
  // `span` is how much sound it looks at, up to a whole window (the default). Less is
  // quicker to react but blurs low notes together, so the note shapes are blurred to match.
  function Analyser(sampleRate, span){
    var n = windowSize(sampleRate), i, b;
    span = Math.min(n, Math.round(span || n));
    this.n = n; this.span = span; this.blur = n / span; this.binHz = sampleRate / n;
    this.re = new Float32Array(n); this.im = new Float32Array(n);
    this.win = new Float32Array(span);
    this.cos = new Float32Array(n/2); this.sin = new Float32Array(n/2);
    for(i=0;i<span;i++) this.win[i] = (.5 - .5*Math.cos(2*Math.PI*i/span)) * 4 / span;
    for(i=0;i<n/2;i++){ this.cos[i] = Math.cos(2*Math.PI*i/n); this.sin[i] = Math.sin(2*Math.PI*i/n); }
    // Each band is a triangle, never narrower than the spectrum can resolve.
    this.bands = [];
    for(b=0;b<BANDS;b++){
      var f = hzOf(BAND_LO + b/PER), w = Math.max(f * .0293, this.binHz * 1.2 * this.blur), list = [], sum = 0;
      for(i=Math.max(1, Math.ceil((f-w)/this.binHz)); i*this.binHz < f+w; i++){
        var g = 1 - Math.abs(i*this.binHz - f)/w;
        list.push(i, g); sum += g;
      }
      this.bands.push(list);
    }
    this.mag = new Float32Array(Math.ceil(hzOf(104) / this.binHz) + 4);
    this.shapes = [];
    for(var m=LO;m<=HI;m++) this.shapes.push(this.noteShape(m));
  }
  Analyser.prototype.fold = function(mag){
    var out = new Float32Array(BANDS);
    for(var b=0;b<BANDS;b++){
      var l = this.bands[b], s = 0;
      for(var i=0;i<l.length;i+=2) s += mag[l[i]] * mag[l[i]] * l[i+1];
      out[b] = Math.sqrt(s);
    }
    return out;
  };
  // What one note looks like, blurred a little for tuning, bends and stiff strings.
  Analyser.prototype.noteShape = function(midi){
    var self = this, reach = 2 * this.blur, total = new Float32Array(BANDS), sum = 0;
    [-14, 0, 14].forEach(function(cents){
      var mag = new Float32Array(self.mag.length);
      for(var h=1;h<=PARTIALS;h++){
        var f = hzOf(midi + cents/100) * h * Math.sqrt(1 + .00008*h*h) / self.binHz;
        var amp = Math.pow(h, -.8) * Math.pow(.93, h - 1);
        for(var i=Math.ceil(f-reach); i<=f+reach; i++){
          if(i < 0 || i >= mag.length) continue;
          var d = Math.abs(i - f) / self.blur, sinc = d < 1e-6 ? 1 : Math.abs(d - 1) < 1e-6 ? .5 : Math.abs(Math.sin(Math.PI*d)/(Math.PI*d*(1 - d*d)));
          mag[i] = Math.max(mag[i], amp * sinc);
        }
      }
      self.fold(mag).forEach(function(v, b){ total[b] += v; });
    });
    for(var b=0;b<BANDS;b++) sum += total[b];
    for(b=0;b<BANDS;b++) total[b] /= sum;
    return total;
  };

  // How strongly each note from E1 up is sounding.
  Analyser.prototype.notes = function(samples){
    var n = this.n, span = this.span, i, b, k, x = samples.subarray(samples.length - span);
    this.re.fill(0);
    for(i=0;i<span;i++) this.re[i] = x[i] * this.win[i];
    this.im.fill(0);
    fft(this.re, this.im, this.cos, this.sin);
    for(i=0;i<this.mag.length;i++) this.mag[i] = Math.sqrt(Math.hypot(this.re[i], this.im[i]));   // compressed, so quiet strings count
    var v = this.fold(this.mag);
    for(b=0;b<BANDS;b++) v[b] = v[b] * v[b];
    var peak = 0;
    for(b=0;b<BANDS;b++) peak = Math.max(peak, v[b]);
    if(!peak) return new Float32Array(NOTES);
    for(b=0;b<BANDS;b++) v[b] = Math.max(0, v[b]/peak - .004);
    var h = new Float32Array(NOTES).fill(1), est = new Float32Array(BANDS), shapes = this.shapes;
    for(var round=0;round<ROUNDS;round++){
      est.fill(1e-6);
      for(k=0;k<NOTES;k++) if(h[k] > 1e-5) for(b=0;b<BANDS;b++) est[b] += h[k]*shapes[k][b];
      for(b=0;b<BANDS;b++) est[b] = v[b]/est[b];
      for(k=0;k<NOTES;k++) if(h[k] > 1e-5){
        var s = 0, shape = shapes[k];
        for(b=0;b<BANDS;b++) s += est[b]*shape[b];
        h[k] *= s / 1.02;
      }
    }
    return h;
  };

  // Which notes those strengths amount to: their own strengths without the overtones of the
  // ones below, how much of each pitch class there is, the lowest note, and the clear ones.
  function weigh(h, opt){
    var i, max = 0, chroma = new Float32Array(12), bass = -1, midis = [];
    // Low strings are the worst for it.
    // Real strings don't have textbook overtones, and what's left over looks like
    // quiet notes sitting exactly on them. Those need to be louder to count.
    h = h.map(function(v, k){
      OVERTONES.forEach(function(o, n){ if(k >= o) v -= opt.leak[n] * h[k-o] * (k - o < LOWER ? opt.low : 1); });
      return Math.max(0, v);
    });
    for(i=0;i<NOTES;i++) max = Math.max(max, h[i]);
    if(max) for(i=0;i<NOTES;i++){
      var r = h[i]/max;
      if(r < opt.floor) continue;
      if(r >= opt.note){ midis.push(LO + i); if(bass < 0) bass = LO + i; }
      chroma[(LO+i)%12] += Math.min(r, opt.cap);
    }
    return { h:h, max:max, chroma:chroma, bass:bass, midis:midis };
  }

  // How well what's sounding fits a chord that's expected, 0 to 1. Knowing what it should be
  // is far surer than naming it, so this works for chords `match` has no name for.
  function fit(h, pcs, opt){
    var chroma = weigh(h, opt || OPT).chroma, dot = 0, norm = 0;
    chroma.forEach(function(v, pc){ v = Math.sqrt(v); norm += v*v; if(pcs.indexOf(pc) >= 0) dot += v; });
    return norm ? dot / Math.sqrt(norm * pcs.length) : 0;
  }

  // Matches note strengths to a chord or an interval. `scale` is a list of pitch classes
  // that are in key. Returns null unless at least two different notes are sounding.
  // An interval is two notes that don't make a power chord: it has `interval`, in
  // semitones, and an empty suffix.
  function match(h, scale, opt, notesOnly){
    opt = opt || OPT;
    var i, raw = h, heard = weigh(h, opt), chroma = heard.chroma, bass = heard.bass, midis = heard.midis;
    h = heard.h;
    if(notesOnly) return midis;
    if(!heard.max) return null;
    var top = Math.max.apply(null, chroma), present = 0, norm = 0;
    for(i=0;i<12;i++){
      chroma[i] = Math.pow(chroma[i]/top, opt.pow);
      if(chroma[i] >= opt.pc) present++;
      norm += chroma[i]*chroma[i];
    }
    if(present < 2 || bass < 0) return null;
    norm = Math.sqrt(norm);
    var best = null;
    function consider(root, type, cost){
      var dot = 0, weakest = 1, outside = 0;
      type.iv.forEach(function(iv){
        var pc = (root + iv) % 12;
        dot += chroma[pc]; weakest = Math.min(weakest, chroma[pc]);
        if(scale && scale.indexOf(pc) < 0) outside++;
      });
      if(weakest < opt.weak) return;
      var score = dot / (norm * Math.sqrt(type.iv.length)) - cost - outside*.012;
      if(bass % 12 === root) score += opt.bass;
      if(!best || score > best.score) best = { root:root, type:type, score:score };
    }
    for(var root=0;root<12;root++) TYPES.forEach(function(type, n){
      if(opt.plain){ if(n < PLAIN) consider(root, type, type.cost); return; }
      if(type.iv.length === 2 && root !== bass % 12) return;               // that's a fourth
      consider(root, type, type.cost + (type.iv.length === 2 ? 0 : opt.three));
      if(type.iv.length > 3 && type.iv.indexOf(7) > 0) consider(root, type.no5, type.cost + opt.no5 + opt.three);
    });
    if(!opt.plain) for(i=1;i<12;i++) if(i !== 7) consider(bass % 12, { suf:"", iv:[0,i], two:true }, opt.two);
    if(!best || best.score < opt.min) return null;
    var pcs = best.type.iv.map(function(iv){ return (best.root + iv) % 12; });
    var found = { root:best.root, suffix:best.type.suf, pcs:pcs, bass:bass % 12, score:best.score,
      midis:midis.filter(function(m){ return pcs.indexOf(m % 12) >= 0; }) };
    if(best.type.two){
      var other = -1;
      for(i=bass-LO+1;i<NOTES;i++) if((LO+i) % 12 === pcs[1] && (other < 0 || h[i] > h[other])) other = i;
      found.low = bass; found.interval = LO + other - bass; found.midis = [bass, LO + other];
    } else if(!opt.plain){
      // Now that the chord is known, quieter octaves of its notes can be believed.
      var again = match(raw, scale, TAB, true);
      again.forEach(function(m){ if(m > bass && pcs.indexOf(m % 12) >= 0 && found.midis.indexOf(m) < 0) found.midis.push(m); });
      found.midis.sort(function(a, b){ return a - b; });
    }
    return found;
  }
  TYPES.forEach(function(t){ t.no5 = { suf:t.suf, iv:t.iv.filter(function(v){ return v !== 7; }) }; });
  // For tabs, which look at each stroke afterwards and mostly see power chords: better at
  // telling whether there's an octave on top, at the price of knowing fewer chords.
  var TAB = { plain:true, floor:.03, note:.08, pc:.3, weak:.24, bass:.1, min:.82, cap:.6, pow:.5, low:1, leak:[.15,.6,.3,.9,.5,.5,.3,.4] };
  var PLAIN = 16, LOWER = 40 - LO;
  var OVERTONES = [12, 19, 24, 28, 31, 34, 36, 38];   // semitones above, 2nd to 9th partial
  // How the notes are weighed up. Set by trying thousands of combinations against
  // simulated chords and notes from real recordings; the shorter looks are blurrier.
  var OPT = { floor:.075, note:.313, pc:.577, weak:.165, bass:.035, min:.79, cap:.698, pow:.517, three:.031, two:.002, no5:.054, low:.406, leak:[.643,.92,.323,.204,.104,1.555,.164,.862] };
  var QUICK = { floor:.019, note:.263, pc:.318, weak:.155, bass:.116, min:.88, cap:.536, pow:.833, three:-.061, two:.003, no5:.098, low:1, leak:[.121,.829,.203,.757,.129,1.185,.474,.327] };
  var QUICKEST = { floor:.028, note:.337, pc:.357, weak:.388, bass:.091, min:.6, cap:.716, pow:.65, three:.007, two:.037, no5:.067, low:1, leak:[.484,.717,.345,.029,.107,.944,.101,.034] };

  // Names an exact set of notes, for when what was played is already known. The
  // lowest note is taken as the root if that makes a chord. Chords of four notes
  // may leave out the fifth. null if it isn't a chord with a name.
  function name(midis){
    var bass = Math.min.apply(null, midis) % 12, pcs = [], best = null;
    midis.forEach(function(m){ if(pcs.indexOf(m % 12) < 0) pcs.push(m % 12); });
    pcs.forEach(function(root){
      var iv = pcs.map(function(pc){ return (pc - root + 12) % 12; }).sort(function(a, b){ return a - b; }).join();
      TYPES.forEach(function(type){
        var whole = type.iv.join() === iv;
        if(!whole && !(type.iv.length === 4 && type.iv.filter(function(v){ return v !== 7; }).length === 3 && type.iv.filter(function(v){ return v !== 7; }).join() === iv)) return;
        var cost = type.cost + (whole ? 0 : .2) + (root === bass ? 0 : .1);
        if(!best || cost < best.cost) best = { root:root, suffix:type.suf, bass:bass, cost:cost };
      });
    });
    return best && { root:best.root, suffix:best.suffix, bass:best.bass };
  }

  // Turns frame-by-frame guesses into a steady chord: a new one has to win
  // several frames in a row, and the last one holds until the strings stop.
  // `hz` is the single pitch heard, if any. A fast lick leaves several notes in
  // the window at once, but has a clear pitch that is one of those notes; a real
  // chord has none, or one below its lowest note.
  function Tracker(needed){ this.needed = needed || 3; this.reset(); }
  Tracker.prototype.reset = function(){ this.current = this.candidate = null; this.count = this.missed = 0; };
  function key(c){ return c ? c.root + c.suffix + "/" + c.bass + (c.interval ? "+" + c.interval % 12 : "") : ""; }
  Tracker.prototype.push = function(chord, sounding, hz){
    if(!sounding){ this.reset(); return null; }
    if(chord && hz && key(chord) !== key(this.current) &&
       Math.round(69 + 12*Math.log2(hz/440)) >= Math.min.apply(null, chord.midis)) chord = null;
    if(!chord){
      this.candidate = null; this.count = 0;
      if(++this.missed >= 5) this.current = null;
      return this.current;
    }
    this.missed = 0;
    if(key(chord) === key(this.current)){ this.candidate = null; this.count = 0; return this.current; }
    if(key(chord) === key(this.candidate)) this.count++;
    else { this.candidate = chord; this.count = 1; }
    if(this.count >= this.needed){ this.current = chord; this.candidate = null; this.count = 0; }
    return this.current;
  };

  global.HendrixChords = { OVERTONES:OVERTONES, NOTES:NOTES, LO:LO, Analyser:Analyser, Tracker:Tracker, match:match, fit:fit, name:name, windowSize:windowSize, OPT:OPT, TAB:TAB, QUICK:QUICK, QUICKEST:QUICKEST, TYPES:TYPES };
})(typeof window !== "undefined" ? window : globalThis);
