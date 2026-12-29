#!/usr/bin/env node
// Lets apps that start MCP servers as a command, such as chats in the Claude
// desktop app, reach Hendrix, which listens at a web address. Each line in is one
// message, passed on as it is, and the reply goes back out as one line. The session
// id from the first reply goes with the rest, so Hendrix knows which app is talking.
"use strict";
const URL = process.env.HENDRIX_MCP || "http://localhost:8080/mcp";
let session = null;

require("readline").createInterface({ input:process.stdin }).on("line", async (line) => {
  if(!line.trim()) return;
  let id;
  try{
    id = JSON.parse(line).id;
    const res = await fetch(URL, { method:"POST", body:line,
      headers:{ "content-type":"application/json", accept:"application/json, text/event-stream", ...(session && { "mcp-session-id":session }) } });
    session = res.headers.get("mcp-session-id") || session;
    const reply = await res.text();
    if(id === undefined) return;                         // a notification gets no reply
    process.stdout.write(JSON.stringify(JSON.parse(reply)) + "\n");
  }catch(err){
    console.error(err);
    if(id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc:"2.0", id,
      error:{ code:-32000, message:"Can't reach Hendrix at " + URL + ". Is it running?" } }) + "\n");
  }
});
