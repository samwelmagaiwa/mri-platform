#Requires -Version 5.1
<#
  MNH burn agent: burns patient CDs/DVDs prepared by the MRI platform API on this PC's drive.

  The agent polls the API (POST /api/v1/burn-agent/<station>/poll). When a disc is waiting it:
    1. DOWNLOADING  downloads disc.zip, unpacks it, checks every file's SHA-256 against the manifest
    2. NEED_DISC    waits for a blank disc with room, reporting what is in the drive
                    (the dialog shows "Insert a blank DVD - 1.3 GB needed" with Retry / Cancel)
    3. WRITING      writes a closed ISO 9660 + Joliet disc with IMAPI2, reporting real progress
    4. VERIFYING    reads every file back from the disc and compares its SHA-256
    5. DONE         only after verification; then ejects the disc
  Any failure is reported as FAILED with a plain message; a cancel from the API stops the agent at
  once (IMAPI2 CancelWrite while writing). Reports go out at least every few seconds.

  The API client ($Api) and the drive ($Drive) are hashtables of script blocks, so the whole flow
  is tested without hardware (tests/BurnAgent.Tests.ps1). No patient data is logged: job ids only.
#>
Set-StrictMode -Version 2.0

$script:CancelMarker = 'MNH-BURN-AGENT: cancelled by the server'
$script:AgentVersion = '1.0.0'
$script:LogFile = $null

function Set-AgentLogFile {
    <# Also append log lines to Path (job ids and outcomes only; never patient data or the key). #>
    param([string] $Path)
    $script:LogFile = $Path
}

# ── Pure helpers ──────────────────────────────────────────────────────────────

function Test-DiscSuitable {
    <# A blank disc with at least NeededBytes free. #>
    param([Parameter(Mandatory)] $Media, [Parameter(Mandatory)] [long] $NeededBytes)
    return [bool]($Media.present -and $Media.blank -and ([long]$Media.freeBytes -ge $NeededBytes))
}

function Get-Sha256Hex {
    param([Parameter(Mandatory)] [string] $Path)
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Test-DiscFiles {
    <#
      Checks that every manifest file exists under Root with the same SHA-256.
      Returns $null when all match, otherwise a plain-language problem. OnProgress gets 0..1.
    #>
    param(
        [Parameter(Mandatory)] [string] $Root,
        [Parameter(Mandatory)] [object[]] $Files,
        [scriptblock] $OnProgress = {})
    [long] $total = 0
    foreach ($f in $Files) { $total += [long]$f.size }
    [long] $done = 0
    foreach ($f in $Files) {
        $path = Join-Path $Root ($f.path -replace '/', '\')
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            return "missing file $($f.path)"
        }
        if ((Get-Sha256Hex $path) -ne ([string]$f.sha256).ToLowerInvariant()) {
            return "file $($f.path) differs"
        }
        $done += [long]$f.size
        if ($total -gt 0) { & $OnProgress ([double]$done / $total) } else { & $OnProgress 1.0 }
    }
    return $null
}

function Expand-DiscZip {
    <# Unpacks the downloaded disc. .NET refuses entries that would land outside Destination. #>
    param([Parameter(Mandatory)] [string] $ZipPath, [Parameter(Mandatory)] [string] $Destination)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path -LiteralPath $Destination) { Remove-Item -LiteralPath $Destination -Recurse -Force }
    [System.IO.Compression.ZipFile]::ExtractToDirectory($ZipPath, $Destination)
}

function Write-AgentLog {
    param([string] $Message)
    $line = '{0:yyyy-MM-ddTHH:mm:ss} {1}' -f (Get-Date), $Message
    Write-Host $line
    if ($script:LogFile) { Add-Content -LiteralPath $script:LogFile -Value $line -Encoding UTF8 }
}

# ── One disc ──────────────────────────────────────────────────────────────────

