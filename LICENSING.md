# LICENSING.md

Licenciamento do NEXORA ERP — estratégia comercial e desenho técnico.

- **Status:** aprovado — modelo de cobrança duplo decidido em 2026-08-18
- **Versão:** 0.1

> Este documento descreve o sistema de licenciamento **do Nexora**. A análise das
> licenças **do Celerp** está em `CELERP_ANALYSIS.md` §2, e sua conclusão é
> vinculante: nenhum código do Celerp entra no Nexora.

---

## 1. Licença do produto

O Nexora é **software proprietário**. O código-fonte não é distribuído ao
cliente; o que se entrega é o direito de uso de artefatos executáveis.

| Item               | Definição                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| Repositório        | Privado. Nenhuma publicação de fonte sem autorização (§64 do briefing)                                  |
| Entrega ao cliente | Imagens Docker assinadas + Compose + instalador                                                         |
| Direito concedido  | Uso interno, na quantidade de usuários e módulos contratados                                            |
| Vedado             | Redistribuir, sublicenciar, revender, prestar serviço a terceiros, remover controles de licença         |
| Dados do cliente   | **Do cliente.** Nenhuma cláusula da licença restringe acesso, exportação ou migração dos próprios dados |

Documentos contratuais a produzir com apoio jurídico: EULA, contrato de
licenciamento e suporte, política de privacidade, termos de atualização.

---

## 2. Princípio inegociável: licença ≠ propriedade dos dados

Isto governa todo o resto e é o compromisso central do produto (§2 e §11 do
briefing):

> **Nenhum estado de licença — expirada, revogada, inválida, ausente — pode
> impedir o cliente de ler, exportar ou migrar seus próprios dados.**

Consequências técnicas, aplicadas como requisito de código:

- **Proibido** apagar, corromper, criptografar ou tornar ilegível qualquer dado
  do cliente por motivo de licença.
- **Proibido** bloquear remotamente, apagar remotamente ou incluir qualquer
  _kill switch_.
- **Proibido** _backdoor_, acesso remoto não solicitado ou telemetria oculta.
- **Sempre disponível**, mesmo sem licença válida: login de administrador,
  exportação completa (CSV/JSON), backup e restauração, e leitura de todos os
  registros históricos.

Isso não é apenas ética: é argumento de venda para on-premise, e a ausência disso
é o principal medo do comprador de ERP.

---

## 3. Identidade da instalação

Na primeira execução, o Nexora gera:

```
INSTALLATION ID:  NXR-7K2M-9PQ4-XR8T
```

- UUID v7 gerado localmente, persistido no banco e em arquivo no volume.
- **Não** é derivado de hardware. Vinculação a hardware quebra em VM migrada,
  container recriado e troca de servidor — cenários normais em on-premise, que
  gerariam chamados de suporte e clientes bloqueados sem culpa.
- Reinstalação gera novo ID; a reativação da licença é operação de suporte,
  registrada e auditada. Reativações em excesso viram alerta comercial, não
  bloqueio automático.

**Detecção de clonagem** (relatório, nunca bloqueio automático): o servidor de
licenciamento observa a mesma licença reportando de instalações distintas
simultaneamente. Isso vira conversa comercial, não desligamento — desligar por
heurística erra contra cliente legítimo, e o custo reputacional de errar uma vez
supera o ganho de acertar dez.

---

## 4. Formato da licença

O Nexora suporta **dois modelos de cobrança no mesmo formato de licença**
(decisão de 2026-08-18): assinatura e perpétua com manutenção. O campo
`billing_model` determina qual conjunto de campos temporais vale e, sobretudo,
o que acontece no vencimento — que é radicalmente diferente entre os dois.

### 4.1 Assinatura

```json
{
  "license_id": "LIC-2026-000173",
  "installation_id": "NXR-7K2M-9PQ4-XR8T",
  "customer": { "name": "Empresa XYZ Ltda", "document": "12.345.678/0001-90" },
  "billing_model": "subscription",
  "edition": "professional",
  "modules": ["registry", "inventory", "sales", "finance"],
  "limits": { "users": 10, "companies": 1, "branches": 3 },
  "features": { "api_access": true, "advanced_reports": false },
  "engine": ">=1.0.0 <2.0.0",
  "issued_at": "2026-08-18T00:00:00Z",
  "valid_until": "2027-12-31T23:59:59Z",
  "grace_days": 30
}
```

