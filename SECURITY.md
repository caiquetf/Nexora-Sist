# SECURITY.md

Estratégia de segurança do NEXORA ERP.

- **Status:** aprovado — base para todas as fases
- **Versão:** 0.1

---

## 1. Modelo de ameaça

Um ERP on-premise tem um modelo de ameaça diferente de um SaaS, e ignorar isso
leva a proteger a coisa errada. Cinco agentes, e o que cada um pode:

| Agente                                   | Capacidade                          | O que protege                                         |
| ---------------------------------------- | ----------------------------------- | ----------------------------------------------------- |
| **Usuário interno mal-intencionado**     | Credencial válida, acesso pela rede | RBAC, escopo por filial, auditoria, limites           |
| **Atacante na LAN do cliente**           | Alcança a porta do servidor         | TLS, autenticação, rate limit, superfície mínima      |
| **Atacante na internet**                 | Se o cliente expuser o Nexora       | TLS, cabeçalhos, rate limit, bloqueio de força bruta  |
| **Cliente com root no próprio servidor** | Controle total da máquina           | **Nada, tecnicamente.** Contrato e licenciamento (§7) |
| **Terceiro com acesso a um backup**      | Arquivo de backup                   | Criptografia do backup                                |

O quarto caso é o que o briefing (§9) pede para tratar com honestidade, e está
na §7 deste documento.

---

## 2. Autenticação

| Item                 | Decisão                                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Hash de senha        | **Argon2id** (memória 64 MB, 3 iterações, paralelismo 4)                                                              |
| Por que não bcrypt   | Limite de 72 bytes e menor resistência a GPU. Argon2id é o padrão atual da OWASP                                      |
| Política de senha    | Mínimo 12 caracteres, verificação contra lista de senhas vazadas comuns. **Sem** expiração forçada (contraproducente) |
| Token de acesso      | JWT EdDSA, 15 min, cookie `httpOnly` + `Secure` + `SameSite=Lax`                                                      |
| Token de refresh     | Rotativo, 30 dias, com **detecção de reuso** — reuso invalida toda a família                                          |
| Nonce de sessão      | Por usuário; logout, troca de senha ou desativação invalida todos os tokens anteriores sem lista negra                |
| 2FA                  | TOTP, opcional por usuário, **obrigatório** para papel administrador na edição Business+                              |
| Força bruta          | Atraso progressivo + bloqueio temporário por conta e por IP                                                           |
| Recuperação de senha | Token de uso único, 15 min, invalidado no uso; resposta idêntica para e-mail existente ou não                         |
| Chave de API         | Prefixo identificável + hash no banco; escopo e validade próprios; **nunca** herda permissão de usuário humano        |

---

## 3. Autorização

Três camadas em toda rota de módulo, na ordem — detalhe em `ARCHITECTURE.md` §6.3:

1. Autenticado? (assinatura, nonce de sessão, usuário ativo)
2. O vínculo com a empresa está ativo, e a empresa também?
3. Módulo ativo para esta empresa?
4. O papel — **lido do banco, nunca do token** — tem a permissão?

Os quatro custam **uma** consulta: a mesma leitura que confere o nonce traz o
vínculo, o papel e o estado da empresa.

Propriedades do modelo de permissões (`MODULE_SYSTEM.md` §8):

- Catálogo **fechado** — chave fora do catálogo é erro de bootstrap.
- Papéis **independentes** — sem herança implícita entre papéis.
- **Piso por permissão**, aplicado na leitura, não só ao salvar.
- **Falha fechada** — desconhecido nunca é permitido.
- Papéis customizáveis pelo cliente, sobre o mesmo catálogo.

**Escopo por empresa e filial** é aplicado na camada de repositório, não em cada
caso de uso: filtro por `company_id`/`branch_id` é injetado pelo contexto da
requisição, com Row Level Security no PostgreSQL como segunda barreira, e teste
automatizado que falha se qualquer consulta de negócio escapar do escopo.

**Cobertura da RLS.** A verificação é derivada do catálogo do banco, não de uma
lista escrita à mão: toda tabela que carrega dado de uma empresa precisa ter RLS
habilitada **e forçada**, e cada exceção precisa estar registrada com o motivo
(`packages/core/src/__tests__/rls-coverage.test.ts`). Duas formas de pertencer a
uma empresa contam — ter coluna `company_id` ou **ser** a empresa. `companies`
não tem `company_id`, ficou fora da primeira versão dessa verificação e ficou sem
policy; a política dela é assimétrica de propósito:

