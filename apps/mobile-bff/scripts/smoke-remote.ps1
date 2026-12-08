<#
  Humo REMOTO del BFF movil desplegado (H7, auditoria MOVIL #1): integracion contra el Gateway REAL (Render) a traves del BFF ya desplegado.
  Reemplaza al criterio «integracion con el Gateway local» (decision del humano: el stack local exige .env con secretos y mas memoria de la disponible).
  Solo lecturas: no crea reservas, no envia credenciales ni tokens. No tiene valores fijos: la URL es un parametro.

  Uso:  .\apps\mobile-bff\scripts\smoke-remote.ps1 -BffUrl https://<url-del-bff-desplegado>
        (opcionales: -Origin UIO -Destination GYE -DaysAhead 14)
  Comprueba: health, health?deep=1 (Gateway UP), airports, config (production y testPaymentScenarios false), /me sin token = 401,
  ruta de administracion = 404 y una busqueda real con totalOffers > 0. Sale con codigo 1 si algo falla.
#>
param(
  [Parameter(Mandatory = $true)][string]$BffUrl,
  [string]$Origin = 'UIO',
  [string]$Destination = 'GYE',
  [ValidateRange(1, 300)][int]$DaysAhead = 14,
  [int]$TimeoutSeconds = 120
)
$ErrorActionPreference = 'Stop'
$base = $BffUrl.TrimEnd('/')
if ($base -notmatch '^https://') { throw 'BffUrl debe ser https (el BFF desplegado)' }
$script:failed = 0

function Invoke-Probe([string]$Method, [string]$Path, $Body = $null) {
  $headers = @{ 'X-Device-Fingerprint' = 'smoke-remote-00000001'; 'X-Correlation-Id' = ('smoke-' + [guid]::NewGuid().ToString('N').Substring(0, 12)) }
  $params = @{ Uri = "$base$Path"; Method = $Method; Headers = $headers; UseBasicParsing = $true; TimeoutSec = $TimeoutSeconds }
  if ($null -ne $Body) { $params.Body = ($Body | ConvertTo-Json -Depth 6 -Compress); $params.ContentType = 'application/json' }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  try { $response = Invoke-WebRequest @params; $status = [int]$response.StatusCode; $text = $response.Content }
  catch [System.Net.WebException] {
    if ($null -eq $_.Exception.Response) { throw }
    $status = [int]$_.Exception.Response.StatusCode
    $text = $_.ErrorDetails.Message  # en Windows PowerShell 5.1 el cuerpo del error ya viene aqui (el flujo de la respuesta llega vacio)
  }
  $watch.Stop()
  $json = $null; try { $json = $text | ConvertFrom-Json } catch { }
  [pscustomobject]@{ Status = $status; Json = $json; Seconds = [math]::Round($watch.Elapsed.TotalSeconds, 2) }
}

function Check([string]$Name, $Probe, [bool]$Condition, [string]$Detail) {
  $mark = if ($Condition) { 'PASS' } else { 'FAIL'; $script:failed++ }
  '{0}  {1,-44} HTTP {2}  {3,6} s  {4}' -f $mark, $Name, $Probe.Status, $Probe.Seconds, $Detail
}

"Humo remoto del BFF movil (UTC {0:yyyy-MM-dd HH:mm:ss})" -f (Get-Date).ToUniversalTime()
$p = Invoke-Probe GET '/mobile/v1/health';                 Check 'health' $p ($p.Status -eq 200 -and $p.Json.bff -eq 'UP') ($p.Json | ConvertTo-Json -Compress)
$p = Invoke-Probe GET '/mobile/v1/health?deep=1';          Check 'health?deep=1 (Gateway real)' $p ($p.Status -eq 200 -and $p.Json.gateway -eq 'UP') ($p.Json | ConvertTo-Json -Compress)
$p = Invoke-Probe GET '/mobile/v1/airports';               Check 'airports' $p ($p.Status -eq 200 -and @($p.Json.airports).Count -gt 0) ('{0} aeropuertos' -f @($p.Json.airports).Count)
$p = Invoke-Probe GET '/mobile/v1/config';                 Check 'config' $p ($p.Status -eq 200 -and $p.Json.testPaymentScenarios -eq $false) ('envName={0} testPaymentScenarios={1}' -f $p.Json.envName, $p.Json.testPaymentScenarios)
$p = Invoke-Probe GET '/mobile/v1/me';                     Check '/me sin token = 401' $p ($p.Status -eq 401 -and $p.Json.error.code -eq 'UNAUTHENTICATED') ('code={0}' -f $p.Json.error.code)
$p = Invoke-Probe GET '/api/admin/v1/flights';             Check 'ruta de administracion = 404' $p ($p.Status -eq 404) ''
$date = (Get-Date).ToUniversalTime().AddDays($DaysAhead).ToString('yyyy-MM-dd')
$search = @{ itineraries = @(@{ origin = $Origin; destination = $Destination; departureDate = $date }); passengers = @{ adults = 1 } }
$p = Invoke-Probe POST '/mobile/v1/flights/search' $search; Check ("busqueda $Origin-$Destination $date") $p ($p.Status -eq 200 -and $p.Json.totalOffers -gt 0) ('totalOffers={0}' -f $p.Json.totalOffers)

if ($script:failed -gt 0) { "RESULTADO: FALLA ($($script:failed) comprobaciones)"; exit 1 }
'RESULTADO: OK (todas las comprobaciones pasaron)'