function Invoke-BurnTask {
    <#
      Burns one task to a terminal report (DONE, FAILED or CANCELLED). Never throws.
      Task: the API's AgentTaskDto. Returns the final phase.
    #>
    param(
        [Parameter(Mandatory)] $Task,
        [Parameter(Mandatory)] [hashtable] $Api,
        [Parameter(Mandatory)] [hashtable] $Drive,
        [Parameter(Mandatory)] [string] $WorkDir,
        [double] $ReportEverySeconds = 2,
        [double] $DiscCheckSeconds = 3,
        [int] $VolumeWaitSeconds = 180)

    $jobId = [string]$Task.jobId
    $jobDir = Join-Path $WorkDir $jobId
    $discDir = Join-Path $jobDir 'disc'
    $clock = [System.Diagnostics.Stopwatch]::StartNew()
    $state = @{ LastReport = -1000.0; Writing = $false }

    # Sends a report; throws the cancel marker when the API says stop. Returns the instruction.
    $send = {
        param([string] $Phase, [double] $Fraction, [string] $Message, $Media, [switch] $Force)
        $now = $clock.Elapsed.TotalSeconds
        if (-not $Force -and ($now - $state.LastReport) -lt $ReportEverySeconds) { return $null }
        $state.LastReport = $now
        $report = @{ phase = $Phase; fraction = $Fraction; message = $Message; media = $Media }
        $instruction = & $Api.Report $jobId $report
        if ($instruction -and $instruction.cancel) { throw $script:CancelMarker }
        return $instruction
    }

    $phase = 'FAILED'
    try {
        if ($Task.cancel) { throw $script:CancelMarker }
        Write-AgentLog "Job $jobId : downloading disc ($([math]::Round($Task.contentBytes / 1MB)) MB)"

        # 1 ── Download and check
        & $send 'DOWNLOADING' 0 $null $null -Force | Out-Null
        New-Item -ItemType Directory -Force -Path $jobDir | Out-Null
        $zip = Join-Path $jobDir 'disc.zip'
        & $Api.Download $Task $zip { param($f) & $send 'DOWNLOADING' (0.6 * $f) $null $null | Out-Null }
        Expand-DiscZip -ZipPath $zip -Destination $discDir
        Remove-Item -LiteralPath $zip -Force
        $problem = Test-DiscFiles -Root $discDir -Files @($Task.files) -OnProgress {
            param($f) & $send 'DOWNLOADING' (0.6 + 0.4 * $f) $null $null | Out-Null }
        if ($problem) { throw "The download from the server is damaged ($problem). Burn again." }

        # 2 ── Wait for a blank disc with room
        while ($true) {
            $media = & $Drive.Probe
            if (Test-DiscSuitable -Media $media -NeededBytes ([long]$Task.neededBytes)) { break }
            $instruction = & $send 'NEED_DISC' 0 $null $media -Force
            $waited = 0.0
            while ($waited -lt $DiscCheckSeconds) {
                if ($instruction -and $instruction.recheck) { break }
                Start-Sleep -Milliseconds 250
                $waited += 0.25
            }
        }

        # 3 ── Write
        Write-AgentLog "Job $jobId : writing $($Task.volumeId) to $(& $Drive.Name)"
        & $send 'WRITING' 0 $null $null -Force | Out-Null
        & $Drive.StartWrite $discDir ([string]$Task.volumeId)
        $state.Writing = $true
        while (-not (& $Drive.WriteFinished)) {
            & $send 'WRITING' (& $Drive.WriteFraction) $null $null | Out-Null
            Start-Sleep -Milliseconds 500
        }
        $state.Writing = $false
        $writeError = & $Drive.WriteError
        if ($writeError) { throw "Writing the disc failed: $(([string]$writeError).TrimEnd('.')). Use a new blank disc." }

        # 4 ── Read back and verify
        & $send 'VERIFYING' 0 $null $null -Force | Out-Null
        $volume = $null
        $waitedVolume = 0
        while (-not $volume) {
            $candidate = & $Drive.VolumePath
            if ($candidate -and (Test-Path -LiteralPath (Join-Path $candidate 'DICOMDIR'))) { $volume = $candidate; break }
            if ($waitedVolume -ge $VolumeWaitSeconds) {
                throw 'The written disc could not be read back by Windows, so it was not verified. Do not use it.'
            }
            & $send 'VERIFYING' 0 $null $null | Out-Null
            Start-Sleep -Seconds 1
            $waitedVolume++
        }
        $problem = Test-DiscFiles -Root $volume -Files @($Task.files) -OnProgress {
            param($f) & $send 'VERIFYING' $f $null $null | Out-Null }
        if ($problem) { throw "Verification failed: $problem on the disc. Do not give this disc to the patient." }

        & $send 'DONE' 1 $null $null -Force | Out-Null
        Write-AgentLog "Job $jobId : disc written and verified"
        $phase = 'DONE'
        & $Drive.Eject
    } catch {
        $message = $_.Exception.Message
        if ($message -eq $script:CancelMarker) {
            if ($state.Writing) { & $Drive.CancelWrite }
            Write-AgentLog "Job $jobId : cancelled"
            $phase = 'CANCELLED'
            Send-FinalReport $Api $jobId 'CANCELLED' $(if ($state.Writing) { 'Stopped while writing: the disc is unusable.' } else { $null })
        } else {
            if ($state.Writing) { & $Drive.CancelWrite }
            Write-AgentLog "Job $jobId : FAILED - $message"
            $phase = 'FAILED'
            Send-FinalReport $Api $jobId 'FAILED' $message
        }
    } finally {
        if (Test-Path -LiteralPath $jobDir) {
            Remove-Item -LiteralPath $jobDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    return $phase
}

function Send-FinalReport {
    param($Api, [string] $JobId, [string] $Phase, [string] $Message)
    try {
        & $Api.Report $JobId @{ phase = $Phase; fraction = 0; message = $Message; media = $null } | Out-Null
    } catch {
        Write-AgentLog "Job $JobId : could not send final report: $($_.Exception.Message)"
    }
}

# ── Main loop ─────────────────────────────────────────────────────────────────

function Invoke-BurnAgent {
    <# Polls for discs forever (or MaxPolls times, for tests). Network errors are logged and retried. #>
    param(
        [Parameter(Mandatory)] [hashtable] $Api,
        [Parameter(Mandatory)] [hashtable] $Drive,
        [Parameter(Mandatory)] [string] $WorkDir,
        [double] $PollSeconds = 3,
        [int] $MaxPolls = 0,
        [hashtable] $TaskOptions = @{})
    New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
    $polls = 0
    $lastError = $null
    while ($MaxPolls -le 0 -or $polls -lt $MaxPolls) {
        $polls++
        try {
            $hello = @{ agentVersion = $script:AgentVersion; recorder = (& $Drive.Name); testDrive = [bool]$Drive.IsTest }
            $task = & $Api.Poll $hello
            if ($lastError) { Write-AgentLog 'Connected to the server again.'; $lastError = $null }
            if ($task -and $task.jobId) {
                Invoke-BurnTask -Task $task -Api $Api -Drive $Drive -WorkDir $WorkDir @TaskOptions | Out-Null
                continue
            }
        } catch {
            if ($_.Exception.Message -ne $lastError) {
                $lastError = $_.Exception.Message
                Write-AgentLog "Server not reachable: $lastError (retrying)"
            }
        }
        Start-Sleep -Milliseconds ([int]($PollSeconds * 1000))
    }
}

# ── Real API client ───────────────────────────────────────────────────────────

function New-BurnApi {
    <# HTTP client for the API. The key is sent in X-Burn-Agent-Key and never logged. #>
    param(
        [Parameter(Mandatory)] [string] $Server,
        [Parameter(Mandatory)] [string] $Station,
        [Parameter(Mandatory)] [string] $Key)
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $base = $Server.TrimEnd('/')
    $headers = @{ 'X-Burn-Agent-Key' = $Key }
    $stationPath = [Uri]::EscapeDataString($Station)
    return @{
        Poll = {
            param($hello)
            $body = $hello | ConvertTo-Json -Compress
            Invoke-RestMethod -Method Post -Uri "$base/api/v1/burn-agent/$stationPath/poll" -Headers $headers `
                -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 30
        }.GetNewClosure()
        Report = {
            param([string] $jobId, $report)
            $body = $report | ConvertTo-Json -Compress -Depth 4
            Invoke-RestMethod -Method Post -Uri "$base/api/v1/burn-agent/$stationPath/jobs/$jobId/report" -Headers $headers `
                -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 30
        }.GetNewClosure()
        Download = {
            param($task, [string] $target, [scriptblock] $onProgress)
            $request = [System.Net.HttpWebRequest]::Create("$base$($task.downloadPath)")
            $request.Headers.Add('X-Burn-Agent-Key', $headers['X-Burn-Agent-Key'])
            $request.Timeout = 60000
            $request.ReadWriteTimeout = 600000
            $response = $request.GetResponse()
            try {
                $in = $response.GetResponseStream()
                $out = [System.IO.File]::Create($target)
                try {
                    $buffer = New-Object byte[] (1MB)
                    [long] $done = 0
                    [long] $expected = [Math]::Max([long]1, [long]$task.contentBytes)
                    while (($n = $in.Read($buffer, 0, $buffer.Length)) -gt 0) {
                        $out.Write($buffer, 0, $n)
                        $done += $n
                        & $onProgress ([Math]::Min(1.0, [double]$done / $expected))
                    }
                } finally { $out.Dispose() }
            } finally { $response.Dispose() }
        }.GetNewClosure()
    }
}

# ── Drives ────────────────────────────────────────────────────────────────────

function New-ImapiDrive {
    <# The PC's real recorder through IMAPI2 (ImapiDrive.cs). Returns a drive with Name = $null if there is none. #>
    param([int] $Index = 0)
    if (-not ('MnhBurnAgent.ImapiDrive' -as [type])) {
        Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'ImapiDrive.cs')) -Language CSharp
    }
    $all = [MnhBurnAgent.ImapiDrive]::List()
    $recorder = if ($all.Count -gt $Index) { $all[$Index] } else { $null }
    return @{
        IsTest = $false
        Name = { if ($recorder) { $recorder.Name } else { $null } }.GetNewClosure()
        Probe = {
            $m = $recorder.Probe()
            @{ present = $m.Present; blank = $m.Blank; freeBytes = $m.FreeBytes; type = $m.Type }
        }.GetNewClosure()
        StartWrite = { param($dir, $label) $recorder.StartWrite($dir, $label) }.GetNewClosure()
        WriteFinished = { $recorder.Finished }.GetNewClosure()
        WriteFraction = { $recorder.Fraction }.GetNewClosure()
        WriteError = { if ($recorder.Cancelled) { 'cancelled' } else { $recorder.Error } }.GetNewClosure()
        CancelWrite = { $recorder.Cancel() }.GetNewClosure()
        VolumePath = { $recorder.VolumePath() }.GetNewClosure()
        Eject = { $recorder.Eject() }.GetNewClosure()
    }
}

