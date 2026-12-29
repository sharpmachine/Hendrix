// What to call the AI assistant that's connected. Each one introduces itself in its first
// MCP message, with a name made for programs ("codex-mcp-client"), so the known ones are
// put into words and the rest are tidied up.
"use strict";
const { randomUUID } = require("crypto");

const KNOWN = [
  [/claude|^local[- ]agent[- ]mode/i, "Claude"],       // the desktop app says "local-agent-mode-" and the server's name
   [/codex/i, "Codex"], [/chatgpt|openai/i, "ChatGPT"], [/cursor/i, "Cursor"], [/gemini/i, "Gemini"],
  [/copilot/i, "Copilot"], [/windsurf/i, "Windsurf"], [/visual studio code|vscode/i, "VS Code"]
];
const known = (text) => (KNOWN.find(([pattern]) => pattern.test(text)) || [])[1] || null;

// { name, title } from the first message -> what to show, or null when it says nothing useful.
function assistantName(info){
  const { name, title } = info || {};
  const said = [title, name].filter((s) => typeof s === "string").map((s) => s.slice(0, 200));
  for(const text of said) if(known(text)) return known(text);
  for(const text of said){
    const words = text.replace(/[\u0000-\u001f]/g, " ").split(/[\s_/-]+/).filter((w) => w && !/^(mcp|client|sdk)$/i.test(w));
    if(words.length) return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" ").slice(0, 24).trim();
  }
  return null;
}

// Later messages don't repeat the name, only the session id they were given. The name is kept
// inside the id, so nothing has to be remembered and it still works after a restart.
const newSession = (name) => `${Buffer.from(name || "").toString("base64url")}.${randomUUID()}`;
function whoIsCalling(headers){
  const id = /^([\w-]*)\.[\w-]+$/.exec(headers["mcp-session-id"] || "");
  return (id && assistantName({ name:Buffer.from(id[1], "base64url").toString() })) || known(headers["user-agent"] || "");
}

module.exports = { assistantName, newSession, whoIsCalling };
