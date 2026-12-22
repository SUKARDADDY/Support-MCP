# Machine-wide lock around the technician-app job's install and end-to-end steps (PowerShell 7, Windows).
#
# The end-to-end run uses fixed ports (the relay on 8787, the WebView2 debug port 9222), so two jobs on one
# machine must not run it at the same time, even as different Windows users. A machine that runs several jobs
# at once sets CI_E2E_LOCK_FILE to a lock file path that every runner user can create or read. With it unset,
# both modes print one line and do nothing.
#
#   ci-e2e-lock.ps1 -Acquire    waits for the lock, then returns while a hidden helper process holds it
#   ci-e2e-lock.ps1 -Release    tells the helper to let go (run it with `if: always()`)
#
# The lock is the file itself, opened with no sharing. Windows closes the handle when the holder exits for any
# reason, so a crashed or killed job cannot leave it locked. The helper also exits when the job's
# Runner.Worker process ends, in case the release step never runs.
[CmdletBinding(DefaultParameterSetName = 'Acquire')]
param(
    [Parameter(ParameterSetName = 'Acquire', Mandatory)] [switch]$Acquire,
    [Parameter(ParameterSetName = 'Release', Mandatory)] [switch]$Release,
    [Parameter(ParameterSetName = 'Hold', Mandatory)] [switch]$Hold,
    [Parameter(ParameterSetName = 'Acquire')] [double]$TimeoutMinutes = 30,
    # The process whose exit releases the lock. Found by walking up to Runner.Worker when not given.
    [Parameter(ParameterSetName = 'Acquire')] [Parameter(ParameterSetName = 'Hold')] [int]$OwnerPid = 0,
    [string]$StateDir = (Join-Path ($env:RUNNER_TEMP ? $env:RUNNER_TEMP : [IO.Path]::GetTempPath()) 'ci-e2e-lock')
)
$ErrorActionPreference = 'Stop'
$lockFile = $env:CI_E2E_LOCK_FILE
$readyFile = Join-Path $StateDir 'ready'
$releaseFile = Join-Path $StateDir 'release'
$pidFile = Join-Path $StateDir 'holder.pid'

if ($Hold) {
    # The helper. It writes 'ok' to the ready file once it holds the lock, or 'error: ...' if it cannot.
    $owner = if ($OwnerPid) { Get-Process -Id $OwnerPid -ErrorAction SilentlyContinue }
    $stream = $null
    try {
        while (-not $stream) {
            if (Test-Path -LiteralPath $releaseFile) { exit 0 }
            if ($owner -and $owner.HasExited) { exit 0 }
            try {
                # Read access is enough for an exclusive open, so the file needs no write permission for other users.
                $stream = [IO.File]::Open($lockFile, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::Read, [IO.FileShare]::None)
            } catch [IO.IOException] {
                # 32 is ERROR_SHARING_VIOLATION: another job holds the file. Anything else is a real fault.
                if (($_.Exception.HResult -band 0xFFFF) -ne 32) { throw }
                Start-Sleep -Milliseconds 500
            }
        }
        Set-Content -LiteralPath $readyFile -Value 'ok'
        while (-not (Test-Path -LiteralPath $releaseFile)) {
            if ($owner) { if ($owner.WaitForExit(1000)) { break } } else { Start-Sleep -Seconds 1 }
        }
    } catch {
        Set-Content -LiteralPath $readyFile -Value "error: $($_.Exception.Message)"
        exit 1
    } finally {
        if ($stream) { $stream.Dispose() }
    }
    exit 0
}

if (-not $lockFile) {
    'CI_E2E_LOCK_FILE is not set, so no machine-wide end-to-end lock is used.'
    exit 0
}

if ($Release) {
    if (-not (Test-Path -LiteralPath $pidFile)) { "No end-to-end lock helper was started, so there is nothing to release."; exit 0 }
    $holder = Get-Process -Id ([int](Get-Content -LiteralPath $pidFile)) -ErrorAction SilentlyContinue
    New-Item -ItemType File -Force -Path $releaseFile | Out-Null
    if ($holder -and -not $holder.WaitForExit(10000)) { $holder.Kill() }
    Remove-Item -LiteralPath $pidFile -Force
    $ready = Get-Item -LiteralPath $readyFile -ErrorAction SilentlyContinue
    if ($ready -and (Get-Content -LiteralPath $readyFile -Raw).Trim() -eq 'ok') {
        "Released the end-to-end lock $lockFile after holding it $([math]::Round(((Get-Date) - $ready.LastWriteTime).TotalSeconds, 1)) s."
    } else {
        "The end-to-end lock helper is stopped. It never held the lock."
    }
    exit 0
}

# Acquire.
if (-not $OwnerPid) {
    $p = (Get-Process -Id $PID).Parent
    for ($i = 0; $p -and $i -lt 8 -and $p.ProcessName -ne 'Runner.Worker'; $i++) { $p = $p.Parent }
    if ($p -and $p.ProcessName -eq 'Runner.Worker') { $OwnerPid = $p.Id }
    else { Write-Warning 'No Runner.Worker above this step. The lock is held until the release step runs or the holder is stopped.' }
}
Remove-Item -LiteralPath $StateDir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

"Waiting for the end-to-end lock $lockFile (at most $TimeoutMinutes minutes)."
$sw = [Diagnostics.Stopwatch]::StartNew()
$pwsh = (Get-Process -Id $PID).Path
$holdArgs = @('-NoProfile', '-NonInteractive', '-File', "`"$PSCommandPath`"", '-Hold', '-OwnerPid', $OwnerPid, '-StateDir', "`"$StateDir`"")
# A hidden window starts it through ShellExecute, so it inherits no handles and the step's output pipe can close.
$holder = Start-Process -FilePath $pwsh -ArgumentList $holdArgs -WindowStyle Hidden -PassThru
Set-Content -LiteralPath $pidFile -Value $holder.Id

while ($true) {
    if (Test-Path -LiteralPath $readyFile) {
        $state = (Get-Content -LiteralPath $readyFile -Raw).Trim()
        if ($state -eq 'ok') { break }
        throw "the end-to-end lock helper could not open ${lockFile}: $state"
    }
    if ($holder.HasExited) { throw "the end-to-end lock helper exited with code $($holder.ExitCode) before taking the lock" }
    if ($sw.Elapsed.TotalMinutes -ge $TimeoutMinutes) {
        New-Item -ItemType File -Force -Path $releaseFile | Out-Null
        if (-not $holder.WaitForExit(5000)) { $holder.Kill() }
        throw "timed out after $TimeoutMinutes minutes waiting for the end-to-end lock $lockFile. Another job on this machine has held it all that time; check for a stuck job or a leftover pwsh process."
    }
    Start-Sleep -Milliseconds 250
}
"Took the end-to-end lock after waiting $([math]::Round($sw.Elapsed.TotalSeconds, 1)) s (helper process $($holder.Id))."
