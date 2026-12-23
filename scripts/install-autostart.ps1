# Start the 997 Garage Explorer server whenever you log on to this PC.
#
# Creates a scheduled task "997 Garage Explorer" for the current user only (no
# administrator rights, no password stored). It runs scripts\start-explorer.vbs,
# which starts `node app\server\server.mjs` hidden and logs to state\server.log.
# The server serves app\dist, so run `npm run build --prefix app` after updating the app.
#
#   Install:  powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
#   Remove:   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$name = '997 Garage Explorer'
$root = Split-Path -Parent $PSScriptRoot

if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Removed the scheduled task '$name'. A server that is running keeps running until you log off."
    return
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'node is not on PATH.' }
if (-not (Test-Path (Join-Path $root 'app\dist\index.html'))) {
    throw 'app\dist is missing. Run: npm run build --prefix app'
}

$vbs = Join-Path $PSScriptRoot 'start-explorer.vbs'
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description 'Serves the 997 Garage Explorer on http://127.0.0.1:8997 (local only).' -Force | Out-Null
Start-ScheduledTask -TaskName $name
Write-Host "Installed '$name'. It starts at every logon and is running now: http://127.0.0.1:8997/"
