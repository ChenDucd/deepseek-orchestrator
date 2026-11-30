import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const state = {
  data: null,
  scope: "today",      // current | today | 7d | 30d | all
  dshMode: "all",      // all | orchestrated
  metric: "total",     // total | uncached
  view: "models",      // models | daily | runs
  page: 0,
  pageSize: 8,
  autoRefresh: true,
  pollMs: 3000,
  inFlight: false,
  transport: "mcp",    // mcp | http-standalone
};

let pollTimer = null;

function fmtShort(n) {
  n = Number(n || 0);
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(n);
}

function fmtExact(n) {
  return Number(n || 0).toLocaleString("en-US");
}

function fmtPct(r) {
  return (Number(r || 0) * 100).toFixed(1) + "%";
}

function fmtTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("zh-CN", { hour12: false });
}

function emptyGroup() {
  return {
    models: [],
    totals: {
      calls: 0,
      sessions: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cacheHitRate: 0,
    },
  };
}

function pickMetric(obj) {
  if (!obj) return 0;
  if (state.metric === "uncached") {
    return Number(obj.inputTokens || 0) + Number(obj.outputTokens || 0);
  }
  return Number(obj.totalTokens || 0);
}

function setDetail(msg) {
  const el = document.getElementById("detail-bar");
  if (!el) return;
  el.textContent =
    msg ||
    "悬停模型条或日期柱查看精确明细 · 统计口径：总 Token = 非缓存输入 + 缓存命中 + 输出";
}

function getActiveData() {
  if (!state.data || !state.data.scopes) return null;
  const scopeObj = state.data.scopes[state.scope] || state.data.scopes.today;
  const dshEffectiveMode = state.scope === "current" ? "orchestrated" : state.dshMode;
  const agy = scopeObj.antigravity || emptyGroup();
  const dsh =
    dshEffectiveMode === "orchestrated"
      ? scopeObj.deepseekOrchestrated || emptyGroup()
      : scopeObj.deepseekAllLocal || emptyGroup();
  const cdx = scopeObj.codex || emptyGroup();
  return { scopeObj, dshEffectiveMode, agy, dsh, cdx };
}

function updateLiveMeta() {
  const badge = document.getElementById("live-status");
  if (!badge) return;
  if (!state.data) {
    badge.textContent = "加载中…";
    return;
  }
  const dotColor = state.autoRefresh ? "var(--u-green)" : "var(--u-muted)";
  const modeText = state.autoRefresh ? "实时 3s" : "已暂停";
  badge.innerHTML = `<span class="live-dot" style="background:${dotColor}"></span><span>${modeText}</span><span class="sep">·</span><span>${state.data.scanMs}ms</span><span class="sep">·</span><span>${fmtTime(state.data.generatedAt)}</span>`;
}

function renderButtons() {
  document.querySelectorAll(".scope-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.scope === state.scope);
  });

  const dshEffective = state.scope === "current" ? "orchestrated" : state.dshMode;
  document.querySelectorAll(".dsh-btn").forEach((b) => {
    const disabled = state.scope === "current" && b.dataset.dsh === "all";
    b.disabled = disabled;
    b.classList.toggle("active", !disabled && b.dataset.dsh === dshEffective);
  });

  document.querySelectorAll(".metric-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.metric === state.metric);
  });

  document.querySelectorAll(".view-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === state.view);
  });

  const toggleBtn = document.getElementById("btn-toggle-poll");
  if (toggleBtn) {
    toggleBtn.textContent = state.autoRefresh ? "暂停" : "恢复";
  }
}

