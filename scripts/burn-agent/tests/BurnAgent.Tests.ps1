#Requires -Version 5.1
<#
  Hardware-free tests of the burn agent's job/state logic: fake API, fake drives.
  Run:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\burn-agent\tests\BurnAgent.Tests.ps1
  Exit code 0 = all passed. No Pester needed (works on a stock Windows 10/11).
#>
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot '..\BurnAgent.psm1') -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem

$script:failures = 0
$script:passed = 0

function Assert-True([bool] $condition, [string] $what) {
    if (-not $condition) { throw "Assertion failed: $what" }
}

function Test-Case([string] $name, [scriptblock] $body) {
    try {
        & $body
        $script:passed++
        Write-Host "  PASS  $name" -ForegroundColor Green
    } catch {
        $script:failures++
        Write-Host "  FAIL  $name : $($_.Exception.Message)" -ForegroundColor Red
    }
}

# ── Fixtures ──────────────────────────────────────────────────────────────────

function New-Fixture {
    <# A prepared disc, its ZIP and manifest, and a task that points at it. #>
    $root = Join-Path ([IO.Path]::GetTempPath()) ("mnh-burn-test-" + [guid]::NewGuid().ToString('N'))
    $disc = Join-Path $root 'server-disc'
    New-Item -ItemType Directory -Force -Path (Join-Path $disc 'IMAGES') | Out-Null
    [IO.File]::WriteAllBytes((Join-Path $disc 'DICOMDIR'), [byte[]](1..200 | ForEach-Object { $_ % 256 }))
    [IO.File]::WriteAllBytes((Join-Path $disc 'IMAGES\IM0'), [byte[]](1..5000 | ForEach-Object { ($_ * 7) % 256 }))
    Set-Content -LiteralPath (Join-Path $disc 'REPORT.PDF') -Value '%PDF-1.4 report' -NoNewline
    $zip = Join-Path $root 'disc.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($disc, $zip)
    $files = @(Get-ChildItem -LiteralPath $disc -Recurse -File | Sort-Object FullName | ForEach-Object {
        [pscustomobject]@{
            path = $_.FullName.Substring($disc.Length + 1).Replace('\', '/')
            size = $_.Length
            sha256 = Get-Sha256Hex $_.FullName
        }
    })
    $task = [pscustomobject]@{
        jobId = [guid]::NewGuid().ToString(); volumeId = 'MNH_TEST'; media = 'CD'; mediaWord = 'CD'
        neededBytes = 10000000; contentBytes = 5215; downloadPath = '/x/disc.zip'; files = $files; cancel = $false
    }
    return @{ Root = $root; Disc = $disc; Zip = $zip; Task = $task; Work = (Join-Path $root 'work') }
}

function New-FakeApi {
    <# Records reports; Instruct decides the answer to each report. #>
    param([string] $Zip, [scriptblock] $Instruct = { param($r) @{ cancel = $false; recheck = $false } },
          [scriptblock] $Poll = { param($h) $null })
    $log = New-Object System.Collections.ArrayList
    return @{
        Reports = $log
        Poll = $Poll
        Report = { param($jobId, $report) [void]$log.Add($report); & $Instruct $report }.GetNewClosure()
        Download = { param($task, $target, $onProgress) Copy-Item -LiteralPath $Zip -Destination $target; & $onProgress 1.0 }.GetNewClosure()
    }
}

function New-FakeDrive {
    <#
      Scripted drive. Probes: list of media states returned in order (last one repeats).
      VolumeFrom: scriptblock returning the folder that plays the written disc.
    #>
    param([object[]] $Probes, [string] $VolumeRoot, [string] $WriteError = $null, [switch] $Corrupt)
    $state = @{ Probe = 0; Written = $false; Cancelled = $false; Source = $null; Polls = 0 }
    return @{
        State = $state
        IsTest = $false
        Name = { 'Fake recorder' }
        Probe = {
            $i = [Math]::Min($state.Probe, $Probes.Count - 1)
            $state.Probe++
            $Probes[$i]
        }.GetNewClosure()
        StartWrite = { param($dir, $label) $state.Source = $dir; $state.Polls = 0 }.GetNewClosure()
        WriteFraction = { [Math]::Min(1.0, $state.Polls / 3.0) }.GetNewClosure()
        WriteFinished = {
            $state.Polls++
            if ($state.Polls -ge 3 -and -not $state.Written) {
                if (-not $WriteError) {
                    Copy-Item -LiteralPath $state.Source -Destination $VolumeRoot -Recurse
                    if ($Corrupt) { Set-Content -LiteralPath (Join-Path $VolumeRoot 'IMAGES\IM0') -Value 'damaged' }
                }
                $state.Written = $true
            }
            $state.Written -or $state.Cancelled
        }.GetNewClosure()
        WriteError = { $WriteError }.GetNewClosure()
        CancelWrite = { $state.Cancelled = $true }.GetNewClosure()
        VolumePath = { if ($state.Written) { $VolumeRoot } else { $null } }.GetNewClosure()
        Eject = { }
    }
}

$noDisc = @{ present = $false; blank = $false; freeBytes = 0; type = $null }
$usedCd = @{ present = $true; blank = $false; freeBytes = 0; type = 'CD-R' }
$blankCd = @{ present = $true; blank = $true; freeBytes = 737280000; type = 'CD-R' }
$fast = @{ ReportEverySeconds = 0; DiscCheckSeconds = 0.25; VolumeWaitSeconds = 2 }

function Get-Phases($api) { return @($api.Reports | ForEach-Object { $_.phase }) }

Write-Host 'Burn agent tests'

# ── Pure logic ────────────────────────────────────────────────────────────────

Test-Case 'a blank disc with room is suitable' {
    Assert-True (Test-DiscSuitable -Media $blankCd -NeededBytes 700000000) 'blank CD with room'
}
Test-Case 'no disc, a used disc or a too-small disc is not suitable' {
    Assert-True (-not (Test-DiscSuitable -Media $noDisc -NeededBytes 1)) 'no disc'
    Assert-True (-not (Test-DiscSuitable -Media $usedCd -NeededBytes 1)) 'used disc'
    Assert-True (-not (Test-DiscSuitable -Media $blankCd -NeededBytes 1300000000)) 'CD for a DVD-sized study'
}
Test-Case 'file check finds missing and changed files' {
    $f = New-Fixture
    Assert-True ($null -eq (Test-DiscFiles -Root $f.Disc -Files $f.Task.files)) 'identical tree passes'
    Set-Content -LiteralPath (Join-Path $f.Disc 'REPORT.PDF') -Value 'changed'
    Assert-True ((Test-DiscFiles -Root $f.Disc -Files $f.Task.files) -like '*REPORT.PDF differs*') 'changed file'
    Remove-Item -LiteralPath (Join-Path $f.Disc 'DICOMDIR')
    Assert-True ((Test-DiscFiles -Root $f.Disc -Files $f.Task.files) -like 'missing file DICOMDIR*') 'missing file'
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

# ── Whole task ────────────────────────────────────────────────────────────────

Test-Case 'full burn: waits for a disc, writes, verifies, reports DONE' {
    $f = New-Fixture
    $api = New-FakeApi -Zip $f.Zip
    $drive = New-FakeDrive -Probes @($noDisc, $usedCd, $blankCd) -VolumeRoot (Join-Path $f.Root 'volume')
    $result = Invoke-BurnTask -Task $f.Task -Api $api -Drive $drive -WorkDir $f.Work @fast
    $phases = Get-Phases $api
    Assert-True ($result -eq 'DONE') "result DONE, got $result"
    Assert-True ($phases[0] -eq 'DOWNLOADING') 'starts with DOWNLOADING'
    $need = @($api.Reports | Where-Object { $_.phase -eq 'NEED_DISC' })
    Assert-True ($need.Count -eq 2) "two NEED_DISC reports, got $($need.Count)"
    Assert-True (-not $need[0].media.present) 'first: no disc'
    Assert-True ($need[1].media.present -and -not $need[1].media.blank) 'second: used disc reported'
    Assert-True ($phases -contains 'WRITING' -and $phases -contains 'VERIFYING') 'writes and verifies'
    Assert-True ($phases[-1] -eq 'DONE') 'ends with DONE'
    $writing = @($api.Reports | Where-Object { $_.phase -eq 'WRITING' } | ForEach-Object { [double]$_.fraction })
    for ($i = 1; $i -lt $writing.Count; $i++) { Assert-True ($writing[$i] -ge $writing[$i - 1]) 'write progress never goes back' }
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $f.Work $f.Task.jobId))) 'work folder removed'
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

