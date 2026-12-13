# Toni's weekly run: wakes Docker and the database, then plans, builds and
# schedules the coming week (src/cli/toniWeek.ts).
#
#   powershell -File server\scripts\toni-week.ps1            run it now
#   powershell -File server\scripts\toni-week.ps1 -Install   set up the Windows task
#
# The task runs Saturday and Sunday at 10:00 and, if the PC was off, as soon as
# it can. The Sunday run retries whatever Saturday could not finish; a second
# run on a finished week does nothing.
#
#   powershell -File ... -Languages            the week's translated videos
#   powershell -File ... -Languages -Install   a daily task for them, to 12 Nov
param([switch]$Install, [switch]$Languages)

$ErrorActionPreference = 'Stop'
$TaskName = 'Toni Weekly Videos'
$LanguageTask = 'Toni Language Videos'
$LanguageWeek = '2026-11-09'
$Server = Split-Path -Parent $PSScriptRoot
$Logs = Join-Path $Server '..\businesses\curiosity-chronicles\video\plans\logs'

if ($Install -and $Languages) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Languages"
  $trigger = New-ScheduledTaskTrigger -Daily -At 16:00
  $trigger.EndBoundary = '2026-11-12T23:59:00'
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 6) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $LanguageTask -Action $action -Trigger $trigger -Settings $settings -Description 'Translates, builds and schedules the Curiosity Chronicles videos in Afrikaans, Southern Sotho and isiZulu.' -Force | Out-Null
  Write-Output "installed: $LanguageTask"
  exit 0
}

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

# A failed run used to sit unread in the log for weeks. Now it says so on screen.
# A tray balloon needs nothing installed; it shows when the task runs as the signed-in user.
function Notify($text) {
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $tip = New-Object System.Windows.Forms.NotifyIcon
    $tip.Icon = [System.Drawing.SystemIcons]::Warning
    $tip.Visible = $true
    $tip.ShowBalloonTip(15000, "Curiosity Chronicles: Toni needs you", $text, [System.Windows.Forms.ToolTipIcon]::Warning)
    Start-Sleep -Seconds 16
    $tip.Dispose()
  } catch { Say "could not show a notification: $_" }
}
function Fail($why) { Say $why; Notify "$why. See $log"; exit 1 }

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
    if ((Get-Date) -gt $deadline) { Fail 'Docker did not start' }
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
if ($LASTEXITCODE -ne 0) { Fail 'the database would not start' }
Start-Sleep -Seconds 5

Set-Location $Server
# Google's token server takes over a second to answer a connect from this network;
# Node gives up on each address after 250 ms, so every upload failed with "fetch failed".
$env:NODE_OPTIONS = '--network-family-autoselection-attempt-timeout=2000'
Say 'running'
$run = if ($Languages) { "src/cli/toniLanguage.ts $LanguageWeek" } else { 'src/cli/toniWeek.ts' }
& cmd /c "npx tsx --env-file=../.env $run >> `"$log`" 2>&1"
$code = $LASTEXITCODE
if (-not $Languages) {
  # Sunday's news video: proposes on the first run, reminds until the owner
  # approves, and builds once approved. It never publishes unapproved.
  Say 'news'
  & cmd /c "npx tsx --env-file=../.env src/cli/toniNews.ts >> `"$log`" 2>&1"
  if ($LASTEXITCODE -ne 0) { Say 'the news step failed'; if ($code -eq 0) { $code = 1 } }
}
Say "finished with exit $code"
if ($code -ne 0) {
  $statusFile = Join-Path $Server "..usinessescuriosity-chroniclesideoplansstatus.json"
  $why = "the weekly run had problems"
  if (Test-Path $statusFile) {
    $st = Get-Content $statusFile -Raw | ConvertFrom-Json
    $why = if ($st.reconnect) { "YouTube needs reconnecting in the dashboard - nothing can upload" } else { "planned $($st.planned) of $($st.of) videos; $($st.problems.Count) problem(s)" }
  }
  Notify "$why. Open the dashboard or $log"
}
exit $code