function renderKPIs(agy, dsh, cdx, scopeObj) {
  const agyVal = pickMetric(agy.totals);
  const dshVal = pickMetric(dsh.totals);
  const cdxVal = pickMetric(cdx.totals);
  const sumVal = agyVal + dshVal + cdxVal;
  const totalCalls = agy.totals.calls + dsh.totals.calls + cdx.totals.calls;
  const totalSessions = agy.totals.sessions + dsh.totals.sessions + cdx.totals.sessions;

  const agyPct = sumVal > 0 ? agyVal / sumVal : 0;
  const dshPct = sumVal > 0 ? dshVal / sumVal : 0;
  const cdxPct = sumVal > 0 ? cdxVal / sumVal : 0;

  const sumIn = agy.totals.inputTokens + dsh.totals.inputTokens + cdx.totals.inputTokens;
  const sumCache = agy.totals.cacheReadTokens + dsh.totals.cacheReadTokens + cdx.totals.cacheReadTokens;
  const sumWrite =
    (agy.totals.cacheWriteTokens || 0) +
    (dsh.totals.cacheWriteTokens || 0) +
    (cdx.totals.cacheWriteTokens || 0);
  const sumOut = agy.totals.outputTokens + dsh.totals.outputTokens + cdx.totals.outputTokens;
  const promptAll = sumIn + sumCache + sumWrite;
  const combinedCache = promptAll > 0 ? sumCache / promptAll : 0;

  document.getElementById("kpi-total").textContent = fmtShort(sumVal);
  document.getElementById("kpi-total-sub").textContent = `${fmtExact(totalCalls)} 步 · ${totalSessions} 会话`;

  document.getElementById("kpi-agy").textContent = fmtShort(agyVal);
  document.getElementById("kpi-agy-pct").textContent = fmtPct(agyPct);
  document.getElementById("kpi-agy-sub").textContent = `${fmtExact(agy.totals.calls)} 步 · 缓存 ${fmtPct(agy.totals.cacheHitRate)}`;

  document.getElementById("kpi-dsh").textContent = fmtShort(dshVal);
  document.getElementById("kpi-dsh-pct").textContent = fmtPct(dshPct);
  document.getElementById("kpi-dsh-sub").textContent = `${fmtExact(dsh.totals.calls)} 步 · 缓存 ${fmtPct(dsh.totals.cacheHitRate)}`;

  document.getElementById("kpi-cdx").textContent = fmtShort(cdxVal);
  document.getElementById("kpi-cdx-pct").textContent = fmtPct(cdxPct);
  document.getElementById("kpi-cdx-sub").textContent = `${fmtExact(cdx.totals.calls)} 步 · 缓存 ${fmtPct(cdx.totals.cacheHitRate)}`;

  document.getElementById("kpi-cache").textContent = fmtPct(combinedCache);
  document.getElementById("kpi-cache-sub").textContent = `新入 ${fmtShort(sumIn)} · 输出 ${fmtShort(sumOut)}`;

  const scopeBadge = document.getElementById("scope-badge");
  if (scopeBadge) scopeBadge.textContent = scopeObj.scopeLabel;
}

