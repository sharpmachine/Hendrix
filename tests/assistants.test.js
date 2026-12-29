const test = require("node:test"), assert = require("node:assert/strict");
const { assistantName, newSession, whoIsCalling } = require("../assistants.js");
const says = (info, want) => assert.equal(assistantName(info), want);

test("known assistants get their everyday name", () => {
  says({ name:"claude-code" }, "Claude"); says({ name:"claude-ai" }, "Claude"); says({ name:"local-agent-mode-hendrix" }, "Claude");
  says({ name:"codex-mcp-client", title:"Codex" }, "Codex"); says({ name:"openai-mcp" }, "ChatGPT"); says({ name:"cursor-vscode" }, "Cursor");
});
test("one nobody has heard of is tidied up", () => {
  says({ name:"ash" }, "Ash"); says({ name:"my_guitar-mcp-client" }, "My Guitar"); says({ name:"x".repeat(500) }, "X" + "x".repeat(23));
});
test("no name, or a useless one, gives nothing", () => { for(const info of [undefined, {}, { name:7 }, { name:"mcp-client" }, { name:" " }]) says(info, null); });
test("the session id brings the name back", () => {
  for(const name of ["Codex", "My Guitar", "Señor 7"]) assert.equal(whoIsCalling({ "mcp-session-id":newSession(name) }), name);
  assert.match(newSession("Señor 7"), /^[\x21-\x7e]+$/);
});
test("without a session it goes by the program's own label, or not at all", () => {
  assert.equal(whoIsCalling({ "user-agent":"claude-code/2.1" }), "Claude");
  for(const headers of [{}, { "user-agent":"node" }, { "mcp-session-id":"junk" }, { "mcp-session-id":newSession(null) }]) assert.equal(whoIsCalling(headers), null);
});

test("a connection made under the desktop app's old name still says Claude", () => {
  assert.equal(whoIsCalling({ "mcp-session-id":newSession("Local Agent Mode Hendrix") }), "Claude");
});
