# DeepSeek Orchestrator

<p align="center">
  <img src="./assets/logo.svg" alt="DeepSeek Orchestrator Logo" width="88" height="88" />
</p>

<p align="center">
  <strong>用 Google Antigravity / OpenAI Codex / ChatGPT 担任架构师与验收官，自动委派本地 DeepSeek Harness 写代码，并内置三平台毫秒级实时 Token 用量监控面板。</strong>
</p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-2.0.0-4F8CFF?style=flat-square" />
  <img alt="Hosts" src="https://img.shields.io/badge/hosts-Antigravity%20%7C%20Codex%20%7C%20ChatGPT-10B981?style=flat-square" />
  <img alt="MCP App" src="https://img.shields.io/badge/MCP%20App-STDIO%20%2B%20Streamable%20HTTP-EC4899?style=flat-square" />
  <img alt="Node" src="https://img.shields.io/badge/Node.js-%3E%3D22.15%20(24%2B%20recommended)-339933?style=flat-square" />
</p>

---

## 核心特性

1. **Orchestrator 平衡编排模式（只在编码时委派 DeepSeek）**
   - **主代理（Antigravity / Codex / ChatGPT）**负责需求澄清、架构设计、代码阅读、根因排查、Code Review 与跑测试验收。
   - **本地 DeepSeek Harness（`dsh --profile headless`）**专注负责实质性编码实现（新功能、多文件改动、重构、批量单测、明确根因后的 Bug 修复）。
   - **自动返工闭环**：主代理独立审查 `git diff` 并运行测试；验收不通过时，自动携带精准报错并通过 `--session-id` 续接同一 DeepSeek 会话打回修改（最多 3 轮，超限自动交回人工决策）。
   - **零乱码 UTF-8 调用**：[run_deepseek.ps1](./skills/deepseek-coder/scripts/run_deepseek.ps1) 直接以 `ELECTRON_RUN_AS_NODE=1` 拉起本地 DeepSeek Harness 并通过 UTF-8 标准输入（`-`）传递任务，彻底绕开 Windows `cmd.exe` 引号/换行/中文转义坑。

2. **三平台毫秒级实时 Token 用量监控（MCP App）**
   - 同时统计 **Google Antigravity**、**DeepSeek Harness**（区分「编排委派」与「本机全部会话」）与 **OpenAI Codex / ChatGPT** 的**真实遥测 Token 用量**，精确到具体模型与 Provider。
   - 统一核算口径：`总 Token = 非缓存输入 + 缓存命中 + 缓存写入 + 输出`，并自动计算**缓存命中率**与**每日趋势**。
   - **增量缓存引擎（~130–200ms 刷新）**：[usage-engine.mjs](./mcp-app/usage-engine.mjs) 按文件 `(mtimeMs, size)` 持久化缓存各会话汇总结果，后续轮询仅重读变动文件。
   - **零大模型消耗、每 3 秒自动刷新**：前端基于 `@modelcontextprotocol/ext-apps` 直接轮询后端 `visibility: ["app"]` 工具，不走 LLM、不消耗 Token。

3. **一套插件，三端通用**
   - **Google Antigravity**：原生插件清单（`plugin.json` + `mcp_config.json`），自动注册到**左侧边栏全屏入口**与**右侧辅助栏 `+` 菜单**，一键启停。
   - **OpenAI Codex CLI / Desktop**：内置 `.codex-plugin/plugin.json` 与 `.mcp.json`，复用同一套 Skills 与 STDIO MCP 服务。
   - **ChatGPT Web / Desktop**：内置 **Streamable HTTP** 传输（`--http`，暴露 `/mcp`），同时附带 `openai/outputTemplate` 元数据、Bearer Token 鉴权、独立浏览器看板（`/`），以及可选白名单保护的 `run_deepseek_task` 编码工具。

---

## 协作架构

```mermaid
flowchart LR
    U[用户需求] --> O["主代理 Orchestrator<br/>(Antigravity / Codex / ChatGPT)"]
    O -->|"问答 / 设计 / 排障 / ≤10行微调"| D[主代理直接完成]
    O -->|"实质性编码任务"| C["DeepSeek Harness<br/>(dsh --profile headless)"]
    C -->|"改动代码 + sessionId + 分步 Token"| V["主代理独立验收<br/>(git diff + 单元测试 / 构建)"]
    V -->|"不通过 (≤3 轮)"| C
    V -->|"通过"| R[验收交付 + 本次 Token 明细]

    O -.->|"transcript.jsonl"| M["实时 MCP App 用量引擎<br/>(增量缓存 ~150ms)"]
    C -.->|"deepseek-usage.jsonl & .jsonl.zstd"| M
    X["Codex / ChatGPT<br/>(~/.codex/sessions)"] -.-> M
    M --> UI["侧边栏 / 辅助栏 / 浏览器实时看板"]
```

---

## 环境要求