function renderModels(agy, dsh, cdx) {
  const combined = [];
  for (const m of agy.models) {
    combined.push({ ...m, platform: "AGY", pillClass: "pill-agy", colorVar: "var(--u-agy)", val: pickMetric(m) });
  }
  for (const m of dsh.models) {
    combined.push({ ...m, platform: "DSH", pillClass: "pill-dsh", colorVar: "var(--u-dsh)", val: pickMetric(m) });
  }
  for (const m of cdx.models) {
    combined.push({ ...m, platform: "CDX", pillClass: "pill-cdx", colorVar: "var(--u-cdx)", val: pickMetric(m) });
  }
  combined.sort((a, b) => b.val - a.val);

  const totalPages = Math.max(1, Math.ceil(combined.length / state.pageSize));
  if (state.page >= totalPages) state.page = totalPages - 1;
  if (state.page < 0) state.page = 0;

  const pager = document.getElementById("pager");
  pager.style.display = combined.length > state.pageSize ? "flex" : "none";
  document.getElementById("page-info").textContent = `${state.page + 1}/${totalPages}`;
  document.getElementById("prev-page").disabled = state.page === 0;
  document.getElementById("next-page").disabled = state.page >= totalPages - 1;

  const container = document.getElementById("main-left-body");
  container.innerHTML = "";

  if (combined.length === 0) {
    container.innerHTML = `<div class="empty-msg">当前统计范围内暂无模型调用记录</div>`;
    return;
  }

  const maxVal = combined[0].val || 1;
  const slice = combined.slice(state.page * state.pageSize, (state.page + 1) * state.pageSize);
  const list = document.createElement("div");
  list.className = "model-list";

  for (const item of slice) {
    const row = document.createElement("div");
    row.className = "model-row";

    const pctWidth = Math.max(1.5, (item.val / maxVal) * 100);
    const denom = item.val || 1;
    const freshW = (item.inputTokens / denom) * 100;
    const cacheW = state.metric === "uncached" ? 0 : (item.cacheReadTokens / denom) * 100;
    const outW = (item.outputTokens / denom) * 100;
    const providerLabel =
      item.platform === "AGY"
        ? "Antigravity"
        : item.platform === "CDX"
          ? "Codex/ChatGPT"
          : item.provider;

    row.innerHTML = `
      <div class="model-row-head">
        <div class="model-row-title">
          <span class="plat-pill ${item.pillClass}">${item.platform}</span>
          <span class="model-name" title="${item.model}">${item.model}</span>
          <span class="provider-name">${providerLabel}</span>
        </div>
        <div class="model-row-nums">
          <span class="num-strong">${fmtShort(item.val)}</span>
          <span class="num-muted">${fmtPct(item.cacheHitRate)}</span>
        </div>
      </div>
      <div class="bar-track">
        <div class="bar-fill" style="width:${pctWidth.toFixed(2)}%">
          <div style="width:${freshW.toFixed(2)}%; background:${item.colorVar}"></div>
          <div style="width:${cacheW.toFixed(2)}%; background:${item.colorVar}; opacity:0.42"></div>
          <div style="width:${outW.toFixed(2)}%; background:var(--u-out)"></div>
        </div>
      </div>
    `;

    row.addEventListener("mouseenter", () => {
      setDetail(
        `[${item.platform} · ${providerLabel}] ${item.model} | 总计 ${fmtExact(item.totalTokens)} | 非缓存输入 ${fmtExact(item.inputTokens)} | 缓存 ${fmtExact(item.cacheReadTokens)} (${fmtPct(item.cacheHitRate)}) | 输出 ${fmtExact(item.outputTokens)} | ${fmtExact(item.calls)} 步 / ${item.sessions} 会话`
      );
    });
    row.addEventListener("mouseleave", () => setDetail(null));
    list.appendChild(row);
  }

  container.appendChild(list);
}

