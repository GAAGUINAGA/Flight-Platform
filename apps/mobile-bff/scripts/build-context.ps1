<#
  Arma en %TEMP% una carpeta con SOLO lo que copia apps/mobile-bff/Dockerfile (unos cientos de KB, no los ~630 MB del repositorio con node_modules)
  para subirla a Cloud Build:  gcloud builds submit <carpeta> --config ...   (ver la guía de despliegue en la bitácora de M1, §3).
  Falla si falta algún archivo o carpeta. La lista de $Sources debe ser exactamente la de las líneas COPY del Dockerfile: lo vigila
  apps/mobile-bff/test/build-context.test.ts. No incluye src/vendor (se genera dentro de la imagen), node_modules ni dist.
  Uso (desde cualquier carpeta):  .\apps\mobile-bff\scripts\build-context.ps1        -> imprime la ruta de la carpeta
#>
param([string]$Destination = (Join-Path ([IO.Path]::GetTempPath()) 'mobile-bff-build-context'))
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path

# BEGIN SOURCES (una ruta por línea, relativa a la raíz del repositorio, con /)
$Sources = @(
  'tsconfig.base.json',
  'packages/shared/src/passenger-rules.ts',
  'packages/shared/src/countries.ts',
  'packages/shared/src/airport-zones.ts',
  'packages/format/src/airports.ts',
  'packages/format/src/datetime.ts',
  'apps/mobile-bff/package.json',
  'apps/mobile-bff/package-lock.json',
  'apps/mobile-bff/scripts',
  'apps/mobile-bff/tsconfig.json',
  'apps/mobile-bff/src'
)
# END SOURCES
$Dockerfile = 'apps/mobile-bff/Dockerfile'

$missing = @($Sources + $Dockerfile | Where-Object { -not (Test-Path -LiteralPath (Join-Path $Root $_)) })
if ($missing.Count -gt 0) { throw "Faltan archivos que el Dockerfile necesita: $($missing -join ', ')" }

# Solo se borra una carpeta de contexto anterior que este mismo script creó (lleva una marca).
$Marker = '.mobile-bff-build-context'
if (Test-Path -LiteralPath $Destination) {
  if (-not (Test-Path -LiteralPath (Join-Path $Destination $Marker))) { throw "$Destination ya existe y no la creó este script: elige otra carpeta con -Destination" }
  Remove-Item -LiteralPath $Destination -Recurse -Force
}
New-Item -ItemType Directory -Path $Destination | Out-Null
Set-Content -LiteralPath (Join-Path $Destination $Marker) -Value 'carpeta generada por apps/mobile-bff/scripts/build-context.ps1' -Encoding ascii

foreach ($rel in $Sources + $Dockerfile) {
  $from = Join-Path $Root $rel
  $to = Join-Path $Destination $rel
  New-Item -ItemType Directory -Path (Split-Path $to -Parent) -Force | Out-Null
  if (Test-Path -LiteralPath $from -PathType Container) {
    Copy-Item -LiteralPath $from -Destination $to -Recurse
    foreach ($generated in 'vendor', 'node_modules', 'dist') {
      Get-ChildItem -LiteralPath $to -Directory -Recurse -Filter $generated -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
    }
  } else {
    Copy-Item -LiteralPath $from -Destination $to
  }
}

$bytes = (Get-ChildItem -LiteralPath $Destination -Recurse -File | Measure-Object -Property Length -Sum).Sum
Write-Host ("Contexto de compilación: {0} ({1:N0} KB)" -f $Destination, ($bytes / 1KB))
Write-Output $Destination