- **Com escopo publicado** — onde roda todo o código de negócio — só a própria
  empresa existe, na leitura e na escrita.
- **Sem escopo publicado** — três caminhos do kernel anteriores à escolha da
  empresa: conferir se a empresa do token está ativa, listar as empresas do
  usuário no login e criar a primeira empresa da instalação. Nesses três o
  isolamento é da aplicação, que sempre cruza com `user_company_access`.

As exceções permanentes seguem a mesma natureza — `users`,
`user_company_access`, `refresh_tokens` e `audit_log` são lidas antes de existir
uma empresa resolvida, e nenhuma delas guarda segredo (`refresh_tokens` armazena
hash, nunca o token).

**O menu não protege nada, mas não pode mentir.** A navegação é calculada com as
**mesmas** concessões que os guards usam. Um menu decidido pelo catálogo padrão
discordaria do backend nas duas direções: item visível que responde 403, e item
ausente para quem a empresa autorizou.

---

## 4. Aplicação

| Vetor                 | Mitigação                                                                                                                                                                                                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQL Injection         | Consulta parametrizada sempre. SQL dinâmico só por _builder_; `sql.raw` — o único jeito de texto entrar no SQL sem virar parâmetro — é bloqueado por lint fora de teste, e cada uso tem `eslint-disable` com o motivo (sempre: o valor não vem de quem chama)                                         |
| XSS                   | React escapa por padrão; `dangerouslySetInnerHTML` proibido por lint (uma exceção: o script do tema, com o motivo no código); CSP com nonce por requisição e `strict-dynamic`, **sem `unsafe-inline` para script** (`apps/web/src/lib/politica.ts`), conferida no navegador por `e2e/entrada.spec.ts` |
| CSRF                  | Cookie `SameSite=Lax` + token anti-CSRF em mutações por formulário                                                                                                                                                                                                                                    |
| SSRF                  | Toda URL fornecida pelo usuário (webhook, integração) passa por allowlist de esquema e bloqueio de faixa privada                                                                                                                                                                                      |
| Upload                | Tipo verificado por conteúdo, não por extensão; tamanho limitado; armazenado fora da raiz web; nome gerado pelo servidor; varredura antivírus opcional                                                                                                                                                |
| Path traversal        | Caminho nunca montado com entrada do usuário; identificadores opacos                                                                                                                                                                                                                                  |
| Desserialização       | Nenhuma desserialização de objeto vinda do cliente                                                                                                                                                                                                                                                    |
| Mass assignment       | DTO com Zod, _allowlist_ de campos; nunca `Object.assign(entity, body)`                                                                                                                                                                                                                               |
| IDOR                  | Todo acesso por id valida escopo de empresa/filial antes de responder                                                                                                                                                                                                                                 |
| Rate limiting         | Global por IP, específico e mais estrito em autenticação, e por chave de API. **Toda a API, não só o login** — corrige a lacuna observada no Celerp                                                                                                                                                   |
| Enumeração            | Respostas e tempos uniformes em login e recuperação de senha                                                                                                                                                                                                                                          |
| Cabeçalhos            | HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, CSP                                                                                                                                                                                                 |
| Erro                  | Mensagem genérica ao cliente + `traceId`; detalhe só no log do servidor                                                                                                                                                                                                                               |
| Cabeçalho de rastreio | `x-trace-id` vindo do cliente é **entrada validada** (formato e tamanho); fora do formato é descartado e um identificador novo é gerado                                                                                                                                                               |

### 4.1 Quem é o cliente: `TRUST_PROXY_HOPS`

Limite por IP e IP na auditoria só valem se o endereço for o do cliente. Atrás de
proxy reverso o socket vem do proxy, e sem `trust proxy` o Express reporta o
endereço **dele** para todo mundo: o limite por IP passa a ser um balde único
para a instalação inteira, e cada `created_ip` da trilha guarda o proxy.

É um **número de saltos**, não um booleano, porque `X-Forwarded-For` é cabeçalho
de cliente — qualquer um pode enviar. Confiar na cadeia toda deixaria o atacante
escolher o próprio IP e escapar do limitador; com N saltos o Express desconta
exatamente os proxies declarados e descarta o resto.

| Topologia                                           | `TRUST_PROXY_HOPS` |
| --------------------------------------------------- | ------------------ |
| API exposta direto (padrão)                         | `0`                |
| Atrás do Nginx do NEXORA (compose de produção)      | `1`                |
| Com CDN ou balanceador do cliente à frente do Nginx | `2` ou mais        |