function renderDaily(scopeObj, dshEffectiveMode) {
  document.getElementById("pager").style.display = "none";
  const container = document.getElementById("main-left-body");
  container.innerHTML = "";

  const rows = scopeObj.daily || [];
  if (rows.length === 0) {
    container.innerHTML = `<div class="empty-msg">当前统计范围内暂无按日趋势记录</div>`;
    return;
  }

  const series = rows.map((r) => {
    const agyV = state.metric === "uncached" ? r.agyFresh + r.agyOutput : r.agyTotal;
    const dshV =
      dshEffectiveMode === "orchestrated"
        ? state.metric === "uncached"
          ? r.dshOrchFresh + r.dshOrchOutput
          : r.dshOrchTotal
        : state.metric === "uncached"
          ? r.dshAllFresh + r.dshAllOutput
          : r.dshAllTotal;
    const cdxV =
      state.metric === "uncached"
        ? (r.codexFresh || 0) + (r.codexOutput || 0)
        : r.codexTotal || 0;
    return { date: r.date, agy: agyV, dsh: dshV, cdx: cdxV, total: agyV + dshV + cdxV };
  });

  const maxTotal = Math.max(1, ...series.map((d) => d.total));
  const W = 500;
  const H = 220;
  const padL = 46;
  const padR = 10;
  const padT = 12;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const step = plotW / series.length;
  const barW = Math.max(3, Math.min(28, step * 0.68));

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "daily-svg");

  for (let t = 0; t <= 2; t++) {
    const frac = t / 2;
    const y = padT + plotH * (1 - frac);
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", padL);
    line.setAttribute("x2", W - padR);
    line.setAttribute("y1", y);
    line.setAttribute("y2", y);
    line.setAttribute("stroke", "var(--u-border)");
    if (t > 0) line.setAttribute("stroke-dasharray", "3,3");
    svg.appendChild(line);

    const lbl = document.createElementNS(svgNS, "text");
    lbl.setAttribute("x", padL - 6);
    lbl.setAttribute("y", y + 4);
    lbl.setAttribute("text-anchor", "end");
    lbl.setAttribute("fill", "var(--u-muted)");
    lbl.setAttribute("font-size", "11");
    lbl.setAttribute("font-family", "monospace");
    lbl.textContent = fmtShort(maxTotal * frac);
    svg.appendChild(lbl);
  }

  const labelEvery = Math.max(1, Math.ceil(series.length / 7));
  series.forEach((d, i) => {
    const cx = padL + step * (i + 0.5);
    const x = cx - barW / 2;
    const hAgy = (d.agy / maxTotal) * plotH;
    const hDsh = (d.dsh / maxTotal) * plotH;
    const hCdx = (d.cdx / maxTotal) * plotH;

    const g = document.createElementNS(svgNS, "g");
    g.style.cursor = "pointer";

    const hit = document.createElementNS(svgNS, "rect");
    hit.setAttribute("x", padL + step * i);
    hit.setAttribute("y", padT);
    hit.setAttribute("width", step);
    hit.setAttribute("height", plotH);
    hit.setAttribute("fill", "transparent");
    g.appendChild(hit);

    let yCursor = padT + plotH;
    const drawSeg = (h, color) => {
      if (h <= 0) return;
      const drawH = Math.max(1.5, h);
      yCursor -= drawH;
      const rect = document.createElementNS(svgNS, "rect");
      rect.setAttribute("x", x);
      rect.setAttribute("y", yCursor);
      rect.setAttribute("width", barW);
      rect.setAttribute("height", drawH);
      rect.setAttribute("rx", "1.5");
      rect.setAttribute("fill", color);
      g.appendChild(rect);
    };
    drawSeg(hAgy, "var(--u-agy)");
    drawSeg(hDsh, "var(--u-dsh)");
    drawSeg(hCdx, "var(--u-cdx)");

    g.addEventListener("mouseenter", () => {
      hit.setAttribute("fill", "var(--u-hover)");
      setDetail(
        `${d.date} | 合计 ${fmtExact(d.total)} | Antigravity ${fmtExact(d.agy)} | DeepSeek ${fmtExact(d.dsh)} | Codex/GPT ${fmtExact(d.cdx)}`
      );
    });
    g.addEventListener("mouseleave", () => {
      hit.setAttribute("fill", "transparent");
      setDetail(null);
    });
    svg.appendChild(g);

    if (i % labelEvery === 0 || i === series.length - 1) {
      const xl = document.createElementNS(svgNS, "text");
      xl.setAttribute("x", cx);
      xl.setAttribute("y", H - 6);
      xl.setAttribute("text-anchor", "middle");
      xl.setAttribute("fill", "var(--u-muted)");
      xl.setAttribute("font-size", "11");
      xl.setAttribute("font-family", "monospace");
      xl.textContent = d.date.slice(5);
      svg.appendChild(xl);
    }
  });

  const wrap = document.createElement("div");
  wrap.className = "daily-wrap";
  wrap.appendChild(svg);

  const legend = document.createElement("div");
  legend.className = "daily-legend";
  legend.innerHTML = `
    <div class="legend-items">
      <span><i class="swatch" style="background:var(--u-agy)"></i>Antigravity</span>
      <span><i class="swatch" style="background:var(--u-dsh)"></i>DeepSeek</span>
      <span><i class="swatch" style="background:var(--u-cdx)"></i>Codex/GPT</span>
    </div>
    <span class="mono-muted">${series.length} 天有记录</span>
  `;
  wrap.appendChild(legend);
  container.appendChild(wrap);
}

