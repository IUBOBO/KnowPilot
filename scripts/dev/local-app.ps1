param([ValidateSet('start','stop','status')][string]$Action='status')
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'use-workspace.ps1')
$statePath=Join-Path $workspaceRoot 'tmp/services/app.json'
$entry=Join-Path $workspaceRoot 'apps/server/src/index.ts'
$envFile=Join-Path $workspaceRoot '.env'
$requestPath=Join-Path $workspaceRoot 'tmp/operations/checkpoint-request.json'
$readyPath=Join-Path $workspaceRoot 'tmp/operations/checkpoint-ready.json'
New-Item -ItemType Directory -Force -Path (Split-Path $statePath),(Split-Path $requestPath) | Out-Null
function Get-ApplicationProcess {
 if(!(Test-Path -LiteralPath $statePath)){return $null}
 $state=Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
 $candidate=Get-Process -Id $state.pid -ErrorAction SilentlyContinue
 if(!$candidate){return $null}
 $info=Get-CimInstance Win32_Process -Filter ('ProcessId='+$candidate.Id)
 if($candidate.StartTime.ToUniversalTime().Ticks -ne ([datetime]$state.startedAt).ToUniversalTime().Ticks -or !$info.CommandLine.Contains($entry)){
  throw '记录的进程身份已变化，未控制此进程。'
 }
 return $candidate
}
$app=Get-ApplicationProcess
if($Action -eq 'start' -and !$app){
 if(Test-Path -LiteralPath $requestPath){throw '备份维护栅栏仍存在，请先确认备份进程状态。'}
 & (Join-Path $PSScriptRoot 'local-services.ps1') -Action start
 if($LASTEXITCODE -ne 0){throw '本地数据库服务未就绪。'}
 $node=(Get-Command node).Source
 $app=Start-Process -FilePath $node -ArgumentList @('--env-file',('"'+$envFile+'"'),'--import','tsx',('"'+$entry+'"')) -WorkingDirectory $workspaceRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $workspaceRoot 'tmp/services/app.log') -RedirectStandardError (Join-Path $workspaceRoot 'tmp/services/app-error.log') -PassThru
 @{pid=$app.Id;startedAt=$app.StartTime.ToUniversalTime().ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding utf8
 $readyDeadline=(Get-Date).AddSeconds(60);$isReady=$false
 while((Get-Date) -lt $readyDeadline){
  $app.Refresh();if($app.HasExited){throw '应用启动失败，请查看 tmp/services/app-error.log。'}
  try{$health=Invoke-RestMethod -Uri 'http://127.0.0.1:3000/health/ready' -TimeoutSec 2;if($health.ready){$isReady=$true;break}}catch{}
  Start-Sleep -Milliseconds 250
 }
 if(!$isReady){throw '应用尚未就绪，请检查 tmp/services 日志。'}
 Write-Output '应用已就绪：http://127.0.0.1:3000；日志位于 tmp/services。'
}
if($Action -eq 'stop' -and $app){
 if(Test-Path -LiteralPath $requestPath){throw '已有协调备份请求，未中断它。'}
 $checkpoint=[guid]::NewGuid().ToString()
 @{version=1;id=$checkpoint} | ConvertTo-Json | Set-Content -LiteralPath $requestPath -Encoding utf8NoBOM
 try{
  $deadline=(Get-Date).AddSeconds(180);$confirmed=$false
  while((Get-Date) -lt $deadline){
   if(Test-Path -LiteralPath $readyPath){$ready=Get-Content -LiteralPath $readyPath -Raw | ConvertFrom-Json;if($ready.id -eq $checkpoint -and $ready.pid -eq $app.Id){$confirmed=$true;break}}
   Start-Sleep -Milliseconds 250
  }
  if(!$confirmed){throw '未取得协调检查点，未强制终止应用。'}
  $verified=Get-ApplicationProcess
  if($verified){Stop-Process -Id $verified.Id;$verified.WaitForExit()}
  Write-Output '应用已完成任务收拢并停止；PostgreSQL 与 Qdrant 保持运行。'
 }finally{
  if((Get-Content -LiteralPath $requestPath -Raw | ConvertFrom-Json).id -eq $checkpoint){Remove-Item -LiteralPath $requestPath}
 }
}
if($Action -eq 'status'){Write-Output ('应用进程运行中：'+[bool]$app)}
