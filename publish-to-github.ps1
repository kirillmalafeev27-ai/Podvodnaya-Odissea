[CmdletBinding()]
param(
  [string]$RepositoryUrl = "https://github.com/kirillmalafeev27-ai/Podvodnaya-Odissea.git",
  [string]$Branch = "main",
  [string]$CommitMessage = "Publish complete Podvodnaya Odissea project",
  [string]$AuthorName = "kirillmalafeev27-ai",
  [string]$AuthorEmail = "kirillmalafeev27-ai@users.noreply.github.com",
  [switch]$Push,
  [switch]$Yes,
  [switch]$SkipChecks,
  [switch]$KeepStaging
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$sourceRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSCommandPath))
$temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$stagingName = "podvodnaya-odissea-publish-$([guid]::NewGuid().ToString('N'))"
$stagingRoot = [IO.Path]::GetFullPath((Join-Path $temporaryRoot $stagingName))
$gitCommon = @("-c", "http.sslBackend=schannel")
$excludedDirectories = @(
  ".git",
  "node_modules",
  "dist",
  "audit",
  "previews",
  "previews_structural",
  "level_previews",
  "level_previews_fps"
)

function Assert-Command {
  param([Parameter(Mandatory)][string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command '$Name' was not found. Install it and run the script again."
  }
}

function Invoke-Git {
  param(
    [Parameter(Mandatory)][string[]]$Arguments,
    [string]$WorkingDirectory
  )

  $output = @()
  $exitCode = -1
  $previousErrorPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    if ($WorkingDirectory) {
      & git @gitCommon -C $WorkingDirectory @Arguments 2>&1 | ForEach-Object {
        $line = $_.ToString()
        $output += $line
        Write-Host $line
      }
    }
    else {
      & git @gitCommon @Arguments 2>&1 | ForEach-Object {
        $line = $_.ToString()
        $output += $line
        Write-Host $line
      }
    }
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousErrorPreference
  }
  if ($exitCode -ne 0) {
    throw "Git exited with code ${exitCode}: git $($Arguments -join ' ')"
  }
  return $output
}

function Get-GitValue {
  param(
    [Parameter(Mandatory)][string[]]$Arguments,
    [Parameter(Mandatory)][string]$WorkingDirectory
  )
  $output = @()
  $exitCode = -1
  $previousErrorPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = & git @gitCommon -C $WorkingDirectory @Arguments 2>&1
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousErrorPreference
  }
  if ($exitCode -ne 0) {
    $details = $output -join "`n"
    throw "Git exited with code ${exitCode}: git $($Arguments -join ' ')`n$details"
  }
  return ($output -join "`n").Trim()
}

