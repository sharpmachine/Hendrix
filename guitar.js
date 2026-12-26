// Plays notes with recordings of a real guitar, dry or through a capture of an amp (NAM).
// Its files are in guitar/, which isn't in the repository: the amp captures aren't ours to share.
(function(global){
  "use strict";
  var AMPS = { clean:{ level:.5 }, "5150":{ file:"5150.nam" }, boost:{ file:"5150-boost.nam" }, jcm800:{ file:"jcm800.nam" } };
  var DRIVE = .35;                                         // the recordings are hotter than a guitar plugged straight in
  var mine = { on:localStorage.getItem("hendrix_my_guitar") !== "off", version:0 };      // the user's own recordings, over the Fender's
  var rigs = new WeakMap();                                // one for each audio context
  function get(url, as){
    return fetch(url).then(function(r){ if(!r.ok) throw new Error(url + " is missing"); return r[as](); });
  }
  function loadNotes(ctx){
    return get("guitar/notes/notes.json", "json").then(function(list){
      return Promise.all(list.map(function(n){
        return get("guitar/notes/" + n.file, "arrayBuffer").then(function(b){ return ctx.decodeAudioData(b); }).then(function(buffer){
          return { midi:n.midi, cents:n.cents, gain:n.gain, buffer:buffer };
        });
      }));
    });
  }
  function loadMine(ctx){
    return get("my-guitar/", "json").then(function(guitar){
      return Promise.all(Object.keys(guitar.notes).map(function(id){
        var n = guitar.notes[id];
        return get("my-guitar/" + id + ".wav", "arrayBuffer").then(function(b){ return ctx.decodeAudioData(b); }).then(function(buffer){
          return { id:id, midi:n.midi, open:n.open, muted:n.muted, cents:n.cents, gain:n.gain, buffer:buffer };
        });
      }));
    });
  }
  // Every amp stays loaded, so changing between them doesn't interrupt anything.
  function loadAmps(ctx){
    return import(new URL("guitar/engine/index.js", location.href).href).then(function(nam){
      return nam.NamEngine.attach(ctx, { assetBaseUrl:new URL("guitar/engine/", location.href).href });
    }).then(function(engine){
      return Promise.all(Object.keys(AMPS).map(function(sound){
        var fader = ctx.createGain(), amp = { fader:fader, level:AMPS[sound].level || 1, start:fader };
        fader.gain.value = 0; fader.connect(ctx.destination);
        if(!AMPS[sound].file) return [sound, amp];
        return Promise.all([engine.createNode(), get("guitar/amps/" + AMPS[sound].file, "text")]).then(function(r){
          amp.start = r[0]; r[0].connect(fader); r[0].inputGain.value = DRIVE;
          return r[0].loadModel(r[1]);
        }).then(function(){ return [sound, amp]; });
      }));
    }).then(Object.fromEntries);
  }
  function load(ctx){
    var rig = rigs.get(ctx);
    if(!rig){
      rig = { ready:false, notes:[], mine:[], version:-1, turn:{}, amps:{}, sound:null, input:ctx.createGain() };
      rig.built = Promise.all([loadNotes(ctx), loadAmps(ctx)]).then(function(r){
        rig.notes = r[0]; rig.amps = r[1]; rig.ready = true;
      });
      rig.built.catch(function(){ rigs.delete(ctx); });
      rigs.set(ctx, rig);
    }
    return rig.built.then(function(){
      var version = mine.version;
      return rig.version === version ? rig : loadMine(ctx).then(function(notes){ rig.mine = notes; rig.version = version; return rig; });
    });
  }
  // Fades from one amp to the other. An amp with nothing plugged in rests, so only the one in use takes any processing.
  function use(rig, sound){
    if(rig.sound === sound) return;
    var old = rig.amps[rig.sound], next = rig.amps[sound], ctx = rig.input.context, now = ctx.currentTime;
    rig.sound = sound;
    if(old){
      old.fader.gain.cancelScheduledValues(now); old.fader.gain.setTargetAtTime(0, now, .008);
      clearTimeout(old.off);
      old.off = setTimeout(function(){ rig.input.disconnect(old.start); old.off = null; }, 100);
    }
    if(next.off){ clearTimeout(next.off); next.off = null; }
    rig.input.connect(next.start);
    next.fader.gain.cancelScheduledValues(now); next.fader.gain.setTargetAtTime(next.level, now, .008);
  }
  // The recording to use for a note, as { buffer, speed, gain }. The user's guitar where it has something close,
  // off a string like the one being played. Takes turns between takes, so a repeated note doesn't sound copied.
  function pick(rig, midi, open, muted){
    var own = mine.on ? rig.mine.filter(function(n){ return n.muted === !!muted && Math.abs(n.midi - midi) <= 3; }) : [];
    var list = own.length ? own : rig.notes;
    function cost(n){ return Math.abs(n.midi - midi) + (n.open === undefined ? 0 : Math.abs(n.open - open)*.3) + n.midi*.001; }
    var best = Math.min.apply(null, list.map(cost)), takes = list.filter(function(n){ return cost(n) === best; });
    var key = midi + ":" + open + ":" + !!muted, turn = rig.turn[key] = ((rig.turn[key] || 0) + 1) % takes.length, take = takes[turn];
    return { buffer:take.buffer, gain:take.gain, own:list === own, speed:Math.pow(2, (midi - take.midi - take.cents/100)/12) };
  }
  function ready(ctx){ var rig = rigs.get(ctx); return rig && rig.ready && rig.version === mine.version ? rig : null; }
  function changed(){ mine.version++; }                     // notes were recorded, so load them again
  function useMine(on){ mine.on = on; localStorage.setItem("hendrix_my_guitar", on ? "on" : "off"); }
  global.HendrixGuitar = { mine:mine, useMine:useMine, changed:changed, load:load, ready:ready, use:use, pick:pick, SOUNDS:Object.keys(AMPS) };
})(window);
