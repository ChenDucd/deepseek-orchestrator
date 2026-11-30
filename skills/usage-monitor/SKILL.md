---
name: usage-monitor
description: >-
  Inspect exact token usage across Antigravity, local DeepSeek Harness, and
  OpenAI Codex/ChatGPT, broken down by specific model (fresh input, cache read,
  output, total tokens, and cache hit rate). Use when the user asks how many
  tokens Antigravity, DeepSeek, or Codex/ChatGPT consumed, asks for
  model-by-model usage stats, or invokes `/usage-monitor`.
---

# Multi-Platform Usage Monitor (Antigravity + DeepSeek + Codex/ChatGPT)

Report exact, telemetry-backed token consumption across **Antigravity**, **DeepSeek Harness**, and **OpenAI Codex / ChatGPT**, broken down by specific model.

## Data Sources

1. **Antigravity**: Reads `PLANNER_RESPONSE` entries from `~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl`.
2. **DeepSeek (Orchestrated)**: Reads `~/.gemini/antigravity/plugin_data/deepseek-orchestrator/deepseek-usage.jsonl` written automatically by `run_deepseek.ps1`.
3. **DeepSeek Harness (All local sessions)**: Decompresses `~/.dsh/sessions/**/session.v4.jsonl.zstd` via Node.js built-in zstd (`request/context` + `assistant/message`).
4. **OpenAI Codex / ChatGPT**: Reads `~/.codex/sessions/**/*.jsonl` (`turn_context.model` + deduplicated `token_count.info.last_token_usage`).

All platforms use the same unified accounting: `totalTokens = freshInput + cacheRead + cacheWrite + output`.

## Real-Time MCP App (Recommended, ~130ms, Zero LLM Cost)

This plugin ships a built-in **Real-Time MCP App** (`open_usage_monitor`) backed by an incremental `(mtimeMs, size)` cache:

- **Antigravity**:
  - Left Sidebar (`global`): click **Token 用量监控**
  - Side Pane (`aux_pane`): click `+` → **Token 用量**
  - From Chat: call the `open_usage_monitor` MCP tool directly
- **OpenAI Codex CLI / Desktop**: Register `.mcp.json` or install via `.codex-plugin/plugin.json` and call `open_usage_monitor`.
- **ChatGPT Web / Desktop (MCP Apps)**: Run `scripts/start_chatgpt_mcp.ps1` (Streamable HTTP at `/mcp`, plus standalone browser dashboard at `/`) and connect via HTTPS tunnel in ChatGPT Settings → Apps / Connectors.

## CLI Report

Execute [usage_report.mjs](./scripts/usage_report.mjs) with Node.js (22.15+ / 24+):

```powershell
# Current conversation / today / 7d / 30d / all
node "<plugin-root>\skills\usage-monitor\scripts\usage_report.mjs" --scope current
node "<plugin-root>\skills\usage-monitor\scripts\usage_report.mjs" --scope today
node "<plugin-root>\skills\usage-monitor\scripts\usage_report.mjs" --scope 7d
node "<plugin-root>\skills\usage-monitor\scripts\usage_report.mjs" --scope 30d
node "<plugin-root>\skills\usage-monitor\scripts\usage_report.mjs" --scope all

# Machine-readable JSON or full multi-scope bundle
node "<plugin-root>\skills\usage-monitor\scripts\usage_report.mjs" --scope today --format json
node "<plugin-root>\skills\usage-monitor\scripts\usage_report.mjs" --format bundle
```
