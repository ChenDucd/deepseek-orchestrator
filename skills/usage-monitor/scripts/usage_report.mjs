#!/usr/bin/env node
/**
 * DeepSeek Orchestrator Usage Monitor CLI
 * Reuses the fast incremental UsageEngine (Antigravity + DeepSeek Harness + OpenAI Codex/ChatGPT).
 *
 * Usage:
 *   node usage_report.mjs [--scope current|today|7d|30d|all] [--format markdown|json|bundle] [--conversation <id>]
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { UsageEngine } from "../../../mcp-app/usage-engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = {
    scope: "today",
    conversation: process.env.ANTIGRAVITY_CONVERSATION_ID || null,
    format: "markdown",
    rebuild: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`);
      return argv[++i];
    };
    switch (a) {
      case "--scope":
        opts.scope = next();
        break;
      case "--conversation":
      case "--conversation-id":
        opts.conversation = next();
        break;
      case "--format":
        opts.format = next();
        break;
      case "--rebuild":
        opts.rebuild = true;
        break;
      case "-h":
      case "--help":
        console.log(`Usage: node usage_report.mjs [options]
Options:
  --scope <current|today|7d|30d|all>   Time or conversation scope (default: today)
  --conversation <id>                  Antigravity conversation ID
  --format <markdown|json|bundle>      Output format (default: markdown)
  --rebuild                            Rebuild incremental cache from scratch`);
        process.exit(0);
      default:
        throw new Error(`Unknown option: ${a}`);
    }
  }
  return opts;
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString("en-US");
}

function fmtPct(ratio) {
  return `${(Number(ratio || 0) * 100).toFixed(1)}%`;
}

function renderModelTable(models, includeProvider = false) {
  if (!models || models.length === 0) {
    return "_（当前统计范围内暂无记录）_\n";
  }
  const lines = [];
  if (includeProvider) {
    lines.push("| Provider | 具体模型 | 调用步数 | 会话数 | 非缓存输入 | 缓存命中 | 输出 | 总 Token | 缓存率 |");
    lines.push("| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const m of models) {
      lines.push(
        `| \`${m.provider || "unknown"}\` | \`${m.model}\` | ${fmtNum(m.calls)} | ${fmtNum(m.sessions)} | ${fmtNum(m.inputTokens)} | ${fmtNum(m.cacheReadTokens)} | ${fmtNum(m.outputTokens)} | **${fmtNum(m.totalTokens)}** | ${fmtPct(m.cacheHitRate)} |`
      );
    }
  } else {
    lines.push("| 具体模型 | 调用步数 | 会话数 | 非缓存输入 | 缓存命中 | 输出 | 总 Token | 缓存率 |");
    lines.push("| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const m of models) {
      lines.push(
        `| \`${m.model}\` | ${fmtNum(m.calls)} | ${fmtNum(m.sessions)} | ${fmtNum(m.inputTokens)} | ${fmtNum(m.cacheReadTokens)} | ${fmtNum(m.outputTokens)} | **${fmtNum(m.totalTokens)}** | ${fmtPct(m.cacheHitRate)} |`
      );
    }
  }
  return lines.join("\n") + "\n";
}

function renderMarkdown(snapshot, scopeKey) {
  const s = snapshot.scopes[scopeKey] || snapshot.scopes.today;
  const agy = s.antigravity.totals;
  const dshOrch = s.deepseekOrchestrated.totals;
  const dshAll = s.deepseekAllLocal ? s.deepseekAllLocal.totals : null;
  const cdx = s.codex ? s.codex.totals : null;

  const primaryDsh = s.scope === "current" ? dshOrch : (dshAll || dshOrch);
  const grandTotal = agy.totalTokens + primaryDsh.totalTokens + (cdx ? cdx.totalTokens : 0);

  const lines = [];
  lines.push(`## 多平台 Token 用量报告（${s.scopeLabel} · 耗时 ${snapshot.scanMs}ms）`);
  lines.push("");
  lines.push("### 1. 平台总览对比");
  lines.push("");
  lines.push("| 平台 | 调用步数 | 会话数 | 非缓存输入 | 缓存命中 | 输出 | 总 Token | 缓存率 | 占比 |");
  lines.push("| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  lines.push(
    `| **Antigravity** | ${fmtNum(agy.calls)} | ${fmtNum(agy.sessions)} | ${fmtNum(agy.inputTokens)} | ${fmtNum(agy.cacheReadTokens)} | ${fmtNum(agy.outputTokens)} | **${fmtNum(agy.totalTokens)}** | ${fmtPct(agy.cacheHitRate)} | ${grandTotal > 0 ? fmtPct(agy.totalTokens / grandTotal) : "0.0%"} |`
  );
  lines.push(
    `| **DeepSeek（编排委派）** | ${fmtNum(dshOrch.calls)} | ${fmtNum(dshOrch.sessions)} | ${fmtNum(dshOrch.inputTokens)} | ${fmtNum(dshOrch.cacheReadTokens)} | ${fmtNum(dshOrch.outputTokens)} | **${fmtNum(dshOrch.totalTokens)}** | ${fmtPct(dshOrch.cacheHitRate)} | ${s.scope === "current" ? (grandTotal > 0 ? fmtPct(dshOrch.totalTokens / grandTotal) : "0.0%") : "—"} |`
  );
  if (dshAll) {
    lines.push(
      `| **DeepSeek Harness（本机全部）** | ${fmtNum(dshAll.calls)} | ${fmtNum(dshAll.sessions)} | ${fmtNum(dshAll.inputTokens)} | ${fmtNum(dshAll.cacheReadTokens)} | ${fmtNum(dshAll.outputTokens)} | **${fmtNum(dshAll.totalTokens)}** | ${fmtPct(dshAll.cacheHitRate)} | ${grandTotal > 0 ? fmtPct(dshAll.totalTokens / grandTotal) : "0.0%"} |`
    );
  }
  if (cdx) {
    lines.push(
      `| **OpenAI Codex / ChatGPT** | ${fmtNum(cdx.calls)} | ${fmtNum(cdx.sessions)} | ${fmtNum(cdx.inputTokens)} | ${fmtNum(cdx.cacheReadTokens)} | ${fmtNum(cdx.outputTokens)} | **${fmtNum(cdx.totalTokens)}** | ${fmtPct(cdx.cacheHitRate)} | ${grandTotal > 0 ? fmtPct(cdx.totalTokens / grandTotal) : "0.0%"} |`
    );
  }

  lines.push("");
  lines.push("### 2. Antigravity 按具体模型明细");
  lines.push("");
  lines.push(renderModelTable(s.antigravity.models, false).trimEnd());

  lines.push("");
  lines.push("### 3. DeepSeek（由编排委派）按具体模型明细");
  lines.push("");
  lines.push(renderModelTable(s.deepseekOrchestrated.models, true).trimEnd());

  if (s.deepseekAllLocal) {
    lines.push("");
    lines.push("### 4. DeepSeek Harness（本机全部会话）按具体模型明细");
    lines.push("");
    lines.push(renderModelTable(s.deepseekAllLocal.models, true).trimEnd());
  }

  if (s.codex) {
    lines.push("");
    lines.push("### 5. OpenAI Codex / ChatGPT 按具体模型明细");
    lines.push("");
    lines.push(renderModelTable(s.codex.models, true).trimEnd());
  }

  lines.push("");
  lines.push("> 统计口径：`总 Token = 非缓存输入 + 缓存命中 + 缓存写入 + 输出`；缓存率 = `缓存命中 / (非缓存输入 + 缓存命中 + 缓存写入)`。");
  return lines.join("\n");
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const engine = new UsageEngine();
  if (opts.rebuild) engine.clearCache();
  const snapshot = engine.getSnapshot(opts.conversation);

  if (opts.format === "bundle") {
    console.log(JSON.stringify(snapshot));
  } else if (opts.format === "json") {
    const s = snapshot.scopes[opts.scope] || snapshot.scopes.today;
    console.log(JSON.stringify({ generatedAt: snapshot.generatedAt, scanMs: snapshot.scanMs, ...s }, null, 2));
  } else {
    console.log(renderMarkdown(snapshot, opts.scope));
  }
}

try {
  main();
} catch (err) {
  console.error(`usage_report error: ${err.message}`);
  process.exit(1);
}
