#!/usr/bin/env pwsh
<#
.SYNOPSIS
  Windows installer for Antigravity, Codex CLI and Claude Code (-Hosts auto or a comma-separated list).
  Clones/updates garrytan/gstack, installs Bun & jq if missing, compiles native binaries + 66 skills
  with the 9-specialist Review Army unlocked, deploys the global Antigravity plugin & enforced hooks,
  and runs `gstack doctor`.
#>
param(
  [string]$GstackRepoUrl = "https://github.com/garrytan/gstack.git",
  [switch]$SkipBrowserDownload,
  [string[]]$Hosts = @("agy"),
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$HomeDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
$GstackDest = if ($env:GSTACK_ROOT) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:GSTACK_ROOT) } else { Join-Path $HomeDir ".gemini\gstack" }
$PluginDest = Join-Path $HomeDir ".gemini\config\plugins\gstack-swarm"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js (>= 20) is required. Install from https://nodejs.org/"
}
$HostTool = Join-Path $RepoRoot "scripts\hosts.mjs"
$PlanArgs = @("plan", "--hosts", ($Hosts -join ","))
if ($DryRun) { $PlanArgs += "--dry-run" }
$Plan = & node $HostTool @PlanArgs
if ($LASTEXITCODE -ne 0) { throw "Host preflight failed; nothing installed." }
if ($DryRun) { $Plan; return }
$Mode, $Selected = $Plan -split ':', 2
$InstallAgy = ($Selected -split ',') -contains 'agy'
function Install-NativeSkills {
  & node $HostTool deploy --hosts $Selected
  if ($LASTEXITCODE -ne 0) { throw "Native skill installation failed." }
}
if ($Mode -eq 'reuse') {
  Write-Host "Reusing $GstackDest; preserving Antigravity and existing launchers."
  $Selected = (($Selected -split ',') | Where-Object { $_ -ne 'agy' }) -join ','
  Install-NativeSkills
  return
}
if ($Mode -ne 'bootstrap') { throw "Invalid installation plan." }

Write-Host "==> [1/6] Checking Windows prerequisites (Node.js, Git Bash, Bun, jq)..." -ForegroundColor Cyan
$StageRuntime = Join-Path $RepoRoot "scripts\stage-runtime.mjs"
& node $StageRuntime check $GstackDest $PluginDest
if ($LASTEXITCODE -ne 0) { throw "Runtime compatibility check failed; nothing installed." }
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw "Git for Windows (with Git Bash) is required. Install from https://git-scm.com/"
}

$GitExe = (Get-Command git).Source
$GitRoot = Split-Path -Parent (Split-Path -Parent $GitExe)
$GitBash = Join-Path $GitRoot "bin\bash.exe"
if (-not (Test-Path $GitBash)) {
  foreach ($cand in @("C:\Program Files\Git\bin\bash.exe", "D:\Program Files\Git\bin\bash.exe")) {
    if (Test-Path $cand) { $GitBash = $cand; break }
  }
}
if (-not (Test-Path $GitBash)) {
  throw "Could not find Git Bash (bash.exe). Ensure Git for Windows is installed."
}
Write-Host "    Found Git Bash: $GitBash"

$NpmPrefix = (npm config get prefix).Trim()
$env:PATH = "$NpmPrefix;$HomeDir\.bun\bin;$env:PATH"
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
  Write-Host "    Installing Bun via npm..."
  npm install -g bun
}
Write-Host "    Bun version: $(bun --version)"

Write-Host "==> [2/6] Cloning or updating garrytan/gstack in $GstackDest..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $GstackDest) | Out-Null
if (Test-Path (Join-Path $GstackDest ".git")) {
  git -C $GstackDest pull --ff-only
} else {
  git clone --depth 1 $GstackRepoUrl $GstackDest
}
if ($LASTEXITCODE -ne 0) { throw "GStack checkout failed." }

Write-Host "==> [3/6] Injecting Antigravity Full-Tier Host, Swarm Lock Engine & Windows Shims..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path (Join-Path $GstackDest "bin-shim") | Out-Null
$StageMode = if ($InstallAgy) { "generator" } else { "copy" }
& node $StageRuntime $StageMode $GstackDest $PluginDest
if ($LASTEXITCODE -ne 0) { throw "Shared runtime copy failed." }
Copy-Item -Force (Join-Path $RepoRoot "runtime\bin-shim\bun") (Join-Path $GstackDest "bin-shim\bun")

# Install global `gstack` PowerShell & CMD launchers onto PATH (npm global prefix)
foreach ($launcher in @("gstack.ps1", "gstack.cmd")) {
  $dest = Join-Path $NpmPrefix $launcher
  if (-not (Test-Path -LiteralPath $dest)) {
    Copy-Item -Force (Join-Path $RepoRoot "runtime\bin\$launcher") $dest
  }
}

