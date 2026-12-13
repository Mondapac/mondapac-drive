# Mondapac Drive: one command to update and run the whole stack on a Windows laptop.
#
#   Double-click run-local.cmd in the repository root, or in PowerShell:
#   powershell -ExecutionPolicy Bypass -File scripts\run-local.ps1 [-NoPull] [-SkipBuild] [-Stop] [-Reset]
#
# Each run: checks Node 24, Docker and pnpm; pulls the latest main (skipped when there are local
# changes) and lists what changed; installs and builds; starts PostgreSQL and Redis
# (docker compose); creates and bootstraps the drive_dev database when missing and applies new
# migrations; seeds AU once (credentials in .dev\seed\AU.json); stops the windows of the previous
# run; starts the API, the worker and the panel in their own windows and opens the panel.
# Safe to run again at any time. The steps follow docs/runbooks/dev-seed.md.
#
#   -NoPull     keep the current code (no git pull)
#   -SkipBuild  skip pnpm install and pnpm build (they are also skipped when this commit was built
#               by the previous run and there are no local changes)
#   -Stop       only close the windows of the previous run
#   -Reset      drop drive_dev and seed it again from zero (asks first)
#
# Messages are in Persian for the project owner. The file is UTF-8 with a BOM, which Windows
# PowerShell 5.1 needs to read them.

[CmdletBinding()]
param(
  [switch]$NoPull,
  [switch]$SkipBuild,
  [switch]$Stop,
  [switch]$Reset
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$Market = 'AU'
$ApiPort = 3100
$PanelPort = 3002
$PanelUrl = "http://admin.localhost:$PanelPort"
$Database = 'drive_dev'
$ApiDatabaseUrl = "postgresql://drive_api:drive_api@localhost:5433/$Database"
$MigrationDatabaseUrl = "postgresql://drive_migrator:drive_migrator@localhost:5433/$Database"
$StateFile = Join-Path $Root '.dev\run-local.json'
$SeedFile = Join-Path $Root ".dev\seed\$Market.json"

function Write-Step([string]$Text) { Write-Host ''; Write-Host "==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text) { Write-Host "    $Text" -ForegroundColor Green }
function Write-Warn([string]$Text) { Write-Host "    $Text" -ForegroundColor Yellow }
function Stop-WithError([string]$Text) {
  Write-Host ''
  Write-Host "خطا: $Text" -ForegroundColor Red
  Write-Host ''
  Read-Host 'برای بستن Enter بزنید' | Out-Null
  exit 1
}
function Test-Command([string]$Name) { return [bool](Get-Command $Name -ErrorAction SilentlyContinue) }

# --- Windows of the previous run -------------------------------------------------------------

function Stop-PreviousRun {
  if (-not (Test-Path $StateFile)) { return }
  try { $state = Get-Content $StateFile -Raw | ConvertFrom-Json } catch { $state = $null }
  if ($null -ne $state) {
    foreach ($entry in $state.windows) {
      if (Get-Process -Id $entry.pid -ErrorAction SilentlyContinue) {
        # /T closes the node process inside the window as well.
        & taskkill.exe /T /F /PID $entry.pid 2>&1 | Out-Null
        Write-Ok "پنجره‌ی قبلی «$($entry.name)» بسته شد."
      }
    }
  }
  Remove-Item $StateFile -ErrorAction SilentlyContinue
}

if ($Stop) {
  Write-Step 'بستن پنجره‌های اجرای قبلی'
  Stop-PreviousRun
  Write-Ok 'تمام شد. پایگاه داده و Redis در Docker روشن می‌مانند (برای خاموش کردن: docker compose stop).'
  exit 0
}

Write-Host ''
Write-Host '  Mondapac Drive — به‌روزرسانی و اجرای محلی' -ForegroundColor White
Write-Host "  $Root"

# --- 1. Prerequisites ------------------------------------------------------------------------

Write-Step 'بررسی پیش‌نیازها'

if (-not (Test-Command 'git')) { Stop-WithError 'Git نصب نیست. از https://git-scm.com نصب کنید و دوباره اجرا کنید.' }

if (-not (Test-Command 'node')) {
  Stop-WithError 'Node.js نصب نیست. نسخه‌ی 24 (LTS) را از https://nodejs.org نصب کنید.'
}
$nodeVersion = ((& node -v) -replace '^v', '').Trim()
$parts = $nodeVersion.Split('.')
if ([int]$parts[0] -lt 24 -or ([int]$parts[0] -eq 24 -and [int]$parts[1] -lt 20)) {
  Stop-WithError "Node.js نسخه‌ی $nodeVersion است؛ این پروژه 24.20 یا بالاتر می‌خواهد. نسخه‌ی 24 (LTS) را از https://nodejs.org نصب کنید."
}
Write-Ok "Node.js $nodeVersion"

if (-not (Test-Command 'pnpm')) {
  Write-Warn 'pnpm پیدا نشد؛ با corepack فعالش می‌کنم...'
  & corepack enable 2>&1 | Out-Null
  if (-not (Test-Command 'pnpm')) {
    Write-Warn 'corepack اجازه نداشت (معمولاً دسترسی مدیر می‌خواهد)؛ با npm نصبش می‌کنم...'
    & npm install --global pnpm@10 2>&1 | Out-Null
    $env:Path = "$env:APPDATA\npm;$env:Path"
  }
  if (-not (Test-Command 'pnpm')) {
    Stop-WithError 'نصب pnpm نشد. یک PowerShell با «Run as administrator» باز کنید، بزنید corepack enable و دوباره اجرا کنید.'
  }
}
Write-Ok "pnpm $((& pnpm -v) | Select-Object -Last 1)"

if (-not (Test-Command 'docker')) {
  Stop-WithError 'Docker نصب نیست. Docker Desktop را از https://www.docker.com/products/docker-desktop نصب کنید.'
}
& docker info 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  $dockerDesktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path $dockerDesktop) {
    Write-Warn 'Docker روشن نیست؛ Docker Desktop را باز می‌کنم و تا ۳ دقیقه صبر می‌کنم...'
    Start-Process $dockerDesktop
    $deadline = (Get-Date).AddMinutes(3)
    do {
      Start-Sleep -Seconds 5
      & docker info 2>&1 | Out-Null
    } while ($LASTEXITCODE -ne 0 -and (Get-Date) -lt $deadline)
  }
  if ($LASTEXITCODE -ne 0) { Stop-WithError 'Docker روشن نیست. Docker Desktop را باز کنید، صبر کنید تا «Engine running» شود و دوباره اجرا کنید.' }
}
Write-Ok 'Docker روشن است'

