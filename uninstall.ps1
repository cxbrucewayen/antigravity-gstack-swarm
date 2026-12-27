#!/usr/bin/env pwsh
param([string[]]$Hosts = @("agy"))
$ErrorActionPreference = "Stop"
& node (Join-Path $PSScriptRoot "scripts\hosts.mjs") uninstall --hosts ($Hosts -join ",")
if ($LASTEXITCODE -ne 0) { throw "Uninstall failed. Check managed file conflicts." }