`valid_until` é o direito de **uso**. Vencido, entra na degradação da §6.1.

### 4.2 Perpétua com manutenção

```json
{
  "license_id": "LIC-2026-000174",
  "installation_id": "NXR-4B8N-2WQ7-KL3P",
  "customer": { "name": "Indústria ABC S/A", "document": "98.765.432/0001-10" },
  "billing_model": "perpetual",
  "edition": "business",
  "modules": ["registry", "inventory", "sales", "finance", "purchases", "pos"],
  "limits": { "users": 30, "companies": 3, "branches": 10 },
  "features": { "api_access": true, "advanced_reports": true },
  "engine": ">=1.0.0 <2.0.0",
  "issued_at": "2026-08-18T00:00:00Z",
  "perpetual_since": "2026-08-18T00:00:00Z",
  "maintenance_until": "2027-12-31T23:59:59Z"
}
```

**Não existe `valid_until`.** O direito de uso não expira — é o que "perpétua"
significa, e o produto precisa honrar isso literalmente. `maintenance_until`
governa apenas atualizações e suporte (§6.2).

### 4.3 Modelo por edição

| Edição       | Assinatura | Perpétua |
| ------------ | ---------- | -------- |
| Starter      | ✅         | ❌       |
| Professional | ✅         | ❌       |
| Business     | ✅         | ✅       |
| Enterprise   | ✅         | ✅       |

Perpétua exige negociação e valor de entrada mais alto; faz sentido comercial
apenas nas edições superiores. O emissor rejeita `billing_model: "perpetual"`
para Starter e Professional — validação no painel de emissão, não no cliente.

### 4.4 Criptografia

**Ed25519.** Justificativa: assinatura de 64 bytes e chave pública de 32 bytes
(licença cabe em um campo de texto), verificação rápida, implementação disponível
no `crypto` nativo do Node sem dependência externa, e imune a erros de
implementação de curva que afetam ECDSA. Alternativa aceitável: RSA-PSS 4096, se
houver exigência de compatibilidade com HSM que não suporte Ed25519.

Envelope entregue como `<payload base64url>.<assinatura base64url>`.

**Gestão de chaves — regra absoluta:**

|                   | Onde vive                            | Quem acessa                  |
| ----------------- | ------------------------------------ | ---------------------------- |
| Chave **privada** | Máquina offline ou HSM do fabricante | Apenas o processo de emissão |
| Chave **pública** | Embarcada no artefato do Nexora      | Todos                        |

A chave privada **nunca** entra no repositório, na imagem Docker, no CI, em
variável de ambiente de build ou em qualquer artefato entregue (§12 do briefing).
O CI não emite licença de produção.

**Rotação:** a licença carrega `key_id`; o artefato embarca um conjunto de chaves
públicas válidas. Assim, trocar a chave de assinatura não invalida licenças
emitidas nem exige atualização simultânea de todos os clientes.

### 4.5 Verificação no boot e em execução

```
carrega licença
   ├─ assinatura válida?           não → SEM_LICENÇA
   ├─ installation_id confere?     não → SEM_LICENÇA
   ├─ engine compatível?           não → INCOMPATÍVEL
   │
   ├─ billing_model == subscription
   │     └─ dentro de valid_until (+ grace)?   não → degradação §6.1
   │
   └─ billing_model == perpetual
         └─ ATIVA sempre. maintenance_until afeta APENAS atualização (§6.2)
```

Resultado em cache in-process por segundos, invalidado ao trocar a licença.
A licença **não** é embutida em token (ver `ARCHITECTURE.md` §6.2).

**Implementado na Fase 3.** Detalhes que a implementação fixou, e que valem como
contrato para quem mexer nisso depois:

- **A partida nunca é derrubada por licença ausente ou vencida.** É por uma
  instalação sem licença que o administrador entra, exporta os dados e aplica a
  licença nova; recusar subir transformaria pendência comercial em
  indisponibilidade total.
- **Duas condições distintas para um módulo**, com códigos de erro próprios:
  `MODULE_NOT_LICENSED` (não contratado — conversa comercial com o fabricante) e
  `MODULE_NOT_ACTIVE` (contratado e desligado pela empresa — chave que o próprio
  administrador liga).