# --- 2. Latest changes -----------------------------------------------------------------------

$scriptPath = $MyInvocation.MyCommand.Path
if ($NoPull) {
  Write-Step 'دریافت آخرین تغییرات: رد شد (-NoPull)'
} else {
  Write-Step 'دریافت آخرین تغییرات از GitHub'
  $dirty = & git status --porcelain --untracked-files=no
  $branch = (& git rev-parse --abbrev-ref HEAD).Trim()
  if ($dirty) {
    Write-Warn 'در این پوشه تغییرات ذخیره‌نشده هست؛ برای اینکه چیزی از دست نرود، git pull انجام نشد:'
    $dirty | ForEach-Object { Write-Warn "  $_" }
    Write-Warn 'برنامه با همین کد فعلی اجرا می‌شود.'
  } else {
    if ($branch -ne 'main') {
      Write-Warn "شاخه‌ی فعلی $branch است؛ به main برمی‌گردم."
      & git checkout main 2>&1 | Out-Null
      if ($LASTEXITCODE -ne 0) { Stop-WithError 'رفتن به شاخه‌ی main نشد (git checkout main).' }
    }
    $before = (& git rev-parse HEAD).Trim()
    $scriptHashBefore = (Get-FileHash $scriptPath).Hash
    & git pull --ff-only origin main
    if ($LASTEXITCODE -ne 0) {
      Write-Warn 'git pull نشد (اینترنت یا اختلاف با GitHub). با همین کد فعلی ادامه می‌دهم.'
    } else {
      $after = (& git rev-parse HEAD).Trim()
      if ($before -eq $after) {
        Write-Ok 'کد به‌روز بود؛ تغییر تازه‌ای نیامد.'
      } else {
        $count = (& git rev-list --count --no-merges "$before..$after").Trim()
        Write-Ok "$count تغییر تازه دریافت شد:"
        & git log --no-merges --format='      %ad  %s' --date=short "$before..$after" | Select-Object -First 40 |
          ForEach-Object { Write-Host $_ }
        if ([int]$count -gt 40) { Write-Host '      ...' }
        if ((Get-FileHash $scriptPath).Hash -ne $scriptHashBefore) {
          Write-Warn 'خود این اسکریپت هم عوض شده؛ نسخه‌ی تازه‌اش را اجرا می‌کنم.'
          $forward = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $scriptPath, '-NoPull')
          if ($SkipBuild) { $forward += '-SkipBuild' }
          if ($Reset) { $forward += '-Reset' }
          & (Get-Process -Id $PID).Path @forward
          exit $LASTEXITCODE
        }
      }
    }
  }
}

