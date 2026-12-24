// The recording half of riff capture. The page keeps this running so that a riff
// can be saved after it's been played, and records on request beside it.
(function(global){
  "use strict";

  var PERIOD = 60000;      // a save reaches back one to two of these
  var KEPT = 2 * PERIOD / 1000 + 10;      // seconds of DI needed for that

  var VIDEO_TYPES = ["video/mp4;codecs=avc1.64001f,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
  var SOUND_TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"];

  // A recording can't have its beginning cut off without re-encoding, so two run
  // at once, started a minute apart. Saving takes the older one; when a third
  // starts, the oldest is thrown away.
  function RollingRecorder(stream){
    var types = stream.getVideoTracks().length ? VIDEO_TYPES : SOUND_TYPES;
    this.stream = stream;
    this.type = types.filter(function(t){ return MediaRecorder.isTypeSupported(t); })[0];
    this.takes = [];
    this.onerror = null;
    this.begin();
    var self = this;
    this.timer = setInterval(function(){
      if(performance.now() - self.takes[self.takes.length-1].at >= PERIOD) self.begin();
    }, 1000);
  }
  RollingRecorder.prototype.begin = function(){
    this.takes.push(this.record());
    if(this.takes.length > 2) discard(this.takes.shift());
  };
  // Starts a recording that lasts until it's given to finish() or discard().
  RollingRecorder.prototype.record = function(){
    var self = this, take = { parts:[], at:performance.now() };
    take.rec = new MediaRecorder(this.stream, { mimeType:this.type, videoBitsPerSecond:4000000, audioBitsPerSecond:192000 });
    take.rec.ondataavailable = function(e){ if(e.data.size) take.parts.push(e.data); };
    take.rec.onerror = function(e){ if(self.onerror) self.onerror(e.error); };
    take.rec.onstop = function(){ take.endedAt = performance.now(); };      // by itself, when the inputs go
    take.rec.start(1000);
    return take;
  };
  function discard(take){
    take.rec.ondataavailable = take.rec.onerror = take.rec.onstop = null;
    if(take.rec.state !== "inactive") take.rec.stop();
    take.parts = [];
  }
  RollingRecorder.prototype.seconds = function(){
    return this.takes.length ? (performance.now() - this.takes[0].at) / 1000 : 0;
  };
  // Resolves to the longest recording so far; a new one starts in its place.
  RollingRecorder.prototype.save = function(){
    var take = this.takes.shift();
    if(!this.takes.length) this.begin();
    return this.finish(take);
  };
  RollingRecorder.prototype.finish = function(take){
    var type = this.type.split(";")[0];
    return new Promise(function(resolve, reject){
      var endedAt = take.endedAt || performance.now();
      var done = function(){
        var blob = new Blob(take.parts, { type:type });
        if(blob.size) resolve({ blob:blob, startedAt:take.at, endedAt:endedAt }); else reject(new Error("Nothing was recorded"));
      };
      if(take.endedAt) return done();
      take.rec.onstop = done;
      if(take.rec.state !== "inactive") take.rec.stop();
    });
  };
  RollingRecorder.prototype.stop = function(){
    clearInterval(this.timer);
    this.takes.forEach(discard);
    this.takes = [];
  };

  // The last `seconds` of the DI, as 16-bit samples. Times are performance.now().
  function SampleRing(rate, seconds){
    this.rate = rate;
    this.data = new Int16Array(rate * seconds);
    this.total = 0; this.at = 0;
  }
  // A longer or shorter one, holding as much of this one as fits.
  SampleRing.prototype.resized = function(seconds){
    var next = new SampleRing(this.rate, seconds), from = this.data.length, to = next.data.length;
    if(from === to) return this;
    for(var k=Math.max(0, this.total - Math.min(from, to));k<this.total;k++) next.data[k % to] = this.data[k % from];
    next.total = this.total; next.at = this.at;
    return next;
  };
  SampleRing.prototype.push = function(samples, now){
    var n = this.data.length, w = this.total % n;
    for(var i=0;i<samples.length;i++){
      this.data[w] = Math.max(-1, Math.min(1, samples[i])) * 32767;
      if(++w === n) w = 0;
    }
    this.total += samples.length;
    this.at = now;
  };
  // Anything not held is silence, so the result always lines up with `from`.
  SampleRing.prototype.cut = function(from, seconds){
    var out = new Int16Array(Math.round(seconds * this.rate)), n = this.data.length;
    var first = Math.round(this.total - (this.at - from) / 1000 * this.rate), any = false;
    for(var i=0;i<out.length;i++){
      var k = first + i;
      if(k < 0 || k < this.total - n || k >= this.total) continue;
      out[i] = this.data[k % n]; any = true;
    }
    return any ? out : null;
  };

  function wav(samples, rate){
    var head = new DataView(new ArrayBuffer(44)), bytes = samples.length * 2;
    [[0,"RIFF"],[8,"WAVE"],[12,"fmt "],[36,"data"]].forEach(function(p){
      for(var i=0;i<4;i++) head.setUint8(p[0]+i, p[1].charCodeAt(i));
    });
    head.setUint32(4, 36 + bytes, true); head.setUint32(16, 16, true);
    head.setUint16(20, 1, true); head.setUint16(22, 1, true);
    head.setUint32(24, rate, true); head.setUint32(28, rate * 2, true);
    head.setUint16(32, 2, true); head.setUint16(34, 16, true);
    head.setUint32(40, bytes, true);
    return new Blob([head, samples], { type:"audio/wav" });
  }

  // Where the sound jumps up, every 10 ms: the shape of the picking, which is the
  // same in the DI and the processed sound however different they are.
  function attacks(x, rate, scale){
    var hop = Math.round(rate / 100), n = Math.floor(x.length / hop), out = new Float32Array(n), last = null;
    for(var i=0;i<n;i++){
      var s = 0;
      for(var k=i*hop;k<(i+1)*hop;k++) s += (x[k]*scale) * (x[k]*scale);
      var db = 10 * Math.log10(s / hop + 1e-7);
      out[i] = last === null ? 0 : Math.max(0, db - last);
      last = db;
    }
    return out;
  }
  // How many seconds later things happen in `sound` than in `di`, within 0.6 s,
  // or null when they don't clearly match.
  function lag(sound, soundRate, di, diRate){
    var a = attacks(sound, soundRate, 1), b = attacks(di, diRate, 1/32768), best = 0, at = 0, sum = 0, count = 0;
    for(var shift=-60;shift<=60;shift++){
      var s = 0;
      for(var i=Math.max(0, -shift);i<b.length && i+shift<a.length;i++) s += a[i+shift] * b[i];
      sum += s; count++;
      if(s > best){ best = s; at = shift; }
    }
    return best > 0 && best > 2 * sum / count ? at / 100 : null;
  }

  // Where there's playing in a recording: [[from, to], …] in seconds, split wherever
  // it goes quiet for `pause` seconds. x can be floats or 16-bit samples.
  function playing(x, rate, pause){
    var hop = Math.round(rate / 50), n = Math.floor(x.length / hop), loud = new Float32Array(n), peak = 0, out = [];
    for(var i=0;i<n;i++){
      var s = 0;
      for(var k=i*hop;k<(i+1)*hop;k++) s += x[k]*x[k];
      loud[i] = Math.sqrt(s / hop);
      peak = Math.max(peak, loud[i]);
    }
    if(!peak) return out;
    var hiss = loud.slice().sort()[Math.floor(n / 10)];        // what quiet sounds like here
    var gate = Math.max(peak * .02, Math.min(hiss * 3, peak * .2));
    for(i=2;i<n;i++) if(loud[i] > gate && loud[i-1] > gate && loud[i-2] > gate){
      var last = out[out.length-1], from = (i - 2) / 50, to = (i + 1) / 50;
      if(last && from - last[1] < pause) last[1] = to; else out.push([from, to]);
    }
    return out;
  }
  // The recording without the silence at its ends, with a little room either side.
  function playedSpan(x, rate){
    var all = playing(x, rate, Infinity);
    return all.length ? [Math.max(0, all[0][0] - 1), Math.min(x.length / rate, all[0][1] + 1.2)] : null;
  }
  // The last thing played, back to the previous pause: what you'd want to loop.
  function lastPhrase(x, rate){
    var all = playing(x, rate, 2.5), last = all[all.length-1];
    while(all.length > 1 && last[1] - last[0] < 1.5) { all.pop(); last = all[all.length-1]; }     // a stray knock
    return last ? [Math.max(0, last[0] - .15), Math.min(x.length / rate, last[1] + .1)] : null;
  }

  // Working titles, so riffs can be told apart until they earn a real name.
  var FIRST = ("Amber Ashen Black Blind Blood Borrowed Brass Broken Burning Carbon Cinder Cold Copper Crimson Crooked Dead Distant Drifting Drowned Dust " +
    "Electric Empty Endless Fading Feral Fever Frozen Ghost Gilded Glass Golden Gravel Half Heavy Hollow Howling Idle Indigo Iron Ivory " +
    "Last Leaden Lost Lunar Marble Midnight Molten Neon Night Northern Obsidian Pale Paper Phantom Quiet Rabid Raven Red Restless Rusted " +
    "Salt Scarlet Second Silent Silver Sleeping Slow Smoke Solar Static Steel Stolen Sunken Thunder Tin Velvet Violet Wild Winter Wooden").split(" ");
  var SECOND = ("Alibi Anchor Animal Anthem Arrow Avenue Bell Bloom Bridge Cathedral Chapel Circuit City Cobra Colossus Compass Coyote Crown Desert Dragon " +
    "Echo Empire Engine Exit Falcon Fire Forest Furnace Garden Gospel Harbor Highway Hornet Horizon Hour Island Jackal King Kingdom Ladder " +
    "Lantern Letter Lightning Machine Mantis Meridian Mile Mirror Monument Moon Motel Mountain Oracle Orchard Parade Pilot Prophet Radio Rain River " +
    "Rocket Saint Satellite Serpent Shadow Signal Siren Station Storm Summer Temple Throne Tide Tiger Tower Train Valley Vulture Wolf Wreck").split(" ");
  function title(taken){
    var used = {}, name;
    (taken || []).forEach(function(n){ used[String(n).toLowerCase()] = true; });
    for(var i=0;i<200;i++){
      name = FIRST[Math.floor(Math.random()*FIRST.length)] + " " + SECOND[Math.floor(Math.random()*SECOND.length)];
      if(!used[name.toLowerCase()]) return name;
    }
    for(i=2;used[(name + " " + i).toLowerCase()];i++);
    return name + " " + i;
  }

  // Joins pieces of a decoded recording, [[from, to], …] in seconds, as a 24-bit WAV,
  // with silence where that's outside the recording.
  function cut(channels, rate, pieces){
    var spans = pieces.map(function(p){ return [Math.round(p[0]*rate), Math.round((p[1] - p[0])*rate)]; });
    var n = spans.reduce(function(sum, s){ return sum + s[1]; }, 0), count = channels.length, size = n*count*3, fade = Math.round(rate*.004);
    var bytes = new Uint8Array(44 + size), view = new DataView(bytes.buffer), at = 44;
    function word(p, s){ for(var i=0;i<4;i++) bytes[p+i] = s.charCodeAt(i); }
    word(0, "RIFF"); view.setUint32(4, 36 + size, true); word(8, "WAVE"); word(12, "fmt "); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, count, true); view.setUint32(24, rate, true); view.setUint32(28, rate*count*3, true);
    view.setUint16(32, count*3, true); view.setUint16(34, 24, true); word(36, "data"); view.setUint32(40, size, true);
    spans.forEach(function(s, k){
      for(var i=0;i<s[1];i++){
        var gain = Math.min(1, k ? i/fade : 1, k < spans.length - 1 ? (s[1] - 1 - i)/fade : 1);      // no click at a join
        for(var c=0;c<count;c++){
          var v = Math.round(Math.max(-1, Math.min(1, channels[c][s[0] + i] || 0))*gain*8388607);
          bytes[at++] = v & 255; bytes[at++] = v >> 8 & 255; bytes[at++] = v >> 16 & 255;
        }
      }
    });
    return bytes;
  }

  global.HendrixRiffs = { cut:cut, title:title, playedSpan:playedSpan, lastPhrase:lastPhrase, RollingRecorder:RollingRecorder, SampleRing:SampleRing, wav:wav, lag:lag, discard:discard, KEPT:KEPT };
})(typeof window !== "undefined" ? window : globalThis);
