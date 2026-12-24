// Single-note pitch detection for the "Note detection" feature.
// YIN (de Cheveigné & Kawahara), in two passes:
//  1. The latest ~85 ms at ~24 kHz. Quick to respond, and enough for most notes.
//  2. Only if that finds nothing: ~170 ms with everything above ~800 Hz filtered
//     out. Mics, amp sims and small speakers strip a low string's fundamental
//     and leave noisy, slightly out-of-tune overtones, which the first pass
//     rejects as "no clear pitch".
(function(global){
  "use strict";

  var MIN_HZ = 25, MAX_HZ = 1500, THRESHOLD = 0.15;

  var LOW_MAX_HZ = 500, LOW_THRESHOLD = 0.4;

  // How many samples detect() wants at a given sample rate (a power of two,
  // so it can be used directly as an AnalyserNode fftSize).
  function windowSize(sampleRate){ return sampleRate > 50000 ? 16384 : 8192; }
  function recent(x){ return x.subarray(x.length >> 1); }

  // The level of the most recent half, so it reacts as fast as the first pass.
  function level(x){ return rms(recent(x)); }

  // Cumulative-mean-normalised difference for lags 0..maxTau.
  function cmnd(x, maxTau){
    var half = x.length >> 1, d = new Float32Array(maxTau + 1), running = 0;
    d[0] = 1;
    for(var tau=1;tau<=maxTau;tau++){
      var s = 0;
      for(var i=0;i<half;i++){ var diff = x[i] - x[i+tau]; s += diff*diff; }
      running += s;
      d[tau] = running > 0 ? s * tau / running : 1;
    }
    return d;
  }
  function refine(d, tau){   // parabolic interpolation around a dip
    var a = d[tau-1], b = d[tau], c = d[tau+1], den = a + c - 2*b;
    return tau + (Math.abs(den) > 1e-9 ? 0.5*(a-c)/den : 0);
  }

  function rms(x){
    var s = 0;
    for(var i=0;i<x.length;i++) s += x[i]*x[i];
    return Math.sqrt(s / x.length);
  }

  // Returns the fundamental in Hz, or null when there's no clear single pitch.
  function detect(input, sampleRate){
    return detectFast(recent(input), sampleRate) || detectLow(input, sampleRate);
  }
  // The same for live listening, where every millisecond shows: looks at the last ~30 ms
  // first. That's only long enough for notes from about F2 up, and only believed when it's
  // very clean. Also says how unsure it is: two notes at once never look quite like one.
  var QUICK_MS = 30, QUICK_MIN = 85, QUICK_DOUBT = .06;
  function read(input, sampleRate, fresh, skipLow){
    if(fresh >= QUICK_MS){
      var hz = detectFast(input.subarray(input.length - Math.round(sampleRate * QUICK_MS/1000)), sampleRate);
      if(hz && hz > QUICK_MIN && doubt < QUICK_DOUBT) return { hz:hz, doubt:doubt, quick:true };
    }
    hz = detectFast(recent(input), sampleRate) || (skipLow ? null : detectLow(input, sampleRate));
    return { hz:hz, doubt:hz ? doubt : 1 };
  }
  var doubt = 1;       // left by the last detect

  function detectLow(input, sampleRate){
    var step = Math.max(1, Math.round(sampleRate / 6000));
    var sr = sampleRate / step, n = Math.floor(input.length / step);
    var x = new Float32Array(n), k = 1 - Math.exp(-2 * Math.PI * 800 / sampleRate);
    var a = 0, b = 0, c = 0;
    for(var i=0;i<n*step;i++){          // three gentle low-passes in a row
      a += k * (input[i] - a); b += k * (a - b); c += k * (b - c);
      if(i % step === step - 1) x[(i / step) | 0] = c;
    }
    var maxTau = Math.min(Math.floor(sr / MIN_HZ), (n >> 1) - 2);
    var d = cmnd(x, maxTau), minTau = Math.floor(sr / LOW_MAX_HZ), best = minTau, tau;
    for(tau=minTau;tau<maxTau;tau++) if(d[tau] < d[best]) best = tau;
    if(d[best] > LOW_THRESHOLD) return null;
    // Twice the period matches about as well as the period itself, so take the
    // shortest lag that's nearly as good as the best one.
    for(tau=minTau;tau<best;tau++){
      if(d[tau] < d[best] + 0.06 && d[tau] <= d[tau-1] && d[tau] <= d[tau+1]){ best = tau; break; }
    }
    if(best <= minTau || best >= maxTau - 1) return null;   // edge of the range, not a dip
    doubt = d[best];
    return sr / refine(d, best);
  }

  function detectFast(input, sampleRate){
    var step = Math.max(1, Math.round(sampleRate / 24000));
    var sr = sampleRate / step, n = Math.floor(input.length / step);
    var x = new Float32Array(n), i, tau;
    for(i=0;i<n;i++){
      var sum = 0;
      for(var k=0;k<step;k++) sum += input[i*step+k];
      x[i] = sum / step;
    }

    var minTau = Math.max(2, Math.floor(sr / MAX_HZ));
    var maxTau = Math.min(Math.floor(sr / MIN_HZ), (n >> 1) - 1);
    var d = cmnd(x, maxTau);

    function dipFrom(t){
      while(t + 1 < maxTau && d[t+1] < d[t]) t++;
      return t;
    }
    for(tau=minTau;tau<maxTau;tau++){
      if(d[tau] >= THRESHOLD) continue;
      tau = dipFrom(tau);
      // A loud 2nd harmonic (common on low wound strings) can look like the
      // pitch an octave up. If the dip is mediocre and the one at twice the
      // period is far cleaner, the lower note is the real one. (Low notes only:
      // up high a period is so few samples that every dip looks mediocre.)
      if(sr / tau < 330 && d[tau] > 0.04 && tau*2 + 3 < maxTau){
        var best = tau*2 - 3;
        for(var t=best;t<=tau*2+3;t++) if(d[t] < d[best]) best = t;
        if(d[best] < d[tau] * 0.3) tau = best;
      }
      doubt = d[tau];
      return sr / refine(d, tau);
    }
    return null;
  }

  function hzToMidi(hz){ return 69 + 12 * Math.log2(hz / 440); }

  // Turns raw readings into a steady "note being played": a new note needs two
  // readings in a row, and short dropouts don't make the current one flicker.
  function Tracker(){ this.reset(); }
  Tracker.prototype.reset = function(){
    this.note = null; this.cents = 0; this.candidate = null; this.lastHeard = 0;
  };
  Tracker.prototype.push = function(hz, level, gate, now){
    // Once a note is ringing, let it decay a little below the gate.
    var open = level >= (this.note === null ? gate : gate * 0.6);
    var m = open && hz ? hzToMidi(hz) : null;
    if(m === null){
      this.candidate = null;
      if(this.note !== null && now - this.lastHeard > (open ? 250 : 120)) this.note = null;
      return this.note;
    }
    var n = Math.round(m);
    if(n === this.note || n === this.candidate){
      this.note = n; this.cents = Math.round((m - n) * 100);
      this.lastHeard = now; this.candidate = null;
    } else {
      this.candidate = n;
      if(this.note !== null && now - this.lastHeard > 250) this.note = null;
    }
    return this.note;
  };

  global.HendrixPitch = { detect:detect, read:read, level:level, windowSize:windowSize, Tracker:Tracker };
})(typeof window !== "undefined" ? window : globalThis);
