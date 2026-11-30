/**
 * Incremental Multi-Platform Token Usage Engine
 * Tracks exact token usage across 3 platforms with per-file (mtimeMs, size) caching:
 *   1. Antigravity:       ~/.gemini/antigravity/brain/<convId>/.system_generated/logs/transcript.jsonl
 *   2. DeepSeek Harness:  ~/.dsh/sessions/** /session.v4.jsonl.zstd + orchestrated ledger deepseek-usage.jsonl
 *   3. OpenAI Codex/GPT:  ~/.codex/sessions/** /*.jsonl (turn_context + token_count)
 *
 * Unified accounting across all 3 platforms:
 *   totalTokens = freshInputTokens + cacheReadTokens + cacheWriteTokens + outputTokens
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const CACHE_VERSION = 2;

function toLocalYmd(tsMs) {
  if (tsMs == null || Number.isNaN(tsMs)) return "unknown";
  const d = new Date(tsMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function readZstdConcatenatedJsonl(filePath) {
  const buf = fs.readFileSync(filePath);
  const offsets = [];
  for (let idx = 0; (idx = buf.indexOf(ZSTD_MAGIC, idx)) !== -1; idx += 4) {
    offsets.push(idx);
  }
  const records = [];
  for (let i = 0; i < offsets.length; i++) {
    const start = offsets[i];
    const end = i + 1 < offsets.length ? offsets[i + 1] : buf.length;
    try {
      const chunk = zlib.zstdDecompressSync(buf.subarray(start, end)).toString("utf8");
      for (const line of chunk.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          records.push(JSON.parse(line));
        } catch {
          // ignore malformed line
        }
      }
    } catch {
      // ignore truncated/in-flight frame
    }
  }
  return records;
}

function summarizeRows(rawEvents) {
  const map = new Map();
  for (const ev of rawEvents) {
    const key = `${ev.day}\t${ev.provider}\t${ev.model}`;
    let row = map.get(key);
    if (!row) {
      row = {
        day: ev.day,
        provider: ev.provider,
        model: ev.model,
        calls: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      };
      map.set(key, row);
    }
    row.calls += ev.calls;
    row.inputTokens += ev.inputTokens;
    row.cacheReadTokens += ev.cacheReadTokens;
    row.cacheWriteTokens += ev.cacheWriteTokens;
    row.outputTokens += ev.outputTokens;
    row.totalTokens += ev.totalTokens;
  }
  return Array.from(map.values());
}

function parseAntigravityFile(trPath) {
  const content = fs.readFileSync(trPath, "utf8");
  const stepMap = new Map();
  for (const line of content.split(/\r?\n/)) {
    if (!line || !line.includes('"PLANNER_RESPONSE"')) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.type !== "PLANNER_RESPONSE") continue;
    if (rec.input_tokens == null && rec.output_tokens == null && rec.cache_read_tokens == null) {
      continue;
    }
    const key = rec.step_index != null ? String(rec.step_index) : `${rec.created_at}:${stepMap.size}`;
    stepMap.set(key, rec);
  }

  const events = [];
  for (const rec of stepMap.values()) {
    const tsMs = rec.created_at ? Date.parse(rec.created_at) : null;
    const inputTokens = Number(rec.input_tokens || 0);
    const cacheReadTokens = Number(rec.cache_read_tokens || 0);
    const cacheWriteTokens = Number(rec.cache_write_tokens || 0);
    const outputTokens = Number(rec.output_tokens || 0);
    events.push({
      day: toLocalYmd(tsMs),
      provider: "antigravity",
      model: rec.model || "unknown",
      calls: 1,
      inputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
      totalTokens: inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens,
    });
  }
  return summarizeRows(events);
}

function parseDshSessionFile(filePath) {
  if (!zlib.zstdDecompressSync) return { sessionId: path.basename(path.dirname(filePath)), rows: [] };
  const records = readZstdConcatenatedJsonl(filePath);
  let sessionId = path.basename(path.dirname(filePath));
  let currentProvider = "unknown";
  let currentModel = "unknown";
  const events = [];

  for (const r of records) {
    if (r.type === "session" && r.id) {
      sessionId = r.id;
    } else if (r.type === "request/context" && r.data) {
      if (r.data.provider) currentProvider = String(r.data.provider);
      if (r.data.model) currentModel = String(r.data.model);
    } else if (r.type === "assistant/message" && r.data && r.data.usage) {
      const tsMs = typeof r.time === "number" ? r.time : r.time ? Date.parse(r.time) : null;
      const u = r.data.usage;
      const inputTokens = Number(u.inputTokens || 0);
      const cacheReadTokens = Number(u.cacheReadTokens || 0);
      const cacheWriteTokens = Number(u.cacheWriteTokens || 0);
      const outputTokens = Number(u.outputTokens || 0);
      const totalTokens =
        u.totalTokens != null
          ? Number(u.totalTokens)
          : inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens;

      events.push({
        day: toLocalYmd(tsMs),
        provider: r.data.provider || currentProvider || "unknown",
        model: r.data.model || currentModel || "unknown",
        calls: 1,
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        totalTokens,
      });
    }
  }
  return { sessionId, rows: summarizeRows(events) };
}

function parseCodexSessionFile(filePath) {
  const content = fs.readFileSync(filePath, "utf8");
  let sessionId = path.basename(filePath, ".jsonl");
  let currentModel = "codex-unknown";
  let prevTotal = -1;
  const events = [];

  for (const line of content.split(/\r?\n/)) {
    if (!line) continue;
    if (
      !line.includes('"session_meta"') &&
      !line.includes('"turn_context"') &&
      !line.includes('"token_count"')
    ) {
      continue;
    }
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.type === "session_meta" && rec.payload?.session_id) {
      sessionId = String(rec.payload.session_id);
    } else if (rec.type === "turn_context" && rec.payload?.model) {
      currentModel = String(rec.payload.model);
    } else if (rec.type === "event_msg" && rec.payload?.type === "token_count") {
      const info = rec.payload.info;
      if (!info || !info.last_token_usage) continue;
      const cumTotal = Number(info.total_token_usage?.total_tokens ?? -1);
      if (cumTotal >= 0 && cumTotal <= prevTotal) {
        // Deduplicate repeated token_count snapshots
        continue;
      }
      if (cumTotal >= 0) prevTotal = cumTotal;

      const u = info.last_token_usage;
      const rawInput = Number(u.input_tokens || 0);
      const cacheRead = Number(u.cached_input_tokens || 0);
      const cacheWrite = Number(u.cache_write_input_tokens || 0);
      const freshInput = Math.max(0, rawInput - cacheRead - cacheWrite);
      const output = Number(u.output_tokens || 0);
      const total =
        u.total_tokens != null
          ? Number(u.total_tokens)
          : freshInput + cacheRead + cacheWrite + output;

      const tsMs = rec.timestamp ? Date.parse(rec.timestamp) : null;
      events.push({
        day: toLocalYmd(tsMs),
        provider: "openai-codex",
        model: currentModel,
        calls: 1,
        inputTokens: freshInput,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        outputTokens: output,
        totalTokens: total,
      });
    }
  }

  return { sessionId, rows: summarizeRows(events) };
}

function walkMatchingFiles(rootDir, matchFn) {
  const results = [];
  if (!fs.existsSync(rootDir)) return results;
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (matchFn(entry.name)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function finalizeBuckets(map) {
  const models = [];
  const totals = {
    calls: 0,
    sessions: new Set(),
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };

  for (const b of map.values()) {
    const prompt = b.inputTokens + b.cacheReadTokens + b.cacheWriteTokens;
    models.push({
      provider: b.provider,
      model: b.model,
      calls: b.calls,
      sessions: b.sessions.size,
      inputTokens: b.inputTokens,
      cacheReadTokens: b.cacheReadTokens,
      cacheWriteTokens: b.cacheWriteTokens,
      outputTokens: b.outputTokens,
      totalTokens: b.totalTokens,
      cacheHitRate: prompt > 0 ? b.cacheReadTokens / prompt : 0,
    });
    totals.calls += b.calls;
    for (const s of b.sessions) totals.sessions.add(s);
    totals.inputTokens += b.inputTokens;
    totals.cacheReadTokens += b.cacheReadTokens;
    totals.cacheWriteTokens += b.cacheWriteTokens;
    totals.outputTokens += b.outputTokens;
    totals.totalTokens += b.totalTokens;
  }

  models.sort((a, b) => b.totalTokens - a.totalTokens);
  const totalPrompt = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens;
  return {
    models,
    totals: {
      calls: totals.calls,
      sessions: totals.sessions.size,
      inputTokens: totals.inputTokens,
      cacheReadTokens: totals.cacheReadTokens,
      cacheWriteTokens: totals.cacheWriteTokens,
      outputTokens: totals.outputTokens,
      totalTokens: totals.totalTokens,
      cacheHitRate: totalPrompt > 0 ? totals.cacheReadTokens / totalPrompt : 0,
    },
  };
}

function addRowToBucket(map, key, provider, model, sessionId, row) {
  let b = map.get(key);
  if (!b) {
    b = {
      provider,
      model,
      calls: 0,
      sessions: new Set(),
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    };
    map.set(key, b);
  }
  b.calls += row.calls;
  if (sessionId) b.sessions.add(sessionId);
  b.inputTokens += row.inputTokens;
  b.cacheReadTokens += row.cacheReadTokens;
  b.cacheWriteTokens += row.cacheWriteTokens;
  b.outputTokens += row.outputTokens;
  b.totalTokens += row.totalTokens;
}

export class UsageEngine {
  constructor(options = {}) {
    const home = os.homedir();
    this.brainDir = options.brainDir || path.join(home, ".gemini", "antigravity", "brain");
    this.dataDir =
      options.dataDir ||
      path.join(home, ".gemini", "antigravity", "plugin_data", "deepseek-orchestrator");
    this.ledgerPath = options.ledgerPath || path.join(this.dataDir, "deepseek-usage.jsonl");
    this.cachePath = path.join(this.dataDir, "usage-cache-v2.json");
    this.dshSessionsDir =
      options.dshSessionsDir ||
      path.join(process.env.DSH_HOME || path.join(home, ".dsh"), "sessions");
    this.codexSessionsDir =
      options.codexSessionsDir ||
      path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "sessions");

    this.cache = { version: CACHE_VERSION, agyFiles: {}, dshFiles: {}, codexFiles: {} };
    this.ledgerCache = { mtimeMs: -1, size: -1, entries: [] };
    this._loadCache();
  }

  _loadCache() {
    try {
      if (fs.existsSync(this.cachePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.cachePath, "utf8"));
        if (
          parsed &&
          parsed.version === CACHE_VERSION &&
          parsed.agyFiles &&
          parsed.dshFiles &&
          parsed.codexFiles
        ) {
          this.cache = parsed;
        }
      }
    } catch {
      this.cache = { version: CACHE_VERSION, agyFiles: {}, dshFiles: {}, codexFiles: {} };
    }
  }

  _saveCache() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = this.cachePath + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(this.cache), "utf8");
      fs.renameSync(tmp, this.cachePath);
    } catch {
      // non-fatal
    }
  }

  clearCache() {
    this.cache = { version: CACHE_VERSION, agyFiles: {}, dshFiles: {}, codexFiles: {} };
    this.ledgerCache = { mtimeMs: -1, size: -1, entries: [] };
    try {
      if (fs.existsSync(this.cachePath)) fs.unlinkSync(this.cachePath);
    } catch {
      // ignore
    }
  }

  _syncFiles() {
    let dirty = false;
    let reparsed = 0;

    // 1. Antigravity transcripts
    const seenAgy = new Set();
    let latestConv = null;
    if (fs.existsSync(this.brainDir)) {
      let entries = [];
      try {
        entries = fs.readdirSync(this.brainDir, { withFileTypes: true });
      } catch {
        entries = [];
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const convId = entry.name;
        const trPath = path.join(this.brainDir, convId, ".system_generated", "logs", "transcript.jsonl");
        let st;
        try {
          st = fs.statSync(trPath);
        } catch {
          continue;
        }
        seenAgy.add(trPath);
        if (!latestConv || st.mtimeMs > latestConv.mtimeMs) {
          latestConv = { convId, mtimeMs: st.mtimeMs };
        }
        const prev = this.cache.agyFiles[trPath];
        if (!prev || prev.mtimeMs !== st.mtimeMs || prev.size !== st.size) {
          try {
            const rows = parseAntigravityFile(trPath);
            this.cache.agyFiles[trPath] = { mtimeMs: st.mtimeMs, size: st.size, convId, rows };
            dirty = true;
            reparsed++;
          } catch {
            // ignore transient error
          }
        }
      }
    }
    for (const k of Object.keys(this.cache.agyFiles)) {
      if (!seenAgy.has(k)) {
        delete this.cache.agyFiles[k];
        dirty = true;
      }
    }

    // 2. DeepSeek Harness local zstd sessions
    const seenDsh = new Set();
    const dshPaths = walkMatchingFiles(
      this.dshSessionsDir,
      (n) => n === "session.v4.jsonl.zstd" || n.endsWith(".jsonl.zstd")
    );
    for (const filePath of dshPaths) {
      let st;
      try {
        st = fs.statSync(filePath);
      } catch {
        continue;
      }
      seenDsh.add(filePath);
      const prev = this.cache.dshFiles[filePath];
      if (!prev || prev.mtimeMs !== st.mtimeMs || prev.size !== st.size) {
        try {
          const { sessionId, rows } = parseDshSessionFile(filePath);
          this.cache.dshFiles[filePath] = { mtimeMs: st.mtimeMs, size: st.size, sessionId, rows };
          dirty = true;
          reparsed++;
        } catch {
          // ignore transient error
        }
      }
    }
    for (const k of Object.keys(this.cache.dshFiles)) {
      if (!seenDsh.has(k)) {
        delete this.cache.dshFiles[k];
        dirty = true;
      }
    }

    // 3. OpenAI Codex / ChatGPT local rollout sessions
    const seenCodex = new Set();
    const codexPaths = walkMatchingFiles(this.codexSessionsDir, (n) => n.endsWith(".jsonl"));
    for (const filePath of codexPaths) {
      let st;
      try {
        st = fs.statSync(filePath);
      } catch {
        continue;
      }
      seenCodex.add(filePath);
      const prev = this.cache.codexFiles[filePath];
      if (!prev || prev.mtimeMs !== st.mtimeMs || prev.size !== st.size) {
        try {
          const { sessionId, rows } = parseCodexSessionFile(filePath);
          this.cache.codexFiles[filePath] = { mtimeMs: st.mtimeMs, size: st.size, sessionId, rows };
          dirty = true;
          reparsed++;
        } catch {
          // ignore transient error
        }
      }
    }
    for (const k of Object.keys(this.cache.codexFiles)) {
      if (!seenCodex.has(k)) {
        delete this.cache.codexFiles[k];
        dirty = true;
      }
    }

    // 4. Orchestrated DeepSeek ledger
    if (fs.existsSync(this.ledgerPath)) {
      try {
        const st = fs.statSync(this.ledgerPath);
        if (this.ledgerCache.mtimeMs !== st.mtimeMs || this.ledgerCache.size !== st.size) {
          const content = fs.readFileSync(this.ledgerPath, "utf8");
          const parsed = [];
          for (const line of content.split(/\r?\n/)) {
            const t = line.trim();
            if (!t) continue;
            try {
              const rec = JSON.parse(t);
              const tsMs = rec.timestamp ? Date.parse(rec.timestamp) : null;
              parsed.push({
                ...rec,
                tsMs,
                day: toLocalYmd(tsMs),
                calls: Number(rec.steps || 1),
                inputTokens: Number(rec.inputTokens || 0),
                cacheReadTokens: Number(rec.cacheReadTokens || 0),
                cacheWriteTokens: Number(rec.cacheWriteTokens || 0),
                outputTokens: Number(rec.outputTokens || 0),
                totalTokens:
                  rec.totalTokens != null
                    ? Number(rec.totalTokens)
                    : Number(rec.inputTokens || 0) +
                      Number(rec.cacheReadTokens || 0) +
                      Number(rec.cacheWriteTokens || 0) +
                      Number(rec.outputTokens || 0),
              });
            } catch {
              // ignore
            }
          }
          this.ledgerCache = { mtimeMs: st.mtimeMs, size: st.size, entries: parsed };
          reparsed++;
        }
      } catch {
        // ignore
      }
    } else {
      this.ledgerCache = { mtimeMs: -1, size: -1, entries: [] };
    }

    if (dirty) {
      this._saveCache();
    }

    return {
      reparsedFiles: reparsed,
      totalCachedFiles:
        Object.keys(this.cache.agyFiles).length +
        Object.keys(this.cache.dshFiles).length +
        Object.keys(this.cache.codexFiles).length,
      latestConvId: latestConv ? latestConv.convId : null,
    };
  }

  _buildScope(scopeKey, label, minDay, filterConvId = null) {
    const agyMap = new Map();
    const dshOrchMap = new Map();
    const dshAllMap = new Map();
    const codexMap = new Map();
    const dayMap = new Map();

    const ensureDay = (day) => {
      let row = dayMap.get(day);
      if (!row) {
        row = {
          date: day,
          agyTotal: 0,
          agyFresh: 0,
          agyCache: 0,
          agyOutput: 0,
          dshAllTotal: 0,
          dshAllFresh: 0,
          dshAllCache: 0,
          dshAllOutput: 0,
          dshOrchTotal: 0,
          dshOrchFresh: 0,
          dshOrchCache: 0,
          dshOrchOutput: 0,
          codexTotal: 0,
          codexFresh: 0,
          codexCache: 0,
          codexOutput: 0,
        };
        dayMap.set(day, row);
      }
      return row;
    };

    // Antigravity
    for (const fileEntry of Object.values(this.cache.agyFiles)) {
      if (filterConvId && fileEntry.convId !== filterConvId) continue;
      for (const row of fileEntry.rows) {
        if (minDay && (row.day === "unknown" || row.day < minDay)) continue;
        addRowToBucket(agyMap, row.model, "antigravity", row.model, fileEntry.convId, row);
        if (row.day && row.day !== "unknown") {
          const d = ensureDay(row.day);
          d.agyTotal += row.totalTokens;
          d.agyFresh += row.inputTokens;
          d.agyCache += row.cacheReadTokens;
          d.agyOutput += row.outputTokens;
        }
      }
    }

    // DeepSeek Orchestrated
    for (const rec of this.ledgerCache.entries) {
      if (filterConvId) {
        if (rec.conversationId !== filterConvId) continue;
      } else if (minDay && (rec.day === "unknown" || rec.day < minDay)) {
        continue;
      }
      const provider = rec.provider || "unknown";
      const model = rec.model || "unknown";
      addRowToBucket(
        dshOrchMap,
        `${provider}::${model}`,
        provider,
        model,
        rec.dshSessionId || rec.timestamp,
        rec
      );
      if (rec.day && rec.day !== "unknown") {
        const d = ensureDay(rec.day);
        d.dshOrchTotal += rec.totalTokens;
        d.dshOrchFresh += rec.inputTokens;
        d.dshOrchCache += rec.cacheReadTokens;
        d.dshOrchOutput += rec.outputTokens;
      }
    }

    // DeepSeek All Local & Codex/ChatGPT (skipped for single Antigravity conversation scope)
    if (!filterConvId) {
      for (const fileEntry of Object.values(this.cache.dshFiles)) {
        for (const row of fileEntry.rows) {
          if (minDay && (row.day === "unknown" || row.day < minDay)) continue;
          addRowToBucket(
            dshAllMap,
            `${row.provider}::${row.model}`,
            row.provider,
            row.model,
            fileEntry.sessionId,
            row
          );
          if (row.day && row.day !== "unknown") {
            const d = ensureDay(row.day);
            d.dshAllTotal += row.totalTokens;
            d.dshAllFresh += row.inputTokens;
            d.dshAllCache += row.cacheReadTokens;
            d.dshAllOutput += row.outputTokens;
          }
        }
      }

      for (const fileEntry of Object.values(this.cache.codexFiles)) {
        for (const row of fileEntry.rows) {
          if (minDay && (row.day === "unknown" || row.day < minDay)) continue;
          addRowToBucket(
            codexMap,
            `${row.provider}::${row.model}`,
            row.provider,
            row.model,
            fileEntry.sessionId,
            row
          );
          if (row.day && row.day !== "unknown") {
            const d = ensureDay(row.day);
            d.codexTotal += row.totalTokens;
            d.codexFresh += row.inputTokens;
            d.codexCache += row.cacheReadTokens;
            d.codexOutput += row.outputTokens;
          }
        }
      }
    }

    return {
      scope: scopeKey,
      scopeLabel: label,
      dshSource: filterConvId ? "orchestrated" : "both",
      conversationId: filterConvId,
      antigravity: finalizeBuckets(agyMap),
      deepseekOrchestrated: finalizeBuckets(dshOrchMap),
      deepseekAllLocal: filterConvId ? null : finalizeBuckets(dshAllMap),
      codex: filterConvId ? null : finalizeBuckets(codexMap),
      daily: Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    };
  }

  getSnapshot(activeConvId = null) {
    const t0 = performance.now();
    const syncStats = this._syncFiles();
    const now = new Date();
    const todayYmd = toLocalYmd(now.getTime());
    const d7Ymd = toLocalYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime());
    const d30Ymd = toLocalYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29).getTime());

    const convId = activeConvId || syncStats.latestConvId;
    const convLabel = convId ? `最新会话 (${convId.slice(0, 8)}…)` : "最新会话";

    const scopes = {
      current: this._buildScope("current", convLabel, null, convId),
      today: this._buildScope("today", `今日 (${todayYmd})`, todayYmd, null),
      "7d": this._buildScope("7d", "近 7 天", d7Ymd, null),
      "30d": this._buildScope("30d", "近 30 天", d30Ymd, null),
      all: this._buildScope("all", "全部历史", null, null),
    };

    const recentRuns = this.ledgerCache.entries
      .slice(-10)
      .reverse()
      .map((r) => ({
        timestamp: r.timestamp,
        provider: r.provider || "unknown",
        model: r.model || "unknown",
        steps: r.calls,
        totalTokens: r.totalTokens,
        inputTokens: r.inputTokens,
        cacheReadTokens: r.cacheReadTokens,
        outputTokens: r.outputTokens,
        durationMs: r.durationMs || 0,
        ok: Boolean(r.ok),
      }));

    const scanMs = Math.round((performance.now() - t0) * 10) / 10;

    return {
      generatedAt: new Date().toISOString(),
      scanMs,
      reparsedFiles: syncStats.reparsedFiles,
      totalCachedFiles: syncStats.totalCachedFiles,
      conversationId: convId,
      scopes,
      recentRuns,
    };
  }
}
