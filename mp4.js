// Browsers sometimes give two frames of a recording the same time, and macOS won't cut
// any part with such a pair in it. spaceFrames moves them apart, in place, by the
// smallest step there is (1/30000 s), so nothing else in the recording changes.
"use strict";

function* boxes(buf, from, to){
  while(from + 8 <= to){
    let size = buf.readUInt32BE(from), head = 8;
    if(size === 1){ size = Number(buf.readBigUInt64BE(from + 8)); head = 16; }
    if(size === 0) size = to - from;                      // runs to the end
    if(size < head || from + size > to) return;
    yield { type:buf.toString("latin1", from + 4, from + 8), body:from + head, end:from + size };
    from += size;
  }
}
const inside = (buf, box, type) => [...boxes(buf, box.body, box.end)].filter((b) => b.type === type);

// Returns how many frames had to be moved.
function spaceFrames(buf){
  let moved = 0;
  for(const top of boxes(buf, 0, buf.length)) if(top.type === "moof")
    for(const track of inside(buf, top, "traf")) for(const run of inside(buf, track, "trun")){
      const flags = buf.readUInt32BE(run.body) & 0xffffff, count = buf.readUInt32BE(run.body + 4);
      if(!(flags & 0x100)) continue;                      // every frame lasts the same
      const first = run.body + 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
      const step = 4 * [0x100, 0x200, 0x400, 0x800].filter((f) => flags & f).length;
      const at = (i) => first + i * step, spare = (i) => i >= 0 && i < count && buf.readUInt32BE(at(i)) > 1;
      if(at(count) > run.end) continue;
      for(let i = 0; i < count; i++) if(buf.readUInt32BE(at(i)) === 0){
        let away = 1;                                     // the nearest frame with time to give
        while(away < count && !spare(i + away) && !spare(i - away)) away++;
        const giver = spare(i + away) ? i + away : i - away;
        if(!spare(giver)) break;
        buf.writeUInt32BE(1, at(i));
        buf.writeUInt32BE(buf.readUInt32BE(at(giver)) - 1, at(giver));
        moved++;
      }
    }
  return moved;
}

module.exports = { spaceFrames };
