[CmdletBinding()]
param(
  [string]$CommitMessage = "Update Podvodnaya Odissea",
  [string]$RepositoryUrl = "https://github.com/kirillmalafeev27-ai/Podvodnaya-Odissea.git",
  [string]$Branch = "main",
  [switch]$RunChecks
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$publisher = Join-Path $PSScriptRoot "publish-to-github.ps1"
if (-not (Test-Path -LiteralPath $publisher -PathType Leaf)) {
  throw "Publisher script was not found: $publisher"
}

Write-Host "Publishing only the latest project changes..." -ForegroundColor Cyan
Write-Host "Repository: $RepositoryUrl ($Branch)"
if (-not $RunChecks) {
  Write-Host "Validation is skipped. Use -RunChecks when you want the full check and build." -ForegroundColor Yellow
}

$publishArguments = @{
  RepositoryUrl = $RepositoryUrl
  Branch = $Branch
  CommitMessage = $CommitMessage
  Push = $true
  Yes = $true
}
if (-not $RunChecks) {
  $publishArguments.SkipChecks = $true
}

try {
  & $publisher @publishArguments
  if (-not $?) {
    throw "The publisher returned an unsuccessful status."
  }
}
catch {
  Write-Host "`nPush failed: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}

Write-Host "`nLatest changes are now on GitHub." -ForegroundColor Green
