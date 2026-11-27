#Requires -Version 5.1
<#
.SYNOPSIS
  MNH burn agent: burns patient CDs/DVDs from the MRI platform on this PC's drive (Windows IMAPI2).

.DESCRIPTION
  Polls the API for discs to burn on this station, downloads each prepared disc, waits for a blank
  CD/DVD, writes it with Windows' built-in IMAPI2, reads every file back to verify it, and reports
  progress so the platform's "Burn to CD/DVD" dialog shows it. Nothing to install beyond this folder.

  The shared key (BURN_AGENT_KEY in the server's .env) is read from -KeyFile or the BURN_AGENT_KEY
  environment variable and is never printed. Install steps: docs/runbook.md, "Patient disc burner".

.PARAMETER Server
  Platform address, e.g. https://pacs.mnh.local (the same address users open in the browser).

.PARAMETER Station
  This station's name, exactly as listed in the server's BURNER_DRIVES (e.g. RADIOLOGY-PC1).

.PARAMETER KeyFile
  File holding the shared key (readable only by the account running the agent).

.PARAMETER Recorder
  Which CD/DVD recorder to use when the PC has several (0 = first).

.PARAMETER TestDrive
  DEVELOPMENT ONLY: use a pretend drive instead of the real one. Every job is shown as a simulation
  and no disc is written. "Insert" a disc by creating insert-blank-dvd.txt in <WorkDir>\test-drive.

.EXAMPLE
  .\Start-BurnAgent.ps1 -Server https://pacs.mnh.local -Station RADIOLOGY-PC1
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $Server,
    [Parameter(Mandatory)] [ValidatePattern('^[A-Za-z0-9._-]{1,64}$')] [string] $Station,
    [string] $KeyFile = (Join-Path $env:ProgramData 'MNH\BurnAgent\agent.key'),
    [string] $WorkDir = (Join-Path $env:ProgramData 'MNH\BurnAgent\work'),
    [int] $Recorder = 0,
    [switch] $TestDrive,
    [double] $PollSeconds = 3)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'BurnAgent.psm1') -Force

$key = $env:BURN_AGENT_KEY
if (-not $key -and (Test-Path -LiteralPath $KeyFile)) {
    $key = (Get-Content -LiteralPath $KeyFile -Raw).Trim()
}
if (-not $key -or $key.Length -lt 32) {
    throw "No burn agent key: put the server's BURN_AGENT_KEY in $KeyFile (or the BURN_AGENT_KEY environment variable)."
}

New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
Set-AgentLogFile (Join-Path (Split-Path $WorkDir -Parent) 'agent.log')

if ($TestDrive) {
    $drive = New-TestDrive -Root (Join-Path $WorkDir 'test-drive')
    Write-AgentLog 'TEST DRIVE: development only. No disc is written; the platform shows these burns as simulations.'
} else {
    $drive = New-ImapiDrive -Index $Recorder
    $name = & $drive.Name
    if ($name) {
        Write-AgentLog "Using recorder: $name"
    } else {
        Write-AgentLog 'No CD/DVD recorder found on this PC. The platform will show this station as having no drive.'
    }
}

Write-AgentLog "Burn agent for station $Station started; server $Server"
$api = New-BurnApi -Server $Server -Station $Station -Key $key
Invoke-BurnAgent -Api $api -Drive $drive -WorkDir $WorkDir -PollSeconds $PollSeconds
