param(
  [int]$Port = 4320
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

$NodeExe = (Get-Command node -ErrorAction SilentlyContinue)?.Source
if (-not $NodeExe -and (Test-Path "C:\Program Files\nodejs\node.exe")) {
  $NodeExe = "C:\Program Files\nodejs\node.exe"
}
if (-not $NodeExe) {
  throw "未找到 Node.js (>=22.13)，请先安装 Node.js。"
}

$Cloudflared = Join-Path $RootDir "bin\cloudflared.exe"
if (-not (Test-Path $Cloudflared)) {
  $Cloudflared = (Get-Command cloudflared -ErrorAction SilentlyContinue)?.Source
}

Write-Host "[1/2] 正在启动 agentpool 中控台 (http://127.0.0.1:$Port)..." -ForegroundColor Cyan
$env:HOST = "0.0.0.0"
$env:PORT = "$Port"
$ServerProc = Start-Process -FilePath $NodeExe -ArgumentList "src/server.mjs" -PassThru -NoNewWindow

Start-Sleep -Seconds 1
Write-Host "控制台地址: http://127.0.0.1:$Port" -ForegroundColor Green
Write-Host "他机受邀台: http://127.0.0.1:$Port/join.html" -ForegroundColor Green

if ($Cloudflared) {
  Write-Host "[2/2] 正在启动 Cloudflare Quick Tunnel 内网穿透..." -ForegroundColor Cyan
  Write-Host "请复制下方出现的 https://*.trycloudflare.com 地址，主控台点「邀请他机」或让对方直接访问 /join.html 接入。" -ForegroundColor Yellow
  try {
    & $Cloudflared tunnel --protocol http2 --url "http://127.0.0.1:$Port"
  } finally {
    if ($ServerProc -and -not $ServerProc.HasExited) { Stop-Process -Id $ServerProc.Id -Force }
  }
} else {
  Write-Host "[提示] 未检测到 bin/cloudflared.exe 或全局 cloudflared。" -ForegroundColor Yellow
  Write-Host "如需公网穿透，请下载 cloudflared-windows-amd64.exe 放至 bin\cloudflared.exe 后重跑本脚本；局域网内可直接通过本机 IP 访问。" -ForegroundColor Gray
  Wait-Process -Id $ServerProc.Id
}
