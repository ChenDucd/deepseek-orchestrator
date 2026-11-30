import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "dist");
fs.mkdirSync(distDir, { recursive: true });

const result = await esbuild.build({
  entryPoints: [path.join(__dirname, "src", "app.js")],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2022"],
  write: false,
});

const bundledJs = result.outputFiles[0].text.replace(/<\/script>/gi, "<\\/script>");

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Token 用量监控</title>
  <style>
    :root {
      --u-bg: var(--color-background-primary, #111318);
      --u-card: var(--color-background-secondary, #191c24);
      --u-card-2: var(--color-background-tertiary, #222632);
      --u-fg: var(--color-text-primary, #e6e9ef);
      --u-muted: var(--color-text-secondary, #939bb0);
      --u-border: var(--color-border-primary, rgba(148, 163, 184, 0.22));
      --u-hover: rgba(148, 163, 184, 0.10);
      --u-accent: var(--color-ring-primary, #4f8cff);
      --u-agy: #4f8cff;
      --u-dsh: #10b981;
      --u-cdx: #ec4899;
      --u-out: #f59e0b;
      --u-cache: #8b5cf6;
      --u-green: var(--color-text-success, #22c55e);
      --u-danger: var(--color-text-danger, #ef4444);
      --u-font: var(--font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    }

    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--u-bg);
      color: var(--u-fg);
      font-family: var(--u-font);
      font-size: 13px;
      line-height: 1.4;
      -webkit-font-smoothing: antialiased;
    }

    .app {
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 11px;
      max-width: 1180px;
      margin: 0 auto;
    }

    .topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 9px;
      border-bottom: 1px solid var(--u-border);
    }

    .title-group {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .title {
      font-size: 15px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }

    .live-status {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: var(--u-muted);
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--u-card);
      border: 1px solid var(--u-border);
    }

    .live-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      display: inline-block;
    }

    .sep { opacity: 0.45; }

    .actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .pill-group {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px;
      border-radius: 7px;
      background: var(--u-card);
      border: 1px solid var(--u-border);
    }

    .right-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }

    button {
      border: none;
      background: transparent;
      color: var(--u-muted);
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      padding: 4px 8px;
      border-radius: 5px;
      cursor: pointer;
      transition: background 0.12s, color 0.12s;
    }

    button:hover:not(:disabled) {
      color: var(--u-fg);
      background: var(--u-hover);
    }

    button:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }

    button.active {
      background: var(--u-accent);
      color: #ffffff;
    }

    .action-btn {
      border: 1px solid var(--u-border);
      background: var(--u-card);
      color: var(--u-fg);
      padding: 3px 9px;
    }

    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 8px;
    }

    @media (max-width: 820px) {
      .kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    }

    @media (max-width: 540px) {
      .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }

    .kpi-card {
      background: var(--u-card);
      border: 1px solid var(--u-border);
      border-radius: 8px;
      padding: 8px 10px;
      min-width: 0;
    }

    .kpi-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      font-size: 12px;
      color: var(--u-muted);
    }

    .kpi-label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      white-space: nowrap;
    }

    .kpi-val {
      font-size: 18px;
      font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      margin-top: 2px;
      line-height: 1.25;
    }

    .kpi-sub {
      font-size: 12px;
      color: var(--u-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      margin-top: 2px;
    }

    .main-grid {
      display: grid;
      grid-template-columns: minmax(0, 7fr) minmax(250px, 4fr);
      gap: 12px;
    }

    @media (max-width: 720px) {
      .main-grid { grid-template-columns: minmax(0, 1fr); }
    }

    .panel {
      background: var(--u-card);
      border: 1px solid var(--u-border);
      border-radius: 8px;
      padding: 11px 12px;
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    .panel-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 8px;
      margin-bottom: 8px;
      border-bottom: 1px solid var(--u-border);
    }

    .view-tabs {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .view-btn {
      padding: 2px 0 4px;
      border-radius: 0;
      border-bottom: 2px solid transparent;
    }

    .view-btn.active {
      background: transparent;
      color: var(--u-fg);
      border-bottom-color: var(--u-accent);
    }

    .pager {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: var(--u-muted);
    }

    .pager button {
      border: 1px solid var(--u-border);
      padding: 1px 6px;
    }

    .model-list, .runs-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .model-row {
      padding: 5px 6px;
      border-radius: 6px;
      transition: background 0.12s;
    }

    .model-row:hover {
      background: var(--u-hover);
    }

    .model-row-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 4px;
    }

    .model-row-title {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .plat-pill {
      font-size: 11px;
      font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      padding: 1px 5px;
      border-radius: 4px;
      flex-shrink: 0;
    }

    .pill-agy { background: rgba(79, 140, 255, 0.18); color: var(--u-agy); }
    .pill-dsh { background: rgba(16, 185, 129, 0.18); color: var(--u-dsh); }
    .pill-cdx { background: rgba(236, 72, 153, 0.18); color: var(--u-cdx); }

    .model-name {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-weight: 500;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .provider-name {
      font-size: 12px;
      color: var(--u-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .model-row-nums {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }

    .num-strong { font-weight: 600; }
    .num-muted, .mono-muted {
      color: var(--u-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      font-size: 12px;
    }

    .bar-track {
      width: 100%;
      height: 6px;
      border-radius: 999px;
      background: var(--u-card-2);
      overflow: hidden;
    }

    .bar-fill {
      height: 100%;
      display: flex;
      border-radius: 999px;
      overflow: hidden;
    }

    .daily-wrap {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .daily-svg {
      width: 100%;
      height: 220px;
      display: block;
    }

    .daily-legend {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: var(--u-muted);
    }

    .legend-items {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .swatch {
      width: 9px;
      height: 9px;
      border-radius: 2px;
      display: inline-block;
      margin-right: 5px;
      vertical-align: middle;
    }

    .dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      display: inline-block;
      margin-right: 4px;
    }

    .donut-box {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 4px 0;
    }

    .donut-legend {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .donut-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .legend-label {
      color: var(--u-muted);
      font-size: 12px;
    }

    .donut-sub {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      font-size: 12px;
      padding-left: 14px;
      margin-top: 1px;
    }

    .comp-section {
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--u-border);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .comp-bar {
      width: 100%;
      height: 10px;
      border-radius: 999px;
      background: var(--u-card-2);
      overflow: hidden;
      display: flex;
    }

    .comp-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
    }

    .comp-lbl {
      font-size: 12px;
      color: var(--u-muted);
    }

    .comp-val {
      font-size: 13px;
      font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      margin-top: 2px;
    }

    .run-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 8px;
      border-radius: 6px;
      background: var(--u-card-2);
    }

    .run-left, .run-right {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }

    .run-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      flex-shrink: 0;
    }

    .empty-msg {
      padding: 36px 12px;
      text-align: center;
      color: var(--u-muted);
      font-size: 12px;
    }

    .detail-bar {
      padding: 7px 10px;
      border-radius: 6px;
      background: var(--u-card);
      border: 1px solid var(--u-border);
      color: var(--u-muted);
      font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  </style>
</head>
<body>
  <div class="app">
    <div class="topbar">
      <div class="title-group">
        <span class="title">Antigravity × DeepSeek × Codex 实时 Token 监控</span>
        <span id="live-status" class="live-status">连接中…</span>
      </div>
      <div class="actions">
        <button id="btn-toggle-poll" class="action-btn">暂停</button>
        <button id="btn-refresh" class="action-btn">刷新</button>
        <button id="btn-rebuild" class="action-btn" title="清除增量缓存并全量重新扫描">重建缓存</button>
      </div>
    </div>

    <div class="controls">
      <div class="pill-group">
        <button data-scope="current" class="scope-btn">最新会话</button>
        <button data-scope="today" class="scope-btn">今日</button>
        <button data-scope="7d" class="scope-btn">近 7 天</button>
        <button data-scope="30d" class="scope-btn">近 30 天</button>
        <button data-scope="all" class="scope-btn">全部</button>
      </div>
      <div class="right-controls">
        <div class="pill-group">
          <button data-dsh="all" class="dsh-btn">全部 DSH</button>
          <button data-dsh="orchestrated" class="dsh-btn">仅编排</button>
        </div>
        <div class="pill-group">
          <button data-metric="total" class="metric-btn">总 Token</button>
          <button data-metric="uncached" class="metric-btn">非缓存+输出</button>
        </div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-head"><span>合计消耗</span></div>
        <div id="kpi-total" class="kpi-val">—</div>
        <div id="kpi-total-sub" class="kpi-sub">—</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-head">
          <span class="kpi-label"><i class="dot" style="background:var(--u-agy)"></i>Antigravity</span>
          <span id="kpi-agy-pct" class="mono-muted">0%</span>
        </div>
        <div id="kpi-agy" class="kpi-val">—</div>
        <div id="kpi-agy-sub" class="kpi-sub">—</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-head">
          <span class="kpi-label"><i class="dot" style="background:var(--u-dsh)"></i>DeepSeek</span>
          <span id="kpi-dsh-pct" class="mono-muted">0%</span>
        </div>
        <div id="kpi-dsh" class="kpi-val">—</div>
        <div id="kpi-dsh-sub" class="kpi-sub">—</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-head">
          <span class="kpi-label"><i class="dot" style="background:var(--u-cdx)"></i>Codex/GPT</span>
          <span id="kpi-cdx-pct" class="mono-muted">0%</span>
        </div>
        <div id="kpi-cdx" class="kpi-val">—</div>
        <div id="kpi-cdx-sub" class="kpi-sub">—</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-head"><span>综合缓存率</span></div>
        <div id="kpi-cache" class="kpi-val">—</div>
        <div id="kpi-cache-sub" class="kpi-sub">—</div>
      </div>
    </div>

    <div class="main-grid">
      <div class="panel">
        <div class="panel-head">
          <div class="view-tabs">
            <button data-view="models" class="view-btn">按具体模型排行</button>
            <button data-view="daily" class="view-btn">每日趋势</button>
            <button data-view="runs" class="view-btn">最近编排调用</button>
          </div>
          <div id="pager" class="pager" style="display:none">
            <button id="prev-page">&lsaquo;</button>
            <span id="page-info">1/1</span>
            <button id="next-page">&rsaquo;</button>
          </div>
        </div>
        <div id="main-left-body"></div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <span>平台占比与 Token 构成</span>
          <span id="scope-badge" class="mono-muted"></span>
        </div>
        <div class="donut-box">
          <svg id="donut-svg" width="112" height="112" viewBox="0 0 112 112" style="flex-shrink:0"></svg>
          <div id="donut-legend" class="donut-legend"></div>
        </div>
        <div class="comp-section">
          <div class="kpi-head">
            <span>Token 构成</span>
            <span class="mono-muted">新输入 / 缓存 / 输出</span>
          </div>
          <div id="comp-bar" class="comp-bar"></div>
          <div id="comp-legend" class="comp-grid"></div>
        </div>
      </div>
    </div>

    <div id="detail-bar" class="detail-bar">
      悬停模型条或日期柱查看精确明细 · 统计口径：总 Token = 非缓存输入 + 缓存命中 + 输出
    </div>
  </div>

  <script>${bundledJs}</script>
</body>
</html>
`;

const outPath = path.join(distDir, "app.html");
fs.writeFileSync(outPath, html, "utf8");
console.log(`Built ${outPath} (${Buffer.byteLength(html, "utf8")} bytes)`);
