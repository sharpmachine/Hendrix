// Single-note pitch detection for the "Note detection" feature.
// YIN (de Cheveigné & Kawahara) on roughly 85 ms of audio, reduced to ~24 kHz:
// long enough for the lowest strings of an 8-string, cheap enough to run live.
(function(global){
  "use strict";

  var MIN_HZ = 25, MAX_HZ = 1500, THRESHOLD = 0.15;

  // How many samples detect() wants at a given sample rate (a power of two,
  // so it can be used directly as an AnalyserNode fftSize).
  function windowSize(sampleRate){ return sampleRate > 50000 ? 8192 : 4096; }

  function rms(x){
    var s = 0;
    for(var i=0;i<x.length;i++) s += x[i]*x[i];
    return Math.sqrt(s / x.length);
  }

  // Returns the fundamental in Hz, or null when there's no clear single pitch.
  function detect(input, sampleRate){
    var step = Math.max(1, Math.round(sampleRate / 24000));
    var sr = sampleRate / step, n = Math.floor(input.length / step);
    var x = new Float32Array(n), i, tau;
    for(i=0;i<n;i++){
      var sum = 0;
      for(var k=0;k<step;k++) sum += input[i*step+k];
      x[i] = sum / step;
    }

    var half = n >> 1;
    var minTau = Math.max(2, Math.floor(sr / MAX_HZ));
    var maxTau = Math.min(Math.floor(sr / MIN_HZ), half - 1);
    var d = new Float32Array(maxTau + 1);   // cumulative-mean-normalised difference
    var running = 0;
    d[0] = 1;
    for(tau=1;tau<=maxTau;tau++){
      var s = 0;
      for(i=0;i<half;i++){ var diff = x[i] - x[i+tau]; s += diff*diff; }
      running += s;
      d[tau] = running > 0 ? s * tau / running : 1;
    }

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
      var a = d[tau-1], b = d[tau], c = d[tau+1], den = a + c - 2*b;
      return sr / (tau + (Math.abs(den) > 1e-9 ? 0.5*(a-c)/den : 0));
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

  global.HendrixPitch = { detect:detect, rms:rms, windowSize:windowSize, Tracker:Tracker };
})(typeof window !== "undefined" ? window : globalThis);
