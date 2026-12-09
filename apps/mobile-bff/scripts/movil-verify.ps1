<#
  Verificación del frente móvil (docs/dev/movil-diseno.md §4.1 y §4.2). Ejecuta, EN ORDEN y sin detenerse en el primer fallo:
    1. lint de la raíz (npm run lint)
    2. Jest de las herramientas de la app (npx jest -c apps/mobile/tools/jest.config.cjs)
    3. BFF: npm ci, build, test y npm audit --audit-level=high
    4. dotnet test desde apps/mobile (-m:1) y, después, dotnet build-server shutdown
    5. diff de la REGLA A: contracts/openapi/ y contracts/proto/ idénticos a la base
    6. alcance: solo apps/, contracts/mobile/, mobile-ci.yml y docs/ (las reglas de siempre)
  Imprime un resumen PASS/FAIL y sale con código 1 si algo falla. La bitácora pega esta salida.
  Pensado para un CLON LIMPIO (git clone + este script); no lee .env ni infra/dev-keys y no toca Docker.

  Uso (desde la raíz del repositorio):  pwsh apps/mobile-bff/scripts/movil-verify.ps1 [-BaseRef origin/main]
#>
param(
  [string] $BaseRef = 'origin/main',
  # Solo para depurar el propio script: omite el paso 4 (compilar .NET tarda varios minutos).
  [switch] $SkipDotnet,
  # Para equipos con poca memoria: ejecuta solo los pasos indicados (1..6), de a uno. Ej.: -Step 3  o  -Step 1,2. Sin el parámetro corren todos, siempre en serie.
  # Con `-File` la coma no separa: se acepta también como texto ("1,2" o "1 2").
  [string[]] $Step = @('1', '2', '3', '4', '5', '6')
)
$ErrorActionPreference = 'Continue'
$Step = @($Step | ForEach-Object { $_ -split '[,\s]+' } | Where-Object { $_ } | ForEach-Object { [int]$_ })
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Set-Location $root
$results = [System.Collections.Generic.List[object]]::new()

function Get-FreeMb { [int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024) }
function Invoke-Step {
  param([string] $Name, [scriptblock] $Run)
  if ($Step -notcontains [int]($Name.Split('.')[0])) { Write-Host "$Name OMITIDO (-Step)" -ForegroundColor Yellow; return $true }
  $freeStart = Get-FreeMb; $script:minFree = $freeStart
  # Memoria libre mínima durante el paso (muestreo cada 2 s): la bitácora la pega.
  $timer = New-Object System.Timers.Timer 2000
  $null = Register-ObjectEvent $timer Elapsed -SourceIdentifier memtick -Action { $f = [int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024); if ($f -lt $global:memMin) { $global:memMin = $f } }
  $global:memMin = $freeStart; $timer.Start()
  Write-Host ''
  Write-Host "=== $Name ===" -ForegroundColor Cyan
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  $ok = $false
  try { $global:LASTEXITCODE = 0; & $Run; $ok = ($LASTEXITCODE -eq 0) } catch { Write-Host $_.Exception.Message -ForegroundColor Red; $ok = $false }
  $watch.Stop(); $timer.Stop(); Unregister-Event memtick -ErrorAction SilentlyContinue; $timer.Dispose()
  $results.Add([pscustomobject]@{ Paso = $Name; Resultado = $(if ($ok) { 'PASS' } else { 'FAIL' }); Segundos = [math]::Round($watch.Elapsed.TotalSeconds); 'Libre MB (inicio/mín)' = "$freeStart/$($global:memMin)" })
  return $ok
}
# Cada comando nativo se encadena con su código de salida: el paso falla si CUALQUIERA falla.
function Invoke-All { param([scriptblock[]] $Commands) foreach ($command in $Commands) { & $command; if ($LASTEXITCODE -ne 0) { return } } }

# Clon limpio: la raíz necesita sus dependencias para el lint y el Jest de herramientas (como el CI: sin scripts, no hace falta Prisma).
if ((($Step -contains 1) -or ($Step -contains 2)) -and -not (Test-Path (Join-Path $root 'node_modules'))) { npm ci --ignore-scripts }
[void](Invoke-Step '1. Lint de la raíz' { npm run lint })
[void](Invoke-Step '2. Jest de las herramientas de la app' { npx jest -c apps/mobile/tools/jest.config.cjs --runInBand })
[void](Invoke-Step '3. BFF: npm ci, build, test y npm audit' {
  Invoke-All @(
    { npm ci --prefix apps/mobile-bff },
    { npm run build --prefix apps/mobile-bff },
    { npm test --prefix apps/mobile-bff -- --runInBand },
    { npm audit --audit-level=high --prefix apps/mobile-bff }
  )
})
if ($SkipDotnet -or $Step -notcontains 4) { Write-Host '4. dotnet test OMITIDO (-SkipDotnet o -Step)' -ForegroundColor Yellow }
else {
  [void](Invoke-Step '4. dotnet test (apps/mobile, -m:1)' {
    Push-Location (Join-Path $root 'apps/mobile')
    try { dotnet test tests/FlightPlatform.Mobile.Core.Tests -m:1 } finally { Pop-Location }
  })
  # Los servidores de compilación se apagan SIEMPRE al terminar (una sola compilación a la vez, §5.1); su fallo no cuenta como fallo de las pruebas.
  Push-Location (Join-Path $root 'apps/mobile'); try { dotnet build-server shutdown | Out-Null } finally { Pop-Location }
}
[void](Invoke-Step '5. REGLA A: contracts/openapi y contracts/proto sin cambios' {
  $changed = git diff --name-only "$BaseRef...HEAD" -- contracts/openapi contracts/proto
  $dirty = git status --porcelain -- contracts/openapi contracts/proto
  if ($LASTEXITCODE -ne 0) { throw "git diff falló: ¿existe $BaseRef?" }
  if ($changed -or $dirty) { Write-Host "Cambios en el contrato:`n$changed`n$dirty" -ForegroundColor Red; $global:LASTEXITCODE = 1 } else { Write-Host 'diff vacío' }
})
[void](Invoke-Step '6. Alcance: solo apps/, contracts/mobile/, mobile-ci.yml y docs/' {
  $allowed = '^(apps/|contracts/mobile/|docs/|\.github/workflows/mobile-ci\.yml$)'
  $outside = git diff --name-only "$BaseRef...HEAD" | Where-Object { $_ -notmatch $allowed }
  if ($LASTEXITCODE -ne 0) { throw "git diff falló: ¿existe $BaseRef?" }
  if ($outside) { Write-Host "Fuera de alcance:`n$($outside -join "`n")" -ForegroundColor Red; $global:LASTEXITCODE = 1 } else { Write-Host 'sin cambios fuera del alcance' }
})

Write-Host ''
Write-Host '================ RESUMEN ================' -ForegroundColor Cyan
$results | Format-Table -AutoSize | Out-String | Write-Host
$failed = @($results | Where-Object { $_.Resultado -eq 'FAIL' })
if ($failed.Count -gt 0) { Write-Host "FAIL: $($failed.Count) paso(s) fallaron" -ForegroundColor Red; exit 1 }
Write-Host 'PASS: todos los pasos' -ForegroundColor Green
exit 0
