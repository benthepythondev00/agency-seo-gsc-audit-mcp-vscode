#!/usr/bin/env node
"use strict";

/**
 * Agency SEO & Search Console Drift Audit MCP Server (stdio, JSON-RPC 2.0)
 *
 * Zero external dependencies. Runs locally inside VS Code / GitHub Copilot
 * Agent Mode, Copilot CLI, or any MCP-compatible client.
 *
 * Full starter pack (Python server + Notion workspace blueprint + test fixtures):
 * https://getfeedrail.com/store/packs/agency-seo-gsc-audit-mcp-pack
 */

const fs = require("fs");
const path = require("path");

const SERVER_NAME = "agency-seo-gsc-audit-mcp";
const SERVER_VERSION = "0.1.0";
const PROTOCOL_VERSION = "2024-11-05";

const parsedDefaultThreshold = Number.parseFloat(
  process.env.GSC_AUDIT_DEFAULT_DROP_THRESHOLD_PCT || "20"
);
const DEFAULT_DROP_THRESHOLD_PCT =
  Number.isFinite(parsedDefaultThreshold) && parsedDefaultThreshold >= 0
    ? parsedDefaultThreshold
    : 20.0;

const TOOLS = [
  {
    name: "detect_index_drops",
    description:
      "Compare previous vs current Search Console clicks and impressions per URL and flag pages dropping beyond drop_threshold_pct.",
    inputSchema: {
      type: "object",
      properties: {
        pages: {
          type: "array",
          description: "Search Console URL comparison rows.",
          items: {
            type: "object",
            properties: {
              url: { type: "string" },
              previous_clicks: { type: "number" },
              current_clicks: { type: "number" },
              previous_impressions: { type: "number" },
              current_impressions: { type: "number" },
            },
            required: ["url", "previous_clicks", "current_clicks"],
          },
        },
        drop_threshold_pct: {
          type: "number",
          default: 20.0,
          description: "Minimum click drop percentage to flag (default 20.0).",
        },
      },
      required: ["pages"],
    },
  },
  {
    name: "audit_canonical_tags",
    description:
      "Audit crawled URLs for canonical mismatches, non-200 HTTP statuses, and accidental noindex directives.",
    inputSchema: {
      type: "object",
      properties: {
        pages: {
          type: "array",
          description: "Crawled URL records with HTTP status, canonical_url, and noindex flag.",
          items: {
            type: "object",
            properties: {
              url: { type: "string" },
              canonical_url: { type: "string" },
              status_code: { type: "integer", default: 200 },
              noindex: { type: "boolean", default: false },
            },
            required: ["url"],
          },
        },
      },
      required: ["pages"],
    },
  },
  {
    name: "generate_client_kpi_digest",
    description:
      "Compute total clicks, impressions, weighted CTR, average position, and top movers for a client SEO report.",
    inputSchema: {
      type: "object",
      properties: {
        pages: {
          type: "array",
          description: "Search Console page performance rows for a client period.",
          items: {
            type: "object",
            properties: {
              url: { type: "string" },
              previous_clicks: { type: "number" },
              current_clicks: { type: "number" },
              previous_impressions: { type: "number" },
              current_impressions: { type: "number" },
              position: { type: "number" },
            },
            required: ["current_clicks", "current_impressions"],
          },
        },
      },
      required: ["pages"],
    },
  },
];

