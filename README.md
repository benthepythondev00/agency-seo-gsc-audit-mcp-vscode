# Agency SEO & Search Console Drift Audit MCP for VS Code & GitHub Copilot

**Agency SEO & Search Console Drift Audit MCP** is a zero-config Visual Studio Code extension that registers a local JSON-RPC 2.0 Model Context Protocol (MCP) server for GitHub Copilot Agent Mode, GitHub Copilot CLI, and VS Code. It detects Google Search Console click drops, audits canonical tags and accidental `noindex` directives, and generates client SEO KPI digests offline with zero external dependencies.

Full starter pack (Python MCP server, relational Notion workspace blueprint, and synthetic test fixtures): [Agency SEO & Search Console Drift Audit MCP Pack on FeedRail](https://getfeedrail.com/store/packs/agency-seo-gsc-audit-mcp-pack).

---

## What tools does this MCP extension provide?

Once installed in VS Code, the extension automatically registers its local stdio MCP server via `vscode.lm.registerMcpServerDefinitionProvider`. GitHub Copilot Agent Mode discovers all three deterministic SEO audit tools without manual `mcp.json` configuration.

| Tool Name | Purpose | Required Input | Deterministic Output |
| :--- | :--- | :--- | :--- |
| `detect_index_drops` | Compares previous vs current Search Console clicks and impressions per URL and flags pages dropping at or above `drop_threshold_pct`. | `pages[]` (`url`, `previous_clicks`, `current_clicks`) | Checked count, flagged count, total lost clicks, sorted drop rows with `drop_pct` and `impression_drop_pct` |
| `audit_canonical_tags` | Audits crawled URLs for non-200 HTTP status codes, canonical URL mismatches, and accidental `noindex` directives. | `pages[]` (`url`, optional `canonical_url`, `status_code`, `noindex`) | Audited count, issue count, per-URL issue list (`http_<code>`, `canonical_mismatch`, `noindex_set`) |
| `generate_client_kpi_digest` | Computes total clicks, total impressions, weighted CTR, impression-weighted average position, and top gainers/losers for client reporting. | `pages[]` (`current_clicks`, `current_impressions`) | Page count, total clicks, total impressions, weighted CTR %, average position, top 5 gainers and losers |

---

## How do I install and run it in VS Code?

### Option 1: Install the VSIX in VS Code (Recommended)

1. Download the latest `.vsix` package from [GitHub Releases](https://github.com/benthepythondev00/agency-seo-gsc-audit-mcp-vscode/releases) (or install from Visual Studio Marketplace once published as `getfeedrail.agency-seo-gsc-audit-mcp`).
2. Install via CLI or the Extensions view (`...` -> **Install from VSIX...**):

```bash
code --install-extension agency-seo-gsc-audit-mcp-0.1.0.vsix
```

3. Open **GitHub Copilot Chat** in **Agent Mode** and ask Copilot to check Search Console click drops, audit crawled canonical tags, or summarize client SEO KPIs.
4. To verify immediately without writing a prompt, run **Agency SEO GSC MCP: Run Sample Drift Audit** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).

### Option 2: Manual `.vscode/mcp.json` or GitHub Copilot CLI

To run the bundled stdio server directly in GitHub Copilot CLI, Cursor, Windsurf, or another MCP host, point to `server/mcp-server.js`:

```json
{
  "servers": {
    "agency-seo-gsc-audit": {
      "type": "stdio",
      "command": "node",
      "args": ["./server/mcp-server.js"]
    }
  }
}
```

### Verify locally in one command

```bash
node server/mcp-server.js --self-test
```

Verified sample output on `sample-payloads/gsc-drift-sample.json`:

```json
{
  "ok": true,
  "server": "agency-seo-gsc-audit-mcp",
  "version": "0.1.0",
  "sampleResult": {
    "pages_checked": 3,
    "drop_threshold_pct": 20,
    "flagged_count": 2,
    "total_lost_clicks": 900,
    "drops": [
      {
        "url": "https://example.com/pricing",
        "previous_clicks": 1420,
        "current_clicks": 890,
        "lost_clicks": 530,
        "drop_pct": 37.32,
        "previous_impressions": 28400,
        "current_impressions": 19100,
        "impression_drop_pct": 32.75
      },
      {
        "url": "https://example.com/integrations",
        "previous_clicks": 780,
        "current_clicks": 410,
        "lost_clicks": 370,
        "drop_pct": 47.44,
        "previous_impressions": 16800,
        "current_impressions": 9400,
        "impression_drop_pct": 44.05
      }
    ]
  }
}
```

---

## Configuration

| Setting | Default | Description |
| :--- | :--- | :--- |
| `agencySeoGscAuditMcp.defaultDropThresholdPct` | `20` | Minimum click decline percentage (`20` = `20%` drop) before `detect_index_drops` flags a URL. |

---

## Frequently Asked Questions

### Does this extension send client Search Console data to external servers?
No. The bundled MCP server runs 100% locally over stdio inside VS Code using Node.js with zero external network calls or third-party npm dependencies.

### What VS Code version is required for automatic MCP discovery?
VS Code `1.99.0` or newer is required for `contributes.mcpServerDefinitionProviders` and `vscode.lm.registerMcpServerDefinitionProvider`. Older editors can still run `server/mcp-server.js` via standard stdio MCP configuration.

### What is included in the full Agency SEO & Search Console Drift Audit MCP Pack?
This free VS Code extension provides the local Node.js MCP server for Copilot and VS Code. The full [Agency SEO & Search Console Drift Audit MCP Pack](https://getfeedrail.com/store/packs/agency-seo-gsc-audit-mcp-pack) ($39 one-time) adds the standalone Python JSON-RPC 2.0 MCP server, typed schemas, relational Notion agency workspace blueprint, and synthetic test fixtures.

---

## License

MIT — see [LICENSE](./LICENSE).
