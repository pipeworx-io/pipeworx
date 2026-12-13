#!/usr/bin/env node
// Pipeworx offline catalog index: a local, read-only MCP server over stdio.
// It answers from data/catalog.json only. It makes no network calls and has no
// dependencies. Protocol: newline-delimited JSON-RPC 2.0 (MCP stdio transport).
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const CATALOG = JSON.parse(readFileSync(join(HERE, "..", "data", "catalog.json"), "utf8"));
const PKG = JSON.parse(readFileSync(join(HERE, "..", "package.json"), "utf8"));
const GATEWAY = "https://gateway.pipeworx.io/mcp";
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const BY_SLUG = new Map(CATALOG.sources.map((s) => [s.slug, s]));
const TAG_COUNTS = new Map();
for (const s of CATALOG.sources) for (const t of s.tags) TAG_COUNTS.set(t, (TAG_COUNTS.get(t) || 0) + 1);
const SOURCE_ID = CATALOG.sources.map((s) => ({
  s,
  slug: s.slug.toLowerCase(),
  name: s.name.toLowerCase(),
  desc: s.description.toLowerCase(),
  tags: s.tags.map((t) => t.toLowerCase()),
  tools: s.tools.map((t) => t.toLowerCase()),
}));

const note = `Answers come from an offline snapshot of the public Pipeworx registry index taken on ${CATALOG.as_of} (${CATALOG.source_count} sources, ${CATALOG.tool_count} tools). It lists source and tool names, not live data, schemas or tool descriptions; call the hosted gateway for live data.`;
const asOf = () => ({ as_of: CATALOG.as_of, snapshot_source_count: CATALOG.source_count });

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const TOOLS = [
  {
    name: "pipeworx_search_sources",
    title: "Search Pipeworx catalog snapshot",
    description:
      "Keyword search over an offline snapshot of the Pipeworx source catalog. Matches the query words against each source's slug, name, description, category tags and tool names, and returns the best-ranked sources with their category tags, tool count and first few tool names. Use it to find which Pipeworx source covers a topic (for example 'mortgage rates' or 'clinical trials'). Returns at most 25 sources per call; use pipeworx_get_source for the full tool list of one source. Does not return live data and does not call any network service; every answer carries as_of, the snapshot date.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 200, description: "Keywords or a short topic, e.g. 'sec filings', 'drug adverse events', 'trade tariffs'. Case-insensitive; all words are matched independently and sources matching more words rank higher." },
        category: { type: "string", maxLength: 80, description: "Optional exact category tag to restrict results (case-insensitive), as listed by pipeworx_list_categories, e.g. 'Finance'." },
        limit: { type: "integer", minimum: 1, maximum: 25, default: 10, description: "Maximum number of sources to return." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        as_of: { type: "string", description: "Snapshot date, YYYY-MM-DD." },
        snapshot_source_count: { type: "integer" },
        query: { type: "string" },
        total_matches: { type: "integer", description: "Matches before the limit was applied." },
        results: {
          type: "array",
          items: {
            type: "object",
            properties: {
              slug: { type: "string" },
              name: { type: "string" },
              description: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
              tool_count: { type: "integer" },
              sample_tools: { type: "array", items: { type: "string" }, description: "Up to 5 tool names." },
              score: { type: "number" },
            },
            required: ["slug", "name", "description", "tags", "tool_count", "sample_tools", "score"],
          },
        },
        note: { type: "string" },
      },
      required: ["as_of", "snapshot_source_count", "query", "total_matches", "results", "note"],
    },
    annotations: { title: "Search Pipeworx catalog snapshot", ...READ_ONLY },
  },
  {
    name: "pipeworx_get_source",
    title: "Get one Pipeworx source",
    description:
      "Returns one source from the offline Pipeworx catalog snapshot by its exact slug: name, description, category tags, the complete list of its tool names, any authentication note the source publishes, and the gateway URL scoped to that source. Returns an error with close-match slugs if the slug is unknown. Tool names only: the public registry index does not include per-tool descriptions or input schemas, so this tool does not return them. Does not call any network service; the answer carries as_of, the snapshot date.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", minLength: 1, maxLength: 100, description: "Exact source slug as returned by pipeworx_search_sources, e.g. 'fred' or 'bluesky'." },
      },
      required: ["slug"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        as_of: { type: "string" },
        snapshot_source_count: { type: "integer" },
        slug: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        tool_count: { type: "integer" },
        tools: { type: "array", items: { type: "string" }, description: "Every tool name the source had at snapshot time." },
        auth_note: { type: "string", description: "Present only when the source publishes a note about credentials." },
        scoped_gateway_url: { type: "string", description: "Gateway URL that exposes only this source." },
      },
      required: ["as_of", "snapshot_source_count", "slug", "name", "description", "tags", "tool_count", "tools", "scoped_gateway_url"],
    },
    annotations: { title: "Get one Pipeworx source", ...READ_ONLY },
  },
  {
    name: "pipeworx_list_categories",
    title: "List Pipeworx categories",
    description:
      "Lists every category tag used in the offline Pipeworx catalog snapshot with the number of sources carrying it, most common first. Use it to see what topics exist or to pick a valid value for the category argument of pipeworx_search_sources. Takes no arguments. Does not call any network service; the answer carries as_of, the snapshot date.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: {
      type: "object",
      properties: {
        as_of: { type: "string" },
        snapshot_source_count: { type: "integer" },
        categories: {
          type: "array",
          items: { type: "object", properties: { tag: { type: "string" }, source_count: { type: "integer" } }, required: ["tag", "source_count"] },
        },
      },
      required: ["as_of", "snapshot_source_count", "categories"],
    },
    annotations: { title: "List Pipeworx categories", ...READ_ONLY },
  },
  {
    name: "pipeworx_connection_config",
    title: "Pipeworx connection instructions",
    description:
      "Returns, as text, how to connect an MCP client to the hosted Pipeworx gateway: the gateway URL and a ready-to-paste configuration snippet for the chosen client. Optionally scopes the URL to one source slug. This server only prints instructions; it never contacts the gateway or any other host, and it does not read or hold credentials. Live data is available only by connecting a client to the hosted gateway. The answer carries as_of, the snapshot date.",
    inputSchema: {
      type: "object",
      properties: {
        client: { type: "string", enum: ["generic", "claude_code", "cursor", "windsurf", "vscode"], default: "generic", description: "Which MCP client the snippet is for. 'generic' gives the common mcpServers JSON with a url field." },
        source_slug: { type: "string", maxLength: 100, description: "Optional exact source slug (from pipeworx_search_sources) to get a URL that exposes only that source. Omit for the full gateway." },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        as_of: { type: "string" },
        snapshot_source_count: { type: "integer" },
        client: { type: "string" },
        gateway_url: { type: "string" },
        snippet: { type: "string", description: "Configuration text to paste into the client." },
        instructions: { type: "string" },
      },
      required: ["as_of", "snapshot_source_count", "client", "gateway_url", "snippet", "instructions"],
    },
    annotations: { title: "Pipeworx connection instructions", ...READ_ONLY },
  },
];