Test-Case 'damaged download fails before any disc is touched' {
    $f = New-Fixture
    $f.Task.files[0].sha256 = ('0' * 64)
    $api = New-FakeApi -Zip $f.Zip
    $drive = New-FakeDrive -Probes @($blankCd) -VolumeRoot (Join-Path $f.Root 'volume')
    $result = Invoke-BurnTask -Task $f.Task -Api $api -Drive $drive -WorkDir $f.Work @fast
    Assert-True ($result -eq 'FAILED') 'FAILED'
    Assert-True ($api.Reports[-1].message -like '*download*damaged*') "message: $($api.Reports[-1].message)"
    Assert-True ($drive.State.Probe -eq 0) 'drive never probed'
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

Test-Case 'read-back mismatch fails verification and never reports DONE' {
    $f = New-Fixture
    $api = New-FakeApi -Zip $f.Zip
    $drive = New-FakeDrive -Probes @($blankCd) -VolumeRoot (Join-Path $f.Root 'volume') -Corrupt
    $result = Invoke-BurnTask -Task $f.Task -Api $api -Drive $drive -WorkDir $f.Work @fast
    Assert-True ($result -eq 'FAILED') 'FAILED'
    Assert-True ((Get-Phases $api) -notcontains 'DONE') 'no DONE'
    Assert-True ($api.Reports[-1].message -like 'Verification failed*IMAGES/IM0*') "message: $($api.Reports[-1].message)"
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

Test-Case 'IMAPI write error is reported as FAILED with the reason' {
    $f = New-Fixture
    $api = New-FakeApi -Zip $f.Zip
    $drive = New-FakeDrive -Probes @($blankCd) -VolumeRoot (Join-Path $f.Root 'volume') -WriteError 'IMAPI2 error 0xC0AA0202: The media is write protected.'
    $result = Invoke-BurnTask -Task $f.Task -Api $api -Drive $drive -WorkDir $f.Work @fast
    Assert-True ($result -eq 'FAILED') 'FAILED'
    Assert-True ($api.Reports[-1].message -like '*write protected*') "message: $($api.Reports[-1].message)"
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

Test-Case 'cancel while waiting for a disc stops without writing' {
    $f = New-Fixture
    $api = New-FakeApi -Zip $f.Zip -Instruct { param($r) @{ cancel = ($r.phase -eq 'NEED_DISC'); recheck = $false } }
    $drive = New-FakeDrive -Probes @($noDisc) -VolumeRoot (Join-Path $f.Root 'volume')
    $result = Invoke-BurnTask -Task $f.Task -Api $api -Drive $drive -WorkDir $f.Work @fast
    Assert-True ($result -eq 'CANCELLED') "CANCELLED, got $result"
    Assert-True ((Get-Phases $api) -notcontains 'WRITING') 'never wrote'
    Assert-True ($api.Reports[-1].phase -eq 'CANCELLED') 'final report CANCELLED'
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

Test-Case 'cancel while writing stops IMAPI and says the disc is unusable' {
    $f = New-Fixture
    $api = New-FakeApi -Zip $f.Zip -Instruct { param($r) @{ cancel = ($r.phase -eq 'WRITING' -and [double]$r.fraction -gt 0); recheck = $false } }
    $drive = New-FakeDrive -Probes @($blankCd) -VolumeRoot (Join-Path $f.Root 'volume')
    $result = Invoke-BurnTask -Task $f.Task -Api $api -Drive $drive -WorkDir $f.Work @fast
    Assert-True ($result -eq 'CANCELLED') "CANCELLED, got $result"
    Assert-True ($drive.State.Cancelled) 'CancelWrite called'
    Assert-True ($api.Reports[-1].message -like '*unusable*') 'warns the disc is unusable'
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

Test-Case 'recheck from the operator probes again at once' {
    $f = New-Fixture
    $api = New-FakeApi -Zip $f.Zip -Instruct { param($r) @{ cancel = $false; recheck = ($r.phase -eq 'NEED_DISC') } }
    $drive = New-FakeDrive -Probes @($noDisc, $blankCd) -VolumeRoot (Join-Path $f.Root 'volume')
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $options = @{ ReportEverySeconds = 0; DiscCheckSeconds = 30; VolumeWaitSeconds = 2 }
    $result = Invoke-BurnTask -Task $f.Task -Api $api -Drive $drive -WorkDir $f.Work @options
    Assert-True ($result -eq 'DONE') 'DONE'
    Assert-True ($timer.Elapsed.TotalSeconds -lt 20) 'did not sit out the 30 s re-check interval'
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

Test-Case 'a task already cancelled is not started' {
    $f = New-Fixture
    $f.Task.cancel = $true
    $api = New-FakeApi -Zip $f.Zip
    $drive = New-FakeDrive -Probes @($blankCd) -VolumeRoot (Join-Path $f.Root 'volume')
    $result = Invoke-BurnTask -Task $f.Task -Api $api -Drive $drive -WorkDir $f.Work @fast
    Assert-True ($result -eq 'CANCELLED') 'CANCELLED'
    Assert-True ((Get-Phases $api) -notcontains 'DOWNLOADING') 'nothing downloaded'
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

Test-Case 'test drive: no disc until one is "inserted", then a full verified run' {
    $f = New-Fixture
    $testRoot = Join-Path $f.Root 'test-drive'
    $drive = New-TestDrive -Root $testRoot -WriteSeconds 1
    $api = New-FakeApi -Zip $f.Zip -Instruct {
        param($r)
        if ($r.phase -eq 'NEED_DISC') { Set-Content -LiteralPath (Join-Path $testRoot 'insert-blank-cd.txt') -Value x }
        @{ cancel = $false; recheck = $false }
    }.GetNewClosure()
    $result = Invoke-BurnTask -Task $f.Task -Api $api -Drive $drive -WorkDir $f.Work @fast
    Assert-True ($result -eq 'DONE') "DONE, got $result"
    Assert-True ((Get-Phases $api) -contains 'NEED_DISC') 'asked for a disc first'
    Assert-True ($drive.IsTest) 'identifies itself as a test drive'
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

# ── Agent loop ────────────────────────────────────────────────────────────────

Test-Case 'agent loop survives an unreachable server and announces itself' {
    $f = New-Fixture
    $hellos = New-Object System.Collections.ArrayList
    $api = New-FakeApi -Zip $f.Zip -Poll {
        param($hello)
        [void]$hellos.Add($hello)
        if ($hellos.Count -eq 1) { throw 'connection refused' }
        $null
    }.GetNewClosure()
    $drive = New-FakeDrive -Probes @($blankCd) -VolumeRoot (Join-Path $f.Root 'volume')
    Invoke-BurnAgent -Api $api -Drive $drive -WorkDir $f.Work -PollSeconds 0.05 -MaxPolls 3
    Assert-True ($hellos.Count -eq 3) "polled 3 times, got $($hellos.Count)"
    Assert-True ($hellos[2].recorder -eq 'Fake recorder' -and -not $hellos[2].testDrive) 'hello names the recorder'
    Remove-Item -LiteralPath $f.Root -Recurse -Force
}

Write-Host ''
Write-Host "$script:passed passed, $script:failures failed"
if ($script:failures -gt 0) { exit 1 }
exit 0