# --- 3. Install and build --------------------------------------------------------------------

if (-not (Test-Path (Join-Path $Root '.env'))) {
  Copy-Item (Join-Path $Root '.env.example') (Join-Path $Root '.env')
  Write-Ok 'فایل .env از .env.example ساخته شد.'
}

# The build takes minutes, so it is skipped when the code is the one built last time.
$buildStamp = Join-Path $Root '.dev\run-local-built.txt'
$head = (& git rev-parse HEAD).Trim()
$localChanges = [bool](& git status --porcelain --untracked-files=no)
$builtBefore = (Test-Path $buildStamp) -and ((Get-Content $buildStamp -Raw).Trim() -eq $head) -and
  (-not $localChanges) -and (Test-Path (Join-Path $Root 'apps\api\dist\main.js'))

if ($SkipBuild) {
  Write-Step 'نصب و ساخت: رد شد (-SkipBuild)'
} elseif ($builtBefore) {
  Write-Step 'نصب و ساخت: این نسخه قبلاً ساخته شده؛ رد شد.'
} else {
  Write-Step 'نصب بسته‌ها (pnpm install)'
  & pnpm install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) { Stop-WithError 'pnpm install نشد. پیام بالا را ببینید.' }

  Write-Step 'ساخت پروژه (pnpm build) — اولین بار چند دقیقه طول می‌کشد'
  & pnpm build
  if ($LASTEXITCODE -ne 0) { Stop-WithError 'pnpm build نشد. پیام بالا را ببینید.' }
  Write-Ok 'ساخته شد.'
  if (-not $localChanges) {
    New-Item -ItemType Directory -Force -Path (Split-Path $buildStamp) | Out-Null
    Set-Content -Path $buildStamp -Value $head -Encoding ASCII
  }
}
if (-not (Test-Path (Join-Path $Root 'apps\api\dist\main.js'))) {
  Stop-WithError 'API ساخته نشده (apps\api\dist\main.js نیست). بدون -SkipBuild اجرا کنید.'
}

# --- 4. PostgreSQL and Redis -----------------------------------------------------------------

Write-Step 'روشن کردن PostgreSQL و Redis (docker compose)'
& docker compose up -d --wait
if ($LASTEXITCODE -ne 0) { Stop-WithError 'docker compose up نشد. پیام بالا را ببینید.' }
Write-Ok 'PostgreSQL روی پورت 5433 و Redis روی 6380 آماده‌اند.'

function Invoke-Psql([string]$Db, [string[]]$Arguments) {
  & docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d $Db @Arguments
}

# --- 5. Database -----------------------------------------------------------------------------

Write-Step "پایگاه داده‌ی $Database"
if ($Reset) {
  Write-Warn "-Reset: پایگاه داده‌ی $Database و همه‌ی داده‌های آزمایشی آن پاک می‌شود."
  $answer = Read-Host 'برای ادامه بنویسید yes'
  if ($answer -ne 'yes') { Stop-WithError 'لغو شد؛ چیزی پاک نشد.' }
  Stop-PreviousRun
  Invoke-Psql 'postgres' @('-c', "DROP DATABASE IF EXISTS $Database WITH (FORCE)") | Out-Null
  if ($LASTEXITCODE -ne 0) { Stop-WithError "پاک کردن $Database نشد." }
  Remove-Item $SeedFile -ErrorAction SilentlyContinue
  Write-Ok "$Database پاک شد."
}

$exists = Invoke-Psql 'postgres' @('-Atc', "SELECT 1 FROM pg_database WHERE datname = '$Database'")
if ($LASTEXITCODE -ne 0) { Stop-WithError 'اتصال به PostgreSQL داخل Docker نشد.' }
if (-not (("$exists").Trim() -eq '1')) {
  Invoke-Psql 'postgres' @('-c', "CREATE DATABASE $Database TEMPLATE template1") | Out-Null
  if ($LASTEXITCODE -ne 0) { Stop-WithError "ساختن $Database نشد." }
  Write-Ok "$Database ساخته شد."
}
# The bootstrap converges, so it also picks up role changes that came with a pull.
Invoke-Psql $Database @('-q', '-f', '/drive-bootstrap/bootstrap-dev.sql') 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Stop-WithError 'اجرای bootstrap-dev.sql نشد.' }
Write-Ok 'نقش‌های پایگاه داده آماده‌اند.'

