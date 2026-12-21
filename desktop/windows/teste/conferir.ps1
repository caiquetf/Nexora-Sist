# O que precisa ser verdade depois de instalar. Cada conferencia aqui
# corresponde a uma promessa escrita em desktop/windows/README.md.
$ErrorActionPreference = "Stop"

function Falhar($texto) { throw "FALHOU: $texto" }

# 1. Os quatro servicos de pe, com inicio automatico.
foreach ($nome in "NexoraBanco", "NexoraApi", "NexoraTelas", "NexoraBackup") {
  $s = Get-Service $nome -ErrorAction SilentlyContinue
  if (-not $s) { Falhar "servico $nome nao existe" }
  if ($s.Status -ne "Running") { Falhar "servico $nome esta $($s.Status)" }
  if ($s.StartType -ne "Automatic") { Falhar "servico $nome nao inicia com o Windows ($($s.StartType))" }
}
Write-Host "ok: quatro servicos rodando, com inicio automatico"

# 2. Contas sem privilegio. Servico como SYSTEM faria de qualquer defeito na
# API um controle da maquina.
foreach ($par in @(@("NexoraApi", "NT AUTHORITY\LocalService"), @("NexoraTelas", "NT AUTHORITY\LocalService"), @("NexoraBackup", "NT AUTHORITY\LocalService"), @("NexoraBanco", "NT AUTHORITY\NetworkService"))) {
  $conta = (Get-CimInstance Win32_Service -Filter "Name='$($par[0])'").StartName
  if ($conta -ne $par[1]) { Falhar "$($par[0]) roda como '$conta', esperado '$($par[1])'" }
}
Write-Host "ok: servicos em contas sem privilegio"

# 3. Respondem. A API pode levar alguns segundos depois do servico "Running".
function Esperar($url) {
  for ($i = 0; $i -lt 90; $i++) {
    try {
      $r = Invoke-WebRequest -Uri $url -UseBasicParsing -MaximumRedirection 0 -ErrorAction Stop
      return $r
    } catch {
      if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -lt 500) { return $_.Exception.Response }
      Start-Sleep -Seconds 1
    }
  }
  Falhar "$url nao respondeu"
}
$saude = Esperar "http://127.0.0.1:43101/api/v1/health"
if ($saude.Content -notmatch '"status":"ok"') { Falhar "saude da API: $($saude.Content)" }
# A pagina segue redirecionamentos: numa instalacao nova, sem loja cadastrada,
# /entrar manda para /instalacao - o que e o comportamento certo, e a primeira
# versao deste teste confundia com falha.
Esperar "http://127.0.0.1:43100/entrar" | Out-Null
$pagina = Invoke-WebRequest -Uri "http://127.0.0.1:43100/entrar" -UseBasicParsing
$js = [regex]::Match($pagina.Content, '/_next/static/[^"]+\.js').Value
if (-not $js) {
  $inicio = $pagina.Content.Substring(0, [Math]::Min(600, $pagina.Content.Length))
  Falhar "a tela ($($pagina.BaseResponse.RequestMessage.RequestUri)) nao referencia JavaScript: $inicio"
}
# Sem o .next/static no pacote, o HTML chega e o JavaScript nao: a tela aparece
# inteira e nao reage a clique nenhum.
$r = Invoke-WebRequest -Uri "http://127.0.0.1:43100$js" -UseBasicParsing
if ($r.StatusCode -ne 200) { Falhar "JavaScript das telas: HTTP $($r.StatusCode)" }
Write-Host "ok: API saudavel, telas em $($pagina.BaseResponse.RequestMessage.RequestUri.AbsolutePath) entregam HTML e JavaScript"

# 4. Nada escuta fora desta maquina. O banco, a API e as telas na rede da loja
# seriam alcancaveis por qualquer aparelho do Wi-Fi.
$portas = Get-NetTCPConnection -State Listen -LocalPort 43100, 43101, 43102 -ErrorAction SilentlyContinue
foreach ($porta in 43100, 43101, 43102) {
  $daPorta = @($portas | Where-Object LocalPort -eq $porta)
  if ($daPorta.Count -eq 0) { Falhar "ninguem escuta na porta $porta" }
  foreach ($c in $daPorta) {
    if ($c.LocalAddress -notin @("127.0.0.1", "::1")) { Falhar "porta $porta escuta em $($c.LocalAddress)" }
  }
}
Write-Host "ok: banco, API e telas so em 127.0.0.1"

