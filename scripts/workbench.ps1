$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$port = 4173
$url = "http://localhost:$port/#/knowledge"

function Test-Server {
  try {
    $response = Invoke-WebRequest -Uri "http://localhost:$port/" -UseBasicParsing -TimeoutSec 2
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

if (-not (Test-Server)) {
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  $ready = $false
  if ($node) {
    Start-Process -FilePath $node -ArgumentList "server.js" -WorkingDirectory $root -WindowStyle Hidden
    for ($i = 0; $i -lt 60; $i++) {
      Start-Sleep -Milliseconds 200
      if (Test-Server) { $ready = $true; break }
    }
  }
  if (-not $ready) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show(
      "本地服务启动失败。`n`n请确认 Node.js 已加入 PATH，并在项目目录手动运行：`n  npm start` `n`n然后重新打开桌面快捷方式。",
      "FDE 工作台",
      "OK",
      "Warning"
    ) | Out-Null
    exit 1
  }
}

$edge = (Get-Command msedge -ErrorAction SilentlyContinue).Source
if ($edge) {
  Start-Process -FilePath $edge -ArgumentList "--app=$url"
} else {
  Start-Process $url
}