Nunca aumente "por segurança": cada salto a mais é uma entrada de
`X-Forwarded-For` que o cliente pode escrever.

---

## 5. Rede e implantação

Regras fixas no Compose de produção, derivadas de um erro real observado no
Celerp (`CELERP_ANALYSIS.md` §3.10):

1. **Somente o Nginx publica porta no host.** API, banco e Redis não publicam
   porta — apenas rede interna.
2. **Nenhum endpoint administrativo sem autenticação.** Reiniciar, aplicar
   configuração, aplicar licença e diagnosticar exigem administrador autenticado.
   Teste de arquitetura falha se qualquer rota subir sem guard explícito.
3. **TLS por padrão, e verificado.** O instalador gera um certificado
   autoassinado (`--dominio` põe o nome próprio no SAN), o Nginx termina TLS na
   443 e a 80 só devolve `301`. O passo de verificação **recusa terminar** se o
   handshake falhar ou se a 80 não redirecionar.

   A razão de ser um teste, e não uma recomendação: o cookie de sessão só recebe
   `Secure` quando a requisição chega por HTTPS — a decisão está em
   `apps/web/src/lib/session.ts` e olha o `X-Forwarded-Proto` que o Nginx
   publica. Servir em `http` não gera erro nenhum; a instalação abre, o login
   funciona, e sessão e senha passam a trafegar em claro na rede do cliente. A
   configuração enviada já teve **apenas** `listen 80` enquanto o compose
   publicava a 443 e o INSTALL.md mandava abrir `https://` — três lugares
   discordando, nenhum reclamando. `--sem-tls` continua existindo para quem já
   tem um proxy terminando TLS na frente, e diz o que se perde.

4. **Banco não exposto.** Senha forte gerada na instalação, nunca padrão.
5. **Contêiner sem root**, sistema de arquivos somente leitura onde possível,
   `no-new-privileges`.
6. **Segredos** em arquivo com permissão restrita ou secrets do Docker — nunca em
   `docker-compose.yml` versionado.

---

### 5.1 Row Level Security tem um custo que não é de segurança

Uma cláusula de RLS é uma **barreira de segurança**: o planejador do PostgreSQL
só aplica uma condição do usuário antes dela se essa condição for `leakproof` —
se não puder revelar, nem por mensagem de erro, o conteúdo de uma linha que a
policy esconderia.

`@@` (busca textual) e `LIKE` **não são leakproof**. Sob RLS, eles só rodam como
filtro sobre as linhas que a policy já liberou — e o índice deles deixa de ser
usado. Medido com 200 mil produtos: ~700 ms por busca, com o plano varrendo
todas as linhas da empresa. Testado com índice GIN simples, com o identificador
da empresa dentro do texto indexado, e com índice composto via `btree_gin`; nos
três o plano dirigiu pela `company_id` e filtrou o texto depois.

`=`, `<` e `>=` em texto **são** leakproof. A busca de produto passou a ser um
intervalo de prefixo sobre uma tabela de termos mantida por gatilho, e caiu para
poucos milissegundos — com a RLS de pé.

Isto não é um defeito da RLS: é o preço de ela ser uma barreira de verdade. O
que importa registrar é a consequência prática, porque ela se repete em todo
módulo que tiver busca textual:

> Um índice de texto que parece funcionar em desenvolvimento pode não ser usado
> em produção. A diferença é o **papel** e o **escopo**: em desenvolvimento
> costuma-se consultar como dono do banco e sem escopo publicado, e aí a RLS não
> entra no plano. Verificar exige `EXPLAIN` com o papel da aplicação, dentro de
> uma transação com escopo.

---

## 6. Dados

| Item             | Decisão                                                                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Em trânsito      | TLS 1.2+                                                                                                                                     |
| Em repouso       | Criptografia de disco é responsabilidade do cliente e está documentada; o produto não criptografa o banco inteiro (impede índice e consulta) |
| Campos sensíveis | Criptografia em coluna para certificado digital, senha de integração e token de terceiros — chave derivada de segredo da instalação          |
| Backup           | **Sempre criptografado** (AES-256-GCM), com verificação de integridade                                                                       |
| Log              | Nunca registra senha, token, número completo de cartão ou certificado                                                                        |
| LGPD             | Dado pessoal identificado no modelo; exportação e anonimização de titular previstas; retenção configurável                                   |

**Auditoria** (§51 do briefing) é escrita na **mesma transação** da operação
auditada, registrando usuário, ação, entidade, identificador, valores antes e
depois, origem e resultado. É separada do log técnico (`ARCHITECTURE.md` §8) e
não é apagada automaticamente.