- **操作系统**：Windows（`run_deepseek.ps1` 与 `start_chatgpt_mcp.ps1` 基于 PowerShell；用量监控引擎 `usage-engine.mjs` 与 `server.mjs` 为纯 Node.js，跨平台可用）
- **Node.js**：`>= 22.15`（推荐 `24+`，内置 `zlib.zstdDecompressSync` 用于解压 DeepSeek Harness 的 `.jsonl.zstd` 会话日志）
- **DeepSeek Harness**：本地已安装 DeepSeek Harness 桌面端（或全局 `dsh` CLI），且 `~/.dsh/profiles/headless/cordis.patch.yml` 已配置好模型与凭据

---

## 快速安装

### Step 1：克隆仓库并构建 MCP App

```powershell
git clone https://github.com/ChenDucd/deepseek-orchestrator.git
cd deepseek-orchestrator/mcp-app
pnpm install
npm run build:ui
```

> 如果本机没有全局 `pnpm`，可用 `npm install && npm run build:ui`，或直接用 DeepSeek Harness 自带的 `pnpm.mjs`。

### Step 2：按你使用的宿主接入

#### 1. Google Antigravity（推荐）

将整个仓库目录复制到（或直接克隆到）Antigravity 全局插件目录：

```powershell
git clone https://github.com/ChenDucd/deepseek-orchestrator.git "$env:USERPROFILE\.gemini\config\plugins\deepseek-orchestrator"
cd "$env:USERPROFILE\.gemini\config\plugins\deepseek-orchestrator\mcp-app"
npm install
npm run build:ui
```

Antigravity 会自动发现并加载插件（无需重启）：
- **左侧边栏**：点击 **「Token 用量监控」** 打开全屏实时看板
- **右侧辅助栏**：点击 `+` 菜单 → 选择 **「Token 用量」**
- **对话中使用**：直接提开发需求即按平衡模式自动路由，也可手动触发 `/deepseek-coder` 或 `/usage-monitor`
- **随时一键开关**：在 Antigravity 插件管理页找到 **DeepSeek Orchestrator** 切换启停

#### 2. OpenAI Codex CLI / Codex Desktop

在终端一键挂载同一 MCP App 服务：

```powershell
codex mcp add deepseek-orchestrator-usage -- node "<你的插件目录>\mcp-app\server.mjs"
```

如需在 Codex 中使用两个 Skill，将 `skills/deepseek-coder` 与 `skills/usage-monitor` 复制（或软链接）到 `%USERPROFILE%\.codex\skills\` 即可；本仓库同时包含标准 `.codex-plugin/plugin.json` 与 `.mcp.json`。

#### 3. ChatGPT Web / ChatGPT Desktop（Streamable HTTP MCP Apps）

1. 启动本地 Streamable HTTP MCP 服务：
   ```powershell
   # 模式 1：只读实时 Token 用量监控（默认安全模式）
   powershell -ExecutionPolicy Bypass -File .\scripts\start_chatgpt_mcp.ps1 -Port 3847 -Token "your-secret-token"

   # 模式 2：同时允许 ChatGPT 委派本地 DeepSeek Harness 写代码（强制白名单目录校验）
   powershell -ExecutionPolicy Bypass -File .\scripts\start_chatgpt_mcp.ps1 -Port 3847 -Token "your-secret-token" -EnableCoder -Workspace "D:\my-projects"
   ```
2. 本地浏览器可直接打开 `http://127.0.0.1:3847/` 查看实时三平台看板。
3. 若接入 **ChatGPT 网页端 / 桌面端**：
   - 使用 HTTPS 隧道暴露本地端口（例如 `cloudflared tunnel --url http://127.0.0.1:3847` 或 ngrok / Pinggy）
   - 在 ChatGPT **Settings → Apps / Connectors（Developer Mode）** 新建 MCP Connector，填入 `<https-tunnel-url>/mcp` 与 Bearer Token
   - 对话中即可直接调用 `open_usage_monitor` 渲染交互式看板（开启 `-EnableCoder` 后还可调用 `run_deepseek_task`）

---

## 路由边界（平衡模式）

详见 [rules/AGENTS.md](./rules/AGENTS.md)：

| 任务类型 | 执行方 | 说明 |
| :--- | :--- | :--- |
| 新功能 / 新模块 / 接口 / 脚本实现 | **DeepSeek Harness** | 主代理先出清晰 brief，DeepSeek 写完后由主代理验收 |
| 多文件修改 / 结构重构 / 批量单元测试 | **DeepSeek Harness** | 复杂任务拆分子任务逐块委派并逐块验证 |
| 根因明确后的 Bug 修复（> 10 行逻辑改动） | **DeepSeek Harness** | 验收失败用 `-SessionId` 续接返工，最多 3 轮 |
| 问答、架构设计、代码阅读、排障分析 | **主代理直接完成** | 不委派给 DeepSeek |
| 搜索、浏览器操作、终端诊断、跑测试与构建 | **主代理直接完成** | DeepSeek 专注改文件，主代理负责执行验证 |
| 单文件 ≤ 10 行微调、注释/拼写、配置/文档小改 | **主代理直接完成** | 避免杀鸡用牛刀 |
| 对话中明确说「你直接改 / 不用 DeepSeek」 | **主代理直接完成** | 显式覆盖始终优先 |