class ToolError extends Error {}

function scoreSource(q, words) {
  let score = 0;
  let matched = 0;
  for (const w of words) {
    let ws = 0;
    if (q.slug === w) ws += 10;
    else if (q.slug.includes(w)) ws += 5;
    if (q.name.includes(w)) ws += 4;
    if (q.tags.some((t) => t.includes(w))) ws += 3;
    if (q.desc.includes(w)) ws += 2;
    if (q.tools.some((t) => t.includes(w))) ws += 1;
    if (ws > 0) matched++;
    score += ws;
  }
  return matched === 0 ? 0 : score + matched * 5;
}

function searchSources({ query, category, limit = 10 }) {
  if (typeof query !== "string" || !query.trim()) throw new ToolError("query is required and must be a non-empty string");
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new ToolError("limit must be an integer from 1 to 25");
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) throw new ToolError("query has no searchable words");
  const cat = typeof category === "string" && category ? category.toLowerCase() : null;
  const hits = [];
  for (const q of SOURCE_ID) {
    if (cat && !q.tags.includes(cat)) continue;
    const score = scoreSource(q, words);
    if (score > 0) hits.push({ q, score });
  }
  hits.sort((a, b) => b.score - a.score || a.q.slug.localeCompare(b.q.slug));
  return {
    ...asOf(),
    query,
    total_matches: hits.length,
    results: hits.slice(0, limit).map(({ q, score }) => ({
      slug: q.s.slug,
      name: q.s.name,
      description: q.s.description,
      tags: q.s.tags,
      tool_count: q.s.tools.length,
      sample_tools: q.s.tools.slice(0, 5),
      score,
    })),
    note,
  };
}

