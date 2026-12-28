#!/usr/bin/env node
// Makes design/Hendrix.fig, the copy of the design that's shared, from the FigCraft
// original:  node scripts/export-design.mjs path/to/Hendrix.figcraft
// Leaves out what's only for the people making it: comments, version history, branches
// the "Before the redesign" page, and the "Practice plan" page, which shows the author's own plan. The original is only read. Needs FigCraft on a Mac.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CLI = "/Applications/FigCraft.app/Contents/MacOS/figcraft-cli";
const from = process.argv[2], to = path.join(import.meta.dirname, "..", "design", "Hendrix.fig");
if(!from){ console.error("Which file? node scripts/export-design.mjs path/to/Hendrix.figcraft"); process.exit(2); }

const work = fs.mkdtempSync(path.join(os.tmpdir(), "hendrix-design-")), at = (name) => path.join(work, name);
const figcraft = (...args) => execFileSync(CLI, args, { encoding:"utf8", stdio:["ignore", "pipe", "pipe"], maxBuffer:1e8 });
try{
  // A .figcraft file is a zip. Only these three parts go across, so history and branches can't.
  execFileSync("/usr/bin/unzip", ["-q", path.resolve(from), "document.json", "images/*", "thumbnail.png", "-d", at("parts")]);
  const file = at("parts/document.json"), doc = JSON.parse(fs.readFileSync(file, "utf8")), nodes = Object.values(doc.nodes);
  doc.comments = [];
  fs.writeFileSync(file, JSON.stringify(doc));
  execFileSync("/usr/bin/zip", ["-qr", at("clean.figcraft"), "."], { cwd:at("parts") });

  const old = nodes.filter((n) => n.type === "page" && ["Before the redesign", "Practice plan"].includes(n.name));
  // The .fig format drops the icons inside these, so on the screens they become plain layers.
  const screens = nodes.find((n) => n.type === "page" && n.name === "Screens"), tools = [];
  (function walk(n){ for(const id of n.children || []){ const child = doc.nodes[id]; if(child.name === "Tab tools") tools.push(id); else walk(child); } })(screens);
  fs.writeFileSync(at("steps.json"), JSON.stringify([
    ...old.map((p) => ({ command:"page.delete", params:{ id:p.id } })),
    { command:"component.detach", params:{ ids:tools } },
    { command:"file.rename", params:{ name:"Hendrix" } }
  ]));
  figcraft("run", at("steps.json"), "--in", at("clean.figcraft"), "--out", at("Hendrix.fig"));

  // Every screen has to look the same in both files.
  for(const [name, source] of [["before", from], ["after", at("Hendrix.fig")]]) figcraft("export", source, "--page", "Screens", "--out", at(name));
  const pictures = fs.readdirSync(at("before"));
  const changed = pictures.filter((f) => !fs.existsSync(at("after/" + f)) || !fs.readFileSync(at("before/" + f)).equals(fs.readFileSync(at("after/" + f))));
  if(!pictures.length || changed.length) throw new Error(`These screens came out different, so nothing was saved: ${changed.join(", ") || "none were drawn"}`);
  fs.mkdirSync(path.dirname(to), { recursive:true });
  fs.copyFileSync(at("Hendrix.fig"), to);
  console.log(`design/Hendrix.fig, ${pictures.length} screens, all the same as the original`);
} finally { fs.rmSync(work, { recursive:true, force:true }); }