- **O gate de estado falha fechado.** Todo método que muda estado exige direito
  de escrita, salvo isenção explícita com motivo declarado no código
  (`@LicenseExempt`). Leitura nunca é verificada: não existe ramo no guard capaz
  de negar um `GET`. As isenções são autenticação, instalação inicial e a própria
  aplicação de licença — o caminho de saída de um estado não pode depender dele.
- **Chave pública só embarcada em produção.** `LICENSE_PUBLIC_KEYS` é _recusada_
  com `NODE_ENV=production`, e um artefato sem nenhuma chave embarcada não sobe.
- **Permissões de desenvolvimento** existem fora de produção, numa única função
  (`usesDevelopmentLicense`) que depende de `NODE_ENV !== "production"` — e não da
  ausência de arquivo ou variável — para que nenhuma configuração as ligue no
  servidor de um cliente.

---

## 5. Servidor de licenciamento

Serviço do fabricante (`api.nexora.com.br/licensing`), com três funções:
emitir licença, receber _heartbeat_ e registrar ativações.

**O Nexora funciona indefinidamente sem alcançá-lo.** O heartbeat é:

- **Opcional por contrato** — cliente com política de rede fechada opera 100%
  offline, com licença de validade mais longa emitida manualmente. Em licença
  perpétua, operar offline para sempre é cenário previsto e suportado.
- **Tolerante a falha** — erro de rede nunca degrada operação. Timeout curto,
  tentativa em segundo plano, nunca no caminho de requisição do usuário.
- **Mínimo** — envia `installation_id`, `license_id`, versão, contagem de usuários
  ativos e status dos módulos. **Não envia dado de negócio, nem dado pessoal de
  cliente final, nem conteúdo algum.** O que trafega é documentado e visível ao
  cliente em tela.

Valor real do heartbeat: renovação automática, aviso de vencimento próximo,
detecção de clonagem, e telemetria de versão para suporte.

**O que sai do ambiente do cliente**, exatamente — implementado em
`HeartbeatService.payload()`, e é este método que a tela do administrador mostra:

| Campo             | Conteúdo                          |
| ----------------- | --------------------------------- |
| `installation_id` | `NXR-XXXX-XXXX-XXXX`              |
| `license_id`      | identificador da licença, ou nulo |
| `version`         | versão do NEXORA instalada        |
| `active_users`    | um **número**, nunca uma lista    |
| `modules`         | módulos contratados               |
| `state`           | estado da licença                 |

Nenhum nome, e-mail, documento de cliente final, registro fiscal ou conteúdo de
negócio. Um campo novo aqui é decisão de privacidade, não detalhe — por isso o
teste afirma o conjunto de chaves por igualdade, e não por "contém".

**A licença que o servidor devolve passa pela mesma verificação de assinatura de
qualquer outra.** O canal remoto é o mais atacável dos três: quem controla a rede
entre o cliente e o fabricante poderia injetar uma licença, e a resposta de um
servidor não vale mais que um arquivo.

---

## 6. Expiração — a política mais delicada do produto

Um ERP expirado que trava a operação de uma empresa é um incidente comercial
grave. Um ERP que nunca cobra é um produto que não se sustenta. As políticas
abaixo buscam o ponto entre os dois, favorecendo deliberadamente o cliente.

**Os dois modelos expiram de formas completamente diferentes.** Confundi-los é o
erro mais caro possível nesta área: bloquear uma licença perpétua é quebra de
contrato.

### 6.1 Assinatura — degradação em três estágios

```
 vencimento          +30 dias            +60 dias
     │                   │                   │
     ▼                   ▼                   ▼
 ┌─────────┐      ┌────────────┐      ┌──────────────┐
 │ CARÊNCIA│  →   │ RESTRITO   │  →   │ SOMENTE      │
 │         │      │            │      │ LEITURA      │
 │ tudo    │      │ operação   │      │              │
 │ funciona│      │ diária ok  │      │ leitura,     │
 │ + aviso │      │ config e   │      │ exportação,  │
 │ na tela │      │ relatórios │      │ backup       │
 │         │      │ avançados  │      │ sempre       │
 │         │      │ bloqueados │      │ disponíveis  │
 └─────────┘      └────────────┘      └──────────────┘
```

