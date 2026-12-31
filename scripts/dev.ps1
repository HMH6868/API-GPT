<#
.SYNOPSIS
    Kiểm tra tệp .env và khởi chạy nhanh API-GPT (Rust Axum Backend + Next.js Frontend).

.DESCRIPTION
    Mặc định chạy ở chế độ Mock Mode (RESELL_MOCK_MODE=true) để phát triển và kiểm thử cục bộ
    mà không bao giờ thực hiện giao dịch mua hàng hay hoàn tiền thật tới InfinityAPI.

.PARAMETER Production
    Cho phép khởi chạy ở chế độ kết nối API thật (yêu cầu RESELL_MOCK_MODE=false,
    RESELL_TOKEN, APP_SECRET và PAYMENT_WEBHOOK_SECRET đầy đủ trong .env).

.PARAMETER CheckOnly
    Chỉ kiểm tra công cụ và tệp .env, không khởi động backend/frontend.

.PARAMETER SkipInstall
    Bỏ qua bước tự động cài đặt dependencies frontend nếu chưa có node_modules.

.EXAMPLE
    .\scripts\dev.ps1

.EXAMPLE
    .\scripts\dev.ps1 -CheckOnly
#>
[CmdletBinding()]
param(
    [switch]$Production,
    [switch]$CheckOnly,
    [switch]$SkipInstall
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$envExamplePath = Join-Path $repoRoot '.env.example'
$envPath = Join-Path $repoRoot '.env'
$backendDir = Join-Path $repoRoot 'backend'
$backendDataDir = Join-Path $backendDir 'data'
$frontendDir = Join-Path $repoRoot 'frontend'

function Write-Info([string]$Message) {
    Write-Host "[API-GPT] $Message" -ForegroundColor Cyan
}

function Write-Warn([string]$Message) {
    Write-Host "[CẢNH BÁO] $Message" -ForegroundColor Yellow
}

function Write-Err([string]$Message) {
    Write-Host "[LỖI] $Message" -ForegroundColor Red
}

function Test-CommandExists([string]$Name) {
    return $null -ne (Get-Command $Name -ErrorAction SilentlyContinue)
}

function Read-DotEnvFile([string]$Path) {
    $values = @{}
    foreach ($rawLine in Get-Content -Path $Path -Encoding UTF8) {
        $line = $rawLine.Trim()
        if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith('#')) {
            continue
        }
        $eqIndex = $line.IndexOf('=')
        if ($eqIndex -le 0) {
            continue
        }
        $key = $line.Substring(0, $eqIndex).Trim()
        $val = $line.Substring($eqIndex + 1).Trim()

        if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
            if ($val.Length -ge 2) {
                $val = $val.Substring(1, $val.Length - 2)
            }
        }
        $values[$key] = $val
    }
    return $values
}

function Stop-ProcessTree([System.Diagnostics.Process]$Proc, [string]$Label) {
    if ($null -eq $Proc) { return }
    try {
        if (-not $Proc.HasExited) {
            Write-Info "Đang dừng $Label (PID $($Proc.Id))..."
            & taskkill.exe /PID $Proc.Id /T /F 2>$null | Out-Null
        }
    } catch {
        # Bỏ qua nếu tiến trình đã thoát
    }
}

# 1. Kiểm tra công cụ bắt buộc
Write-Info "Kiểm tra công cụ phát triển (cargo, node)..."
if (-not (Test-CommandExists 'cargo')) {
    Write-Err "Không tìm thấy 'cargo'. Vui lòng cài đặt Rust toolchain tại https://rustup.rs/."
    exit 1
}
if (-not (Test-CommandExists 'node')) {
    Write-Err "Không tìm thấy 'node'. Vui lòng cài đặt Node.js >= 20."
    exit 1
}

$pkgManager = 'npm'
if ((Test-Path (Join-Path $frontendDir 'pnpm-lock.yaml')) -and (Test-CommandExists 'pnpm')) {
    $pkgManager = 'pnpm'
} elseif (-not (Test-CommandExists 'npm')) {
    Write-Err "Không tìm thấy 'npm' hoặc 'pnpm'."
    exit 1
}

# 2. Kiểm tra và nạp tệp .env
$effectiveEnvPath = $envPath
if (-not (Test-Path $envPath)) {
    if ($Production) {
        Write-Err "Chế độ -Production yêu cầu tệp .env đã được cấu hình sẵn tại $envPath."
        exit 1
    }
    if (-not (Test-Path $envExamplePath)) {
        Write-Err "Không tìm thấy .env và cũng không thấy .env.example tại $repoRoot."
        exit 1
    }
    if ($CheckOnly) {
        Write-Warn "Chưa tìm thấy .env — sẽ tự tạo từ .env.example khi chạy bình thường. Đang kiểm tra theo .env.example..."
        $effectiveEnvPath = $envExamplePath
    } else {
        Copy-Item -Path $envExamplePath -Destination $envPath
        Write-Info "Đã tạo .env từ .env.example (RESELL_TOKEN đang để trống cho chế độ Mock Mode)."
    }
}

