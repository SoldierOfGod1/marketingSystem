# Toni's weekly run: wakes Docker and the database, then plans, builds and
# schedules the coming week (src/cli/toniWeek.ts).
#
#   powershell -File server\scripts\toni-week.ps1            run it now
#   powershell -File server\scripts\toni-week.ps1 -Install   set up the Windows task
#
# The task runs Saturday and Sunday at 10:00 and, if the PC was off, as soon as
# it can. The Sunday run retries whatever Saturday could not finish; a second
# run on a finished week does nothing.
param([switch]$Install)

$ErrorActionPreference = 'Stop'
$TaskName = 'Toni Weekly Videos'
$Server = Split-Path -Parent $PSScriptRoot
$Logs = Join-Path $Server '..\businesses\curiosity-chronicles\video\plans\logs'

if ($Install) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Saturday, Sunday -At 10:00
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 6) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description 'Plans, builds and schedules the next week of Curiosity Chronicles videos.' -Force | Out-Null
  Write-Output "installed: $TaskName"
  exit 0
}

New-Item -ItemType Directory -Force -Path $Logs | Out-Null
$log = Join-Path $Logs ("run-{0}.log" -f (Get-Date -Format 'yyyy-MM-dd-HHmm'))

function Say($line) { "$(Get-Date -Format s) $line" | Tee-Object -FilePath $log -Append }

function Test-Docker {
  $ErrorActionPreference = 'Continue'
  docker info --format '{{.ServerVersion}}' *> $null
  return $LASTEXITCODE -eq 0
}

if (-not (Test-Docker)) {
  Say 'starting Docker'
  Start-Process 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
  $deadline = (Get-Date).AddMinutes(5)
  while (-not (Test-Docker)) {
    if ((Get-Date) -gt $deadline) { Say 'Docker did not start'; exit 1 }
    Start-Sleep -Seconds 5
  }
}
# Docker answers before it is ready to start containers, so try for a while.
$ErrorActionPreference = 'Continue'
foreach ($try in 1..24) {
  docker start marketing-pg *> $null
  if ($LASTEXITCODE -eq 0) { break }
  Start-Sleep -Seconds 5
}
if ($LASTEXITCODE -ne 0) { Say 'the database would not start'; exit 1 }
Start-Sleep -Seconds 5

Set-Location $Server
Say 'running'
& cmd /c "npx tsx --env-file=../.env src/cli/toniWeek.ts >> `"$log`" 2>&1"
$code = $LASTEXITCODE
Say "finished with exit $code"
exit $code