| Estado          | Faturar/vender | Estoque | Cadastros | Relatórios | Exportar | Backup | Login |
| --------------- | -------------- | ------- | --------- | ---------- | -------- | ------ | ----- |
| ATIVA           | ✅             | ✅      | ✅        | ✅         | ✅       | ✅     | ✅    |
| CARÊNCIA (30d)  | ✅             | ✅      | ✅        | ✅         | ✅       | ✅     | ✅    |
| RESTRITO (30d)  | ✅             | ✅      | ✅        | básicos    | ✅       | ✅     | ✅    |
| SOMENTE LEITURA | ❌             | ❌      | ❌        | básicos    | ✅       | ✅     | ✅    |

### 6.2 Perpétua — o uso nunca degrada

```
        maintenance_until
               │
               ▼
 ┌─────────────────────┬──────────────────────────────┐
 │  COM MANUTENÇÃO     │  SEM MANUTENÇÃO              │
 │                     │                              │
 │  uso: completo      │  uso: COMPLETO, para sempre  │
 │  atualização: sim   │  atualização: congelada      │
 │  suporte: sim       │  suporte: encerrado          │
 └─────────────────────┴──────────────────────────────┘
```

| Estado         | Faturar/vender | Estoque | Cadastros | Relatórios | Exportar | Backup | Atualizar | Suporte |
| -------------- | -------------- | ------- | --------- | ---------- | -------- | ------ | --------- | ------- |
| Com manutenção | ✅             | ✅      | ✅        | ✅         | ✅       | ✅     | ✅        | ✅      |
| Sem manutenção | ✅             | ✅      | ✅        | ✅         | ✅       | ✅     | ❌        | ❌      |

**Não há carência, não há degradação, não há estado restrito.** Manutenção
vencida não altera absolutamente nada na operação diária. Uma licença perpétua
sem manutenção é um produto plenamente funcional, congelado na versão a que o
cliente teve direito.

**Como o congelamento de versão é aplicado:** cada release carrega `released_at`
no manifesto assinado. O instalador aceita a atualização apenas se
`released_at <= maintenance_until`. Verificação puramente local, offline, sem
telefonar para casa — o cliente pode instalar a versão a que tem direito dez anos
depois, sem rede.

**Correções de segurança são exceção.** Um release marcado
`security_critical: true` é instalável mesmo com manutenção vencida. Deixar um
cliente exposto a vulnerabilidade conhecida por questão de cobrança é
indefensável, e o custo de reputação de um incidente supera qualquer receita de
renovação forçada.

### 6.3 Regras que valem em todos os estados e nos dois modelos

1. Nenhum dado é apagado, alterado ou tornado ilegível.
2. Exportação completa e backup **sempre** funcionam — inclusive em SOMENTE LEITURA.
3. Administrador **sempre** consegue entrar.
4. Reativar a licença restaura o estado anterior imediatamente, sem perda.
5. Aviso claro e antecipado: 30, 15, 7 e 1 dia antes do vencimento, visível ao
   administrador, dizendo exatamente o que acontece em cada etapa. Em licença
   perpétua o aviso deixa explícito que **a operação não será afetada**, para não
   induzir renovação por medo.

**Módulo não contratado** é diferente de licença vencida: nunca ativa, retorna
403 no backend, e não aparece na navegação. Se o cliente contratou o módulo no
passado e não renovou, os dados daquele módulo permanecem legíveis e exportáveis.

---

## 7. Edições

|                           | Starter                    | Professional         | Business           | Enterprise          |
| ------------------------- | -------------------------- | -------------------- | ------------------ | ------------------- |
| Empresas                  | 1                          | 1                    | 3                  | ilimitado           |
| Filiais                   | 1                          | 3                    | 10                 | ilimitado           |
| Usuários                  | 3                          | 10                   | 30                 | negociado           |
| Módulos base              | registry, inventory, sales | + purchases, finance | + fiscal, pos, crm | todos               |
| API REST                  | leitura                    | completa             | completa           | completa + webhooks |
| Módulos de terceiros      | ❌                         | ❌                   | ✅                 | ✅                  |
| Suporte                   | comunidade                 | comercial            | prioritário        | SLA                 |
| **Assinatura**            | ✅                         | ✅                   | ✅                 | ✅                  |
| **Perpétua + manutenção** | ❌                         | ❌                   | ✅                 | ✅                  |

