# 마루 동네 데이터용 API 키 점검 스크립트
# - 키 값은 출력하지 않습니다(설정 여부와 길이, API 응답 상태만 표시).
# - 실행: powershell -ExecutionPolicy Bypass -File .\maru-ai\scripts\check_api_keys.ps1
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# backend/.env, maru-ai/.env 의 KEY=VALUE 도 읽는다(값은 출력하지 않음). 시스템 환경변수보다 .env 를 먼저 본다.
$dotenv = @{}
$projectRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$envFiles = @((Join-Path $projectRoot 'backend\.env'), (Join-Path $projectRoot 'maru-ai\.env'))
foreach ($file in $envFiles) {
  if (-not (Test-Path $file)) { continue }
  Write-Host "[.env 읽음] $file"
  foreach ($line in Get-Content -LiteralPath $file -Encoding UTF8) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }
    if ($trimmed.StartsWith('export ')) { $trimmed = $trimmed.Substring(7).Trim() }
    $index = $trimmed.IndexOf('=')
    if ($index -lt 1) { continue }
    $key = $trimmed.Substring(0, $index).Trim()
    $value = $trimmed.Substring($index + 1).Trim().Trim('"').Trim("'")
    if (-not $dotenv.ContainsKey($key)) { $dotenv[$key] = $value }
  }
}

function Get-Setting($name) {
  if ($dotenv.ContainsKey($name) -and $dotenv[$name]) { return $dotenv[$name] }
  foreach ($scope in 'Process', 'User', 'Machine') {
    $value = [Environment]::GetEnvironmentVariable($name, $scope)
    if ($value) { return $value.Trim() }
  }
  return $null
}

$vworldKey = Get-Setting 'VWORLD_API_KEY'
$vworldDomain = Get-Setting 'VWORLD_DOMAIN'
# 공공데이터포털 일반 인증키는 계정당 하나라서, 따로 없으면 실거래가 API에 쓰는 같은 키를 사용한다.
$dataKey = Get-Setting 'DATA_GO_KR_SERVICE_KEY'
$dataKeySource = 'DATA_GO_KR_SERVICE_KEY'
if (-not $dataKey) { $dataKey = Get-Setting 'MOLIT_RENT_API_KEY'; $dataKeySource = 'MOLIT_RENT_API_KEY' }

Write-Host '[환경변수]'
foreach ($name in 'VWORLD_API_KEY', 'VWORLD_DOMAIN', 'DATA_GO_KR_SERVICE_KEY', 'MOLIT_RENT_API_KEY') {
  $value = Get-Setting $name
  if ($name -eq 'VWORLD_DOMAIN' -and $value) { Write-Host ("  {0}: {1}" -f $name, $value) }
  elseif ($value) { Write-Host ("  {0}: 설정됨 (길이 {1})" -f $name, $value.Length) }
  else { Write-Host ("  {0}: 없음" -f $name) }
}
if ($dataKey) { Write-Host "  → 공공데이터포털 호출에는 $dataKeySource 값을 사용해요." }
if ($vworldKey -and $vworldKey -match '^\d+$') {
  Write-Host '  ! VWORLD_API_KEY가 숫자로만 되어 있어요. 신청번호일 수 있으니 인증키관리에서 영문·숫자가 섞인 긴 키인지 확인해 주세요.'
}
if ($dataKey -and $dataKey.Contains('%')) {
  Write-Host '  ! DATA_GO_KR_SERVICE_KEY에 %가 들어 있어요. 공공데이터포털의 "Decoding" 키를 넣어 주세요.'
}

# 부산 우동(시연 후보 동네) 좌표
$x = 129.1460
$y = 35.1638

function Get-Json($url) {
  $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 30
  # Windows PowerShell 5.1은 charset이 없는 응답을 ISO-8859-1로 읽어 한글이 깨지므로, 바이트를 UTF-8로 직접 푼다.
  $text = [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray())
  try { return $text | ConvertFrom-Json }
  catch { throw ("JSON이 아닌 응답: " + ($text -replace '\s+', ' ').Substring(0, [Math]::Min(300, $text.Length))) }
}

