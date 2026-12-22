//! Atualizacao automatica do NEXORA no Windows.
//!
//! O manifesto (`atualizacao.json`) e publicado junto com cada instalador no
//! repositorio publico de atualizacoes. Ele diz a versao, o nome do arquivo e
//! o SHA-256 do instalador, e traz uma assinatura Ed25519 sobre esses tres
//! campos.
//!
//! Por que assinatura, e nao so HTTPS: o HTTPS prova que o arquivo veio do
//! GitHub, e nao que fomos nos que o pusemos la. Quem conseguisse publicar no
//! repositorio de atualizacoes (um token vazado, por exemplo) instalaria o que
//! quisesse, como administrador, no computador de cada loja. Com a assinatura,
//! precisaria tambem da chave privada, que nao esta naquele repositorio.
//!
//! A versao entra na mensagem assinada: sem isso, um manifesto antigo e
//! legitimo poderia ser republicado com um numero maior, e o notebook
//! "atualizaria" para uma versao velha.

use base64::{engine::general_purpose::STANDARD, Engine as _};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fmt;
use std::io::Read;
use std::time::Duration;

/// Onde o notebook pergunta. `latest` e redirecionado pelo GitHub para o
/// lancamento mais recente, sem que a janela precise saber o numero.
pub const ENDERECO_DO_MANIFESTO: &str =
    "https://github.com/caiquetf/nexora-atualizacoes/releases/latest/download/atualizacao.json";

/// So se baixa instalador deste repositorio. O SHA-256 assinado ja prova o
/// conteudo; isto impede que um manifesto adulterado (que nao passaria na
/// assinatura, de qualquer forma) aponte o download para outro lugar antes
/// de a conferencia acontecer.
pub const PREFIXO_DO_DOWNLOAD: &str =
    "https://github.com/caiquetf/nexora-atualizacoes/releases/download/";

/// Um instalador real tem dezenas de MB; acima disto e erro ou ataque, e nao
/// enche o disco da loja.
const TAMANHO_MAXIMO: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct Manifesto {
    pub versao: String,
    pub instalador: String,
    pub url: String,
    pub sha256: String,
    pub assinatura: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Erro {
    Rede(String),
    Formato(String),
    Assinatura,
    Conteudo(String),
}

impl fmt::Display for Erro {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Erro::Rede(m) => write!(f, "sem conexao com as atualizacoes: {m}"),
            Erro::Formato(m) => write!(f, "atualizacao com formato invalido: {m}"),
            Erro::Assinatura => write!(f, "a assinatura da atualizacao nao confere"),
            Erro::Conteudo(m) => write!(f, "o arquivo baixado nao confere: {m}"),
        }
    }
}

impl std::error::Error for Erro {}

/// O texto que a chave privada assina. O assinador em Node
/// (`assinar-atualizacao.mjs`) monta exatamente este texto; o teste
/// `assinado_pelo_node` prova que os dois concordam.
pub fn mensagem_assinada(versao: &str, instalador: &str, sha256: &str) -> String {
    format!("nexora-atualizacao\n{versao}\n{instalador}\n{sha256}")
}

/// `X.Y.Z`, so digitos. Qualquer outra coisa (`1.2.0-teste.abc`, vazio,
/// `1.2`) nao e versao de lancamento: o build de teste nunca se atualiza, e um
/// manifesto com versao estranha nunca e instalado.
pub fn versao(texto: &str) -> Option<(u64, u64, u64)> {
    let partes: Vec<&str> = texto.split('.').collect();
    if partes.len() != 3 {
        return None;
    }
    let mut numeros = [0u64; 3];
    for (i, p) in partes.iter().enumerate() {
        if p.is_empty() || p.len() > 9 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        numeros[i] = p.parse().ok()?;
    }
    Some((numeros[0], numeros[1], numeros[2]))
}

/// Ha versao mais nova? Versao igual ou mais velha nunca e "atualizacao".
pub fn e_mais_nova(atual: &str, oferecida: &str) -> bool {
    match (versao(atual), versao(oferecida)) {
        (Some(a), Some(o)) => o > a,
        _ => false,
    }
}