function New-TestDrive {
    <#
      DEVELOPMENT ONLY. A drive without hardware, so the dialog's states can be tried on a PC
      without a burner. The API marks every job on it as a simulation (no disc is written).
      "Insert" a blank disc by creating <Root>\insert-blank-dvd.txt (or -blank-cd.txt); the
      "disc" is written to <Root>\disc and read back from there.
    #>
    param([Parameter(Mandatory)] [string] $Root, [double] $WriteSeconds = 6)
    New-Item -ItemType Directory -Force -Path $Root | Out-Null
    $state = @{ Started = $null; Source = $null; Done = $false }
    return @{
        IsTest = $true
        Name = { 'Test drive (no disc is written)' }
        Probe = {
            if (Test-Path -LiteralPath (Join-Path $Root 'insert-blank-dvd.txt')) {
                return @{ present = $true; blank = $true; freeBytes = 4700372992; type = 'DVD-R (test)' }
            }
            if (Test-Path -LiteralPath (Join-Path $Root 'insert-blank-cd.txt')) {
                return @{ present = $true; blank = $true; freeBytes = 737280000; type = 'CD-R (test)' }
            }
            return @{ present = $false; blank = $false; freeBytes = 0; type = $null }
        }.GetNewClosure()
        StartWrite = {
            param($dir, $label)
            $state.Source = $dir
            $state.Done = $false
            $state.Started = [DateTime]::UtcNow
        }.GetNewClosure()
        WriteFraction = {
            [Math]::Min(1.0, ([DateTime]::UtcNow - $state.Started).TotalSeconds / $WriteSeconds)
        }.GetNewClosure()
        WriteFinished = {
            if (-not $state.Done -and ([DateTime]::UtcNow - $state.Started).TotalSeconds -ge $WriteSeconds) {
                $disc = Join-Path $Root 'disc'
                if (Test-Path -LiteralPath $disc) { Remove-Item -LiteralPath $disc -Recurse -Force }
                Copy-Item -LiteralPath $state.Source -Destination $disc -Recurse
                $state.Done = $true
            }
            $state.Done
        }.GetNewClosure()
        WriteError = { $null }
        CancelWrite = { $state.Done = $true }.GetNewClosure()
        VolumePath = { Join-Path $Root 'disc' }.GetNewClosure()
        Eject = {
            Remove-Item -LiteralPath (Join-Path $Root 'insert-blank-dvd.txt'), (Join-Path $Root 'insert-blank-cd.txt') `
                -Force -ErrorAction SilentlyContinue
        }.GetNewClosure()
    }
}

Export-ModuleMember -Function Test-DiscSuitable, Test-DiscFiles, Expand-DiscZip, Invoke-BurnTask, Invoke-BurnAgent,
    New-BurnApi, New-ImapiDrive, New-TestDrive, Write-AgentLog, Set-AgentLogFile, Get-Sha256Hex