function Show-Properties($properties) {
  ($properties.PSObject.Properties | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ', '
}

function Test-Step($title, [scriptblock]$block) {
  Write-Host ''
  Write-Host "[$title]"
  try { & $block } catch { Write-Host ("  실패: " + $_.Exception.Message) }
}

function VWorld-Url($data, $geomFilter, $size) {
  $query = @(
    'service=data', 'request=GetFeature', 'version=2.0', 'format=json', 'crs=EPSG:4326',
    'geometry=false', 'attribute=true', "size=$size", "data=$data",
    ('geomFilter=' + [uri]::EscapeDataString($geomFilter)),
    ('key=' + [uri]::EscapeDataString($vworldKey)),
    ('domain=' + [uri]::EscapeDataString([string]$vworldDomain))
  ) -join '&'
  return "https://api.vworld.kr/req/data?$query"
}

Test-Step '1. 브이월드 읍면동 경계 (LT_C_ADEMD_INFO)' {
  if (-not $vworldKey) { Write-Host '  건너뜀: VWORLD_API_KEY 없음'; return }
  if (-not $vworldDomain) { Write-Host '  ! VWORLD_DOMAIN 없음: 웹사이트 유형 키는 신청서의 서비스URL을 domain으로 보내야 해요.' }
  $result = Get-Json (VWorld-Url 'LT_C_ADEMD_INFO' "POINT($x $y)" 1)
  Write-Host "  상태: $($result.response.status)"
  if ($result.response.status -eq 'OK') {
    Write-Host ("  결과: " + (Show-Properties $result.response.result.featureCollection.features[0].properties))
  } else { Write-Host ("  오류: " + ($result.response.error | ConvertTo-Json -Compress)) }
}

Test-Step '2. 브이월드 도로명주소 건물 (LT_C_SPBD)' {
  if (-not $vworldKey) { Write-Host '  건너뜀: VWORLD_API_KEY 없음'; return }
  $box = "BOX($($x - 0.001),$($y - 0.001),$($x + 0.001),$($y + 0.001))"
  $result = Get-Json (VWorld-Url 'LT_C_SPBD' $box 3)
  Write-Host "  상태: $($result.response.status)"
  if ($result.response.status -eq 'OK') {
    Write-Host ("  전체 건수: " + $result.response.record.total)
    Write-Host ("  첫 건물 속성: " + (Show-Properties $result.response.result.featureCollection.features[0].properties))
  } else { Write-Host ("  오류: " + ($result.response.error | ConvertTo-Json -Compress)) }
}

Test-Step '3. 브이월드 도로중심선 (LT_L_N3A0020000)' {
  if (-not $vworldKey) { Write-Host '  건너뜀: VWORLD_API_KEY 없음'; return }
  $box = "BOX($($x - 0.002),$($y - 0.002),$($x + 0.002),$($y + 0.002))"
  $result = Get-Json (VWorld-Url 'LT_L_N3A0020000' $box 3)
  Write-Host "  상태: $($result.response.status)"
  if ($result.response.status -eq 'OK') {
    Write-Host ("  첫 도로 속성: " + (Show-Properties $result.response.result.featureCollection.features[0].properties))
  } else { Write-Host ("  오류: " + ($result.response.error | ConvertTo-Json -Compress)) }
}

Test-Step '4. 소상공인 상가(상권)정보 - 반경 300m 상가' {
  if (-not $dataKey) { Write-Host '  건너뜀: 공공데이터포털 키 없음'; return }
  $url = 'https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInRadius?serviceKey=' + [uri]::EscapeDataString($dataKey) +
    "&pageNo=1&numOfRows=3&radius=300&cx=$x&cy=$y&type=json"
  $result = Get-Json $url
  Write-Host ("  결과코드: {0} {1}" -f $result.header.resultCode, $result.header.resultMsg)
  if ($result.body) { Write-Host ("  반경 내 상가 수: " + $result.body.totalCount) }
}

Test-Step '5. TAGO 버스정류소정보 - 지원 도시에 부산·나주가 있는지' {
  if (-not $dataKey) { Write-Host '  건너뜀: 공공데이터포털 키 없음'; return }
  $url = 'https://apis.data.go.kr/1613000/BusSttnInfoInqireService/getCtyCodeList?serviceKey=' + [uri]::EscapeDataString($dataKey) + '&_type=json'
  $result = Get-Json $url
  Write-Host ("  결과코드: {0} {1}" -f $result.response.header.resultCode, $result.response.header.resultMsg)
  $cities = @($result.response.body.items.item)
  Write-Host ("  지원 도시 수: " + $cities.Count)
  if ($cities.Count -gt 0) { Write-Host ("  항목 필드: " + (($cities[0].PSObject.Properties | ForEach-Object { $_.Name }) -join ', ')) }
  $names = $cities | ForEach-Object { "{0}({1})" -f $_.cityname, $_.citycode }
  Write-Host ("  전체 목록: " + ($names -join ' '))
  $found = $cities | Where-Object { "$($_.cityname)" -match '나주|부산|전남|전라남' }
  if ($found) { $found | ForEach-Object { Write-Host ("  - 찾음: {0} (도시코드 {1})" -f $_.cityname, $_.citycode) } }
  else { Write-Host '  - 목록에 부산·나주가 없어요.' }
}

Test-Step '6. GIS건물통합정보 (getBldgisSpceWFS, dt_d010) - 건물 용도 확인' {
  if (-not $vworldKey) { Write-Host '  건너뜀: VWORLD_API_KEY 없음'; return }
  $d = 0.001
  # WFS 1.1.0 + EPSG:4326은 서버마다 축 순서(위도,경도 / 경도,위도)가 달라 두 가지를 차례로 시도한다.
  $attempts = @(
    @{ label = '위도,경도 순서'; bbox = "$($y - $d),$($x - $d),$($y + $d),$($x + $d)" },
    @{ label = '경도,위도 순서'; bbox = "$($x - $d),$($y - $d),$($x + $d),$($y + $d)" }
  )
  foreach ($attempt in $attempts) {
    $query = @(
      'typename=dt_d010', ('bbox=' + $attempt.bbox), 'srsName=EPSG:4326', 'maxFeatures=20',
      'resultType=results', 'output=application/json',
      ('key=' + [uri]::EscapeDataString($vworldKey)),
      ('domain=' + [uri]::EscapeDataString([string]$vworldDomain))
    ) -join '&'
    Write-Host ("  시도: " + $attempt.label)
    try { $result = Get-Json "https://api.vworld.kr/ned/wfs/getBldgisSpceWFS?$query" }
    catch { Write-Host ("    실패: " + $_.Exception.Message); continue }
    $features = @($result.features | Where-Object { $_ })
    Write-Host ("    받은 건물 수: " + $features.Count)
    if ($features.Count -eq 0) { continue }
    Write-Host ("    첫 건물 속성: " + (Show-Properties $features[0].properties))
    $useFields = $features[0].properties.PSObject.Properties.Name | Where-Object { $_ -match '(?i)prpos|purps|usage|용도|^a8$|^a9$' }
    foreach ($field in $useFields) {
      $values = $features | ForEach-Object { "$($_.properties.$field)" } | Where-Object { $_ } | Sort-Object -Unique
      Write-Host ("    용도 후보 [{0}]: {1}" -f $field, ($values -join ' / '))
    }
    if (-not $useFields) { Write-Host '    용도처럼 보이는 필드 이름을 못 찾았어요. 위 첫 건물 속성을 그대로 보내 주세요.' }
    return
  }
  Write-Host '  두 방식 모두 건물을 받지 못했어요. 위 실패 메시지를 그대로 보내 주세요.'
}

function Test-DataGoKr($label, $urls) {
  foreach ($base in $urls) {
    $url = $base + $(if ($base.Contains('?')) { '&' } else { '?' }) + 'serviceKey=' + [uri]::EscapeDataString($dataKey)
    try { $result = Get-Json $url }
    catch { Write-Host ("  [{0}] 실패: {1}" -f $label, $_.Exception.Message); continue }
    $header = $result.response.header
    if (-not $header) { $header = $result.header }
    $body = $result.response.body
    if (-not $body) { $body = $result.body }
    Write-Host ("  [{0}] 결과코드: {1} {2}" -f $label, $header.resultCode, $header.resultMsg)
    if ($body) {
      Write-Host ("    전체 건수: " + $body.totalCount)
      $items = @($body.items.item | Where-Object { $_ })
      if ($items.Count -eq 0) { $items = @($body.items | Where-Object { $_ }) }
      if ($items.Count -gt 0) { Write-Host ("    첫 항목: " + (Show-Properties $items[0])) }
    }
    return
  }
}

Test-Step '7. 밤길·러닝용 공공데이터포털 API (활용신청 여부 확인)' {
  if (-not $dataKey) { Write-Host '  건너뜀: 공공데이터포털 키 없음'; return }
  Test-DataGoKr '행안부 CCTV (해운대구 3330000)' @(
    'https://apis.data.go.kr/1741000/cctv_info/info?pageNo=1&numOfRows=2&returnType=json&cond%5BOPN_ATMY_GRP_CD::EQ%5D=3330000',
    'https://apis.data.go.kr/1741000/cctv_info?pageNo=1&numOfRows=2&returnType=json&cond%5BOPN_ATMY_GRP_CD::EQ%5D=3330000')
  Test-DataGoKr '전국보안등정보표준데이터' @('https://api.data.go.kr/openapi/tn_pubr_public_scrty_lmp_api?pageNo=1&numOfRows=2&type=json')
  Test-DataGoKr '전국도시공원정보표준데이터' @('https://api.data.go.kr/openapi/tn_pubr_public_cty_park_info_api?pageNo=1&numOfRows=2&type=json')
}

Write-Host ''
Write-Host '완료. 위 결과를 그대로 복사해서 보내 주세요(키 값은 출력되지 않습니다).'
