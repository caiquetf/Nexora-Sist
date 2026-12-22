// Sem console: sem isto o Windows abre uma janela preta de terminal atras da
// janela do sistema, que e exatamente a cara de "programa amador" que o
// instalador existe para evitar.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! A janela do NEXORA, e a atualizacao automatica.
//!
//! Ao abrir, a janela pergunta se ha versao nova (poucos segundos; sem
//! internet, segue). Havendo, mostra "Atualizando" e pede ao Windows
//! permissao de administrador para ESTE MESMO executavel com `--atualizar`.
//! O processo elevado baixa, confere a assinatura e o SHA-256, grava o
//! instalador em Arquivos de Programas e o dispara. O instalador para os
//! servicos, faz backup do banco, troca os arquivos, aplica as migrations e
//! reabre a janela.
//!
//! Por que o processo ELEVADO baixa e confere de novo, em vez de receber o
//! arquivo da janela: a janela roda como o usuario, e um arquivo que o usuario
//! pode gravar (a pasta temporaria dele) poderia ser trocado entre a
//! conferencia e a execucao como administrador. O elevado grava onde so
//! administrador escreve, e executa o que ele mesmo conferiu.

use std::time::Duration;
use tauri::{WebviewUrl, WebviewWindowBuilder};

/// A versao deste build e a chave publica das atualizacoes, postas pelo CI.
/// Sem as duas (build local, build de teste), nao ha atualizacao automatica:
/// um build de teste que se atualizasse sozinho viraria o de producao.
const VERSAO: Option<&str> = option_env!("NEXORA_VERSAO");
const CHAVE: Option<&str> = option_env!("NEXORA_CHAVE_ATUALIZACAO");

/// Quanto a janela espera pela resposta antes de abrir sem atualizar.
const ESPERA_DA_CONSULTA: Duration = Duration::from_secs(4);

fn versao_e_chave() -> Option<(&'static str, &'static str)> {
    match (VERSAO, CHAVE) {
        (Some(v), Some(c)) if atualizador::versao(v).is_some() && !c.trim().is_empty() => {
            Some((v, c))
        }
        _ => None,
    }
}

/// Ha versao mais nova, publicada e assinada por nos?
///
/// A falha da consulta fica registrada. Antes ela era descartada com `.ok()`,
/// e a primeira loja passou um dia com a 1.0.0 achando que nao havia versao
/// nova: o TLS 1.3 falhava na rede dela, e nada em lugar nenhum dizia isso.
fn oferta() -> Option<String> {
    let (atual, chave) = versao_e_chave()?;
    match atualizador::buscar_manifesto(chave, ESPERA_DA_CONSULTA) {
        Ok(m) => atualizador::e_mais_nova(atual, &m.versao).then_some(m.versao),
        Err(e) => {
            registrar_consulta(&format!("versao {atual}: consulta falhou: {e}"));
            None
        }
    }
}

/// %LOCALAPPDATA%\Nexora\atualizacao.log: a janela roda como o usuario, que
/// nao grava em ProgramData\Nexora\logs (essa e do processo elevado).
fn registrar_consulta(texto: &str) {
    use std::io::Write;
    let Some(base) = std::env::var_os("LOCALAPPDATA") else {
        return;
    };
    let pasta = std::path::PathBuf::from(base).join("Nexora");
    if std::fs::create_dir_all(&pasta).is_err() {
        return;
    }
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(pasta.join("atualizacao.log"))
    {
        let agora = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "[{agora}] {texto}");
    }
}