function getSource({ slug }) {
  if (typeof slug !== "string" || !slug.trim()) throw new ToolError("slug is required and must be a non-empty string");
  const s = BY_SLUG.get(slug.trim().toLowerCase());
  if (!s) {
    const near = CATALOG.sources.filter((x) => x.slug.includes(slug.toLowerCase())).slice(0, 5).map((x) => x.slug);
    throw new ToolError(`No source with slug '${slug}' in the snapshot dated ${CATALOG.as_of}.${near.length ? ` Close matches: ${near.join(", ")}.` : " Try pipeworx_search_sources."}`);
  }
  return {
    ...asOf(),
    slug: s.slug,
    name: s.name,
    description: s.description,
    tags: s.tags,
    tool_count: s.tools.length,
    tools: s.tools,
    ...(s.auth_note ? { auth_note: s.auth_note } : {}),
    scoped_gateway_url: `https://gateway.pipeworx.io/${s.slug}/mcp`,
  };
}

function listCategories() {
  const categories = [...TAG_COUNTS.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, source_count]) => ({ tag, source_count }));
  return { ...asOf(), categories };
}

function connectionConfig({ client = "generic", source_slug } = {}) {
  const clients = ["generic", "claude_code", "cursor", "windsurf", "vscode"];
  if (!clients.includes(client)) throw new ToolError(`client must be one of: ${clients.join(", ")}`);
  let url = GATEWAY;
  if (source_slug) {
    const s = BY_SLUG.get(String(source_slug).trim().toLowerCase());
    if (!s) throw new ToolError(`No source with slug '${source_slug}' in the snapshot dated ${CATALOG.as_of}. Use pipeworx_search_sources.`);
    url = `https://gateway.pipeworx.io/${s.slug}/mcp`;
  }
  const name = source_slug ? `pipeworx-${String(source_slug).trim().toLowerCase()}` : "pipeworx";
  let snippet;
  let instructions;
  if (client === "claude_code") {
    snippet = `claude mcp add --transport http ${name} ${url}`;
    instructions = "Run this command in a terminal. The hosted gateway answers live; this local server does not.";
  } else if (client === "vscode") {
    snippet = JSON.stringify({ servers: { [name]: { type: "http", url } } }, null, 2);
    instructions = "Put this in .vscode/mcp.json (or your user MCP configuration).";
  } else {
    snippet = JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2);
    instructions = client === "generic"
      ? "Add this to the MCP configuration of any client that supports remote (URL) servers."
      : `Add this to the ${client === "cursor" ? "Cursor" : "Windsurf"} MCP configuration file.`;
  }
  return { ...asOf(), client, gateway_url: url, snippet, instructions };
}

const HANDLERS = {
  pipeworx_search_sources: searchSources,
  pipeworx_get_source: getSource,
  pipeworx_list_categories: listCategories,
  pipeworx_connection_config: connectionConfig,
};

function callTool(name, args) {
  const h = HANDLERS[name];
  if (!h) return null;
  try {
    const out = h(args && typeof args === "object" ? args : {});
    const text = name === "pipeworx_connection_config"
      ? `${out.instructions}\n\n${out.snippet}\n\nGateway URL: ${out.gateway_url}\n(as_of ${out.as_of})`
      : JSON.stringify(out, null, 2);
    return { content: [{ type: "text", text }], structuredContent: out };
  } catch (e) {
    if (e instanceof ToolError) return { isError: true, content: [{ type: "text", text: e.message }] };
    throw e;
  }
}

function handle(msg) {
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const err = (code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize": {
      const asked = params && params.protocolVersion;
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "pipeworx-catalog-offline", title: "Pipeworx offline catalog index", version: PKG.version },
        instructions: `${note} To use Pipeworx data, connect an MCP client to ${GATEWAY} (see pipeworx_connection_config).`,
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const r = callTool(params && params.name, params && params.arguments);
      return r ? ok(r) : err(-32602, `Unknown tool: ${params && params.name}`);
    }
    default:
      if (isNotification) return null;
      return err(-32601, `Method not found: ${method}`);
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
    return;
  }
  let res;
  try {
    res = handle(msg);
  } catch (e) {
    res = { jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32603, message: "Internal error" } };
  }
  if (res && msg.id !== undefined && msg.id !== null) process.stdout.write(JSON.stringify(res) + "\n");
});
