---
name: deepseek-coder
description: >-
  Delegate coding, refactoring, or bug-fix tasks to local DeepSeek Harness
  (dsh headless) while the host orchestrator (Antigravity, OpenAI Codex, or
  ChatGPT) plans, reviews, tests, and verifies the result in a
  write-verify-rework loop. Use when delegating substantive coding work under
  the DeepSeek Orchestrator policy, or when the user asks DeepSeek to write
  code and the host agent to verify it (e.g., "让 DeepSeek 写代码，你来验收" or
  `/deepseek-coder`).
---

# DeepSeek Coder + Host Verifier

Coordinate a two-role engineering workflow across Antigravity, OpenAI Codex, or ChatGPT:

- **Host Agent (Orchestrator & Verifier)**: Clarifies scope, defines acceptance criteria, inspects diffs, runs tests/builds, and decides accept vs. rework.
- **DeepSeek Harness (Coder)**: Writes and modifies code in the target workspace via local `dsh --profile headless`.

## Workflow

### 1. Prepare Scope & Acceptance Criteria

1. Confirm the target working directory (`WorkDir`) and concrete acceptance criteria (files/API contract, edge cases, and verification commands such as unit tests, typecheck, or build).
2. If `WorkDir` is a Git repository, check `git status --short` first so you can isolate DeepSeek's edits during review.

### 2. Dispatch Task to DeepSeek Harness

Invoke the bundled helper script [run_deepseek.ps1](./scripts/run_deepseek.ps1) (resolved relative to this skill directory; under Antigravity global plugins it lives at `%USERPROFILE%\.gemini\config\plugins\deepseek-orchestrator\skills\deepseek-coder\scripts\run_deepseek.ps1`). Prefer `-TaskFile` for multi-line briefs so formatting and quotes are preserved cleanly:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "<plugin-root>\skills\deepseek-coder\scripts\run_deepseek.ps1" `
  -WorkDir "<target-workspace-path>" `
  -Task "<clear implementation brief with file paths, requirements, and constraints>"
```

Or with a brief saved to a scratch file:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "<plugin-root>\skills\deepseek-coder\scripts\run_deepseek.ps1" `
  -WorkDir "<target-workspace-path>" `
  -TaskFile "<path-to-brief.txt>"
```

> **ChatGPT Web/Desktop (no local shell)**: When the MCP server is started with `--http --enable-coder --workspace <allowedRoot>`, invoke the `run_deepseek_task` MCP tool directly instead of running PowerShell.

Key script parameters:
- `-WorkDir` (required): Directory where DeepSeek Harness executes and writes code.
- `-Task` / `-TaskFile` (one required): Prompt text sent via UTF-8 stdin (`-`) to avoid Windows quoting issues.
- `-SessionId` (optional): Resume an existing DeepSeek session for rework rounds.
- `-AddDir` (optional, string[]): Extra directories allowed under `workspace-write` (e.g. shared `.git` or sibling packages).
- `-PermissionMode` (default `workspace-write`): Sandbox permission preset.
- `-ApprovalPolicy` (default `never`): Non-interactive approval mode.
- `-TimeoutSeconds` (default `600`): Hard timeout before terminating the child process.

The script prints a JSON object to stdout containing `ok`, `exitCode`, `sessionId`, `provider`, `model`, `durationMs`, `finalText`, `toolEvents`, `usage` (summed across all steps), and `stderr`, and logs each run to `~/.gemini/antigravity/plugin_data/deepseek-orchestrator/deepseek-usage.jsonl`. **Save `sessionId`** for potential rework.

### 3. Independent Verification

Never accept DeepSeek's self-report without checking the actual workspace:

1. **Inspect changes**: Check `git status` / `git diff` (or read all created/modified files directly).
2. **Code review**: Verify requirement coverage, edge cases, error handling, readability, and absence of unintended modifications or hardcoded secrets.
3. **Execute checks**: Run unit tests, integration tests, linters, typecheckers, or targeted reproduction scripts directly.

### 4. Rework Loop (When Verification Fails)

If review or tests fail:

1. Compile a concise, actionable list of defects (exact file/line, failing command output, and expected behavior).
2. Re-invoke [run_deepseek.ps1](./scripts/run_deepseek.ps1) with `-SessionId <sessionId>` so DeepSeek keeps full prior context and fixes the issues directly.
3. Re-run Step 3 verification.
4. Cap automatic rework at **3 rounds**. If still failing after 3 rounds, stop, report the remaining issues to the user, and ask whether the host agent should take over directly.

### 5. Final Acceptance Report

Once all checks pass, run the bundled usage monitor (or invoke the `open_usage_monitor` MCP tool):

```powershell
node "<plugin-root>\skills\usage-monitor\scripts\usage_report.mjs" --scope current
```

Present a concise summary to the user:
- Files created or modified by DeepSeek
- Verification commands executed and their outcomes
- Number of coding/rework rounds and the `sessionId` used
- Model-by-model token usage breakdown
- Final acceptance verdict

## Environment & Troubleshooting

- **CLI discovery**: `run_deepseek.ps1` automatically checks `$env:DSH_APP_DIR`, standard install paths (`D:\DeepSeek Harness`, `C:\Program Files\DeepSeek Harness`, `%LOCALAPPDATA%\Programs\DeepSeek Harness`), and `dsh` in `PATH`.
- **Model configuration**: The `headless` profile model/provider is configured in `~/.dsh/profiles/headless/cordis.patch.yml`.
- **Windows sandbox shell note**: Inside DeepSeek Harness's Windows `workspace-write` sandbox, spawning `pwsh` may fail (`0xC0000142`). Instruct DeepSeek to focus on reading/editing files and leave running tests/builds to the host orchestrator.