function Test-IsUploadCandidate {
  param([Parameter(Mandatory)][IO.FileInfo]$File)
  $relative = $File.FullName.Substring($sourceRoot.TrimEnd('\').Length).TrimStart('\', '/')
  $segments = $relative -split '[\\/]'
  if ($segments | Where-Object { $excludedDirectories -contains $_ }) { return $false }
  if ($File.Name -eq ".env") { return $false }
  if ($File.Name -like ".env.*" -and $File.Name -ne ".env.example") { return $false }
  return $true
}

function Remove-StagingSafely {
  if (-not (Test-Path -LiteralPath $stagingRoot)) { return }
  $resolved = [IO.Path]::GetFullPath($stagingRoot)
  $insideTemporaryRoot = $resolved.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase)
  $correctName = (Split-Path -Leaf $resolved).StartsWith(
    "podvodnaya-odissea-publish-",
    [StringComparison]::OrdinalIgnoreCase
  )
  if (-not $insideTemporaryRoot -or -not $correctName) {
    throw "Safety check refused to remove the staging directory: $resolved"
  }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}

Assert-Command "git"
Assert-Command "robocopy"
if (-not $SkipChecks) { Assert-Command "npm.cmd" }

if ($RepositoryUrl -notmatch '^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?:\.git)?$') {
  throw "Only GitHub HTTPS URLs in the form https://github.com/owner/repository.git are allowed."
}
if ($Branch -notmatch '^[A-Za-z0-9._/-]+$' -or $Branch.Contains("..")) {
  throw "Invalid branch name: $Branch"
}
if (-not $AuthorName.Trim() -or $AuthorEmail -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') {
  throw "Provide valid -AuthorName and -AuthorEmail values."
}

$uploadFiles = Get-ChildItem -LiteralPath $sourceRoot -Recurse -File -Force |
  Where-Object { Test-IsUploadCandidate $_ }
$oversized = $uploadFiles | Where-Object { $_.Length -gt 95MB }
if ($oversized) {
  $details = $oversized | ForEach-Object {
    $relativePath = $_.FullName.Substring($sourceRoot.TrimEnd('\').Length).TrimStart('\', '/')
    "- $relativePath ($([math]::Round($_.Length / 1MB, 2)) MiB)"
  }
  throw "Files near GitHub's 100 MiB limit were found:`n$($details -join "`n")"
}

$totalBytes = ($uploadFiles | Measure-Object Length -Sum).Sum
Write-Host "Source: $sourceRoot"
Write-Host "Repository: $RepositoryUrl ($Branch)"
Write-Host "Upload set: $($uploadFiles.Count) files, $([math]::Round($totalBytes / 1MB, 2)) MiB"

if (-not $SkipChecks) {
  Write-Host "`n[1/5] Validating the project..." -ForegroundColor Cyan
  & npm.cmd run check
  if ($LASTEXITCODE -ne 0) { throw "npm run check failed." }
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw "npm run build failed." }
}

try {
  Write-Host "`n[2/5] Verifying and cloning the target branch..." -ForegroundColor Cyan
  Invoke-Git -Arguments @("ls-remote", "--exit-code", "--heads", $RepositoryUrl, "refs/heads/$Branch") | Out-Null
  Invoke-Git -Arguments @(
    "clone", "--branch", $Branch, "--single-branch", "--no-tags", $RepositoryUrl, $stagingRoot
  ) | Out-Null

  $resolvedStaging = [IO.Path]::GetFullPath($stagingRoot)
  if (-not $resolvedStaging.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw "The staging directory is outside the system temporary directory."
  }

  # Remove generated/private paths that might already be tracked remotely.
  # Every target is resolved under the verified staging directory.
  foreach ($directoryName in ($excludedDirectories | Where-Object { $_ -ne ".git" })) {
    $excludedTarget = [IO.Path]::GetFullPath((Join-Path $resolvedStaging $directoryName))
    if (-not $excludedTarget.StartsWith($resolvedStaging, [StringComparison]::OrdinalIgnoreCase)) {
      throw "Safety check refused to clean: $excludedTarget"
    }
    if (Test-Path -LiteralPath $excludedTarget) {
      Remove-Item -LiteralPath $excludedTarget -Recurse -Force
    }
  }
  Get-ChildItem -LiteralPath $resolvedStaging -Recurse -File -Force |
    Where-Object {
      $_.Name -eq ".env" -or ($_.Name -like ".env.*" -and $_.Name -ne ".env.example")
    } |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }

  Write-Host "`n[3/5] Synchronizing the complete project..." -ForegroundColor Cyan
  $robocopyArguments = @(
    $sourceRoot,
    $stagingRoot,
    "/MIR",
    "/COPY:DAT",
    "/DCOPY:DAT",
    "/R:2",
    "/W:1",
    "/XJ",
    "/NP",
    "/NFL",
    "/NDL",
    "/XD"
  ) + $excludedDirectories + @(
    "/XF",
    ".env",
    ".env.*"
  )
  & robocopy @robocopyArguments | Out-Host
  $robocopyExitCode = $LASTEXITCODE
  if ($robocopyExitCode -ge 8) {
    throw "Robocopy exited with code $robocopyExitCode."
  }
  if (Test-Path -LiteralPath (Join-Path $sourceRoot ".env.example")) {
    Copy-Item -LiteralPath (Join-Path $sourceRoot ".env.example") -Destination $stagingRoot -Force
  }

  Invoke-Git -WorkingDirectory $stagingRoot -Arguments @("config", "core.autocrlf", "false") | Out-Null
  Invoke-Git -WorkingDirectory $stagingRoot -Arguments @("config", "core.safecrlf", "false") | Out-Null
  Invoke-Git -WorkingDirectory $stagingRoot -Arguments @("config", "user.name", $AuthorName) | Out-Null
  Invoke-Git -WorkingDirectory $stagingRoot -Arguments @("config", "user.email", $AuthorEmail) | Out-Null
  Invoke-Git -WorkingDirectory $stagingRoot -Arguments @("add", "--all") | Out-Null

  $status = Get-GitValue -WorkingDirectory $stagingRoot -Arguments @("status", "--short")
  if (-not $status) {
    Write-Host "No changes: the target repository already matches the project." -ForegroundColor Green
    return
  }

  Write-Host "`n[4/5] Changes that will be committed:" -ForegroundColor Cyan
  $statusLines = $status -split "`r?`n"
  $statusLines | Select-Object -First 80 | ForEach-Object { Write-Host $_ }
  if ($statusLines.Count -gt 80) {
    Write-Host "... and $($statusLines.Count - 80) more changed paths"
  }
  Invoke-Git -WorkingDirectory $stagingRoot -Arguments @("diff", "--cached", "--shortstat") | Out-Null

  if (-not $Push) {
    Write-Host "`nDry run complete: nothing was sent to GitHub." -ForegroundColor Yellow
    Write-Host "To upload, run:`n  .\publish-to-github.ps1 -Push"
    return
  }

  if (-not $Yes) {
    Write-Host "`nA normal commit will be added on top of current $Branch; force push is never used." -ForegroundColor Yellow
    $confirmation = Read-Host "Type UPLOAD to send the changes to $RepositoryUrl"
    if ($confirmation -cne "UPLOAD") {
      Write-Host "Upload cancelled."
      return
    }
  }

  Write-Host "`n[5/5] Committing and pushing..." -ForegroundColor Cyan
  Invoke-Git -WorkingDirectory $stagingRoot -Arguments @("commit", "-m", $CommitMessage) | Out-Null
  Invoke-Git -WorkingDirectory $stagingRoot -Arguments @("push", "origin", "HEAD:$Branch") | Out-Null

  $localHead = Get-GitValue -WorkingDirectory $stagingRoot -Arguments @("rev-parse", "HEAD")
  $remoteOutput = @()
  $remoteExitCode = -1
  $previousErrorPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $remoteOutput = & git @gitCommon ls-remote $RepositoryUrl "refs/heads/$Branch" 2>&1
    $remoteExitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousErrorPreference
  }
  if ($remoteExitCode -ne 0) { throw "Could not verify the remote HEAD after push." }
  $remoteLine = $remoteOutput | Select-Object -First 1
  $remoteHead = ($remoteLine -split '\s+')[0]
  if ($remoteHead -ne $localHead) {
    throw "Push completed, but the remote HEAD does not match the local commit."
  }

  $webRepository = $RepositoryUrl -replace '\.git$', ''
  Write-Host "`nDone: $webRepository/commit/$localHead" -ForegroundColor Green
}
finally {
  if ($KeepStaging) {
    Write-Host "Staging kept at: $stagingRoot"
  }
  else {
    Remove-StagingSafely
  }
}
