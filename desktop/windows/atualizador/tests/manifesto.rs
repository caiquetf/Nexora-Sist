//! O manifesto assinado pelo NODE (o assinador do CI) passa na conferencia do
//! RUST (a janela). Se os dois montassem a mensagem de jeitos diferentes, toda
//! atualizacao seria recusada no notebook, calada - e so se descobriria quando
//! a loja reclamasse de uma tela que nunca chegou.
//!
//! E a metade adversaria: cada campo adulterado e recusado.

use atualizador::{conferir_conteudo, conferir_manifesto, Erro};
use serde_json::Value;

fn fixture() -> (String, String, Value) {
    let texto = include_str!("assinado-pelo-node.json");
    let v: Value = serde_json::from_str(texto).unwrap();
    (
        v["chavePublica"].as_str().unwrap().to_string(),
        v["conteudo"].as_str().unwrap().to_string(),
        v["manifesto"].clone(),
    )
}

#[test]
fn assinado_pelo_node_confere_no_rust() {
    let (chave, conteudo, m) = fixture();
    let conferido = conferir_manifesto(&m.to_string(), &chave).expect("deveria conferir");
    assert_eq!(conferido.versao, "1.2.0");
    conferir_conteudo(conteudo.as_bytes(), &conferido.sha256).expect("o conteudo e o assinado");
}

#[test]
fn qualquer_campo_adulterado_e_recusado() {
    let (chave, _, original) = fixture();

    // Versao maior com a assinatura da antiga: o ataque de "rebaixar" a loja.
    let mut m = original.clone();
    m["versao"] = "9.9.9".into();
    assert_eq!(
        conferir_manifesto(&m.to_string(), &chave),
        Err(Erro::Assinatura)
    );

    let mut m = original.clone();
    m["sha256"] = "0".repeat(64).into();
    assert_eq!(
        conferir_manifesto(&m.to_string(), &chave),
        Err(Erro::Assinatura)
    );

    let mut m = original.clone();
    m["instalador"] = "Outro-1.2.0.exe".into();
    assert_eq!(
        conferir_manifesto(&m.to_string(), &chave),
        Err(Erro::Assinatura)
    );

    // Assinatura valida, mas download apontando para fora do repositorio.
    let mut m = original.clone();
    m["url"] = "https://exemplo.com/Nexora-Instalador-1.2.0.exe".into();
    assert!(matches!(
        conferir_manifesto(&m.to_string(), &chave),
        Err(Erro::Formato(_))
    ));

    // Chave errada: outra chave publica, valida, de 32 bytes.
    let outra = "11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=";
    assert_eq!(
        conferir_manifesto(&original.to_string(), outra),
        Err(Erro::Assinatura)
    );

    // Conteudo trocado depois do manifesto.
    let sha = original["sha256"].as_str().unwrap();
    assert!(conferir_conteudo(b"instalador de mentirA", sha).is_err());
}

#[test]
fn nome_que_vira_caminho_e_recusado_antes_da_assinatura() {
    let (chave, _, original) = fixture();
    for ruim in [
        "..\\..\\Windows\\x.exe",
        "a/b.exe",
        "x.bat",
        "",
        "Nexora 1.exe",
    ] {
        let mut m = original.clone();
        m["instalador"] = ruim.into();
        assert!(
            matches!(
                conferir_manifesto(&m.to_string(), &chave),
                Err(Erro::Formato(_))
            ),
            "{ruim:?}"
        );
    }
    for ruim in ["1.2.0-teste", "1.2", "", "v1.2.0"] {
        let mut m = original.clone();
        m["versao"] = ruim.into();
        assert!(matches!(
            conferir_manifesto(&m.to_string(), &chave),
            Err(Erro::Formato(_))
        ));
    }
    assert!(matches!(
        conferir_manifesto("nao e json", &chave),
        Err(Erro::Formato(_))
    ));
}