function toNum(value, fallback = 0) {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function toInt(value, fallback = 0) {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  const n = Number.parseInt(String(value), 10);
  return Number.isFinite(n) ? n : fallback;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function normalizeUrl(raw) {
  return String(raw || "").trim().replace(/\/+$/, "");
}

function handleDetectIndexDrops(args) {
  const pages = Array.isArray(args && args.pages) ? args.pages : [];
  const threshold = toNum(args && args.drop_threshold_pct, DEFAULT_DROP_THRESHOLD_PCT);
  const flagged = [];

  for (const page of pages) {
    if (!page || typeof page !== "object") continue;
    const prevClicks = toNum(page.previous_clicks, 0);
    const currClicks = toNum(page.current_clicks, 0);
    const prevImpr = toNum(page.previous_impressions, 0);
    const currImpr = toNum(page.current_impressions, 0);

    if (prevClicks > 0) {
      const dropPct = round2(((prevClicks - currClicks) / prevClicks) * 100.0);
      if (dropPct >= threshold) {
        const lostClicks = round2(prevClicks - currClicks);
        const impressionDropPct =
          prevImpr > 0 ? round2(((prevImpr - currImpr) / prevImpr) * 100.0) : null;
        const row = {
          url: String(page.url || ""),
          previous_clicks: prevClicks,
          current_clicks: currClicks,
          lost_clicks: lostClicks,
          drop_pct: dropPct,
        };
        if (impressionDropPct !== null) {
          row.previous_impressions = prevImpr;
          row.current_impressions = currImpr;
          row.impression_drop_pct = impressionDropPct;
        }
        flagged.push(row);
      }
    }
  }

  flagged.sort((a, b) => b.lost_clicks - a.lost_clicks);
  const totalLostClicks = round2(flagged.reduce((sum, r) => sum + r.lost_clicks, 0));

  return {
    pages_checked: pages.length,
    drop_threshold_pct: threshold,
    flagged_count: flagged.length,
    total_lost_clicks: totalLostClicks,
    drops: flagged,
  };
}

function handleAuditCanonicalTags(args) {
  const pages = Array.isArray(args && args.pages) ? args.pages : [];
  const issues = [];

  for (const page of pages) {
    if (!page || typeof page !== "object") continue;
    const url = normalizeUrl(page.url);
    const canon = normalizeUrl(page.canonical_url);
    const code = toInt(page.status_code, 200);
    const errs = [];

    if (code !== 200) {
      errs.push(`http_${code}`);
    }
    if (canon && canon !== url) {
      errs.push("canonical_mismatch");
    }
    if (Boolean(page.noindex)) {
      errs.push("noindex_set");
    }
    if (errs.length > 0) {
      issues.push({
        url,
        canonical_url: canon,
        status_code: code,
        issues: errs,
      });
    }
  }

  return {
    pages_audited: pages.length,
    issues_count: issues.length,
    issues,
  };
}

function handleGenerateClientKpiDigest(args) {
  const pages = Array.isArray(args && args.pages) ? args.pages : [];
  let totalClicks = 0;
  let totalImpressions = 0;
  let weightedPositionSum = 0;
  let positionWeight = 0;
  const movers = [];

  for (const page of pages) {
    if (!page || typeof page !== "object") continue;
    const currClicks = toNum(page.current_clicks, 0);
    const currImpr = toNum(page.current_impressions, 0);
    totalClicks += currClicks;
    totalImpressions += currImpr;

    if (page.position !== undefined && page.position !== null && page.position !== "") {
      const pos = toNum(page.position, 0);
      if (pos > 0) {
        const weight = currImpr > 0 ? currImpr : 1;
        weightedPositionSum += pos * weight;
        positionWeight += weight;
      }
    }

    if (page.previous_clicks !== undefined && page.previous_clicks !== null && page.url) {
      const prevClicks = toNum(page.previous_clicks, 0);
      const delta = round2(currClicks - prevClicks);
      movers.push({
        url: String(page.url),
        previous_clicks: prevClicks,
        current_clicks: currClicks,
        click_delta: delta,
      });
    }
  }

  const weightedCtrPct =
    totalImpressions > 0 ? round2((totalClicks / totalImpressions) * 100.0) : 0.0;

  const result = {
    pages_count: pages.length,
    total_clicks: round2(totalClicks),
    total_impressions: round2(totalImpressions),
    weighted_ctr_pct: weightedCtrPct,
  };

  if (positionWeight > 0) {
    result.average_position = round2(weightedPositionSum / positionWeight);
  }
  if (movers.length > 0) {
    result.top_gainers = movers
      .filter((m) => m.click_delta > 0)
      .sort((a, b) => b.click_delta - a.click_delta)
      .slice(0, 5);
    result.top_losers = movers
      .filter((m) => m.click_delta < 0)
      .sort((a, b) => a.click_delta - b.click_delta)
      .slice(0, 5);
  }

  return result;
}

const TOOL_HANDLERS = {
  detect_index_drops: handleDetectIndexDrops,
  audit_canonical_tags: handleAuditCanonicalTags,
  generate_client_kpi_digest: handleGenerateClientKpiDigest,
};

function handleRpcMessage(msg) {
  if (!msg || typeof msg !== "object") {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  const { id, method, params } = msg;

  // Notifications have no id and expect no response.
  if (id === undefined && typeof method === "string" && method.startsWith("notifications/")) {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id: id ?? null, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      result: { tools: TOOLS },
    };
  }

  if (method === "tools/call") {
    const toolName = params && params.name;
    const toolArgs = (params && params.arguments) || {};
    const handler = TOOL_HANDLERS[toolName];
    if (!handler) {
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: -32602, message: `Unknown tool: ${String(toolName)}` },
      };
    }
    try {
      const data = handler(toolArgs);
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          structuredContent: data,
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        result: {
          isError: true,
          content: [{ type: "text", text: `Tool error: ${err.message}` }],
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code: -32601, message: `Method not found: ${String(method)}` },
  };
}

function writeResponse(payload, useContentLength) {
  if (!payload) return;
  const body = JSON.stringify(payload);
  if (useContentLength) {
    const byteLen = Buffer.byteLength(body, "utf8");
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${body}`);
  } else {
    process.stdout.write(`${body}\n`);
  }
}

function startStdioServer() {
  let buffer = Buffer.alloc(0);

  function drainBuffer() {
    while (buffer.length > 0) {
      // Skip leading blank CR/LF lines
      let start = 0;
      while (start < buffer.length && (buffer[start] === 0x0d || buffer[start] === 0x0a)) {
        start += 1;
      }
      if (start > 0) {
        buffer = buffer.subarray(start);
      }
      if (buffer.length === 0) break;

      const head = buffer.subarray(0, Math.min(32, buffer.length)).toString("utf8");
      if (/^Content-Length:/i.test(head)) {
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) break;
        const headerText = buffer.subarray(0, headerEnd).toString("utf8");
        const match = headerText.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const contentLen = Number.parseInt(match[1], 10);
        const bodyStart = headerEnd + 4;
        if (buffer.length < bodyStart + contentLen) break;
        const bodyText = buffer.subarray(bodyStart, bodyStart + contentLen).toString("utf8");
        buffer = buffer.subarray(bodyStart + contentLen);
        try {
          const msg = JSON.parse(bodyText);
          writeResponse(handleRpcMessage(msg), true);
        } catch (err) {
          writeResponse(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: `Parse error: ${err.message}` },
            },
            true
          );
        }
      } else {
        const nl = buffer.indexOf(0x0a);
        if (nl === -1) break;
        const line = buffer.subarray(0, nl).toString("utf8").trim();
        buffer = buffer.subarray(nl + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          writeResponse(handleRpcMessage(msg), false);
        } catch (err) {
          writeResponse(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: `Parse error: ${err.message}` },
            },
            false
          );
        }
      }
    }
  }

  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8")]);
    drainBuffer();
  });

  process.stdin.on("end", () => {
    // Handle trailing NDJSON line without newline
    const remaining = buffer.toString("utf8").trim();
    if (remaining && !/^Content-Length:/i.test(remaining)) {
      try {
        const msg = JSON.parse(remaining);
        writeResponse(handleRpcMessage(msg), false);
      } catch (err) {
        writeResponse(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: `Parse error: ${err.message}` },
          },
          false
        );
      }
    }
  });
}

function runSelfTest() {
  const samplePath = path.join(__dirname, "..", "sample-payloads", "gsc-drift-sample.json");
  const sampleReq = JSON.parse(fs.readFileSync(samplePath, "utf8"));
  const resp = handleRpcMessage(sampleReq);
  const sampleResult = resp && resp.result && resp.result.structuredContent;
  const ok = Boolean(
    sampleResult &&
      sampleResult.pages_checked === 3 &&
      sampleResult.flagged_count === 2 &&
      sampleResult.drops[0].url === "https://example.com/pricing"
  );
  process.stdout.write(
    `${JSON.stringify({ ok, server: SERVER_NAME, version: SERVER_VERSION, sampleResult }, null, 2)}\n`
  );
  process.exit(ok ? 0 : 1);
}

if (require.main === module) {
  if (process.argv.includes("--self-test")) {
    runSelfTest();
  } else {
    startStdioServer();
  }
}

module.exports = {
  SERVER_NAME,
  SERVER_VERSION,
  PROTOCOL_VERSION,
  TOOLS,
  handleDetectIndexDrops,
  handleAuditCanonicalTags,
  handleGenerateClientKpiDigest,
  handleRpcMessage,
};
