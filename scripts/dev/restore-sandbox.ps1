param([ValidateSet('start','stop')][string]$Action='start',[ValidatePattern('^restore-service(-[a-z0-9]+)?$')][string]$Name='restore-service',[ValidateRange(16400,16990)][int]$HttpPort=16433)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'use-workspace.ps1')
$restoreRoot=[IO.Path]::GetFullPath((Join-Path $workspaceRoot ('tmp/'+$Name)))
$allowedRoot=[IO.Path]::GetFullPath((Join-Path $workspaceRoot 'tmp'))+[IO.Path]::DirectorySeparatorChar
if(!$restoreRoot.StartsWith($allowedRoot,[StringComparison]::OrdinalIgnoreCase)){throw '恢复服务目录超出 tmp。'}
$executable='E:\tool\apps\qdrant-1.20.3\qdrant.exe'
$pidFile=Join-Path $restoreRoot 'process.json'
if($Action -eq 'stop'){
 if(!(Test-Path -LiteralPath $pidFile)){return}
 $state=Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
 $candidate=Get-Process -Id $state.pid -ErrorAction SilentlyContinue
 if(!$candidate){return}
 $info=Get-CimInstance Win32_Process -Filter ('ProcessId='+$candidate.Id)
 if($candidate.Path -ne $executable -or $candidate.StartTime.ToUniversalTime().Ticks -ne ([datetime]$state.startedAt).ToUniversalTime().Ticks -or !$info.CommandLine.Contains($restoreRoot)){throw '恢复服务进程身份不符，未停止。'}
 Stop-Process -Id $candidate.Id;$candidate.WaitForExit();Write-Output '仅隔离恢复 Qdrant 已停止，原实例未改动。';return
}
if(Get-NetTCPConnection -LocalPort $HttpPort -State Listen -ErrorAction SilentlyContinue){throw '指定恢复端口已占用，未启动任何实例。'}
New-Item -ItemType Directory -Path $restoreRoot -Force | Out-Null
$config=Join-Path $restoreRoot 'config.yaml'
$storage=(Join-Path $restoreRoot 'storage').Replace('\','/')
$snapshots=(Join-Path $restoreRoot 'snapshots').Replace('\','/')
@"
log_level: WARN
telemetry_disabled: true
storage:
  storage_path: '$storage'
  snapshots_path: '$snapshots'
  performance:
    max_search_threads: 1
service:
  host: 127.0.0.1
  http_port: $HttpPort
  grpc_port: $($HttpPort+1)
"@ | Set-Content -LiteralPath $config -Encoding utf8NoBOM
$process=Start-Process -FilePath $executable -ArgumentList @('--config-path',('"'+$config+'"'),'--disable-telemetry') -WorkingDirectory $restoreRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $restoreRoot 'output.log') -RedirectStandardError (Join-Path $restoreRoot 'error.log') -PassThru
@{pid=$process.Id;startedAt=$process.StartTime.ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $pidFile
Write-Output ('仅启动 tmp 内的空白隔离恢复服务：http://127.0.0.1:'+$HttpPort+'；未触碰原 16333 实例。')