fn chave(publica_base64: &str) -> Result<VerifyingKey, Erro> {
    let bytes = STANDARD
        .decode(publica_base64.trim())
        .map_err(|_| Erro::Formato("chave publica".into()))?;
    let bytes: [u8; 32] = bytes
        .try_into()
        .map_err(|_| Erro::Formato("chave publica com tamanho errado".into()))?;
    VerifyingKey::from_bytes(&bytes).map_err(|_| Erro::Formato("chave publica".into()))
}

fn hex_valido(texto: &str) -> bool {
    texto.len() == 64
        && texto
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Le e confere o manifesto: formato, assinatura e endereco do download.
/// Um manifesto que passa daqui diz uma versao que NOS publicamos.
pub fn conferir_manifesto(json: &str, chave_publica: &str) -> Result<Manifesto, Erro> {
    let m: Manifesto =
        serde_json::from_str(json).map_err(|e| Erro::Formato(format!("manifesto: {e}")))?;
    if versao(&m.versao).is_none() {
        return Err(Erro::Formato(format!("versao {:?}", m.versao)));
    }
    if !hex_valido(&m.sha256) {
        return Err(Erro::Formato("sha256".into()));
    }
    // O nome vira caminho de arquivo no disco: nada de pasta nem de `..`.
    if m.instalador.is_empty()
        || !m.instalador.ends_with(".exe")
        || !m
            .instalador
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_'))
        || m.instalador.contains("..")
    {
        return Err(Erro::Formato(format!(
            "nome do instalador {:?}",
            m.instalador
        )));
    }
    let assinatura = STANDARD
        .decode(m.assinatura.trim())
        .map_err(|_| Erro::Formato("assinatura".into()))?;
    let assinatura = Signature::from_slice(&assinatura).map_err(|_| Erro::Assinatura)?;
    chave(chave_publica)?
        .verify(
            mensagem_assinada(&m.versao, &m.instalador, &m.sha256).as_bytes(),
            &assinatura,
        )
        .map_err(|_| Erro::Assinatura)?;
    if !m.url.starts_with(PREFIXO_DO_DOWNLOAD) || !m.url.ends_with(&format!("/{}", m.instalador)) {
        return Err(Erro::Formato(format!("endereco do download {:?}", m.url)));
    }
    Ok(m)
}

/// O arquivo e o que o manifesto assinado diz?
pub fn conferir_conteudo(bytes: &[u8], sha256: &str) -> Result<(), Erro> {
    let calculado: String = Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if calculado == sha256 {
        Ok(())
    } else {
        Err(Erro::Conteudo(format!(
            "sha256 {calculado}, esperado {sha256}"
        )))
    }
}

/// Como a conexao segura e montada. `Tls12` existe por um defeito real: no
/// notebook da primeira loja, o TLS 1.3 com o servidor de arquivos do GitHub
/// (release-assets.githubusercontent.com) falha no aperto de mao pelo SChannel,
/// e o 1.2 funciona - provavelmente algo na rede no meio do caminho. Sem a
/// segunda tentativa, a janela abria sem atualizar e sem dizer nada, para
/// sempre.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tls {
    Padrao,
    Tls12,
}

fn agente(tempo: Duration, tls: Tls) -> Result<ureq::Agent, Erro> {
    let mut construtor = native_tls::TlsConnector::builder();
    if tls == Tls::Tls12 {
        construtor.max_protocol_version(Some(native_tls::Protocol::Tlsv12));
    }
    let conector = construtor.build().map_err(|e| Erro::Rede(e.to_string()))?;
    Ok(ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(conector))
        .timeout_connect(tempo)
        .timeout_read(Duration::from_secs(60))
        .redirects(5)
        .user_agent("nexora-atualizador")
        .build())
}

/// Faz o pedido; se a REDE falhar, tenta de novo limitado ao TLS 1.2. Erro de
/// conteudo (assinatura, SHA-256) nunca e repetido: ele nao e da conexao, e
/// insistir so esconderia um arquivo adulterado.
fn com_segunda_tentativa<T>(mut pedido: impl FnMut(Tls) -> Result<T, Erro>) -> Result<T, Erro> {
    match pedido(Tls::Padrao) {
        Err(Erro::Rede(primeiro)) => pedido(Tls::Tls12).map_err(|e| match e {
            Erro::Rede(segundo) => {
                Erro::Rede(format!("{primeiro}; de novo com TLS 1.2: {segundo}"))
            }
            outro => outro,
        }),
        resultado => resultado,
    }
}

