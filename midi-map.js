// Default MIDI controller mapping (Akai MPK), used by any browser that has no
// mappings of its own saved yet. Mappings learned in the app are saved per
// browser and take priority over this file.
window.HENDRIX_MIDI_MAP = {
  tempo:    { type:"cc",   number:20 },
  strings:  { type:"cc",   number:16 },
  tuning:   { type:"cc",   number:17 },
  scale:    { type:"cc",   number:18 },
  position: { type:"cc",   number:19 },
  beats:    { type:"cc",   number:21 },
  chord:    { type:"cc",   number:23 },
  toggle:   { type:"note", number:44 },
  tap:      { type:"note", number:45 },
  wake:     { type:"note", number:22 },
  accent:   { type:"note", number:26 },
  markers:  { type:"note", number:67 },
  rootKeys: true
};