Composição sugerida, não definitiva. Tecnicamente, edição é apenas um preset de
`billing_model` + `modules` + `limits` + `features` na licença; mudar a tabela
não muda código.

**Limite de usuários:** conta usuários **ativos**, verificado na criação e no
login. Ao exceder, o sistema impede criar novo usuário e avisa — **nunca** desativa
usuários existentes automaticamente.

**Como cada teto é contado** (decisão da Fase 4, registrada porque é comercial e
não técnica):

| Teto     | Escopo da contagem       |
| -------- | ------------------------ |
| Usuários | a **instalação** inteira |
| Empresas | a **instalação** inteira |
| Filiais  | **por empresa**          |

Usuários e empresas contam a instalação porque a licença é dela: contar usuários
por empresa daria a uma instalação de três empresas o triplo do teto contratado.
Filiais contam por empresa porque é o que a tabela acima comunica — uma edição que
vende três empresas e dez filiais, se somasse, entregaria pouco mais de três
filiais por empresa, e não é isso que o cliente entende ao ler a linha.

Em todos os casos vale a mesma regra: exceder **impede criar**, e jamais desativa
o que já existe.

---

## 8. Emissão

```
 Pedido comercial
      │
      ▼
 Emissor (interno, offline - `tools/licensing/issue-license.mjs`)
      │
      ├─ valida: perpétua só é permitida em Business e Enterprise (§4.3)
      ├─ monta payload conforme billing_model (§4.1 ou §4.2)
      ├─ assina com a chave privada (offline/HSM)
      └─ registra: cliente, licença, instalação, data, operador
      │
      ▼
 Entrega ao cliente: arquivo .nexora-license
      │
      ▼
 Cliente aplica: instalador, tela de configuração ou arquivo no volume
```

Toda emissão, renovação, alteração e revogação é auditada, com operador
identificado. O emissor é ferramenta interna do fabricante — não faz parte do
artefato entregue ao cliente, e o `.dockerignore` mais um teste de arquitetura
garantem que `tools/` nunca entre numa imagem.

**Por que uma CLI, e não um painel web** (decisão da Fase 3): quem assina precisa
da chave privada, e um processo que escuta porta é exatamente o que não deve
tê-la — comprometer o emissor é poder emitir perpétua Enterprise para qualquer
instalação. A CLI roda numa máquina offline, que é onde o §4.4 manda a chave
viver. Um painel futuro nasce sobre a mesma biblioteca, já testada; ele passa a
valer a pena quando houver mais de uma pessoa emitindo — aí `--operator` deixa de
ser suficiente, porque numa CLI ele é declarado por quem roda, não autenticado.

### 8.1 Central de Licenças (módulo `central`)

A decisão acima tinha uma condição: um painel passaria a valer a pena quando
emitir pelo terminal virasse o gargalo. Virou — quem vende o NEXORA não é quem o
escreveu, e uma linha de PowerShell por cliente é onde a venda trava. A Central
é esse painel, e ela respeita a razão original da CLI por um desenho diferente:
**o servidor da Central nunca tem a chave privada**.

```
 Operador abre o computador do cliente na Central
      │
      ├─ servidor monta o payload pelo plano (§4.1/§4.2) e devolve o segmento
      ├─ a tela mostra o conteúdo (módulos, validade, limites) ANTES de assinar
      ├─ o operador escolhe o .pem no disco; o navegador o importa como CryptoKey
      │   NÃO EXTRAÍVEL (WebCrypto Ed25519), só em memória, nunca enviada
      ├─ o navegador assina o segmento e devolve o envelope
      └─ o servidor VERIFICA com as chaves públicas embutidas antes de gravar
      │
      ▼
 Livro de licenças (append-only, gatilho) + texto pronto para o WhatsApp
```

Consequências que valem registrar:

- **Comprometer o servidor da Central não emite licença.** O que ele guarda são
  envelopes já assinados e chaves públicas. Por isso a Central pode, no futuro,
  morar na nuvem e entregar a licença pelo heartbeat, sem mudar este desenho.
