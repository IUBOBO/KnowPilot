param([ValidateSet('start','stop','status')][string]$Action = 'status')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'use-workspace.ps1')
$pgBin = 'E:\tool\apps\postgresql-18.7\bin'
$qdExe = 'E:\tool\apps\qdrant-1.20.3\qdrant.exe'
$pgData = Join-Path $workspaceRoot 'data\postgres'
$serviceDir = Join-Path $workspaceRoot 'data\services'
$logDir = Join-Path $workspaceRoot 'tmp\services'
New-Item -ItemType Directory -Force -Path $serviceDir,$logDir | Out-Null
$qdPidPath = Join-Path $serviceDir 'qdrant.pid'
$qdConfig = Join-Path $serviceDir 'qdrant.yaml'
$credentialPath = Join-Path $serviceDir 'postgres.json'
function Get-QdrantProcess {
    if (Test-Path -LiteralPath $qdPidPath) {
        $candidate = Get-Process -Id ([int](Get-Content -LiteralPath $qdPidPath)) -ErrorAction SilentlyContinue
        if ($candidate -and $candidate.Path -eq $qdExe) { return $candidate }
    }
    return $null
}
if ($Action -eq 'start') {
    if (-not (Test-Path -LiteralPath $credentialPath)) {
        $password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)).ToLowerInvariant()
        @{user='knowpilot_owner';password=$password;host='127.0.0.1';port=18432;database='postgres'} | ConvertTo-Json | Set-Content -LiteralPath $credentialPath -Encoding utf8
    }
    $credential = Get-Content -LiteralPath $credentialPath -Raw | ConvertFrom-Json
    if (-not (Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION'))) {
        $passwordFile = Join-Path $logDir 'init-password'
        [IO.File]::WriteAllText($passwordFile,$credential.password)
        try {
            & "$pgBin\initdb.exe" -D $pgData -U $credential.user --pwfile=$passwordFile --auth=scram-sha-256 --encoding=UTF8 --locale=C
            if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL initialization failed' }
        } finally { [IO.File]::Delete($passwordFile) }
        @"
listen_addresses = '127.0.0.1'
port = 18432
max_connections = 24
shared_buffers = '32MB'
work_mem = '2MB'
maintenance_work_mem = '32MB'
max_parallel_workers = 2
max_worker_processes = 4
timezone = 'UTC'
"@ | Add-Content -LiteralPath (Join-Path $pgData 'postgresql.conf') -Encoding utf8
    }
    & "$pgBin\pg_ctl.exe" status -D $pgData *> $null
    if ($LASTEXITCODE -ne 0) {
        & "$pgBin\pg_ctl.exe" start -D $pgData -l (Join-Path $logDir 'postgres.log') -w -t 30
        if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL startup failed; see tmp/services/postgres.log' }
    }
    if (-not (Get-QdrantProcess)) {
        $storagePath = (Join-Path $workspaceRoot 'data\qdrant').Replace('\','/')
        @"
log_level: WARN
storage:
  storage_path: '$storagePath/storage'
  snapshots_path: '$storagePath/snapshots'
  on_disk_payload: true
  performance:
    max_search_threads: 1
    max_optimization_threads: 1
service:
  host: 127.0.0.1
  http_port: 16333
  grpc_port: 16334
  max_workers: 1
telemetry_disabled: true
cluster:
  enabled: false
"@ | Set-Content -LiteralPath $qdConfig -Encoding utf8
        $process = Start-Process -FilePath $qdExe -ArgumentList @('--config-path',('"'+$qdConfig+'"'),'--disable-telemetry') -WorkingDirectory (Join-Path $workspaceRoot 'data/qdrant') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDir 'qdrant.log') -RedirectStandardError (Join-Path $logDir 'qdrant-error.log') -PassThru
        $process.Id | Set-Content -LiteralPath $qdPidPath
    }
}
if ($Action -eq 'stop') {
    $qdProcess = Get-QdrantProcess
    if ($qdProcess) { Stop-Process -Id $qdProcess.Id; $qdProcess.WaitForExit() }
    if (Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION')) {
        & "$pgBin\pg_ctl.exe" stop -D $pgData -m fast -w -t 30
        if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL stop failed' }
    }
}
& "$pgBin\pg_isready.exe" -h 127.0.0.1 -p 18432
$qdRunning = Get-QdrantProcess
Write-Output ('Qdrant process: ' + [bool]$qdRunning)
Write-Output 'Service data: data/postgres, data/qdrant; logs: tmp/services'
