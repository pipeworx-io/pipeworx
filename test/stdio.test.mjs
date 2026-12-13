// End-to-end test: spawn the server over stdio with all network access
// trapped, then run initialize, tools/list and tools/call for every tool.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const child = spawn(process.execPath, ["--import", join(root, "test/no-network.mjs"), join(root, "src/index.js")], {
  stdio: ["pipe", "pipe", "inherit"],
  env: { PATH: process.env.PATH, HTTP_PROXY: "", HTTPS_PROXY: "", http_proxy: "", https_proxy: "" },
});
const pending = new Map();
createInterface({ input: child.stdout }).on("line", (l) => {
  const m = JSON.parse(l);
  pending.get(m.id)?.(m);
  pending.delete(m.id);
});
let nextId = 1;
const rpc = (method, params) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    const t = setTimeout(() => reject(new Error(`timeout: ${method}`)), 10000);
    pending.set(id, (m) => { clearTimeout(t); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result;

let exited = null;
child.on("exit", (c) => { exited = c; });

const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
assert.equal(init.result.serverInfo.name, "pipeworx-catalog-offline");
assert.ok(init.result.capabilities.tools);
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
console.log("initialize ok:", init.result.protocolVersion, init.result.serverInfo.version);

const list = (await rpc("tools/list", {})).result.tools;
assert.deepEqual(list.map((t) => t.name).sort(), ["pipeworx_connection_config", "pipeworx_get_source", "pipeworx_list_categories", "pipeworx_search_sources"]);
for (const t of list) {
  assert.ok(t.description.length > 80, t.name);
  assert.equal(t.inputSchema.type, "object");
  assert.ok(t.outputSchema, t.name);
  assert.equal(t.annotations.readOnlyHint, true);
  for (const [k, v] of Object.entries(t.inputSchema.properties)) assert.ok(v.description, `${t.name}.${k} description`);
}
console.log("tools/list ok:", list.map((t) => t.name).join(", "));

const s = await call("pipeworx_search_sources", { query: "mortgage rates", limit: 3 });
assert.ok(!s.isError);
assert.equal(s.structuredContent.results.length, 3);
assert.match(s.structuredContent.as_of, /^\d{4}-\d{2}-\d{2}$/);
const slug = s.structuredContent.results[0].slug;
console.log("search ok: top =", slug, "of", s.structuredContent.total_matches, "matches");

const g = await call("pipeworx_get_source", { slug });
assert.ok(g.structuredContent.tools.length > 0);
assert.equal(g.structuredContent.scoped_gateway_url, `https://gateway.pipeworx.io/${slug}/mcp`);
console.log("get_source ok:", slug, g.structuredContent.tool_count, "tools");

const bad = await call("pipeworx_get_source", { slug: "no-such-source-xyz" });
assert.equal(bad.isError, true);
const cats = await call("pipeworx_list_categories", {});
assert.ok(cats.structuredContent.categories.length > 10);
const cfg = await call("pipeworx_connection_config", { client: "claude_code" });
assert.match(cfg.content[0].text, /claude mcp add --transport http pipeworx https:\/\/gateway\.pipeworx\.io\/mcp/);
const lim = await call("pipeworx_search_sources", { query: "x", limit: 99 });
assert.equal(lim.isError, true);
const unk = await rpc("tools/call", { name: "nope", arguments: {} });
assert.equal(unk.error.code, -32602);
console.log("categories, connection_config, error paths ok");

child.stdin.end();
await new Promise((r) => setTimeout(r, 300));
assert.notEqual(exited, 99, "server attempted a network call");
console.log("PASS: all calls served with network access trapped (no fetch/socket/dns attempts)");
child.kill();