- **O servidor não aceita qualquer coisa assinada.** Envelope que não confere com
  o anel embutido é recusado e não grava nada; envelope de outra instalação é
  recusado pelo serviço e de novo pelo gatilho (`a licenca e da instalacao ...`).
- **Livro append-only.** Licença emitida não se edita nem se apaga — já foi
  entregue. Renovação é linha nova; a assinatura renova a partir do vencimento
  anterior, e a perpétua preserva o `perpetual_since` da primeira emissão.
- **Quem emite é o dono** (`central.license.issue`, padrão `owner`, piso
  `admin`). Cadastrar cliente, plano e cobrança é `central.license.manage`.
- **Faixa de kernel `*`.** A licença emitida pela Central vale para qualquer
  versão: atualização nunca pode desligar uma loja que pagou.
- **Cobranças** são controle comercial do vendedor, separadas do Financeiro da
  loja: atrasar uma cobrança **não** bloqueia nada sozinho — a Central só mostra
  quem está devendo. Bloquear é não renovar, e a assinatura degrada pelo §6.1.

A CLI continua existindo e é a mesma biblioteca de formato; a Central é o
caminho do dia a dia.

**Renovação em cada modelo:**

- **Assinatura** — nova licença com `valid_until` estendido. Aplicada pelo
  heartbeat automaticamente, ou manualmente por arquivo.
- **Perpétua** — nova licença com `maintenance_until` estendido. O
  `perpetual_since` original é preservado: é a prova de quando o direito
  permanente foi adquirido, e nunca deve ser reescrito em uma renovação.
- **Upgrade de edição** — nova licença com `modules` e `limits` ampliados. Um
  cliente perpétuo que sobe de Business para Enterprise mantém
  `billing_model: "perpetual"`; a licença antiga é revogada no registro do
  fabricante, mas a instalação continua operando até aplicar a nova (nunca há
  janela de bloqueio).

---

## 9. Limites declarados desta proteção

Coerente com §9 do briefing e com `SECURITY.md` §7, declaramos honestamente:

**O que este sistema garante:**

- Que uma licença não pode ser forjada sem a chave privada.
- Que uma atualização fora do direito de manutenção é recusada pelo instalador,
  offline, sem consulta ao fabricante.
- Que módulos não contratados não respondem, mesmo por chamada direta à API.
- Que adulteração do artefato é detectável.
- Que uso indevido é evidência documentada em eventual disputa contratual.

**O que este sistema NÃO garante:**

- Que um cliente com root no servidor não consiga alterar o artefato, remover a
  verificação e rodar uma versão modificada. **Isso é tecnicamente possível e não
  há solução puramente local que impeça.**

A proteção real contra esse cenário é: contrato, auditoria, propriedade
intelectual, marca, relacionamento comercial e o fato de que uma instalação
adulterada perde atualizações, correções e suporte. Prometer mais do que isso ao
mercado seria desonesto e criaria expectativa que o produto não sustenta.

---

## 10. Relação com o Celerp

Registrado aqui para constar no histórico do projeto:

- O Celerp foi analisado **exclusivamente** como referência arquitetural.
- **Nenhum código, arquivo, trecho, texto, marca ou identidade visual do Celerp
  é incorporado ao Nexora.**
- O kernel do Celerp é BUSL-1.1, cuja _Additional Use Grant_ exclui expressamente
  produto OEM, white-label ou concorrente oferecido a terceiros — o que o Nexora
  é. A interface, o gerador de documentos e a suíte de testes são proprietários
  (_all rights reserved_).
- Os módulos MIT do Celerp poderiam ser reutilizados sob MIT, mas a decisão
  registrada é **não reutilizá-los**, pelas razões técnicas e jurídicas em
  `CELERP_ANALYSIS.md` §2.4.
- O desenvolvimento segue disciplina de sala limpa: a especificação escrita
  (`CELERP_ANALYSIS.md`, este documento, `ARCHITECTURE.md`, `MODULE_SYSTEM.md`) é
  a ponte entre o aprendizado e a implementação.

Direito autoral protege expressão, não ideias. Aprender com a arquitetura de um
concorrente e implementar solução própria é legítimo; derivar o produto do código
dele não é. Este projeto fica firmemente do lado legítimo dessa linha, e a
documentação existe para demonstrá-lo.
