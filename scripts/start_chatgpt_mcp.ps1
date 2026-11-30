[CmdletBinding()]
param(
    [int]$Port = 3847,
    [string]$HostAddress = "127.0.0.1",
    [string]$Token = $env:USAGE_MCP_TOKEN,
    [switch]$EnableCoder,
    [string[]]$Workspace = @()
)

$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$pluginRoot = Resolve-Path (Join-Path $scriptDir "..")
$serverJs = Join-Path $pluginRoot "mcp-app\server.mjs"

$argsList = @($serverJs, "--http", "--host", $HostAddress, "--port", "$Port")
if ($Token) {
    $argsList += @("--token", $Token)
}
if ($EnableCoder) {
    $argsList += "--enable-coder"
    foreach ($w in $Workspace) {
        if (-not [string]::IsNullOrWhiteSpace($w)) {
            $argsList += @("--workspace", (Resolve-Path $w).Path)
        }
    }
}

Write-Host "Starting DeepSeek Orchestrator Streamable HTTP MCP Server..."
Write-Host "  MCP Endpoint : http://${HostAddress}:${Port}/mcp"
Write-Host "  Web Dashboard: http://${HostAddress}:${Port}/"
Write-Host "  Health Check : http://${HostAddress}:${Port}/healthz"
if ($Token) { Write-Host "  Auth         : Bearer token enabled" }
if ($EnableCoder) { Write-Host "  Coder Tool   : ENABLED (workspaces: $($Workspace -join ', '))" }
Write-Host ""
Write-Host "Tip for ChatGPT Web/Desktop: expose port $Port over HTTPS (e.g. 'cloudflared tunnel --url http://127.0.0.1:$Port') and register <https-url>/mcp in ChatGPT Settings -> Apps / Connectors."
Write-Host ""

& node @argsList
