# Roda o instalador em silencio e falha se ele falhar.
param([Parameter(Mandatory = $true)][string]$Instalador)
$ErrorActionPreference = "Stop"

$log = Join-Path $env:RUNNER_TEMP ("instalador-" + (Get-Date -Format "HHmmss") + ".log")
$p = Start-Process -FilePath $Instalador -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/LOG=`"$log`"" -Wait -PassThru
if ($p.ExitCode -ne 0) { Get-Content $log -Tail 40; throw "o instalador saiu com $($p.ExitCode)" }

# O instalador em modo silencioso nao tem como devolver erro do configurador
# (nexora.iss, Configurar): a mensagem vai para o log. A conferencia real e o
# conferir.ps1, que pergunta aos servicos; aqui so se mostra o que aconteceu.
$config = "C:\ProgramData\Nexora\logs\instalacao.log"
if (Test-Path $config) { Get-Content $config -Tail 25 }