$env:MIGRATION_DATABASE_URL = $MigrationDatabaseUrl
& pnpm db:migrate
$migrateExit = $LASTEXITCODE
Remove-Item Env:MIGRATION_DATABASE_URL -ErrorAction SilentlyContinue
if ($migrateExit -ne 0) { Stop-WithError 'اعمال migrationها نشد (pnpm db:migrate). پیام بالا را ببینید.' }
Write-Ok 'migrationها اعمال شدند.'

# --- 6. Environment shared by the seed, the API and the worker ---------------------------------

$env:NODE_ENV = 'development'
$env:HOSTED_MARKETS = 'AU,ZZ'
$env:DATABASE_URL = $ApiDatabaseUrl
$env:DEV_ADMIN_ORIGINS = $PanelUrl
& node scripts/dev-config.mjs | ForEach-Object {
  $key, $value = $_ -split '=', 2
  if ($key) { Set-Item "env:$key" $value }
}
if ($LASTEXITCODE -ne 0) { Stop-WithError 'node scripts/dev-config.mjs نشد.' }

# --- 7. Seed (first run only) ----------------------------------------------------------------

if (Test-Path $SeedFile) {
  Write-Step "داده‌های نمونه: قبلاً ساخته شده ($SeedFile)"
} else {
  Write-Step "ساختن داده‌های نمونه‌ی $Market (فقط بار اول)"
  # Stop the old API and worker first: the seed and a running worker would both dispatch.
  Stop-PreviousRun
  # Plain node, not pnpm, so the seed's own exit code (2: already seeded) reaches this script.
  $env:DEV_SEED_SKIP_BUILD = '1'
  & node scripts/dev-seed.mjs --market $Market
  $seedExit = $LASTEXITCODE
  Remove-Item Env:DEV_SEED_SKIP_BUILD -ErrorAction SilentlyContinue
  if ($seedExit -eq 2) {
    Write-Warn "پایگاه داده قبلاً داده‌ی نمونه دارد ولی فایل رمزها ($SeedFile) نیست."
    Write-Warn 'برای ساختن دوباره از صفر: run-local.cmd -Reset'
  } elseif ($seedExit -ne 0) {
    Stop-WithError 'ساختن داده‌های نمونه نشد (pnpm dev:seed). پیام بالا را ببینید.'
  } else {
    Write-Ok "ساخته شد. رمزها در $SeedFile"
  }
}

# --- 8. Panel settings -----------------------------------------------------------------------

$panelEnv = Join-Path $Root 'apps\panel\.env.local'
if (-not (Test-Path $panelEnv)) {
  Copy-Item (Join-Path $Root 'apps\panel\.env.example') $panelEnv
  Write-Ok 'apps\panel\.env.local ساخته شد.'
}
$panelLines = Get-Content $panelEnv
$wanted = "API_BASE_URL=http://localhost:$ApiPort"
if ($panelLines -notcontains $wanted) {
  $panelLines = @($panelLines | Where-Object { $_ -notmatch '^API_BASE_URL=' }) + $wanted
  Set-Content -Path $panelEnv -Value $panelLines -Encoding ASCII
  Write-Ok "در apps\panel\.env.local گذاشته شد: $wanted"
}

# Settings that apps\panel\.env.example gained after this .env.local was made (for example
# PANEL_TIME_ZONE, handoff 61) are added with their example values.
$panelLines = @(Get-Content $panelEnv)
$added = @()
foreach ($line in Get-Content (Join-Path $Root 'apps\panel\.env.example')) {
  if ($line -match '^([A-Z0-9_]+)=') {
    $name = $Matches[1]
    if (-not ($panelLines | Where-Object { $_ -match "^$name=" })) {
      $panelLines += $line
      $added += $name
    }
  }
}
if ($added.Count -gt 0) {
  Set-Content -Path $panelEnv -Value $panelLines -Encoding ASCII
  Write-Ok ("به apps\panel\.env.local اضافه شد: " + ($added -join ', '))
}

# --- 8b. Base map (first run only, handoff 61) -----------------------------------------------

