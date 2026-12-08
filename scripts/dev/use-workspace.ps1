# Dot-source once in the current shell before development or targeted checks.
$workspaceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$runRoot = Join-Path $workspaceRoot 'tmp\run'
New-Item -ItemType Directory -Path $runRoot -Force | Out-Null
$env:TEMP = $runRoot
$env:TMP = $runRoot
$env:TMPDIR = $runRoot
$env:npm_config_cache = 'E:\tool\cache\npm'
$env:PLAYWRIGHT_BROWSERS_PATH = 'E:\tool\cache\playwright'
# Project data/model configuration is read from its own ignored .env.