/// Busca e confere o manifesto. `espera` limita a conexao: sem internet, a
/// janela abre normalmente em poucos segundos, em vez de ficar parada.
pub fn buscar_manifesto(chave_publica: &str, espera: Duration) -> Result<Manifesto, Erro> {
    let texto = com_segunda_tentativa(|tls| {
        let resposta = agente(espera, tls)?
            .get(ENDERECO_DO_MANIFESTO)
            .call()
            .map_err(|e| Erro::Rede(e.to_string()))?;
        let mut texto = String::new();
        resposta
            .into_reader()
            .take(64 * 1024)
            .read_to_string(&mut texto)
            .map_err(|e| Erro::Rede(e.to_string()))?;
        Ok(texto)
    })?;
    conferir_manifesto(&texto, chave_publica)
}

/// Baixa o instalador e confere o SHA-256 ANTES de devolver: o chamador so
/// grava em disco o que ja foi conferido.
pub fn baixar_instalador(m: &Manifesto) -> Result<Vec<u8>, Erro> {
    let bytes = com_segunda_tentativa(|tls| {
        let resposta = agente(Duration::from_secs(15), tls)?
            .get(&m.url)
            .call()
            .map_err(|e| Erro::Rede(e.to_string()))?;
        let mut bytes = Vec::new();
        resposta
            .into_reader()
            .take(TAMANHO_MAXIMO + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| Erro::Rede(e.to_string()))?;
        Ok(bytes)
    })?;
    if bytes.len() as u64 > TAMANHO_MAXIMO {
        return Err(Erro::Conteudo("arquivo grande demais".into()));
    }
    conferir_conteudo(&bytes, &m.sha256)?;
    Ok(bytes)
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn versao_so_aceita_x_y_z_com_digitos() {
        assert_eq!(versao("1.2.3"), Some((1, 2, 3)));
        assert_eq!(versao("0.10.0"), Some((0, 10, 0)));
        for ruim in [
            "",
            "1.2",
            "1.2.3.4",
            "1.2.x",
            "1.2.3-teste.abc1234",
            "v1.2.3",
            "1..3",
            "+1.2.3",
            "1.2.3 ",
        ] {
            assert_eq!(versao(ruim), None, "{ruim:?}");
        }
    }

    #[test]
    fn mais_nova_compara_por_numero_e_nao_por_texto() {
        assert!(e_mais_nova("0.9.0", "0.10.0"));
        assert!(e_mais_nova("1.2.3", "1.2.4"));
        assert!(e_mais_nova("1.9.9", "2.0.0"));
        assert!(!e_mais_nova("1.2.3", "1.2.3"));
        assert!(!e_mais_nova("1.2.4", "1.2.3"));
        // Build de teste nunca se atualiza, e versao estranha nunca e oferecida.
        assert!(!e_mais_nova("0.1.0-teste.abc1234", "9.9.9"));
        assert!(!e_mais_nova("0.1.0", "9.9.9-teste"));
    }

    #[test]
    fn rede_falhando_tenta_de_novo_com_tls12() {
        let mut vistos = Vec::new();
        let r = com_segunda_tentativa(|tls| {
            vistos.push(tls);
            match tls {
                Tls::Padrao => Err(Erro::Rede("handshake".into())),
                Tls::Tls12 => Ok(7),
            }
        });
        assert_eq!(r.unwrap(), 7);
        assert_eq!(vistos, vec![Tls::Padrao, Tls::Tls12]);
    }

    #[test]
    fn as_duas_falhas_aparecem_no_erro() {
        let r: Result<(), _> = com_segunda_tentativa(|_| Err(Erro::Rede("caiu".into())));
        let texto = r.unwrap_err().to_string();
        assert!(texto.contains("caiu; de novo com TLS 1.2: caiu"), "{texto}");
    }

    #[test]
    fn erro_de_conteudo_nao_e_repetido() {
        let mut chamadas = 0;
        let r: Result<(), _> = com_segunda_tentativa(|_| {
            chamadas += 1;
            Err(Erro::Conteudo("sha256".into()))
        });
        assert!(r.is_err());
        assert_eq!(chamadas, 1);
    }

    #[test]
    fn conteudo_confere_pelo_sha256() {
        let sha = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
        assert!(conferir_conteudo(b"hello", sha).is_ok());
        assert!(conferir_conteudo(b"hellO", sha).is_err());
    }
}