fn main() {
    if std::env::args().any(|a| a == "--atualizar") {
        std::process::exit(elevado::atualizar());
    }

    let nova = oferta();
    let pagina = match &nova {
        Some(v) => format!("index.html?atualizando={v}"),
        None => "index.html".to_string(),
    };

    tauri::Builder::default()
        .setup(move |app| {
            let janela =
                WebviewWindowBuilder::new(app, "principal", WebviewUrl::App(pagina.into()))
                    .title("NEXORA")
                    .inner_size(1280.0, 800.0)
                    .min_inner_size(360.0, 480.0)
                    .maximized(true)
                    .center()
                    .build()?;

            if nova.is_some() {
                let app = app.handle().clone();
                std::thread::spawn(move || {
                    let aviso = match elevado::pedir() {
                        // O instalador assumiu: ele fecha o que restar e reabre a janela.
                        Ok(elevado::Resultado::Disparado) => return app.exit(0),
                        Ok(elevado::Resultado::NadaNovo) => None,
                        Ok(elevado::Resultado::Recusado) => Some("recusada"),
                        Ok(elevado::Resultado::Falhou) | Err(_) => Some("falhou"),
                    };
                    // Segue para o sistema, na versao atual, avisando por que.
                    if let Ok(mut url) = janela.url() {
                        match aviso {
                            Some(a) => url.set_query(Some(&format!("aviso={a}"))),
                            None => url.set_query(None),
                        }
                        let _ = janela.navigate(url);
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("a janela do NEXORA nao abriu");
}

mod elevado {
    use std::fs;
    use std::io::Write;
    use std::path::PathBuf;
    use std::time::Duration;

    pub enum Resultado {
        Disparado,
        NadaNovo,
        Recusado,
        Falhou,
    }

    /// Codigos de saida do processo elevado.
    const DISPARADO: i32 = 0;
    const FALHOU: i32 = 1;
    const NADA_NOVO: i32 = 2;

    fn registrar(texto: &str) {
        // ProgramData\Nexora\logs: o instalador criou, e o elevado escreve.
        let base = std::env::var_os("ProgramData").map(PathBuf::from);
        if let Some(pasta) = base.map(|b| b.join("Nexora").join("logs")) {
            if let Ok(mut f) = fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(pasta.join("atualizacao.log"))
            {
                let _ = writeln!(f, "{texto}");
            }
        }
    }

    /// Roda ELEVADO. Baixa, confere e dispara o instalador; nao espera por ele.
    pub fn atualizar() -> i32 {
        match tentar() {
            Ok(codigo) => codigo,
            Err(e) => {
                registrar(&format!("[nexora] atualizacao nao aplicada: {e}"));
                FALHOU
            }
        }
    }

    fn tentar() -> Result<i32, Box<dyn std::error::Error>> {
        let (atual, chave) = super::versao_e_chave().ok_or("build sem versao ou sem chave")?;
        let m = atualizador::buscar_manifesto(chave, Duration::from_secs(15))?;
        if !atualizador::e_mais_nova(atual, &m.versao) {
            return Ok(NADA_NOVO);
        }
        registrar(&format!(
            "[nexora] baixando a versao {} (atual {atual})",
            m.versao
        ));
        let bytes = atualizador::baixar_instalador(&m)?;

        // Ao lado do executavel, em Arquivos de Programas: so administrador
        // grava ali. Os instaladores anteriores saem antes.
        let pasta = std::env::current_exe()?
            .parent()
            .ok_or("executavel sem pasta")?
            .join("atualizacao");
        fs::create_dir_all(&pasta)?;
        for antigo in fs::read_dir(&pasta)?.flatten() {
            let _ = fs::remove_file(antigo.path());
        }
        let instalador = pasta.join(&m.instalador);
        fs::write(&instalador, &bytes)?;

        let log = std::env::var_os("ProgramData")
            .map(PathBuf::from)
            .unwrap_or_default()
            .join("Nexora")
            .join("logs")
            .join("atualizacao-instalador.log");
        // /SILENT mostra o progresso sem perguntar nada; SEM /SUPPRESSMSGBOXES,
        // para que uma falha apareca na tela em vez de terminar calada.
        std::process::Command::new(&instalador)
            .arg("/SILENT")
            .arg("/NORESTART")
            .arg("/CLOSEAPPLICATIONS")
            .arg("/NORESTARTAPPLICATIONS")
            .arg("/ABRIR=1")
            .arg(format!("/LOG={}", log.display()))
            .spawn()?;
        registrar(&format!("[nexora] instalador {} disparado", m.versao));
        Ok(DISPARADO)
    }

    /// Roda como USUARIO: pede o UAC para `--atualizar` e espera o resultado.
    #[cfg(windows)]
    pub fn pedir() -> Result<Resultado, Box<dyn std::error::Error>> {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_CANCELLED};
        use windows_sys::Win32::System::Threading::{
            GetExitCodeProcess, WaitForSingleObject, INFINITE,
        };
        use windows_sys::Win32::UI::Shell::{
            ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

        fn largo(s: &std::ffi::OsStr) -> Vec<u16> {
            s.encode_wide().chain(std::iter::once(0)).collect()
        }
        let exe = largo(std::env::current_exe()?.as_os_str());
        let verbo = largo(std::ffi::OsStr::new("runas"));
        let parametros = largo(std::ffi::OsStr::new("--atualizar"));

        let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
        info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        info.fMask = SEE_MASK_NOCLOSEPROCESS;
        info.lpVerb = verbo.as_ptr();
        info.lpFile = exe.as_ptr();
        info.lpParameters = parametros.as_ptr();
        info.nShow = SW_HIDE;

        // SAFETY: `info` e as strings vivem ate o fim desta funcao.
        if unsafe { ShellExecuteExW(&mut info) } == 0 {
            return Ok(if unsafe { GetLastError() } == ERROR_CANCELLED {
                Resultado::Recusado
            } else {
                Resultado::Falhou
            });
        }
        let mut codigo: u32 = 1;
        // SAFETY: `hProcess` foi pedido com SEE_MASK_NOCLOSEPROCESS e e fechado aqui.
        unsafe {
            WaitForSingleObject(info.hProcess, INFINITE);
            GetExitCodeProcess(info.hProcess, &mut codigo);
            CloseHandle(info.hProcess);
        }
        Ok(match codigo as i32 {
            DISPARADO => Resultado::Disparado,
            NADA_NOVO => Resultado::NadaNovo,
            _ => Resultado::Falhou,
        })
    }

    /// Fora do Windows nao ha instalador para disparar.
    #[cfg(not(windows))]
    pub fn pedir() -> Result<Resultado, Box<dyn std::error::Error>> {
        Ok(Resultado::NadaNovo)
    }
}