---

## 实时用量监控说明

### 数据源与统计口径

| 平台 | 本地数据源 | 采集字段 |
| :--- | :--- | :--- |
| **Antigravity** | `~/.gemini/antigravity/brain/<convId>/.system_generated/logs/transcript.jsonl` | `PLANNER_RESPONSE` 的 `model`、`input_tokens`、`cache_read_tokens`、`output_tokens` |
| **DeepSeek（编排委派）** | `~/.gemini/antigravity/plugin_data/deepseek-orchestrator/deepseek-usage.jsonl` | `run_deepseek.ps1` 自动按步累加写入，含 `conversationId`、`provider`、`model`、分项 Token 与耗时 |
| **DeepSeek Harness（本机全部）** | `~/.dsh/sessions/**/session.v4.jsonl.zstd` | 多帧 zstd 解压 `request/context`（`provider`/`model`）与 `assistant/message`（`usage`） |
| **OpenAI Codex / ChatGPT** | `~/.codex/sessions/**/*.jsonl` | `turn_context.model` 与去重后的 `token_count.info.last_token_usage` |

### 命令行快捷查询

除了实时 UI 面板，也可以直接通过 CLI 输出 Markdown / JSON 报告：

```powershell
# 查看当前会话 / 今日 / 近 7 天 / 近 30 天 / 全部历史
node .\skills\usage-monitor\scripts\usage_report.mjs --scope current
node .\skills\usage-monitor\scripts\usage_report.mjs --scope today
node .\skills\usage-monitor\scripts\usage_report.mjs --scope 7d
node .\skills\usage-monitor\scripts\usage_report.mjs --scope 30d
node .\skills\usage-monitor\scripts\usage_report.mjs --scope all

# 导出 JSON 或重建增量缓存
node .\skills\usage-monitor\scripts\usage_report.mjs --scope today --format json
node .\skills\usage-monitor\scripts\usage_report.mjs --scope all --rebuild
```

---

## 目录结构

```text
deepseek-orchestrator/
├── plugin.json                         # Antigravity 插件清单
├── mcp_config.json                     # Antigravity MCP App 配置 (STDIO)
├── .codex-plugin/
│   └── plugin.json                     # OpenAI Codex / ChatGPT 插件清单
├── .mcp.json                           # Codex MCP 配置 (STDIO)
├── assets/
│   └── logo.svg                        # 插件图标
├── rules/
│   └── AGENTS.md                       # 平衡模式编排路由规则
├── scripts/
│   └── start_chatgpt_mcp.ps1           # ChatGPT Streamable HTTP MCP 启动脚本
├── mcp-app/
│   ├── package.json                    # MCP SDK / ext-apps / esbuild 依赖
│   ├── server.mjs                      # 双传输 MCP App 服务 (STDIO + Streamable HTTP)
│   ├── usage-engine.mjs                # 三平台按文件增量缓存引擎
│   ├── build-ui.mjs                    # esbuild 单文件 HTML 打包脚本
│   ├── src/app.js                      # 实时看板前端逻辑 (MCP App + 浏览器自适应)
│   └── dist/app.html                   # 打包后的自包含看板界面
└── skills/
    ├── deepseek-coder/
    │   ├── SKILL.md                    # DeepSeek 编码委派与验收流程
    │   └── scripts/run_deepseek.ps1    # UTF-8 无头调用与台账落盘脚本
    └── usage-monitor/
        ├── SKILL.md                    # 用量监控 Skill 说明
        └── scripts/usage_report.mjs    # 三平台 CLI 统计脚本
```

---

## 常见问题（FAQ）

- **找不到 DeepSeek Harness 可执行文件？**
  `run_deepseek.ps1` 会依次检查环境变量 `DSH_APP_DIR`、`D:\DeepSeek Harness`、`C:\Program Files\DeepSeek Harness`、`%LOCALAPPDATA%\Programs\DeepSeek Harness` 以及 `PATH` 中的 `dsh`。如安装在自定义路径，设置 `$env:DSH_APP_DIR` 即可。
- **DeepSeek 在 Windows 沙箱里跑 `pwsh` 报 `0xC0000142`？**
  这是 DeepSeek Harness Windows `workspace-write` 沙箱的已知现象。本插件已在 `rules/AGENTS.md` 与 `deepseek-coder/SKILL.md` 中约定：**DeepSeek 专注读写代码文件，测试与构建命令统一由主代理执行验收**。
- **如何切换 DeepSeek 无头模式使用的具体模型？**
  编辑 `~/.dsh/profiles/headless/cordis.patch.yml` 中的 `agent-default-model`（`provider` 与 `model`），`run_deepseek.ps1` 与用量监控会自动识别新的模型名称。
- **如何开启/关闭 ChatGPT 远程编码能力？**
  `server.mjs` 默认仅暴露只读用量监控工具；只有显式传入 `--enable-coder --workspace <允许目录>` 时才会启用 `run_deepseek_task`，且严格拒绝越界目录访问。

---

## License

MIT