function renderRecentRuns() {
  document.getElementById("pager").style.display = "none";
  const container = document.getElementById("main-left-body");
  container.innerHTML = "";
  const runs = (state.data && state.data.recentRuns) || [];
  if (runs.length === 0) {
    container.innerHTML = `<div class="empty-msg">暂无通过 Orchestrator 委派给 DeepSeek 的记录</div>`;
    return;
  }

  const list = document.createElement("div");
  list.className = "runs-list";
  for (const r of runs) {
    const el = document.createElement("div");
    el.className = "run-row";
    const dur = r.durationMs ? `${(r.durationMs / 1000).toFixed(1)}s` : "—";
    el.innerHTML = `
      <div class="run-left">
        <span class="run-dot" style="background:${r.ok ? "var(--u-green)" : "var(--u-danger)"}"></span>
        <span class="mono-muted">${fmtTime(r.timestamp)}</span>
        <span class="model-name">${r.model}</span>
        <span class="provider-name">${r.provider}</span>
      </div>
      <div class="run-right">
        <span class="num-strong">${fmtShort(r.totalTokens)}</span>
        <span class="mono-muted">${r.steps}步 · ${dur}</span>
      </div>
    `;
    el.addEventListener("mouseenter", () => {
      setDetail(
        `编排记录 ${r.timestamp} | ${r.provider}/${r.model} | 总计 ${fmtExact(r.totalTokens)} (新入 ${fmtExact(r.inputTokens)}, 缓存 ${fmtExact(r.cacheReadTokens)}, 输出 ${fmtExact(r.outputTokens)}) | ${r.steps} 步 · ${dur}`
      );
    });
    el.addEventListener("mouseleave", () => setDetail(null));
    list.appendChild(el);
  }
  container.appendChild(list);
}

