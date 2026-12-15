# 재난안전데이터 공유플랫폼 '행정안전부_공통POI_보안등'(DSSP-IF-00083)을 전국 단위로 내려받습니다.
# - 한 번에 1,000건씩 받아 data-raw\safetydata-security-light\p00001.json ... 으로 저장합니다.
# - 이미 받은 페이지는 건너뛰므로, 중간에 끊기거나 하루 호출 한도에 걸리면 다시 실행하면 이어서 받습니다.
# - 하루 최대 호출은 플랫폼 신청값(1,000건)보다 조금 적은 990건으로 멈춥니다.
# - 키 값은 출력하지 않습니다.
# 실행(pass 폴더에서): powershell -ExecutionPolicy Bypass -File .\maru-ai\scripts\download_security_lights.ps1
param([int]$DailyLimit = 990)

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$dotenv = @{}
foreach ($file in @((Join-Path $projectRoot 'backend\.env'), (Join-Path $projectRoot 'maru-ai\.env'))) {
  if (-not (Test-Path $file)) { continue }
  foreach ($line in Get-Content -LiteralPath $file -Encoding UTF8) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }
    $index = $trimmed.IndexOf('=')
    if ($index -lt 1) { continue }
    $name = $trimmed.Substring(0, $index).Trim()
    if (-not $dotenv.ContainsKey($name)) { $dotenv[$name] = $trimmed.Substring($index + 1).Trim().Trim('"').Trim("'") }
  }
}
$key = $dotenv['SAFETYDATA_API_KEY']
if (-not $key) { $key = [Environment]::GetEnvironmentVariable('SAFETYDATA_API_KEY') }
if (-not $key) { Write-Host 'SAFETYDATA_API_KEY가 backend\.env에 없어요.'; exit 1 }

$outDir = Join-Path $projectRoot 'data-raw\safetydata-security-light'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$quotaFile = Join-Path $outDir '_quota.json'
$today = (Get-Date).ToString('yyyy-MM-dd')
$used = 0
if (Test-Path $quotaFile) {
  $quota = Get-Content -LiteralPath $quotaFile -Raw | ConvertFrom-Json
  if ($quota.date -eq $today) { $used = [int]$quota.used }
}

function Save-Quota {
  [IO.File]::WriteAllText($quotaFile, (@{ date = $today; used = $script:used } | ConvertTo-Json -Compress))
}

function Get-PageText([int]$page, [int]$rows) {
  if ($script:used -ge $DailyLimit) { return $null }
  $url = 'https://www.safetydata.go.kr/V2/api/DSSP-IF-00083?serviceKey=' + [uri]::EscapeDataString($key) +
    "&pageNo=$page&numOfRows=$rows&returnType=json"
  $script:used++
  Save-Quota
  $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 90
  return [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray())
}

# 응답 형식이 문서마다 조금씩 달라서, 항목 배열과 totalCount를 이름으로 찾아 쓴다.
function Find-Items($node) {
  if ($null -eq $node) { return @() }
  foreach ($name in 'body', 'items', 'item', 'data', 'list') {
    $value = $node.$name
    if ($value -is [array]) { return @($value) }
    if ($value -and $value.PSObject.Properties.Count -gt 0 -and -not ($value -is [string])) {
      $inner = Find-Items $value
      if ($inner.Count -gt 0) { return $inner }
    }
  }
  return @()
}

function Find-Total($node) {
  if ($null -eq $node -or $node -is [string] -or $node -is [array]) { return $null }
  foreach ($property in $node.PSObject.Properties) {
    if ($property.Name -eq 'totalCount') { return [int]$property.Value }
    $inner = Find-Total $property.Value
    if ($null -ne $inner) { return $inner }
  }
  return $null
}

Write-Host "[보안등 다운로드] 저장 위치: $outDir"
Write-Host "오늘 사용한 호출: $used / $DailyLimit"

$firstPath = Join-Path $outDir 'p00001.json'
if (-not (Test-Path $firstPath)) {
  $text = Get-PageText 1 1000
  if ($null -eq $text) { Write-Host '오늘 호출 한도에 도달했어요. 내일 다시 실행해 주세요.'; exit 0 }
  $json = $text | ConvertFrom-Json
  $items = Find-Items $json
  if ($items.Count -eq 0) {
    Write-Host '항목을 찾지 못했어요. 응답 앞부분:'
    Write-Host ($text.Substring(0, [Math]::Min(600, $text.Length)))
    exit 1
  }
  [IO.File]::WriteAllText($firstPath, $text, (New-Object Text.UTF8Encoding($false)))
}

$first = Get-Content -LiteralPath $firstPath -Raw -Encoding UTF8 | ConvertFrom-Json
$total = Find-Total $first
$sample = (Find-Items $first)[0]
Write-Host ('전체 건수: ' + $(if ($null -ne $total) { $total } else { '알 수 없음' }))
Write-Host ('항목 필드: ' + (($sample.PSObject.Properties | ForEach-Object { $_.Name + '=' + $_.Value }) -join ', '))

$pages = if ($null -ne $total) { [Math]::Ceiling($total / 1000) } else { 100000 }
for ($page = 2; $page -le $pages; $page++) {
  $path = Join-Path $outDir ('p{0:D5}.json' -f $page)
  if (Test-Path $path) { continue }
  $text = $null
  for ($attempt = 1; $attempt -le 3 -and $null -eq $text; $attempt++) {
    try { $text = Get-PageText $page 1000 }
    catch { Write-Host ("  {0}쪽 실패({1}/3): {2}" -f $page, $attempt, $_.Exception.Message); Start-Sleep -Seconds 5 }
    if ($script:used -ge $DailyLimit -and $null -eq $text) { break }
  }
  if ($null -eq $text) {
    Write-Host "오늘 호출 한도($DailyLimit)에 도달했거나 계속 실패했어요. 내일 같은 명령으로 다시 실행하면 $page 쪽부터 이어서 받아요."
    exit 0
  }
  $items = Find-Items ($text | ConvertFrom-Json)
  if ($items.Count -eq 0) { Write-Host "$page 쪽이 비어 있어 여기서 마칩니다."; break }
  [IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding($false)))
  if ($page % 50 -eq 0) { Write-Host ("  {0}/{1}쪽 받음 (오늘 호출 {2})" -f $page, $pages, $script:used) }
}

$saved = (Get-ChildItem -LiteralPath $outDir -Filter 'p*.json').Count
Write-Host "완료: $saved 쪽 저장. 결과를 그대로 복사해서 보내 주세요."
