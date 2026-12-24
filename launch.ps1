$root = $PSScriptRoot
$nodeExe = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) {
  $fallbackNode = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  if (Test-Path -LiteralPath $fallbackNode) { $nodeExe = $fallbackNode }
}

function Stop-WithError($message) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($message, 'Discord Mod Bot', 'OK', 'Error') | Out-Null
  exit 1
}

if (-not $nodeExe) { Stop-WithError 'Node.js was not found.' }
Push-Location -LiteralPath $root
try {
  $port = & $nodeExe -p "require('dotenv').config({ quiet: true }); Number(process.env.UI_PORT) || 3847"
  if ($LASTEXITCODE -ne 0) { Stop-WithError 'Run npm ci in the bot directory, then try again.' }
} finally {
  Pop-Location
}
$url = "http://127.0.0.1:$port"

function Test-ServerReady {
  try {
    $res = Invoke-WebRequest -Uri "$url/api/state" -UseBasicParsing -TimeoutSec 2
    return ($res.StatusCode -eq 200)
  } catch {
    return $false
  }
}

if (-not (Test-ServerReady)) {
  Start-Process -FilePath $nodeExe -ArgumentList "`"$root\index.js`"" -WorkingDirectory $root -WindowStyle Hidden

  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 300
    if (Test-ServerReady) { break }
  }
  if (-not (Test-ServerReady)) {
    Stop-WithError 'The dashboard did not start. Open Start-Console.bat to see the startup output.'
  }
}

$appBrowsers = @(
  "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe",
  "$env:LocalAppData\BraveSoftware\Brave-Browser\Application\brave.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
)

$browser = $appBrowsers | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($browser) {
  Start-Process -FilePath $browser -ArgumentList "--app=$url"
} else {
  Start-Process $url
}