function renderRightPanel(agy, dsh, cdx) {
  const agyVal = pickMetric(agy.totals);
  const dshVal = pickMetric(dsh.totals);
  const cdxVal = pickMetric(cdx.totals);
  const total = agyVal + dshVal + cdxVal;

  const agyShare = total > 0 ? agyVal / total : 0;
  const dshShare = total > 0 ? dshVal / total : 0;
  const cdxShare = total > 0 ? cdxVal / total : 0;

  const r = 42;
  const C = 2 * Math.PI * r;
  const agyLen = C * agyShare;
  const dshLen = C * dshShare;
  const cdxLen = C * cdxShare;

  const svg = document.getElementById("donut-svg");
  svg.innerHTML = `
    <circle cx="56" cy="56" r="${r}" fill="none" stroke="var(--u-border)" stroke-width="12" />
    ${
      total > 0
        ? `
      <circle cx="56" cy="56" r="${r}" fill="none" stroke="var(--u-agy)" stroke-width="12"
        stroke-dasharray="${agyLen.toFixed(2)} ${(C - agyLen).toFixed(2)}"
        transform="rotate(-90 56 56)" />
      <circle cx="56" cy="56" r="${r}" fill="none" stroke="var(--u-dsh)" stroke-width="12"
        stroke-dasharray="${dshLen.toFixed(2)} ${(C - dshLen).toFixed(2)}"
        stroke-dashoffset="${(-agyLen).toFixed(2)}"
        transform="rotate(-90 56 56)" />
      <circle cx="56" cy="56" r="${r}" fill="none" stroke="var(--u-cdx)" stroke-width="12"
        stroke-dasharray="${cdxLen.toFixed(2)} ${(C - cdxLen).toFixed(2)}"
        stroke-dashoffset="${(-(agyLen + dshLen)).toFixed(2)}"
        transform="rotate(-90 56 56)" />
    `
        : ""
    }
    <text x="56" y="53" text-anchor="middle" fill="var(--u-fg)" font-size="14" font-weight="600" font-family="monospace">${fmtShort(total)}</text>
    <text x="56" y="68" text-anchor="middle" fill="var(--u-muted)" font-size="11">${state.metric === "uncached" ? "非缓存+输出" : "总 Token"}</text>
  `;

  document.getElementById("donut-legend").innerHTML = `
    <div class="donut-item">
      <div class="donut-row">
        <span class="legend-label"><i class="swatch" style="background:var(--u-agy)"></i>Antigravity</span>
        <span class="num-strong">${fmtPct(agyShare)}</span>
      </div>
      <div class="donut-sub">${fmtShort(agyVal)} · ${agy.models.length} 模型</div>
    </div>
    <div class="donut-item">
      <div class="donut-row">
        <span class="legend-label"><i class="swatch" style="background:var(--u-dsh)"></i>DeepSeek</span>
        <span class="num-strong">${fmtPct(dshShare)}</span>
      </div>
      <div class="donut-sub">${fmtShort(dshVal)} · ${dsh.models.length} 模型</div>
    </div>
    <div class="donut-item">
      <div class="donut-row">
        <span class="legend-label"><i class="swatch" style="background:var(--u-cdx)"></i>Codex/GPT</span>
        <span class="num-strong">${fmtPct(cdxShare)}</span>
      </div>
      <div class="donut-sub">${fmtShort(cdxVal)} · ${cdx.models.length} 模型</div>
    </div>
  `;

  const sumIn = agy.totals.inputTokens + dsh.totals.inputTokens + cdx.totals.inputTokens;
  const sumCache =
    state.metric === "uncached"
      ? 0
      : agy.totals.cacheReadTokens + dsh.totals.cacheReadTokens + cdx.totals.cacheReadTokens;
  const sumOut = agy.totals.outputTokens + dsh.totals.outputTokens + cdx.totals.outputTokens;
  const compSum = sumIn + sumCache + sumOut || 1;

  document.getElementById("comp-bar").innerHTML = `
    <div style="width:${((sumIn / compSum) * 100).toFixed(2)}%; background:var(--u-agy)" title="非缓存输入 ${fmtExact(sumIn)}"></div>
    <div style="width:${((sumCache / compSum) * 100).toFixed(2)}%; background:var(--u-cache)" title="缓存命中 ${fmtExact(sumCache)}"></div>
    <div style="width:${((sumOut / compSum) * 100).toFixed(2)}%; background:var(--u-out)" title="输出 ${fmtExact(sumOut)}"></div>
  `;

  document.getElementById("comp-legend").innerHTML = `
    <div class="comp-cell">
      <div class="comp-lbl"><i class="dot" style="background:var(--u-agy)"></i>新输入</div>
      <div class="comp-val">${fmtShort(sumIn)}</div>
    </div>
    <div class="comp-cell">
      <div class="comp-lbl"><i class="dot" style="background:var(--u-cache)"></i>缓存</div>
      <div class="comp-val">${fmtShort(sumCache)}</div>
    </div>
    <div class="comp-cell">
      <div class="comp-lbl"><i class="dot" style="background:var(--u-out)"></i>输出</div>
      <div class="comp-val">${fmtShort(sumOut)}</div>
    </div>
  `;
}

function render() {
  renderButtons();
  updateLiveMeta();
  const active = getActiveData();
  if (!active) return;
  const { scopeObj, dshEffectiveMode, agy, dsh, cdx } = active;
  renderKPIs(agy, dsh, cdx, scopeObj);
  renderRightPanel(agy, dsh, cdx);
  if (state.view === "models") {
    renderModels(agy, dsh, cdx);
  } else if (state.view === "daily") {
    renderDaily(scopeObj, dshEffectiveMode);
  } else {
    renderRecentRuns();
  }
}

