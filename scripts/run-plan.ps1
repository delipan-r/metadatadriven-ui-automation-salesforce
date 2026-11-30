<#
.SYNOPSIS
Previews a Lightning scenario or saves its reviewed records in dev-ui.
.DESCRIPTION
Uses the Salesforce CLI authorization to pass a browser handoff to the Node runner.
The runner checks the target and refreshes the local plan before opening Lightning.
Without -Save, it fills the first form and cancels after preflight succeeds.
.PARAMETER Scenario
Path to a controlled-English .txt scenario. Relative paths resolve from the project root.
.PARAMETER TestId
Stable local plan ID. Supply the same ID used for live review before saving.
.PARAMETER ConfirmedPrefix
Comma-separated 18-character IDs for consecutive, already verified records starting at
step one. For a partial Save only: the runner checks creator and field values before continuing.
.PARAMETER Save
Create and retain records. Requires a matching reviewed plan; an uncertain Save is not retried.
.PARAMETER Headed
Show the Chromium window. This does not enable Save.
.EXAMPLE
.\scripts\run-plan.ps1 -Scenario scenarios/headed/cutover-english-V1.txt -TestId cutover-english-455 -Headed
Shows the browser for a preview; does not save Salesforce records.
#>
param(
    [string]$Scenario = 'scenarios/headed/cutover-english.txt',
    [string]$TestId = 'npl1123-cutover',
    [string]$ConfirmedPrefix = '',
    [switch]$Save,
    [switch]$Headed
)
$ErrorActionPreference = 'Stop'
$cli = Get-Command sf.cmd -ErrorAction SilentlyContinue
$cliPath = if ($cli) { $cli.Source } else { Join-Path $env:ProgramFiles 'sf\bin\sf.cmd' }
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $handoff = & $cliPath org open --target-org dev-ui --path /lightning/page/home --url-only --json
    if ($LASTEXITCODE -ne 0) { throw 'Salesforce browser handoff failed; verify dev-ui authorization.' }
    $flags = @()
    if ($Save) { $flags += '--save' }
    if ($Headed) { $flags += '--headed' }
    if ($ConfirmedPrefix) { $flags += "--confirmed-prefix=$ConfirmedPrefix" }
    $handoff | node src/runner/run-plan.ts $Scenario $TestId @flags
    exit $LASTEXITCODE
} finally {
    Remove-Variable handoff -ErrorAction SilentlyContinue
    Pop-Location
}