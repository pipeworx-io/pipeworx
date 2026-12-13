#!/usr/bin/env node
// Regenerates data/catalog.json from the public Pipeworx registry index.
// Usage: node scripts/update-snapshot.mjs [url-or-local-file]
// This is a maintenance script. The MCP server itself (src/index.js) never
// touches the network and does not import this file.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = process.argv[2] || "https://pipeworx.io/registry-index.json";
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../data/catalog.json");

const raw = /^https?:\/\//.test(SOURCE)
  ? await (async () => {
      const r = await fetch(SOURCE, { headers: { "user-agent": "pipeworx-catalog-snapshot/1" } });
      if (!r.ok) throw new Error(`GET ${SOURCE} -> HTTP ${r.status}`);
      return r.json();
    })()
  : JSON.parse(await readFile(SOURCE, "utf8"));

if (!Array.isArray(raw) || raw.length === 0) throw new Error("registry index is not a non-empty array");

const sources = raw.map((p) => {
  if (!p.slug || !p.name) throw new Error(`entry without slug/name: ${JSON.stringify(p).slice(0, 120)}`);
  const s = {
    slug: p.slug,
    name: p.name,
    description: p.description || "",
    tags: p.tags || [],
    tools: (p.tools || []).map((t) => t.name),
  };
  if (p.auth && p.auth.note) s.auth_note = p.auth.note;
  return s;
});

const snapshot = {
  as_of: new Date().toISOString().slice(0, 10),
  origin: SOURCE.startsWith("http") ? SOURCE : "local file",
  source_count: sources.length,
  tool_count: sources.reduce((n, s) => n + s.tools.length, 0),
  sources,
};
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(snapshot) + "\n");
console.log(`wrote ${OUT}: ${snapshot.source_count} sources, ${snapshot.tool_count} tools, as_of ${snapshot.as_of}`);