const app = new App({ name: "Token 用量监控", version: "2.0.0" }, {});

async function fetchSnapshot(toolName = "get_usage_snapshot") {
  if (state.inFlight) return;
  state.inFlight = true;
  try {
    if (state.transport === "http-standalone") {
      const endpoint = toolName === "rescan_usage_cache" ? "/api/rescan" : "/api/snapshot";
      const resp = await fetch(endpoint, { method: toolName === "rescan_usage_cache" ? "POST" : "GET" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      if (json && json.scopes) {
        state.data = json;
        render();
      }
      return;
    }

    const res = await app.callServerTool({
      name: toolName,
      arguments: state.data?.conversationId
        ? { conversationId: state.data.conversationId }
        : {},
    });
    if (res && res.structuredContent && res.structuredContent.scopes) {
      state.data = res.structuredContent;
      render();
    }
  } catch (err) {
    setDetail(`刷新失败：${err?.message || err}`);
  } finally {
    state.inFlight = false;
  }
}

function restartPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (state.autoRefresh) {
    pollTimer = setInterval(() => {
      if (!document.hidden) fetchSnapshot("get_usage_snapshot");
    }, state.pollMs);
  }
}

function applyThemeContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

app.ontoolresult = (result) => {
  const sc = result && result.structuredContent;
  if (sc && sc.scopes) {
    if (!state.data && sc.initialScope && sc.scopes[sc.initialScope]) {
      state.scope = sc.initialScope;
    }
    state.data = sc;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  applyThemeContext(ctx);
};

function bindEvents() {
  document.querySelectorAll(".scope-btn").forEach((b) => {
    b.addEventListener("click", () => {
      state.scope = b.dataset.scope;
      state.page = 0;
      render();
    });
  });

  document.querySelectorAll(".dsh-btn").forEach((b) => {
    b.addEventListener("click", () => {
      if (b.disabled) return;
      state.dshMode = b.dataset.dsh;
      state.page = 0;
      render();
    });
  });

  document.querySelectorAll(".metric-btn").forEach((b) => {
    b.addEventListener("click", () => {
      state.metric = b.dataset.metric;
      render();
    });
  });

  document.querySelectorAll(".view-btn").forEach((b) => {
    b.addEventListener("click", () => {
      state.view = b.dataset.view;
      render();
    });
  });

  document.getElementById("prev-page").addEventListener("click", () => {
    if (state.page > 0) {
      state.page--;
      render();
    }
  });
  document.getElementById("next-page").addEventListener("click", () => {
    state.page++;
    render();
  });

  document.getElementById("btn-toggle-poll").addEventListener("click", () => {
    state.autoRefresh = !state.autoRefresh;
    restartPolling();
    render();
  });

  document.getElementById("btn-refresh").addEventListener("click", () => {
    fetchSnapshot("get_usage_snapshot");
  });

  document.getElementById("btn-rebuild").addEventListener("click", () => {
    setDetail("正在重建全量增量缓存…");
    fetchSnapshot("rescan_usage_cache");
  });
}

async function boot() {
  bindEvents();
  render();

  // If opened directly in a standalone browser tab (not inside an MCP App iframe), use /api/snapshot
  if (window.self === window.top && (location.protocol === "http:" || location.protocol === "https:")) {
    state.transport = "http-standalone";
    await fetchSnapshot("get_usage_snapshot");
    restartPolling();
    return;
  }

  await app.connect();
  applyThemeContext(app.getHostContext());

  setTimeout(() => {
    if (!state.data) fetchSnapshot("get_usage_snapshot");
  }, 150);

  restartPolling();
}

boot().catch((err) => {
  setDetail(`MCP App 初始化失败：${err?.message || err}`);
});
