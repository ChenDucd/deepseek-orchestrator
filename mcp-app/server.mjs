#!/usr/bin/env node
/**
 * DeepSeek Orchestrator Multi-Host MCP App Server (Antigravity + OpenAI Codex + ChatGPT)
 *
 * Transports:
 *   1. STDIO (default): used by Antigravity and OpenAI Codex CLI / Desktop
 *        node server.mjs [--data-dir=<dir>]
 *   2. Streamable HTTP (--http): used by ChatGPT Web/Desktop MCP Apps & remote Codex
 *        node server.mjs --http [--host 127.0.0.1] [--port 3847] [--token <secret>]
 *                        [--enable-coder] [--workspace <allowedRootDir>]
 *
 * Exposes:
 *   - Resource `ui://usage-monitor/app.html` (text/html;profile=mcp-app)
 *   - Tool `open_usage_monitor` (Antigravity aux_pane/global + SEP-1865 + OpenAI outputTemplate)
 *   - Tool `get_usage_snapshot` (app-only incremental refresh, ~100ms, zero LLM cost)
 *   - Tool `rescan_usage_cache` (app-only full cache rebuild)
 *   - Tool `run_deepseek_task` (opt-in via --enable-coder for ChatGPT/remote coding delegation)
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { UsageEngine } from "./usage-engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "..");
const APP_URI = "ui://usage-monitor/app.html";
const APP_HTML_PATH = process.env.USAGE_APP_HTML || path.join(__dirname, "dist", "app.html");
const RUN_DEEPSEEK_PS1 = path.join(
  PLUGIN_ROOT,
  "skills",
  "deepseek-coder",
  "scripts",
  "run_deepseek.ps1"
);

function parseCliArgs(argv) {
  const cfg = {
    httpMode: false,
    host: "127.0.0.1",
    port: Number(process.env.USAGE_MCP_PORT || 3847),
    token: process.env.USAGE_MCP_TOKEN || null,
    dataDir: null,
    enableCoder: process.env.DSH_ENABLE_CODER_TOOL === "1",
    allowedWorkspaces: process.env.DSH_ALLOWED_WORKSPACES
      ? process.env.DSH_ALLOWED_WORKSPACES.split(path.delimiter).filter(Boolean)
      : [],
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--http") {
      cfg.httpMode = true;
    } else if (a === "--enable-coder") {
      cfg.enableCoder = true;
    } else if (a.startsWith("--data-dir=")) {
      cfg.dataDir = a.slice("--data-dir=".length);
    } else if (a === "--data-dir") {
      cfg.dataDir = argv[++i];
    } else if (a.startsWith("--host=")) {
      cfg.host = a.slice("--host=".length);
    } else if (a === "--host") {
      cfg.host = argv[++i];
    } else if (a.startsWith("--port=")) {
      cfg.port = Number(a.slice("--port=".length));
    } else if (a === "--port") {
      cfg.port = Number(argv[++i]);
    } else if (a.startsWith("--token=")) {
      cfg.token = a.slice("--token=".length);
    } else if (a === "--token") {
      cfg.token = argv[++i];
    } else if (a.startsWith("--workspace=")) {
      cfg.allowedWorkspaces.push(a.slice("--workspace=".length));
    } else if (a === "--workspace") {
      cfg.allowedWorkspaces.push(argv[++i]);
    }
  }

  cfg.allowedWorkspaces = cfg.allowedWorkspaces.map((w) => path.resolve(w));
  return cfg;
}

const config = parseCliArgs(process.argv.slice(2));
const engine = new UsageEngine(config.dataDir ? { dataDir: config.dataDir } : {});

function fmtShort(n) {
  n = Number(n || 0);
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(n);
}

function buildTextSummary(snapshot, scopeKey = "today") {
  const s = snapshot.scopes[scopeKey] || snapshot.scopes.today;
  const agy = s.antigravity.totals;
  const dsh = s.deepseekAllLocal ? s.deepseekAllLocal.totals : s.deepseekOrchestrated.totals;
  const cdx = s.codex ? s.codex.totals : null;
  const lines = [
    `Token Usage Monitor (${s.scopeLabel}, scan ${snapshot.scanMs}ms):`,
    `- Antigravity: ${fmtShort(agy.totalTokens)} total (${agy.calls} calls, ${(agy.cacheHitRate * 100).toFixed(1)}% cache)`,
    `- DeepSeek Harness: ${fmtShort(dsh.totalTokens)} total (${dsh.calls} calls, ${(dsh.cacheHitRate * 100).toFixed(1)}% cache)`,
    `- Orchestrated DeepSeek: ${fmtShort(s.deepseekOrchestrated.totals.totalTokens)} total (${s.deepseekOrchestrated.totals.calls} calls)`,
  ];
  if (cdx) {
    lines.push(
      `- OpenAI Codex/ChatGPT: ${fmtShort(cdx.totalTokens)} total (${cdx.calls} calls, ${(cdx.cacheHitRate * 100).toFixed(1)}% cache)`
    );
  }
  return lines.join("\n");
}

function isWorkspaceAllowed(targetDir) {
  if (config.allowedWorkspaces.length === 0) return false;
  const resolved = path.resolve(targetDir);
  return config.allowedWorkspaces.some((root) => {
    const rel = path.relative(root, resolved);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  });
}

function runDeepSeekViaPowerShell({ workDir, task, sessionId, timeoutSeconds = 300 }) {
  return new Promise((resolve, reject) => {
    const psArgs = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      RUN_DEEPSEEK_PS1,
      "-WorkDir",
      workDir,
      "-Task",
      task,
      "-TimeoutSeconds",
      String(timeoutSeconds),
    ];
    if (sessionId) {
      psArgs.push("-SessionId", sessionId);
    }

    const child = spawn("powershell.exe", psArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      try {
        const parsed = JSON.parse(stdout.trim());
        resolve(parsed);
      } catch {
        resolve({
          ok: code === 0,
          exitCode: code,
          rawStdout: stdout.slice(0, 4000),
          stderr: stderr.slice(0, 2000),
        });
      }
    });
  });
}

function createMcpServer() {
  const server = new Server(
    {
      name: "deepseek-orchestrator-usage-monitor",
      version: "2.0.0",
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    }
  );

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: APP_URI,
        name: "Token 用量监控面板",
        description: "Antigravity / DeepSeek Harness / OpenAI Codex 实时按模型 Token 用量看板",
        mimeType: "text/html;profile=mcp-app",
        _meta: {
          ui: { prefersBorder: false },
          "openai/widgetPrefersBorder": false,
        },
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== APP_URI) {
      throw new Error(`Unknown resource URI: ${request.params.uri}`);
    }
    const html = fs.readFileSync(APP_HTML_PATH, "utf8");
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: "text/html;profile=mcp-app",
          text: html,
          _meta: {
            ui: { prefersBorder: false },
            "openai/widgetPrefersBorder": false,
          },
        },
      ],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = [
      {
        name: "open_usage_monitor",
        title: "Token 用量监控",
        description:
          "Open the real-time multi-platform token usage dashboard for Antigravity, DeepSeek Harness, and OpenAI Codex/ChatGPT (model-by-model breakdown, cache hit rate, daily trend).",
        inputSchema: {
          type: "object",
          properties: {
            scope: {
              type: "string",
              enum: ["current", "today", "7d", "30d", "all"],
              description: "Initial time scope to display (defaults to today).",
            },
            conversationId: {
              type: "string",
              description: "Optional Antigravity conversation ID for the current scope.",
            },
          },
        },
        annotations: {
          readOnlyHint: true,
          openWorldHint: false,
          destructiveHint: false,
        },
        _meta: {
          ui: {
            resourceUri: APP_URI,
          },
          "com.google.antigravity/ui": {
            entrypoints: [
              { type: "aux_pane", title: "Token 用量" },
              { type: "global", title: "Token 用量监控" },
            ],
          },
          "openai/outputTemplate": APP_URI,
          "openai/widgetAccessible": true,
          "openai/toolInvocation/invoking": "正在统计 Antigravity / DeepSeek / Codex 用量…",
          "openai/toolInvocation/invoked": "已加载实时 Token 用量看板",
        },
      },
      {
        name: "get_usage_snapshot",
        title: "Refresh Usage Snapshot",
        description: "App-only incremental refresh of Antigravity, DeepSeek, and Codex token usage.",
        inputSchema: {
          type: "object",
          properties: {
            conversationId: { type: "string" },
          },
        },
        annotations: {
          readOnlyHint: true,
          openWorldHint: false,
          destructiveHint: false,
        },
        _meta: {
          ui: {
            visibility: ["app"],
          },
          "openai/widgetAccessible": true,
        },
      },
      {
        name: "rescan_usage_cache",
        title: "Rebuild Usage Cache",
        description: "App-only full cache rebuild and rescan of all local usage logs.",
        inputSchema: {
          type: "object",
          properties: {
            conversationId: { type: "string" },
          },
        },
        annotations: {
          readOnlyHint: false,
          openWorldHint: false,
          destructiveHint: false,
        },
        _meta: {
          ui: {
            visibility: ["app"],
          },
          "openai/widgetAccessible": true,
        },
      },
    ];

    if (config.enableCoder) {
      tools.push({
        name: "run_deepseek_task",
        title: "Delegate Coding Task to DeepSeek Harness",
        description:
          "Dispatch a coding, refactoring, or bug-fix task to local DeepSeek Harness (dsh headless) inside an allowed workspace directory and return sessionId, summary, and summed token usage.",
        inputSchema: {
          type: "object",
          required: ["workDir", "task"],
          properties: {
            workDir: {
              type: "string",
              description: "Absolute path to the target project directory (must be inside allowed workspaces).",
            },
            task: {
              type: "string",
              description: "Concrete, self-contained coding brief with target files and acceptance criteria.",
            },
            sessionId: {
              type: "string",
              description: "Optional DeepSeek sessionId to resume for review rework rounds.",
            },
            timeoutSeconds: {
              type: "number",
              description: "Optional timeout in seconds (default 300, max 600).",
            },
          },
        },
        annotations: {
          readOnlyHint: false,
          openWorldHint: false,
          destructiveHint: false,
        },
      });
    }

    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    const convId = args.conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || null;

    if (name === "open_usage_monitor") {
      const initialScope = args.scope || "today";
      const snapshot = engine.getSnapshot(convId);
      return {
        content: [{ type: "text", text: buildTextSummary(snapshot, initialScope) }],
        structuredContent: {
          initialScope,
          ...snapshot,
        },
      };
    }

    if (name === "get_usage_snapshot") {
      const snapshot = engine.getSnapshot(convId);
      return {
        content: [{ type: "text", text: `ok (${snapshot.scanMs}ms)` }],
        structuredContent: snapshot,
      };
    }

    if (name === "rescan_usage_cache") {
      engine.clearCache();
      const snapshot = engine.getSnapshot(convId);
      return {
        content: [{ type: "text", text: `rebuilt (${snapshot.scanMs}ms)` }],
        structuredContent: snapshot,
      };
    }

    if (name === "run_deepseek_task") {
      if (!config.enableCoder) {
        throw new Error("run_deepseek_task is disabled. Start server with --enable-coder and --workspace <dir>.");
      }
      const workDir = String(args.workDir || "");
      const task = String(args.task || "");
      if (!workDir || !task) {
        throw new Error("Both workDir and task are required.");
      }
      if (!isWorkspaceAllowed(workDir)) {
        throw new Error(
          `workDir is outside allowed workspaces (${config.allowedWorkspaces.join(", ") || "none configured"}).`
        );
      }
      const timeoutSeconds = Math.min(600, Math.max(30, Number(args.timeoutSeconds || 300)));
      const result = await runDeepSeekViaPowerShell({
        workDir: path.resolve(workDir),
        task,
        sessionId: args.sessionId ? String(args.sessionId) : null,
        timeoutSeconds,
      });
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  });

  return server;
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Accept, mcp-session-id, mcp-protocol-version"
  );
  res.setHeader("Access-Control-Expose-Headers", "mcp-session-id");
}

function checkBearerAuth(req) {
  if (!config.token) return true;
  const auth = req.headers.authorization || "";
  return auth === `Bearer ${config.token}`;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return undefined;
  return JSON.parse(raw);
}

async function startHttpServer() {
  // Pre-warm cache on startup
  setTimeout(() => {
    try {
      engine.getSnapshot(null);
    } catch {
      // ignore
    }
  }, 100);

  const httpServer = http.createServer(async (req, res) => {
    setCorsHeaders(res);
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url.pathname === "/healthz" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          service: "deepseek-orchestrator-usage-monitor",
          version: "2.0.0",
          transport: "streamable-http",
          coderEnabled: config.enableCoder,
        })
      );
      return;
    }

    if (url.pathname === "/" && req.method === "GET") {
      try {
        const html = fs.readFileSync(APP_HTML_PATH, "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Failed to load dashboard HTML: ${err.message}`);
      }
      return;
    }

    if (url.pathname === "/api/snapshot" && req.method === "GET") {
      if (!checkBearerAuth(req)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      const snapshot = engine.getSnapshot(null);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(snapshot));
      return;
    }

    if (url.pathname === "/api/rescan" && req.method === "POST") {
      if (!checkBearerAuth(req)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      engine.clearCache();
      const snapshot = engine.getSnapshot(null);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(snapshot));
      return;
    }

    if (url.pathname === "/mcp") {
      if (!checkBearerAuth(req)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      try {
        const body = req.method === "POST" ? await readJsonBody(req) : undefined;
        const server = createMcpServer();
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
        });
        res.on("close", () => {
          transport.close().catch(() => {});
          server.close().catch(() => {});
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              error: { code: -32603, message: err?.message || "Internal server error" },
              id: null,
            })
          );
        }
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not Found" }));
  });

  httpServer.listen(config.port, config.host, () => {
    process.stderr.write(
      `[deepseek-orchestrator] Streamable HTTP MCP listening on http://${config.host}:${config.port}/mcp (Dashboard: http://${config.host}:${config.port}/, coder=${config.enableCoder})\n`
    );
  });
}

async function startStdioServer() {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  setTimeout(() => {
    try {
      engine.getSnapshot(null);
    } catch {
      // ignore warmup errors
    }
  }, 150);
}

async function main() {
  if (config.httpMode) {
    await startHttpServer();
  } else {
    await startStdioServer();
  }
}

main().catch((err) => {
  process.stderr.write(`[usage-monitor-mcp] fatal: ${err?.stack || err}\n`);
  process.exit(1);
});
