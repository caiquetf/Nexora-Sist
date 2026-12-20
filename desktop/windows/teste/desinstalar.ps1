# Desinstala e confere a regra 1 do produto: os dados sao do cliente, e
# desinstalar o programa nao leva o banco da loja junto.
$ErrorActionPreference = "Stop"

$antes = (Get-FileHash C:\ProgramData\Nexora\config\nexora.env).Hash
$p = Start-Process -FilePath "C:\Program Files\Nexora\unins000.exe" -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "o desinstalador saiu com $($p.ExitCode)" }
# O desinstalador do Inno se copia para a pasta temporaria e termina antes da
# copia: esperar ela sair.
Start-Sleep -Seconds 10

foreach ($nome in "NexoraBanco", "NexoraApi", "NexoraTelas", "NexoraBackup") {
  if (Get-Service $nome -ErrorAction SilentlyContinue) { throw "FALHOU: servico $nome sobrou depois de desinstalar" }
}
Write-Host "ok: servicos removidos"

if (-not (Test-Path C:\ProgramData\Nexora\banco\PG_VERSION)) { throw "FALHOU: a desinstalacao apagou o banco" }
if ((Get-FileHash C:\ProgramData\Nexora\config\nexora.env).Hash -ne $antes) { throw "FALHOU: a desinstalacao mexeu na configuracao" }
Write-Host "ok: banco e configuracao continuam em C:\ProgramData\Nexora"