---

## 7. Proteção do código — o que é real e o que não é

O briefing (§9) pede explicitamente que não se prometa proteção absoluta. Esta
seção é a resposta honesta.

### 7.1 O fato técnico

**Se o cliente tem acesso administrativo à máquina onde o software roda, não
existe proteção puramente local que impeça análise, cópia ou modificação do
código.** Isso vale para TypeScript, Python, Java, .NET e código nativo. Muda o
esforço necessário, não o resultado possível.

Qualquer fornecedor que prometa o contrário está vendendo ilusão.

### 7.2 Camadas que valem a pena

| Camada                             | O que faz                                                                          | O que **não** faz                                |
| ---------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------ |
| Fonte não distribuída              | Entrega imagem Docker com bundle, não repositório                                  | Impedir extração do bundle da imagem             |
| Bundle + minificação               | Remove nomes, comentários e estrutura de pastas; dificulta leitura e reuso parcial | Impedir leitura por quem se dispuser             |
| Build sem sourcemap em produção    | Elimina o mapa que reconstrói o original                                           | —                                                |
| Assinatura do artefato             | Permite distinguir build oficial de modificado                                     | Impedir modificação                              |
| Verificação de integridade no boot | Detecta adulteração e registra                                                     | Impedir a execução adulterada                    |
| Licença assinada (Ed25519)         | Impede forjar licença sem a chave privada                                          | Impedir remoção da verificação por quem tem root |
| Autorização no backend             | Impede uso de módulo não contratado por URL, JS ou chamada direta                  | Impedir quem recompilou o backend                |
| Segredos fora do artefato          | Chave privada nunca sai da máquina de emissão                                      | —                                                |

### 7.3 O que rejeitamos

- **Ofuscação pesada.** Degrada desempenho, atrapalha diagnóstico de erro em
  produção e eleva o custo de suporte, em troca de horas a mais para um atacante
  determinado. Reprovado no critério "toda medida deve ter justificativa técnica"
  (§15 do briefing).
- **Anti-debug, detecção de VM, anti-tamper agressivo.** Falso positivo em
  ambiente legítimo de cliente, e o custo cai sobre o cliente honesto.
- **Kill switch, apagamento remoto e bomba-relógio.** Proibidos por princípio
  (`LICENSING.md` §2) e comercialmente suicidas em ERP.
- **Chamar de "proteção" a obscuridade.** Se depende de o atacante não olhar, não
  é proteção.

### 7.4 Onde a proteção real está

Contrato e EULA; propriedade intelectual e marca registrada; distribuição
controlada; atualizações, correções e suporte que só a instalação legítima recebe;
e o fato de que manter um fork de um ERP em evolução é caro e ingrato.

Para um ERP vendido a PMEs, esta última é, na prática, a proteção mais eficaz —
mais do que qualquer medida técnica.

---

## 8. Segurança no desenvolvimento

| Prática                | Ferramenta / regra                                                         |
| ---------------------- | -------------------------------------------------------------------------- |
| Lint e tipos           | ESLint + TypeScript `strict`, bloqueantes no CI                            |
| Dependências           | Auditoria automática, atualização de segurança priorizada, lockfile fixado |
| Licença de dependência | Verificação automática; GPL/AGPL bloqueadas (`THIRD_PARTY_LICENSES.md`)    |
| Segredos               | Varredura de segredo em cada commit e no CI; `.env` real nunca versionado  |
| Código                 | Revisão obrigatória; nenhum push direto na branch principal                |
| Testes                 | Casos de segurança são testes: 401/403 por rota, escopo, rate limit        |
| Dependabot             | Ativo, com revisão humana                                                  |
| Divulgação             | `SECURITY.md` público com canal de contato e prazo de resposta             |

---

## 9. Resposta a incidente

Procedimento a formalizar antes do primeiro cliente em produção:

1. Canal de recebimento e prazo de primeira resposta declarados.
2. Classificação por severidade e impacto (quantas instalações, dado exposto?).
3. Correção, com backport para versões suportadas.
4. Release de segurança com aviso claro a todos os clientes.
5. Postmortem interno; comunicação pública quando houver dado de terceiro
   envolvido.

Como o software roda no servidor do cliente, o fabricante **não** aplica correção
remotamente. O aviso, a facilidade de atualizar e o registro da comunicação são a
responsabilidade — e precisam estar no contrato de suporte.
