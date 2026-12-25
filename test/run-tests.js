"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const Module = require("module");

const server = require("../server/mcp-server");

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test("detect_index_drops flags pages past drop_threshold_pct and sorts by lost_clicks", () => {
  const samplePath = path.join(__dirname, "..", "sample-payloads", "gsc-drift-sample.json");
  const sampleReq = JSON.parse(fs.readFileSync(samplePath, "utf8"));
  const result = server.handleDetectIndexDrops(sampleReq.params.arguments);

  assert.strictEqual(result.pages_checked, 3);
  assert.strictEqual(result.flagged_count, 2);
  assert.strictEqual(result.total_lost_clicks, 900);
  assert.strictEqual(result.drops[0].url, "https://example.com/pricing");
  assert.strictEqual(result.drops[0].lost_clicks, 530);
  assert.strictEqual(result.drops[0].drop_pct, 37.32);
  assert.strictEqual(result.drops[1].url, "https://example.com/integrations");
  assert.strictEqual(result.drops[1].lost_clicks, 370);
  assert.strictEqual(result.drops[1].drop_pct, 47.44);
});

test("audit_canonical_tags detects non-200 status, canonical mismatch, and noindex", () => {
  const result = server.handleAuditCanonicalTags({
    pages: [
      {
        url: "https://example.com/pricing/",
        canonical_url: "https://example.com/pricing",
        status_code: 200,
        noindex: false,
      },
      {
        url: "https://example.com/blog/seo-checklist",
        canonical_url: "https://example.com/blog",
        status_code: 200,
        noindex: true,
      },
      {
        url: "https://example.com/old-landing",
        canonical_url: "https://example.com/old-landing",
        status_code: 404,
        noindex: false,
      },
    ],
  });

  assert.strictEqual(result.pages_audited, 3);
  assert.strictEqual(result.issues_count, 2);
  assert.deepStrictEqual(result.issues[0].issues, ["canonical_mismatch", "noindex_set"]);
  assert.deepStrictEqual(result.issues[1].issues, ["http_404"]);
});

test("generate_client_kpi_digest computes totals, weighted CTR, average position, and movers", () => {
  const result = server.handleGenerateClientKpiDigest({
    pages: [
      {
        url: "https://example.com/pricing",
        previous_clicks: 1420,
        current_clicks: 890,
        current_impressions: 19100,
        position: 5.4,
      },
      {
        url: "https://example.com/templates",
        previous_clicks: 960,
        current_clicks: 1015,
        current_impressions: 20500,
        position: 3.2,
      },
      {
        url: "https://example.com/integrations",
        previous_clicks: 780,
        current_clicks: 410,
        current_impressions: 9400,
        position: 8.1,
      },
    ],
  });

  assert.strictEqual(result.pages_count, 3);
  assert.strictEqual(result.total_clicks, 2315);
  assert.strictEqual(result.total_impressions, 49000);
  assert.strictEqual(result.weighted_ctr_pct, 4.72);
  assert.strictEqual(result.average_position, 5.0);
  assert.strictEqual(result.top_gainers[0].url, "https://example.com/templates");
  assert.strictEqual(result.top_gainers[0].click_delta, 55);
  assert.strictEqual(result.top_losers[0].url, "https://example.com/pricing");
  assert.strictEqual(result.top_losers[0].click_delta, -530);
});

test("stdio subprocess handles NDJSON initialize, tools/list, and tools/call", () => {
  const serverPath = path.join(__dirname, "..", "server", "mcp-server.js");
  const samplePath = path.join(__dirname, "..", "sample-payloads", "gsc-drift-sample.json");
  const sampleReq = JSON.parse(fs.readFileSync(samplePath, "utf8"));

  const lines = [
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    JSON.stringify({ ...sampleReq, id: 3 }),
  ].join("\n") + "\n";

  const proc = spawnSync(process.execPath, [serverPath], {
    input: lines,
    encoding: "utf8",
  });
  assert.strictEqual(proc.status, 0, proc.stderr);

  const responses = proc.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));

  assert.strictEqual(responses.length, 3);
  assert.strictEqual(responses[0].result.serverInfo.name, "agency-seo-gsc-audit-mcp");
  assert.strictEqual(responses[1].result.tools.length, 3);
  assert.strictEqual(responses[2].result.structuredContent.flagged_count, 2);
});

test("stdio subprocess handles Content-Length framed JSON-RPC messages", () => {
  const serverPath = path.join(__dirname, "..", "server", "mcp-server.js");
  const reqBody = JSON.stringify({ jsonrpc: "2.0", id: 11, method: "tools/list", params: {} });
  const framed = `Content-Length: ${Buffer.byteLength(reqBody, "utf8")}\r\n\r\n${reqBody}`;

  const proc = spawnSync(process.execPath, [serverPath], {
    input: framed,
    encoding: "utf8",
  });
  assert.strictEqual(proc.status, 0, proc.stderr);
  assert.ok(proc.stdout.startsWith("Content-Length:"));
  const body = proc.stdout.split("\r\n\r\n")[1];
  const parsed = JSON.parse(body);
  assert.strictEqual(parsed.id, 11);
  assert.strictEqual(parsed.result.tools.length, 3);
});

test("VS Code extension registers mcpServerDefinitionProvider and commands", async () => {
  let registeredProviderId = null;
  let registeredProvider = null;
  const registeredCommands = [];

  const mockVscode = {
    EventEmitter: class {
      constructor() {
        this.event = () => {};
      }
      fire() {}
      dispose() {}
    },
    McpStdioServerDefinition: class {
      constructor(label, command, args, env, version) {
        this.label = label;
        this.command = command;
        this.args = args;
        this.env = env;
        this.version = version;
      }
    },
    lm: {
      registerMcpServerDefinitionProvider(id, provider) {
        registeredProviderId = id;
        registeredProvider = provider;
        return { dispose() {} };
      },
    },
    workspace: {
      getConfiguration() {
        return {
          get(key, fallback) {
            return key === "defaultDropThresholdPct" ? 25 : fallback;
          },
        };
      },
      onDidChangeConfiguration() {
        return { dispose() {} };
      },
    },
    commands: {
      registerCommand(name, fn) {
        registeredCommands.push({ name, fn });
        return { dispose() {} };
      },
    },
    window: {
      createOutputChannel() {
        return { show() {}, appendLine() {} };
      },
      showErrorMessage() {},
    },
    env: {
      openExternal: async () => true,
    },
    Uri: {
      parse: (u) => ({ toString: () => u }),
    },
  };

  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "vscode") return mockVscode;
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    const ext = require("../extension");
    const context = {
      extensionPath: path.join(__dirname, ".."),
      subscriptions: [],
    };
    ext.activate(context);

    assert.strictEqual(registeredProviderId, "getfeedrail.agencySeoGscAuditMcp");
    assert.ok(registeredProvider);
    const defs = await registeredProvider.provideMcpServerDefinitions();
    assert.strictEqual(defs.length, 1);
    assert.strictEqual(defs[0].env.GSC_AUDIT_DEFAULT_DROP_THRESHOLD_PCT, "25");
    assert.deepStrictEqual(
      registeredCommands.map((c) => c.name),
      ["agencySeoGscAuditMcp.runSampleAudit", "agencySeoGscAuditMcp.openStarterPack"]
    );
  } finally {
    Module._load = origLoad;
  }
});

(async () => {
  let passed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`PASS: ${t.name}`);
      passed += 1;
    } catch (err) {
      console.error(`FAIL: ${t.name}`);
      console.error(err);
      process.exit(1);
    }
  }
  console.log(`\n${passed}/${tests.length} tests passed.`);
})();
