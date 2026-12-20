# Baixa Node, PostgreSQL e WinSW para dentro do pacote, conferindo o SHA-256.
#
#   pwsh desktop/windows/baixar-dependencias.ps1 -Pacote <pasta>
#
# O instalador entrega estes tres binarios com privilegio de servico na maquina
# da loja. Um download trocado no caminho - espelho comprometido, proxy - viraria
# codigo rodando como servico em cada cliente. Por isso o hash fica versionado em
# dependencias.json e a conferencia e obrigatoria: hash vazio REPROVA, em vez de
# confiar no primeiro download.
param([Parameter(Mandatory = $true)][string]$Pacote)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"   # sem isto o Invoke-WebRequest fica 10x mais lento

$deps = Get-Content (Join-Path $PSScriptRoot "dependencias.json") -Raw | ConvertFrom-Json
$cache = Join-Path $env:RUNNER_TEMP "nexora-deps"
New-Item -ItemType Directory -Force -Path $cache | Out-Null

function Baixar($nome, $dep) {
  $arquivo = Join-Path $cache ([IO.Path]::GetFileName($dep.url))
  if (-not (Test-Path $arquivo)) {
    Write-Host "[deps] baixando $nome $($dep.versao)"
    Invoke-WebRequest -Uri $dep.url -OutFile $arquivo
  }
  $hash = (Get-FileHash -Algorithm SHA256 $arquivo).Hash.ToLower()
  if (-not $dep.sha256) {
    throw "dependencias.json nao tem o sha256 de $nome. O arquivo baixado tem $hash - confira-o na fonte oficial antes de versiona-lo."
  }
  if ($hash -ne $dep.sha256.ToLower()) {
    throw "SHA-256 de $nome nao confere: esperado $($dep.sha256), baixado $hash"
  }
  Write-Host "[deps] $nome conferido ($hash)"
  return $arquivo
}

# --- Node: so o executavel. npm e corepack nao rodam na loja.
$zip = Baixar "node" $deps.node
$tmp = Join-Path $cache "node-extraido"
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
Expand-Archive $zip $tmp
$pastaNode = Get-ChildItem $tmp -Directory | Select-Object -First 1
New-Item -ItemType Directory -Force -Path (Join-Path $Pacote "node") | Out-Null
Copy-Item (Join-Path $pastaNode.FullName "node.exe") (Join-Path $Pacote "node\node.exe")
Copy-Item (Join-Path $pastaNode.FullName "LICENSE") (Join-Path $Pacote "node\LICENSE")

# --- PostgreSQL: bin, lib e share. O zip traz tambem pgAdmin, StackBuilder,
# simbolos de depuracao e cabecalhos - centenas de MB que a loja nao usa.
$zip = Baixar "postgresql" $deps.postgresql
$tmp = Join-Path $cache "pg-extraido"
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
Expand-Archive $zip $tmp
$pg = Join-Path $tmp "pgsql"
$destino = Join-Path $Pacote "pgsql"
New-Item -ItemType Directory -Force -Path $destino | Out-Null
foreach ($sub in @("bin", "lib", "share")) {
  Copy-Item -Recurse (Join-Path $pg $sub) (Join-Path $destino $sub)
}
# O zip da EDB nao traz o texto da licenca, e a licenca do PostgreSQL exige que
# ele acompanhe cada copia. Vem versionado de licencas/, tirado do COPYRIGHT da
# tag correspondente no repositorio do PostgreSQL.
Copy-Item (Join-Path $PSScriptRoot "licencas\PostgreSQL.txt") (Join-Path $destino "LICENSE.txt")
Remove-Item -Recurse -Force (Join-Path $destino "bin\pgAdmin*"), (Join-Path $destino "bin\stackbuilder*") -ErrorAction SilentlyContinue
foreach ($obrigatorio in @("initdb.exe", "pg_ctl.exe", "postgres.exe", "psql.exe", "pg_isready.exe", "pg_dump.exe", "pg_restore.exe")) {
  if (-not (Test-Path (Join-Path $destino "bin\$obrigatorio"))) { throw "o PostgreSQL baixado nao tem bin\$obrigatorio" }
}

# --- WinSW: o executavel que vira cada servico.
$exe = Baixar "winsw" $deps.winsw
New-Item -ItemType Directory -Force -Path (Join-Path $Pacote "servicos") | Out-Null
Copy-Item $exe (Join-Path $Pacote "servicos\WinSW.exe")
Copy-Item (Join-Path $PSScriptRoot "licencas\WinSW.txt") (Join-Path $Pacote "servicos\WinSW-LICENSE.txt")

Write-Host "[deps] pronto"
