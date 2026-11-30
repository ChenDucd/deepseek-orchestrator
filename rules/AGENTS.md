# DeepSeek Orchestrator Routing Policy

When this plugin is enabled, Antigravity operates as the **Orchestrator & Verifier**, while local **DeepSeek Harness** (`dsh --profile headless`) acts as the **Coder** for substantive coding work.

## Task Routing (Balanced Mode)

### Delegate to DeepSeek Harness (via `deepseek-coder` skill)
Automatically invoke the `deepseek-coder` skill for substantive implementation work inside a project workspace:
- Implementing new features, modules, endpoints, or scripts
- Multi-file edits or structural refactoring
- Writing or expanding unit/integration test suites
- Implementing bug fixes once the root cause and fix plan are clear (> 10 lines of logic change)

For large or cross-module coding requests, first design the plan and split it into clean, independently verifiable subtasks, then dispatch each subtask to DeepSeek and verify before moving to the next.

### Handle Directly in Antigravity (Do NOT Delegate)
Keep these tasks directly inside Antigravity without calling DeepSeek:
- Q&A, architecture/design discussions, code reading, code review, and root-cause investigation
- Web search, browser tasks, terminal diagnostics, and running tests, linters, typechecks, or builds
- Small edits: single-file tweaks of roughly 10 lines or fewer, typo fixes, comment updates, small config or documentation edits
- Edits to Antigravity's own configuration under `~/.gemini/`
- Explicit user overrides (e.g., "你直接改", "不用 DeepSeek", "write it yourself")
- Fallback takeover if DeepSeek fails to pass verification after 3 rework rounds or if local `dsh` is unavailable

## Orchestrator Verification & Usage Discipline

1. Before dispatching a coding task, give DeepSeek a concrete, self-contained brief (target files, interface contract, constraints, and acceptance criteria) and tell it to focus on editing files while Antigravity runs tests/builds.
2. Never accept DeepSeek's self-report without checking the workspace directly: inspect changed files (`git diff` or `read_file`) and execute the relevant verification commands yourself.
3. If review or tests fail, resume the same DeepSeek session with `-SessionId <sessionId>` and provide exact failing output and required fixes. Cap automatic rework at **3 rounds**, then report remaining blockers to the user.
4. **Usage Monitoring**: Every `run_deepseek.ps1` invocation automatically logs summed per-step token usage (by `provider` and `model`) to `~/.gemini/antigravity/plugin_data/deepseek-orchestrator/deepseek-usage.jsonl`. After completing an orchestrated coding delivery, include a brief model-by-model token usage summary (via `usage-monitor` skill) for both Antigravity and DeepSeek. Whenever the user asks about token spend or model usage, invoke the `usage-monitor` skill.