# 5. Usuario comum do Windows nao le senhas nem banco. Conferido por SID:
# Users (S-1-5-32-545) e Authenticated Users (S-1-5-11).
foreach ($pasta in "C:\ProgramData\Nexora\config", "C:\ProgramData\Nexora\banco", "C:\ProgramData\Nexora\backups") {
  foreach ($regra in (Get-Acl $pasta).Access) {
    $sid = $regra.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
    if ($sid -in @("S-1-5-32-545", "S-1-5-11", "S-1-1-0")) { Falhar "$pasta concede acesso a $($regra.IdentityReference)" }
  }
}
Write-Host "ok: configuracao, banco e backups fechados para usuarios comuns"

# 5b. E abertos para quem precisa, ARQUIVO por arquivo. Fechar demais tambem e
# defeito: uma versao aplicava a permissao arquivo a arquivo com concessoes que
# so valem para pasta, e os arquivos ficavam sem acesso para ninguem - nem o
# administrador lia o log, e o PostgreSQL nao leria o proprio banco.
function Concede($arquivo, $sid) {
  foreach ($regra in (Get-Acl $arquivo).Access) {
    if ($regra.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $sid) { return $true }
  }
  return $false
}
$exigencias = @(
  @("C:\ProgramData\Nexora\config\nexora.env", "S-1-5-32-544"),
  @("C:\ProgramData\Nexora\config\nexora.env", "S-1-5-19"),
  @("C:\ProgramData\Nexora\banco\PG_VERSION", "S-1-5-20"),
  @("C:\ProgramData\Nexora\banco\postgresql.conf", "S-1-5-20"),
  @("C:\ProgramData\Nexora\logs\instalacao.log", "S-1-5-32-544")
)
foreach ($par in $exigencias) {
  if (-not (Concede $par[0] $par[1])) { Falhar "$($par[0]) nao concede acesso a $($par[1])" }
}
Write-Host "ok: arquivos herdam o acesso da pasta (administrador, servicos)"

# 6. O banco nao tem superusuario na aplicacao: a API recusaria subir, mas a
# conferencia direta diz POR QUE, se um dia falhar. Booleano concatenado a
# texto vira 'false' e nao 'f' (diferente da saida do psql), dai o case.
$env:PGPASSWORD = ((Get-Content C:\ProgramData\Nexora\config\nexora.env) | Where-Object { $_ -like "POSTGRES_SUPERUSER_PASSWORD=*" }).Split("=", 2)[1]
$papeis = & "C:\Program Files\Nexora\pgsql\bin\psql.exe" -h 127.0.0.1 -p 43102 -U postgres -d nexora -At -c "select rolname||':'||case when rolsuper then 's' else 'n' end||':'||case when rolbypassrls then 's' else 'n' end from pg_roles where rolname like 'nexora%' order by 1"
# O papel de backup e o UNICO com BYPASSRLS (o pg_dump erra sob RLS), e por
# isso tem de ser so leitura: escrever em qualquer tabela seria contornar o
# isolamento com o poder de alterar.
$escreve = & "C:\Program Files\Nexora\pgsql\bin\psql.exe" -h 127.0.0.1 -p 43102 -U postgres -d nexora -At -c "select pg_has_role('nexora_backup','pg_read_all_data','member')::text || ':' || exists(select 1 from pg_tables t where t.schemaname='public' and has_table_privilege('nexora_backup', format('%I.%I', t.schemaname, t.tablename), 'INSERT,UPDATE,DELETE,TRUNCATE'))::text || ':' || pg_has_role('nexora_backup','pg_write_all_data','member')::text"
Remove-Item Env:\PGPASSWORD
if (($papeis -join ",") -ne "nexora_app:n:n,nexora_backup:n:s,nexora_owner:n:n") { Falhar "papeis do banco: $papeis" }
if ($escreve -ne "true:false:false") { Falhar "o papel de backup nao e so leitura: $escreve" }
Write-Host "ok: so o papel de backup contorna Row Level Security, e ele so le"

# 7. O icone existe.
if (-not (Test-Path "C:\Users\Public\Desktop\NEXORA.lnk")) { Falhar "atalho na area de trabalho" }
if (-not (Test-Path "C:\Program Files\Nexora\Nexora.exe")) { Falhar "Nexora.exe" }
Write-Host "ok: icone na area de trabalho"
