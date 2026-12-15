$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$port = 4173
$url = "http://127.0.0.1:$port/#/knowledge"
$logDir = Join-Path $root "logs"
$logFile = Join-Path $logDir "workbench.log"

function Write-Log {
  param([string]$Message)
  try {
    if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
    Add-Content -Path $logFile -Value ("[" + (Get-Date -Format "yyyy-MM-dd HH:mm:ss") + "] " + $Message) -Encoding UTF8
  } catch { }
}

function Test-Port {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $client.Connect("127.0.0.1", $port)
    $client.Close()
    return $true
  } catch {
    return $false
  }
}

function Show-Failure {
  param([string]$Message)
  Write-Log $Message
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show(
    $Message + "`n`n日志：" + $logFile,
    "FDE 工作台",
    "OK",
    "Warning"
  ) | Out-Null
}

try {
  Set-Location $root
  Write-Log "启动：检查本地服务端口 $port"

  if (-not (Test-Port)) {
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    $npm = (Get-Command npm -ErrorAction SilentlyContinue).Source
    if (-not $node -or -not $npm) {
      throw "未找到 Node.js 和 npm。请先安装 Node.js 22 LTS，并勾选加入 PATH。"
    }

    & $node "scripts/check-runtime.mjs"
    if ($LASTEXITCODE -ne 0) {
      throw "Node.js 版本不受支持。请安装 Node.js 20 或 22 LTS 后重试。"
    }

    $yamlPackage = Join-Path $root "node_modules/yaml/package.json"
    $transformersPackage = Join-Path $root "node_modules/@huggingface/transformers/package.json"
    if (-not (Test-Path $yamlPackage) -or -not (Test-Path $transformersPackage)) {
      Write-Log "首次运行：安装依赖"
      & $npm install
      if ($LASTEXITCODE -ne 0) { throw "依赖安装失败，请检查网络后重试。" }
    }

    Write-Log "校验并构建公开数据"
    & $npm run build:data
    if ($LASTEXITCODE -ne 0) { throw "数据校验或构建失败，请查看窗口中的错误信息。" }

    Write-Log "启动本地服务"
    $cmdLine = '"' + $node + '" server.js'
    $started = $false
    try {
      $result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine      = $cmdLine
        CurrentDirectory = $root
      }
      $started = ($result.ReturnValue -eq 0)
      Write-Log ("脱离控制台启动结果：" + $result.ReturnValue)
    } catch {
      Write-Log ("脱离控制台启动失败：" + $_.Exception.Message)
    }
    if (-not $started) {
      Start-Process -FilePath $node -ArgumentList "server.js" -WorkingDirectory $root -WindowStyle Hidden
      Write-Log "回退为 Start-Process 启动"
    }

    $ready = $false
    for ($i = 0; $i -lt 75; $i++) {
      Start-Sleep -Milliseconds 200
      if (Test-Port) { $ready = $true; break }
    }
    if (-not $ready) { throw "本地服务在 15 秒内未就绪。" }
    Write-Log "服务端口已就绪"
  } else {
    Write-Log "服务已在运行，跳过安装与启动"
  }

  $edge = (Get-Command msedge -ErrorAction SilentlyContinue).Source
  if (-not $edge -and ${env:ProgramFiles(x86)}) {
    $candidate = Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"
    if (Test-Path $candidate) { $edge = $candidate }
  }
  if (-not $edge -and $env:ProgramFiles) {
    $candidate = Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe"
    if (Test-Path $candidate) { $edge = $candidate }
  }
  if ($edge) {
    Write-Log "打开 Edge 应用窗口"
    Start-Process -FilePath $edge -ArgumentList "--app=$url"
  } else {
    Write-Log "使用默认浏览器打开"
    Start-Process $url
  }
  Write-Log "启动流程结束"
  exit 0
} catch {
  Show-Failure $_.Exception.Message
  exit 1
}