$mapFile = Join-Path $Root "apps\panel\map-data\$Market.pmtiles"
if (Test-Path $mapFile) {
  Write-Step "نقشه‌ی پایه: قبلاً دریافت شده ($mapFile)"
} else {
  Write-Step 'دریافت نقشه‌ی پایه (فقط بار اول؛ چند دقیقه و چند صد مگابایت)'
  & node scripts/map/fetch-base-map.mjs --market $Market
  if ($LASTEXITCODE -ne 0) {
    Write-Warn 'نقشه‌ی پایه دریافت نشد؛ پنل بدون نقشه اجرا می‌شود. بعداً دوباره: pnpm map:fetch --market AU'
  }
}

# --- 9. Start the API, the worker and the panel ----------------------------------------------

Write-Step 'روشن کردن API، worker و پنل در سه پنجره‌ی جدا'
Stop-PreviousRun

$shell = (Get-Process -Id $PID).Path
function Start-Window([string]$Name, [string]$Directory, [string]$Command) {
  $full = "`$Host.UI.RawUI.WindowTitle = 'Mondapac Drive - $Name'; Set-Location -LiteralPath '$($Directory -replace "'", "''")'; $Command"
  $encoded = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($full))
  $process = Start-Process -FilePath $shell -PassThru `
    -ArgumentList @('-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded)
  return @{ name = $Name; pid = $process.Id }
}

$windows = @()
$windows += Start-Window 'API' $Root "`$env:APP_ROLE = 'api'; `$env:PORT = '$ApiPort'; node apps/api/dist/main"
$windows += Start-Window 'worker' $Root "`$env:APP_ROLE = 'worker'; Remove-Item Env:PORT -ErrorAction SilentlyContinue; node apps/api/dist/main"
$panelCommand = 'Remove-Item Env:DATABASE_URL, Env:APP_ROLE, Env:HOSTED_MARKETS -ErrorAction SilentlyContinue; ' +
  "`$env:PORT = '$PanelPort'; pnpm --filter @mondapac-drive/panel dev"
$windows += Start-Window 'panel' $Root $panelCommand
New-Item -ItemType Directory -Force -Path (Split-Path $StateFile) | Out-Null
@{ windows = $windows } | ConvertTo-Json -Depth 4 | Set-Content -Path $StateFile -Encoding ASCII

function Wait-Http([string]$Url, [int]$Seconds) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    try {
      Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5 | Out-Null
      return $true
    } catch {
      # Any HTTP answer, even an error status, means the server is up.
      if ($_.Exception.Response) { return $true }
    }
    Start-Sleep -Seconds 2
  }
  return $false
}

if (Wait-Http "http://localhost:$ApiPort/health/ready" 90) {
  Write-Ok "API آماده است: http://localhost:$ApiPort/health/ready"
} else {
  Write-Warn 'API هنوز جواب نداده؛ پنجره‌ی «Mondapac Drive - API» را ببینید.'
}
Write-Ok 'پنل در حال آماده شدن است (بار اول تا یکی دو دقیقه)...'
if (-not (Wait-Http "http://localhost:$PanelPort/" 180)) {
  Write-Warn 'پنل هنوز جواب نداده؛ پنجره‌ی «Mondapac Drive - panel» را ببینید.'
}
Start-Process $PanelUrl

# --- 10. Where things are --------------------------------------------------------------------

Write-Host ''
Write-Host '  همه چیز روشن است.' -ForegroundColor Green
Write-Host ''
Write-Host "  پنل عملیات:        $PanelUrl   (در Chrome یا Edge)"
Write-Host "  API:               http://localhost:$ApiPort"
Write-Host "  رمزها و کلیدها:    $SeedFile"
Write-Host '                     ایمیل و رمز مدیر، کلید TOTP مدیر (در Google/Microsoft Authenticator'
Write-Host '                     با «وارد کردن کلید» اضافه کنید)، کلید API فروشنده، ایمیل و رمز پیک.'
Write-Host '  کد ورود مدیر بدون اپ: totp.cmd را دوبار کلیک کنید (یا pnpm dev:totp --market AU)'
Write-Host '  نقش پیک بدون گوشی: pnpm smoke:courier --market AU   (فقط یک بار بعد از هر seed)'
Write-Host ''
Write-Host '  برای خاموش کردن:   run-local.cmd -Stop   (یا پنجره‌ها را ببندید)'
Write-Host '  برای شروع از صفر:  run-local.cmd -Reset'
Write-Host ''
