; Instalador do NEXORA para Windows.
;
;   iscc /DVersao=0.1.0 /DPacote=<pasta montada> /DSaida=<pasta> nexora.iss
;
; O instalador so copia arquivos e chama o configurador (runtime/configurar.mjs),
; que e onde mora a logica: banco, papeis, migrations e servicos. Logica em
; Pascal do Inno nao tem teste; em Node, tem.
;
; Duas pastas, com papeis opostos:
;   {app}                  C:\Program Files\Nexora - substituida a cada versao
;   {commonappdata}\Nexora C:\ProgramData\Nexora   - banco, senhas e backups.
;                          NUNCA substituida, NUNCA apagada pela desinstalacao.

#ifndef Versao
  #define Versao "0.0.0"
#endif
#ifndef Pacote
  #define Pacote "pacote"
#endif
#ifndef Saida
  #define Saida "saida"
#endif

[Setup]
; O AppId identifica a instalacao para atualizacao e desinstalacao. Mudar este
; valor faz a versao nova instalar AO LADO da antiga, com dois conjuntos de
; servicos disputando as mesmas portas. Nunca mude.
AppId={{6F1C2B7E-3A4D-4E8F-9B2C-5D7A1E0F4C83}
AppName=NEXORA
AppVersion={#Versao}
AppVerName=NEXORA {#Versao}
AppPublisher=NEXORA
DefaultDirName={autopf}\Nexora
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=no
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Windows 10 1809 ou mais novo: e onde o WebView2 da janela existe de fabrica
; (no Windows 11, sempre).
MinVersion=10.0.17763
WizardStyle=modern
SetupIconFile=janela\icons\icon.ico
UninstallDisplayIcon={app}\Nexora.exe
UninstallDisplayName=NEXORA
OutputDir={#Saida}
OutputBaseFilename=Nexora-Instalador-{#Versao}
Compression=lzma2/max
SolidCompression=yes
; A janela aberta segura arquivos que a atualizacao precisa trocar.
CloseApplications=yes
RestartApplications=no
SetupLogging=yes

[Languages]
Name: "ptbr"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Messages]
ptbr.WelcomeLabel2=Este assistente vai instalar o [name/ver] neste computador.%n%nO sistema passa a funcionar sozinho sempre que o computador ligar. Os dados da loja ficam neste computador e nunca sao apagados por uma atualizacao ou desinstalacao.

[Dirs]
Name: "{commonappdata}\Nexora"; Flags: uninsneveruninstall
Name: "{commonappdata}\Nexora\logs"; Flags: uninsneveruninstall

[Files]
Source: "{#Pacote}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autodesktop}\NEXORA"; Filename: "{app}\Nexora.exe"; Comment: "Abrir o NEXORA"
Name: "{autoprograms}\NEXORA"; Filename: "{app}\Nexora.exe"; Comment: "Abrir o NEXORA"

[Run]
Filename: "{app}\Nexora.exe"; Description: "Abrir o NEXORA agora"; Flags: nowait postinstall skipifsilent
; Atualizacao automatica (`/ABRIR=1`, so a janela passa): reabre o sistema
; quando termina. Pelo explorer.exe, e nao direto, porque este instalador roda
; como administrador, e a janela aberta por ele tambem rodaria - o explorer a
; abre como o usuario da sessao.
Filename: "{win}\explorer.exe"; Parameters: """{app}\Nexora.exe"""; Flags: nowait; Check: ReabrirDepoisDaAtualizacao

[UninstallRun]
; Tira os servicos. Os dados ficam (ver o comentario do topo).
Filename: "{app}\node\node.exe"; Parameters: """{app}\runtime\configurar.mjs"" remover --instalacao ""{app}"" --dados ""{commonappdata}\Nexora"""; Flags: runhidden waituntilterminated; RunOnceId: "RemoverServicos"

[UninstallDelete]
; Gerados pelo configurador, nao pelo instalador: sem isto sobrariam em
; Arquivos de Programas depois de desinstalar.
Type: filesandordirs; Name: "{app}\servicos"
; O instalador que a atualizacao automatica baixou (janela, --atualizar).
Type: filesandordirs; Name: "{app}\atualizacao"
Type: filesandordirs; Name: "{app}\app\web\apps\web\.next\cache"

[Code]
const
  SERVICOS = 'NexoraTelas,NexoraApi,NexoraBackup,NexoraBanco';

var
  FalhaNaConfiguracao: Boolean;

function Pasta(Nome: String): String;
begin
  Result := ExpandConstant(Nome);
end;

{ Para os servicos antes de trocar os arquivos: um servico rodando segura o
  node.exe e as DLLs do PostgreSQL, e a copia falharia no meio da atualizacao.
  `net stop` espera o servico parar de fato, diferente de `sc stop`. }
procedure PararServicos();
var
  Lista: TStringList;
  I, Codigo: Integer;
begin
  Lista := TStringList.Create;
  try
    Lista.CommaText := SERVICOS;
    for I := 0 to Lista.Count - 1 do
      Exec(ExpandConstant('{sys}\net.exe'), 'stop ' + Lista[I], '', SW_HIDE, ewWaitUntilTerminated, Codigo);
  finally
    Lista.Free;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  PararServicos();
  Result := '';
end;

{ O configurador roda aqui, e nao em [Run], porque [Run] nao confere o codigo
  de saida: uma configuracao que falhasse terminaria com "Instalacao concluida"
  e um icone que abre uma tela de espera eterna. }
procedure Configurar();
var
  Log, Parametros: String;
  Codigo: Integer;
begin
  Log := Pasta('{commonappdata}\Nexora\logs\instalacao.log');
  Parametros := '/C ""' + Pasta('{app}\node\node.exe') + '" "' + Pasta('{app}\runtime\configurar.mjs') +
    '" instalar --instalacao "' + Pasta('{app}') + '" --dados "' + Pasta('{commonappdata}\Nexora') +
    '" > "' + Log + '" 2>&1"';

  WizardForm.StatusLabel.Caption := 'Preparando o banco de dados e os servicos. Isto pode levar alguns minutos...';
  WizardForm.ProgressGauge.Style := npbstMarquee;
  try
    if not Exec(ExpandConstant('{cmd}'), Parametros, '', SW_HIDE, ewWaitUntilTerminated, Codigo) or (Codigo <> 0) then
    begin
      FalhaNaConfiguracao := True;
      SuppressibleMsgBox(
        'A instalacao copiou os arquivos, mas nao conseguiu terminar a configuracao do sistema.' + #13#10#13#10 +
        'Nenhum dado foi apagado. O detalhe do problema esta em:' + #13#10 + Log + #13#10#13#10 +
        'Envie esse arquivo para o suporte, ou rode o instalador de novo.',
        mbError, MB_OK, IDOK);
    end;
  finally
    WizardForm.ProgressGauge.Style := npbstNormal;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    Configurar();
end;

function ReabrirDepoisDaAtualizacao(): Boolean;
begin
  Result := (ExpandConstant('{param:ABRIR|0}') = '1') and not FalhaNaConfiguracao;
end;

{ Sem a configuracao, "abrir agora" so mostraria a tela de espera para sempre. }
procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and FalhaNaConfiguracao then
    WizardForm.RunList.Visible := False;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    SuppressibleMsgBox(
      'O NEXORA foi removido deste computador.' + #13#10#13#10 +
      'Os dados da loja (banco, configuracao e backups) foram mantidos em:' + #13#10 +
      Pasta('{commonappdata}\Nexora') + #13#10#13#10 +
      'Instalar o NEXORA de novo reaproveita esses dados.',
      mbInformation, MB_OK, IDOK);
end;
