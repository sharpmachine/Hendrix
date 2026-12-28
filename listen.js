// Live listening: turns the last moments of sound into the note, interval or chord being
// played. The page calls push() every TICK ms; the maths is in pitch.js and chords.js.
//
// What rang before a pick stroke is no help in naming what came after it, so everything
// is measured from the last stroke. Chords are named from a short look first, then again
// from longer ones, which tell low notes apart better.
(function(global){
  "use strict";
  var Pitch = global.HendrixPitch, Chords = global.HendrixChords;
  var TICK = 10;                // ms between readings
  var SPANS = [[110, Chords.QUICKEST], [170, Chords.QUICK], [340, Chords.OPT]];
  var OPT = { rise:3, single:.08, settle:12, look:20, settled:40, needed:3 };

  function Listener(rate){
    this.rate = rate; this.looks = {};
    this.reset();
  }
  Listener.prototype.reset = function(){
    this.notes = new Pitch.Tracker(); this.chords = new Chords.Tracker(OPT.needed);
    this.tick = 0; this.at = 0; this.slow = null; this.stroke = -1e9; this.looked = -1e9; this.last = null; this.fits = null;
  };
  // How long ago the newest pick stroke was, if there was one in the last `since` ms: a jump
  // in the treble, where a pick is loudest and strings that are ringing are quiet.
  Listener.prototype.strokeAge = function(buf, gate, since){
    var block = Math.round(this.rate * .005), recent = 2 + Math.ceil(Math.min(100, since) / 5), blocks = recent + 8, e = [], b, i, end = buf.length, prev;
    for(b=0;b<blocks;b++){
      var s = 0, from = end - (blocks - b) * block;
      prev = buf[from-1];
      for(i=from;i<from+block;i++){ var d = buf[i] - prev; prev = buf[i]; s += d*d; }
      e.push(s / block);
    }
    for(b=blocks-1;b>=blocks-recent;b--){
      var was = 0;
      for(i=b-8;i<b;i++) was = Math.max(was, e[i]);
      if(e[b] > was * OPT.rise && e[b] > gate*gate*.02) return (blocks - b) * 5;
    }
    return null;
  };
  Listener.prototype.look = function(ms){
    return this.looks[ms] || (this.looks[ms] = new Chords.Analyser(this.rate, ms * this.rate / 1000));
  };
  // buf: the newest sound, at least Chords.windowSize long. gate: the level that counts as
  // playing. want: { scale: pitch classes in key, single: true to skip chords, lowest: the
  // lowest open string, expect: chords being waited for, each a list of pitch classes }. With
  // `expect` the answer has `fits`, how well each of those fits, whenever it took a look, and
  // `stroke`, when the strings were last picked.
  Listener.prototype.push = function(buf, gate, now, want){
    var latest = buf.subarray(buf.length - Pitch.windowSize(this.rate)), level = Pitch.level(latest), sounding = level >= gate * .6;
    var age = sounding ? this.strokeAge(buf, gate, now - this.at) : null;
    this.at = now;
    if(age !== null && now - age - this.stroke > 45) this.stroke = now - age;
    var fresh = now - this.stroke, heard = sounding ? Pitch.read(latest, this.rate, fresh, ++this.tick % 3 > 0) : { hz:null, doubt:1 };
    // The slow look for very low notes only happens every third time; in between, go by the last.
    if(!heard.hz && this.tick % 3 && this.slow) heard.doubt = this.slow.doubt, heard.kept = this.slow.hz;
    else this.slow = heard;
    this.fits = null;
    var before = this.notes.note, note = this.notes.push(heard.hz, level, gate, now);
    if(note !== null && before !== null && note !== before) this.stroke = Math.max(this.stroke, now - 60);     // hammered on or slid to
    if(want && want.single) this.chords.reset();
    else if(!sounding) this.chords.push(null, false, null);
    else if(now - this.looked >= (fresh > 600 ? OPT.settled : OPT.look)){
      this.looked = now;
      var span = null;
      SPANS.forEach(function(s){ if(fresh >= s[0] + OPT.settle) span = s; });
      if(span){
        var strengths = this.look(span[0]).notes(buf), chord = Chords.match(strengths, want && want.scale, span[1]);
        if(want && want.expect) this.fits = want.expect.map(function(pcs){ return Chords.fit(strengths, pcs, span[1]); });
        this.chords.push(chord, true, heard.doubt < OPT.single ? heard.hz || heard.kept : null);
      }
    }
    chord = this.chords.current;
    // Lower than the guitar goes means two notes at once, about to be named. If it lasts,
    // it's more likely that Hendrix is set to the wrong tuning, so then it's shown.
    if(want && note < want.lowest && fresh < 400) note = null;
    return { note:chord ? null : note, under:note, cents:this.notes.cents, chord:chord, level:level, fits:this.fits, stroke:this.stroke };
  };

  global.HendrixListen = { Listener:Listener, TICK:TICK, OPT:OPT };
})(typeof window !== "undefined" ? window : globalThis);
