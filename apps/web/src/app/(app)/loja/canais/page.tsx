import Link from "next/link";
import type { Metadata } from "next";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { Badge } from "../../../../ui";
import { mensagemDeRecusa } from "../recusa";
import { quantidade, type Canal } from "../tipos";

export const metadata: Metadata = { title: "Canais da loja · NEXORA" };

export default async function CanaisPage() {
  const [sessao, canais] = await Promise.all([
    exigirSessao(),
    chamarApi<readonly Canal[]>("/loja/channels"),
  ]);

  if (!canais.ok) {
    return (
      <SemAcesso
        titulo="Canais da loja"
        mensagem={mensagemDeRecusa(canais.error.code, canais.error.message, "os canais da loja")}
        traceId={canais.error.traceId}
      />
    );
  }

  const podeConfigurar = pode(sessao, "ecommerce.channel.manage");

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Link href="/loja" className="text-sm text-text-muted hover:underline">
            ← Pedidos da loja
          </Link>
          <h1 className="text-2xl">Canais e anúncios</h1>
        </div>
      </header>

      {canais.data.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">
          Nenhum canal cadastrado. Um canal é onde a loja vende — a vitrine própria ou uma praça
          como o Mercado Livre. Cada um tem preço, anúncio e pedido próprios, e sai de um depósito
          escolhido.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {canais.data.map((c) => (
            <li key={c.id} className="rounded-lg border border-border bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="text-lg">
                    {c.name} <span className="text-text-muted">· {c.code}</span>
                  </h2>
                  <p className="text-sm text-text-muted">
                    {c.kind === "marketplace" ? "Praça de terceiro" : "Vitrine própria"}
                    {" · reserva de segurança: "}
                    {quantidade(c.safetyStock)}
                  </p>
                </div>
                <Badge tone={c.isActive ? "success" : "neutral"}>
                  {c.isActive ? "ativo" : "desligado"}
                </Badge>
              </div>

              {/* A CHAVE PUBLICA E O ENDERECO DA LOJA. Ela nao e segredo - vai
                  na URL do catalogo -, e por isso pode aparecer aqui. Mostra-la
                  poupa quem precisa montar o link da vitrine. */}
              {c.publicKey ? (
                <p className="mt-3 text-sm">
                  Vitrine:{" "}
                  <code className="rounded bg-background px-2 py-1 font-mono text-xs">
                    /vitrine/{c.publicKey}
                  </code>
                </p>
              ) : (
                <p className="mt-3 text-sm text-text-muted">
                  Sem chave pública: este canal não tem vitrine aberta.
                </p>
              )}

              {/* A CREDENCIAL NUNCA APARECE, porque ela nunca foi gravada: o
                  campo guarda o NOME da variável de ambiente que a contém no
                  servidor. Um token em coluna entraria no dump de backup e na
                  tela de quem tem leitura no banco — e ele vende em nome da
                  empresa. */}
              {c.credentialRef ? (
                <p className="mt-2 text-sm text-text-muted">
                  Credencial lida da variável de ambiente{" "}
                  <code className="font-mono text-xs">{c.credentialRef}</code> — o valor não fica
                  guardado no banco.
                </p>
              ) : null}

              {podeConfigurar || pode(sessao, "ecommerce.publication.manage") ? (
                <p className="mt-3 text-sm text-text-muted">
                  A edição de canais e anúncios ainda é feita pela API. As telas de formulário são a
                  próxima fatia.
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {/* O ESTADO HONESTO DA INTEGRACAO. Escondê-lo faria alguém cadastrar um
          canal de marketplace e esperar que ele publicasse sozinho. */}
      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Integração com marketplace</h2>
        <p className="mt-2 text-sm text-text-muted">
          O contrato com as praças externas está fechado, mas{" "}
          <strong>nenhum adaptador está instalado</strong> nesta instalação. Publicar e sincronizar
          estoque num marketplace ainda não funciona; a vitrine própria funciona.
        </p>
      </section>
    </div>
  );
}
