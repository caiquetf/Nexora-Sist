# Como criar um módulo do NEXORA

Guia prático. A especificação do sistema está em [`MODULE_SYSTEM.md`](../MODULE_SYSTEM.md);
aqui é o passo a passo.

---

## 1. Gere o esqueleto

```bash
pnpm nexora:module:new compras --name "Compras"
pnpm install
```

Isso cria `modules/compras/` com manifesto, camada de domínio, migration e teste.

## 2. Declare o manifesto

`src/module.manifest.ts` é a **única** coisa que o kernel sabe sobre o módulo.
Tudo o que ele quer do sistema passa por ali, de forma declarativa.

```ts
export default defineModule({
  id: "compras",
  name: "Compras",
  version: "0.1.0",
  engine: "^0.1.0",

  dependsOn: ["registry"], // sem estes, o módulo não ativa
  softDependsOn: ["finance"], // se presentes, integra; se não, funciona sem

  permissions: [
    { key: "compras.pedido.view", label: "Ver pedidos", default: ["viewer"] },
    { key: "compras.pedido.create", label: "Criar pedidos", default: ["operator"] },
    { key: "compras.pedido.cancel", label: "Cancelar", default: ["manager"], floor: "manager" },
  ],

  slots: {
    nav: [
      {
        group: "Compras",
        key: "pedidos",
        href: "/compras",
        label: "Pedidos",
        order: 26,
        permission: "compras.pedido.view",
      },
    ],
  },
});
```

O manifesto é validado **na importação**, e o erro aponta o campo. Três regras
que ele impõe, e o motivo de cada uma:

| Regra                                                | Por quê                                                                                                                                  |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Permissão dentro do namespace do módulo              | Senão um módulo declararia `core.permission.manage` e ampliaria a própria autoridade                                                     |
| Item de menu só aponta para permissão declarada      | Menu apontando para permissão inexistente **some para todo mundo**, sem erro — só aparece quando um cliente pergunta pela tela que sumiu |
| Sem dependência de si mesmo, sem permissão duplicada | Ambas travariam a resolução ou dariam resultado arbitrário                                                                               |

## 3. Escreva o domínio

`src/domain/` é regra de negócio pura: **sem NestJS, sem ORM, sem HTTP**.
Verificado por lint e por teste de arquitetura.

Não é purismo. Regra presa a framework não se testa sem subir o mundo, e não
sobrevive à troca dele — e um ERP vive mais que qualquer framework.

## 4. Declare as tabelas

`src/migrations/0001_initial.sql`. **Toda tabela de módulo nasce com três coisas:**

```sql
CREATE TABLE "compras_pedidos" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),   -- 1. escopo
  "total"       numeric(18,6) NOT NULL,                       -- dinheiro em NUMERIC
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "compras_pedidos" ENABLE ROW LEVEL SECURITY;      -- 2. RLS
--> statement-breakpoint
ALTER TABLE "compras_pedidos" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "compras_pedidos"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "compras_pedidos"  -- 3. updated_at
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
```

Separe comandos com `--> statement-breakpoint`. Uma migration aplicada **não
pode ser editada**: o checksum derruba a partida se ela mudar. Crie outra.

## 5. Fale com outros módulos — sem importá-los

Um módulo **nunca** importa outro. Duas formas, nesta ordem de preferência:

**Evento de domínio** (padrão). `compras` publica `purchase.received`; `inventory`
reage. Quem emite não conhece quem consome.

**Porta declarada pelo consumidor.** Se `compras` precisa de resposta síncrona do
estoque, ele declara a interface **no próprio pacote** e `inventory` a implementa.
A dependência aponta para dentro de quem consome.

```ts
// modules/compras/src/application/ports.ts
export interface StockLevelPort {
  available(itemId: string): Promise<string>;
}
```

O lint e o teste de arquitetura reprovam o import direto. Não há terceira opção,
e é a ausência de terceira opção que mantém o monólito modular sendo modular
daqui a cinco anos.

## 6. Proteja as rotas

```ts
@Get()
@RequiresModule("compras")
@RequiresPermission("compras.pedido.view")
list(@Ctx() ctx: RequestContext) { ... }
```

Os dois, sempre. `@RequiresModule` responde "esta empresa tem o módulo?";
`@RequiresPermission` responde "este papel pode?". Esconder o item no menu é
consequência, **nunca** a proteção.

Use o escopo de `@Ctx()` — nunca um `companyId` vindo do corpo ou da query.

## 7. Registre e teste

Acrescente o manifesto em `apps/api/src/modules/installed.ts`, e:

```bash
pnpm lint && pnpm typecheck && pnpm test
```

Um módulo só está pronto com testes (briefing §37).

---

## Ciclo de vida

```
DISPONÍVEL ──ativar──> ATIVO ──desativar──> INATIVO ──ativar──> ATIVO
   código                                    rotas 403
   presente                                  DADOS PRESERVADOS
```

**Desativar nunca apaga dado.** Um cliente que desliga um módulo por um trimestre
reencontra tudo ao religar. Remoção de dados é ação separada, explícita e
auditada — nunca efeito colateral de mexer numa chave.

Ativação vale na requisição seguinte, sem restart. Instalar código novo, sim,
exige restart — é evento de implantação, não de operação.

## Erros comuns

| Sintoma                                                      | Causa                                                             |
| ------------------------------------------------------------ | ----------------------------------------------------------------- |
| Menu não aparece para ninguém                                | Permissão do slot não declarada no manifesto, ou módulo inativo   |
| 403 com `MODULE_NOT_LICENSED`                                | Módulo não ativado para a empresa                                 |
| "não pode ser desativado"                                    | Outro módulo ativo depende dele                                   |
| "checksum divergente" na partida                             | Migration já aplicada foi editada — crie uma nova                 |
| Consulta não devolve nada em produção, mas funciona em teste | Leitura fora do escopo: use `withTenantTransaction` ou `ScopedDb` |