$envMap = Read-DotEnvFile -Path $effectiveEnvPath

# Kiểm tra các khóa cấu hình cốt lõi
$requiredKeys = @(
    'RESELL_API_BASE_URL',
    'RESELL_MOCK_MODE',
    'RESELL_TIMEOUT_SECS',
    'RESELL_RATE_LIMIT_RPS',
    'DATABASE_URL',
    'PORT',
    'CORS_ORIGIN',
    'BACKEND_URL'
)
foreach ($key in $requiredKeys) {
    if (-not $envMap.ContainsKey($key) -or [string]::IsNullOrWhiteSpace($envMap[$key])) {
        Write-Warn "Thiếu hoặc để trống '$key' trong .env — hệ thống sẽ dùng giá trị mặc định."
    }
}

# Áp biến môi trường vào tiến trình hiện tại (không in giá trị bí mật ra màn hình)
foreach ($entry in $envMap.GetEnumerator()) {
    [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
}

# 3. Kiểm tra an toàn giữa Mock Mode và Production Mode
if (-not $Production) {
    if ($env:RESELL_MOCK_MODE -ne 'true') {
        Write-Warn ".env đang đặt RESELL_MOCK_MODE=$($env:RESELL_MOCK_MODE), nhưng script chạy mặc định ở Mock Mode."
        Write-Warn "Đang ép RESELL_MOCK_MODE=true cho phiên dev này (truyền -Production nếu muốn chạy API thật)."
        $env:RESELL_MOCK_MODE = 'true'
    }
    if ([string]::IsNullOrWhiteSpace($env:ALLOW_PAYMENT_SIMULATION)) {
        $env:ALLOW_PAYMENT_SIMULATION = 'true'
    }
    # Cung cấp khóa dev tạm trong bộ nhớ nếu .env để trống (không ghi đè tệp mẫu)
    if ([string]::IsNullOrWhiteSpace($env:APP_SECRET)) {
        $env:APP_SECRET = 'local-dev-mock-app-secret-change-in-production-32bytes'
        Write-Info "APP_SECRET đang trống trong .env -> dùng khóa tạm nội bộ cho phiên Mock Mode."
    }
    if ([string]::IsNullOrWhiteSpace($env:PAYMENT_WEBHOOK_SECRET)) {
        $env:PAYMENT_WEBHOOK_SECRET = 'local-dev-mock-webhook-secret-change-in-production'
        Write-Info "PAYMENT_WEBHOOK_SECRET đang trống trong .env -> dùng khóa tạm nội bộ cho phiên Mock Mode."
    }
} else {
    if ($env:RESELL_MOCK_MODE -ne 'false') {
        Write-Err "Chế độ -Production yêu cầu RESELL_MOCK_MODE=false trong .env."
        exit 1
    }
    if ([string]::IsNullOrWhiteSpace($env:RESELL_TOKEN)) {
        Write-Err "Chế độ -Production yêu cầu cấu hình RESELL_TOKEN trong .env."
        exit 1
    }
    if ([string]::IsNullOrWhiteSpace($env:APP_SECRET) -or $env:APP_SECRET.Length -lt 32) {
        Write-Err "Chế độ -Production yêu cầu APP_SECRET tối thiểu 32 ký tự."
        exit 1
    }
    if ([string]::IsNullOrWhiteSpace($env:PAYMENT_WEBHOOK_SECRET) -or $env:PAYMENT_WEBHOOK_SECRET.Length -lt 32) {
        Write-Err "Chế độ -Production yêu cầu PAYMENT_WEBHOOK_SECRET tối thiểu 32 ký tự."
        exit 1
    }
    if ($env:ALLOW_PAYMENT_SIMULATION -eq 'true') {
        Write-Err "Chế độ -Production BẮT BUỘC đặt ALLOW_PAYMENT_SIMULATION=false."
        exit 1
    }
}

$port = if ([string]::IsNullOrWhiteSpace($env:PORT)) { '8080' } else { $env:PORT }
if ([string]::IsNullOrWhiteSpace($env:BACKEND_URL)) {
    $env:BACKEND_URL = "http://127.0.0.1:$port"
}
if ([string]::IsNullOrWhiteSpace($env:CORS_ORIGIN)) {
    $env:CORS_ORIGIN = 'http://localhost:3000'
}

$tokenStatus = if ([string]::IsNullOrWhiteSpace($env:RESELL_TOKEN)) { 'trống' } else { 'đã cấu hình (ẩn)' }
Write-Info "Trạng thái cấu hình:"
Write-Host "  - Chế độ             : $(if ($env:RESELL_MOCK_MODE -eq 'true') { 'MOCK MODE (an toàn, không gọi API thật)' } else { 'PRODUCTION' })"
Write-Host "  - RESELL_TOKEN       : $tokenStatus"
Write-Host "  - Backend URL        : $($env:BACKEND_URL)"
Write-Host "  - CORS Origin        : $($env:CORS_ORIGIN)"
Write-Host "  - Rate Limit         : $($env:RESELL_RATE_LIMIT_RPS) req/s | Timeout: $($env:RESELL_TIMEOUT_SECS)s"
Write-Host "  - Package Manager    : $pkgManager"

if ($CheckOnly) {
    Write-Info "Hoàn tất kiểm tra cấu hình (-CheckOnly)."
    exit 0
}

# 4. Kiểm tra thư mục backend/frontend
if (-not (Test-Path (Join-Path $backendDir 'Cargo.toml'))) {
    Write-Err "Không tìm thấy backend\Cargo.toml. Hãy đảm bảo mã nguồn backend đã sẵn sàng."
    exit 1
}
if (-not (Test-Path (Join-Path $frontendDir 'package.json'))) {
    Write-Err "Không tìm thấy frontend\package.json. Hãy đảm bảo mã nguồn frontend đã sẵn sàng."
    exit 1
}

# Đảm bảo thư mục dữ liệu SQLite tồn tại
New-Item -ItemType Directory -Force -Path $backendDataDir | Out-Null

# Cài đặt dependencies frontend nếu chưa có
if (-not $SkipInstall -and -not (Test-Path (Join-Path $frontendDir 'node_modules'))) {
    Write-Info "Chưa có frontend\node_modules — đang chạy '$pkgManager install'..."
    Push-Location $frontendDir
    try {
        & $pkgManager install
        if ($LASTEXITCODE -ne 0) {
            Write-Err "'$pkgManager install' thất bại với mã lỗi $LASTEXITCODE."
            exit $LASTEXITCODE
        }
    } finally {
        Pop-Location
    }
}

# 5. Khởi chạy đồng thời Backend & Frontend và dọn dẹp sạch khi Ctrl+C
$backendProc = $null
$frontendProc = $null

try {
    Write-Info "Đang khởi động Rust Axum Backend tại http://127.0.0.1:$port ..."
    $backendProc = Start-Process -FilePath 'cargo' `
        -ArgumentList 'run' `
        -WorkingDirectory $backendDir `
        -NoNewWindow `
        -PassThru

    Write-Info "Đang khởi động Next.js Frontend tại http://localhost:3000 ..."
    $frontendCmd = if ($pkgManager -eq 'pnpm') { 'pnpm.cmd' } else { 'npm.cmd' }
    $frontendArgs = if ($pkgManager -eq 'pnpm') { @('dev') } else { @('run', 'dev') }
    $frontendProc = Start-Process -FilePath $frontendCmd `
        -ArgumentList $frontendArgs `
        -WorkingDirectory $frontendDir `
        -NoNewWindow `
        -PassThru

    Write-Host ""
    Write-Info "Hệ thống đang chạy (nhấn Ctrl+C để dừng cả Backend và Frontend):"
    Write-Host "  - Storefront : http://localhost:3000"
    Write-Host "  - Admin CTV  : http://localhost:3000/admin"
    Write-Host "  - API Health : http://127.0.0.1:$port/api/health"
    if ($env:RESELL_MOCK_MODE -eq 'true') {
        Write-Host "  - Demo Admin : admin@apigpt.local / Admin123!"
        Write-Host "  - Demo Khách : customer@apigpt.local / Customer123!"
    }
    Write-Host ""

    while (-not $backendProc.HasExited -and -not $frontendProc.HasExited) {
        Start-Sleep -Milliseconds 500
    }

    if ($backendProc.HasExited) {
        Write-Warn "Backend đã thoát với mã $($backendProc.ExitCode)."
    }
    if ($frontendProc.HasExited) {
        Write-Warn "Frontend đã thoát với mã $($frontendProc.ExitCode)."
    }
} finally {
    Stop-ProcessTree -Proc $frontendProc -Label 'Frontend (Next.js)'
    Stop-ProcessTree -Proc $backendProc -Label 'Backend (Rust Axum)'
    Write-Info "Đã dừng toàn bộ tiến trình phát triển."
}
