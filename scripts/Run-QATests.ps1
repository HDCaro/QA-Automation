[CmdletBinding()]
param(
    [ValidateSet("run", "link")]
    [string]$Action = "run",

    [string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot),

    [string]$Suite,

    [ValidateSet("chromium", "edge", "both")]
    [string]$Browser = "chromium",

    [switch]$Live,
    [switch]$Headed,
    [switch]$ListOnly
)

$ErrorActionPreference = "Stop"
$entry = Join-Path $PSScriptRoot "qa.cjs"

if ($Action -eq "link") {
    if ($Suite -or $Live -or $Headed -or $ListOnly -or $PSBoundParameters.ContainsKey("Browser")) {
        throw "Link accepts ProjectRoot only."
    }
    $arguments = @("link", "--project", $ProjectRoot)
} else {
    $arguments = @("run", "--project", $ProjectRoot, "--browser", $Browser)
    if ($Suite) { $arguments += @("--suite", $Suite) }
    if ($Live) { $arguments += "--live" }
    if ($Headed) { $arguments += "--headed" }
    if ($ListOnly) { $arguments += "--list" }
}

& node $entry @arguments
exit $LASTEXITCODE