# Ensure jq.exe is available in bin-shim if not already on PATH
if (-not (Get-Command jq -ErrorAction SilentlyContinue)) {
  $jqDest = Join-Path $GstackDest "bin-shim\jq.exe"
  if (-not (Test-Path $jqDest)) {
    Write-Host "    Downloading jq-1.7.1 for Git Bash JSON pipelines..."
    Invoke-WebRequest -Uri "https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-windows-amd64.exe" -OutFile $jqDest
  }
}

# Shim real python3 if python.exe exists (avoids Microsoft Store python3 stub in Git Bash)
$realPy = (Get-Command python -ErrorAction SilentlyContinue)?.Source
if ($realPy -and ($realPy -notmatch "WindowsApps")) {
  $msysPy = "/" + ($realPy.Substring(0,1).ToLower()) + ($realPy.Substring(2) -replace '\\','/')
  Set-Content -Path (Join-Path $GstackDest "bin-shim\python3") -Value "#!/usr/bin/env bash`nexec `"$msysPy`" `"`$@`"`n" -NoNewline
}

Write-Host "==> [4/6] Installing gstack dependencies & compiling native binaries + 64 upstream skills..." -ForegroundColor Cyan
Push-Location $GstackDest
try {
  bun install
  if ($LASTEXITCODE -ne 0) { throw "Bun install failed." }
  $env:GSTACK_GIT_BASH = $GitBash
  $env:GSTACK_SETUP_RUNNING = "1"
  $env:GSTACK_SETUP_SKIP_CSO_BUILD = "1"
  $msysRoot = "/" + ($GstackDest.Substring(0,1).ToLower()) + ($GstackDest.Substring(2) -replace '\\','/')
  $msysNpm  = "/" + ($NpmPrefix.Substring(0,1).ToLower()) + ($NpmPrefix.Substring(2) -replace '\\','/')

  if (-not (Test-Path (Join-Path $GstackDest ".gstack-installed-hosts"))) {
    Set-Content -LiteralPath (Join-Path $GstackDest ".gstack-installed-hosts") -Value ($Selected -replace ',', "`n")
  }
  & $GitBash -lc "
    set -e
    export PATH='$msysRoot/bin-shim:${msysNpm}:$msysRoot/bin:'`$PATH
    cd '$msysRoot'
    bash scripts/build.sh
    bun run build:diagram-render
    if bash scripts/build-cso.sh 2>/dev/null; then
      printf 'complete\n' > browse/dist/.build-complete
      echo '    Native CSO security launcher compiled via MSVC!'
    else
      echo '    MSVC C++ workload not detected — skipping optional native CSO launcher (static skills remain active).'
    fi
  "
  if ($LASTEXITCODE -ne 0) { throw "GStack build failed." }
  if ($InstallAgy) {
    bun --no-env-file --config=NUL scripts/gen-skill-docs.ts --host agy
    if ($LASTEXITCODE -ne 0) { throw "Antigravity skill generation failed." }
  }
  if (-not $SkipBrowserDownload) {
    npx playwright install chromium
  }
} finally {
  Pop-Location
}

Write-Host "==> [5/6] Publishing managed packages..." -ForegroundColor Cyan
Install-NativeSkills
if (-not $InstallAgy) { return }
$PluginSkillsDir = Join-Path $PluginDest "skills"

# Register in ~/.gstack/installs.tsv
$msysPluginSkills = "/" + ($PluginSkillsDir.Substring(0,1).ToLower()) + ($PluginSkillsDir.Substring(2) -replace '\\','/')
& $GitBash -lc "
  set -e
  cd '$msysRoot'
  . bin/gstack-state-root.sh
  . bin/gstack-install-registry.sh
  gstack_state_root_select
  GSTACK_STATE_ROOT=`"`$_gstack_sr_root`"
  VER=`"`$(tr -d '\r\n' < VERSION)`"
  gstack_install_registry_upsert 'agy' 'global' '-' '$msysPluginSkills' '$msysRoot' '$msysRoot' `"`$VER`" 'true' 'committed'
"

if ($LASTEXITCODE -ne 0) { throw "Registry update failed." }
Write-Host "==> [6/6] Running verification tests & gstack doctor..." -ForegroundColor Cyan
Push-Location $RepoRoot
try {
  node --test tests/*.test.mjs
  if ($LASTEXITCODE -ne 0) { throw "Verification tests failed." }
} finally {
  Pop-Location
}
& node (Join-Path $GstackDest "bin\gstack-dispatch.mjs") doctor
if ($LASTEXITCODE -ne 0) { throw "GStack doctor failed." }
Write-Host "`nSUCCESS! Antigravity GStack Swarm (66 skills + native binaries + enforced Zero-Trust hooks) is live!" -ForegroundColor Green
