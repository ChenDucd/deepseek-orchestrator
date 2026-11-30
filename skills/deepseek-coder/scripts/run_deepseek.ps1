[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$WorkDir,

    [Parameter(Mandatory = $false)]
    [string]$Task,

    [Parameter(Mandatory = $false)]
    [string]$TaskFile,

    [Parameter(Mandatory = $false)]
    [string]$SessionId,

    [Parameter(Mandatory = $false)]
    [string[]]$AddDir = @(),

    [Parameter(Mandatory = $false)]
    [string]$Profile = "headless",

    [Parameter(Mandatory = $false)]
    [string]$PermissionMode = "workspace-write",

    [Parameter(Mandatory = $false)]
    [string]$ApprovalPolicy = "never",

    [Parameter(Mandatory = $false)]
    [int]$TimeoutSeconds = 600,

    [Parameter(Mandatory = $false)]
    [string]$RawLogPath,

    [Parameter(Mandatory = $false)]
    [string]$LedgerPath
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Quote-Arg {
    param([string]$Value)
    if ($null -eq $Value) { return '""' }
    if ($Value -notmatch '[\s"]') { return $Value }
    $escaped = $Value -replace '(\\*)"', '$1$1\"'
    $escaped = $escaped -replace '(\\+)$', '$1$1'
    return '"' + $escaped + '"'
}

function Resolve-DshLauncher {
    $candidates = @()
    if ($env:DSH_APP_DIR) { $candidates += $env:DSH_APP_DIR }
    $candidates += @(
        "D:\DeepSeek Harness",
        "C:\Program Files\DeepSeek Harness",
        (Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness")
    )

    foreach ($dir in $candidates) {
        if (-not $dir) { continue }
        $exe = Join-Path $dir "DeepSeek Harness.exe"
        $cliJs = Join-Path $dir "resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js"
        if ((Test-Path $exe) -and (Test-Path (Join-Path $dir "resources\app.asar"))) {
            return @{
                Mode       = "electron-node"
                FileName   = $exe
                PrefixArgs = @("--expose-internals", $cliJs)
            }
        }
    }

    $cmd = Get-Command dsh -ErrorAction SilentlyContinue
    if ($cmd) {
        return @{
            Mode       = "path"
            FileName   = $cmd.Source
            PrefixArgs = @()
        }
    }

    throw "DeepSeek Harness CLI not found. Set DSH_APP_DIR or ensure DeepSeek Harness is installed."
}

function Resolve-DshDefaultModel {
    param([string]$ProfileName)
    $dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE ".dsh" }
    $patchFile = Join-Path $dshHome "profiles\$ProfileName\cordis.patch.yml"
    $provider = $null
    $model = $null

    if (Test-Path $patchFile -PathType Leaf) {
        $lines = Get-Content -Path $patchFile -Encoding UTF8 -ErrorAction SilentlyContinue
        $inDefaultModel = $false
        foreach ($line in $lines) {
            if ($line -match '^\s*-\s*id:\s*agent-default-model\s*$') {
                $inDefaultModel = $true
                continue
            }
            if ($inDefaultModel) {
                if ($line -match '^\s*-\s*id:\s*') {
                    break
                }
                if ($line -match '^\s+provider:\s*(.+?)\s*$') {
                    $provider = $Matches[1].Trim('"', "'")
                } elseif ($line -match '^\s+model:\s*(.+?)\s*$') {
                    $model = $Matches[1].Trim('"', "'")
                }
            }
        }
    }

    return @{
        provider = if ($provider) { $provider } else { "unknown" }
        model    = if ($model) { $model } else { "unknown" }
    }
}

# Validate inputs
if (-not (Test-Path $WorkDir -PathType Container)) {
    throw "WorkDir does not exist or is not a directory: $WorkDir"
}
$resolvedWorkDir = (Resolve-Path $WorkDir).Path

if ($TaskFile) {
    if (-not (Test-Path $TaskFile -PathType Leaf)) {
        throw "TaskFile not found: $TaskFile"
    }
    $promptText = [System.IO.File]::ReadAllText((Resolve-Path $TaskFile).Path, [System.Text.UTF8Encoding]::new($false))
} elseif ($Task) {
    $promptText = $Task
} else {
    throw "Either -Task or -TaskFile must be provided."
}

if ([string]::IsNullOrWhiteSpace($promptText)) {
    throw "Task prompt cannot be empty."
}

$launcher = Resolve-DshLauncher
$defaultModelInfo = Resolve-DshDefaultModel -ProfileName $Profile

$dshArgs = @()
$dshArgs += $launcher.PrefixArgs
$dshArgs += @("--profile", $Profile, "--permission-mode", $PermissionMode, "--approval-policy", $ApprovalPolicy, "--json")

if ($SessionId) {
    $dshArgs += @("--session-id", $SessionId)
}

foreach ($dir in $AddDir) {
    if (-not [string]::IsNullOrWhiteSpace($dir)) {
        $dshArgs += @("--add-dir", (Resolve-Path $dir).Path)
    }
}

# Read task prompt from stdin verbatim to avoid Windows command-line quoting issues
$dshArgs += "-"

$psi = [System.Diagnostics.ProcessStartInfo]::new()
$psi.FileName = $launcher.FileName
$psi.Arguments = (($dshArgs | ForEach-Object { Quote-Arg $_ }) -join " ")
$psi.WorkingDirectory = $resolvedWorkDir
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.StandardOutputEncoding = [System.Text.UTF8Encoding]::new($false)
$psi.StandardErrorEncoding = [System.Text.UTF8Encoding]::new($false)

if ($launcher.Mode -eq "electron-node") {
    $psi.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1"
}

$proc = [System.Diagnostics.Process]::new()
$proc.StartInfo = $psi

$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
$timedOut = $false
try {
    if (-not $proc.Start()) {
        throw "Failed to start DeepSeek Harness process."
    }

    # Write UTF-8 (no BOM) prompt to stdin and close
    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    $stdinWriter = [System.IO.StreamWriter]::new($proc.StandardInput.BaseStream, $utf8NoBom)
    $stdinWriter.Write($promptText)
    $stdinWriter.Flush()
    $stdinWriter.Close()

    $stdoutTask = $proc.StandardOutput.ReadToEndAsync()
    $stderrTask = $proc.StandardError.ReadToEndAsync()

    $exited = $proc.WaitForExit($TimeoutSeconds * 1000)
    if (-not $exited) {
        $timedOut = $true
        try {
            & taskkill /PID $proc.Id /T /F 2>&1 | Out-Null
        } catch {
            try { $proc.Kill() } catch {}
        }
    }

    $stdoutText = $stdoutTask.GetAwaiter().GetResult()
    $stderrText = $stderrTask.GetAwaiter().GetResult()
    $exitCode = if ($timedOut) { 124 } else { $proc.ExitCode }
} finally {
    $stopwatch.Stop()
    $proc.Dispose()
}

if ($RawLogPath) {
    $logDir = Split-Path -Parent $RawLogPath
    if ($logDir -and -not (Test-Path $logDir)) {
        New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    }
    [System.IO.File]::WriteAllText($RawLogPath, $stdoutText, [System.Text.UTF8Encoding]::new($false))
}

# Parse NDJSON events and accumulate per-step token usage
$detectedSessionId = $SessionId
$detectedProvider = $defaultModelInfo.provider
$detectedModel = $defaultModelInfo.model
$finalText = $null
$reason = $null
$textChunks = [System.Collections.Generic.List[string]]::new()
$toolEvents = 0
$errorMessages = [System.Collections.Generic.List[string]]::new()

[long]$sumInput = 0
[long]$sumCacheRead = 0
[long]$sumCacheWrite = 0
[long]$sumOutput = 0
[long]$sumTotal = 0
[int]$llmSteps = 0

foreach ($line in ($stdoutText -split "`r?`n")) {
    $trimmed = $line.Trim()
    if (-not $trimmed) { continue }
    try {
        $evt = $trimmed | ConvertFrom-Json -ErrorAction Stop
        if ($evt.sessionId -and -not $detectedSessionId) {
            $detectedSessionId = [string]$evt.sessionId
        }
        if ($evt.provider) { $detectedProvider = [string]$evt.provider }
        if ($evt.model) { $detectedModel = [string]$evt.model }

        switch ($evt.type) {
            "session" {
                if ($evt.sessionId) { $detectedSessionId = [string]$evt.sessionId }
            }
            "text" {
                if ($null -ne $evt.text) { $textChunks.Add([string]$evt.text) }
            }
            "final" {
                if ($evt.sessionId) { $detectedSessionId = [string]$evt.sessionId }
                if ($null -ne $evt.text) { $finalText = [string]$evt.text }
                if ($evt.reason -and $evt.reason.kind) { $reason = [string]$evt.reason.kind }
            }
            "status" {
                if ($evt.usage) {
                    $u = $evt.usage
                    [long]$inTok = if ($null -ne $u.inputTokens) { [long]$u.inputTokens } else { 0 }
                    [long]$crTok = if ($null -ne $u.cacheReadTokens) { [long]$u.cacheReadTokens } else { 0 }
                    [long]$cwTok = if ($null -ne $u.cacheWriteTokens) { [long]$u.cacheWriteTokens } else { 0 }
                    [long]$outTok = if ($null -ne $u.outputTokens) { [long]$u.outputTokens } else { 0 }
                    [long]$totTok = if ($null -ne $u.totalTokens) { [long]$u.totalTokens } else { $inTok + $crTok + $cwTok + $outTok }

                    $sumInput += $inTok
                    $sumCacheRead += $crTok
                    $sumCacheWrite += $cwTok
                    $sumOutput += $outTok
                    $sumTotal += $totTok
                    $llmSteps++
                }
                if ($evt.reason -and $evt.reason.kind) { $reason = [string]$evt.reason.kind }
            }
            "error" {
                if ($evt.message) { $errorMessages.Add([string]$evt.message) }
            }
            default {
                if ($evt.type -match "tool") { $toolEvents++ }
            }
        }
    } catch {
        # Non-JSON stdout line, ignore for structured parsing
    }
}

if ($null -eq $finalText -and $textChunks.Count -gt 0) {
    $finalText = ($textChunks -join "")
}

$usageSummary = [ordered]@{
    steps            = $llmSteps
    inputTokens      = $sumInput
    cacheReadTokens  = $sumCacheRead
    cacheWriteTokens = $sumCacheWrite
    outputTokens     = $sumOutput
    totalTokens      = $sumTotal
}

$okFlag = (-not $timedOut) -and ($exitCode -eq 0)

# Append usage record to persistent plugin_data ledger (best-effort, never breaks task execution)
try {
    if (-not $LedgerPath) {
        $LedgerPath = Join-Path $env:USERPROFILE ".gemini\antigravity\plugin_data\deepseek-orchestrator\deepseek-usage.jsonl"
    }
    $ledgerDir = Split-Path -Parent $LedgerPath
    if ($ledgerDir -and -not (Test-Path $ledgerDir)) {
        New-Item -ItemType Directory -Force -Path $ledgerDir | Out-Null
    }
    $ledgerEntry = [ordered]@{
        timestamp        = [DateTimeOffset]::UtcNow.ToString("o")
        source           = "deepseek-orchestrator"
        conversationId   = if ($env:ANTIGRAVITY_CONVERSATION_ID) { $env:ANTIGRAVITY_CONVERSATION_ID } else { $null }
        dshSessionId     = $detectedSessionId
        workDir          = $resolvedWorkDir
        profile          = $Profile
        provider         = $detectedProvider
        model            = $detectedModel
        steps            = $llmSteps
        inputTokens      = $sumInput
        cacheReadTokens  = $sumCacheRead
        cacheWriteTokens = $sumCacheWrite
        outputTokens     = $sumOutput
        totalTokens      = $sumTotal
        durationMs       = $stopwatch.ElapsedMilliseconds
        ok               = $okFlag
    }
    $ledgerLine = ($ledgerEntry | ConvertTo-Json -Compress -Depth 4) + "`n"
    [System.IO.File]::AppendAllText($LedgerPath, $ledgerLine, [System.Text.UTF8Encoding]::new($false))
} catch {
    # Do not fail the main run if ledger append fails
}

$result = [ordered]@{
    ok         = $okFlag
    timedOut   = $timedOut
    exitCode   = $exitCode
    sessionId  = $detectedSessionId
    provider   = $detectedProvider
    model      = $detectedModel
    cwd        = $resolvedWorkDir
    reason     = $reason
    durationMs = $stopwatch.ElapsedMilliseconds
    finalText  = $finalText
    toolEvents = $toolEvents
    usage      = $usageSummary
    errors     = @($errorMessages)
    stderr     = if ($stderrText.Length -gt 2000) { $stderrText.Substring(0, 2000) + "...(truncated)" } else { $stderrText.Trim() }
}

$result | ConvertTo-Json -Depth 6
if (-not $result.ok) {
    exit $exitCode
}
