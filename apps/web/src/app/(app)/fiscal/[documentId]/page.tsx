import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { dataHora } from "../../../../lib/rotulos";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { Badge } from "../../../../ui";
import { cancelar, consultar, transmitir } from "../acoes";
import { mensagemDeRecusa } from "../recusa";
import {
  ROTULO_DA_SITUACAO,
  ROTULO_DO_EVENTO,
  TOM_DA_SITUACAO,
  chaveLegivel,
  dinheiro,
  type FichaDaNota,
} from "../tipos";
import { AcoesDaNota } from "./acoes-da-nota";

export const metadata: Metadata = { title: "Nota fiscal · NEXORA" };

const TOM = { neutro: "neutral", aviso: "warning", bom: "success", ruim: "danger" } as const;

export default async function NotaPage({
  params,
}: {
  readonly params: Promise<{ documentId: string }>;
}) {
  const { documentId } = await params;
  const [sessao, ficha, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<FichaDaNota>(`/fiscal/documents/${documentId}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!ficha.ok) {
    return (
      <SemAcesso
        titulo="Nota fiscal"
        mensagem={mensagemDeRecusa(ficha.error.code, ficha.error.message, "esta nota")}
        traceId={ficha.error.traceId}
      />
    );
  }

  const nota = ficha.data;
  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl">
            {nota.numero === null ? "Nota sem número" : `Nota ${nota.numero}`}
            <span className="text-base text-text-muted"> · série {nota.serie}</span>
          </h1>
          <Badge tone={TOM[TOM_DA_SITUACAO[nota.situacao]]}>
            {ROTULO_DA_SITUACAO[nota.situacao] ?? nota.situacao}
          </Badge>
          {nota.ambiente === "2" ? <Badge tone="warning">homologação</Badge> : null}
        </div>
        <Link href="/fiscal" className="min-h-11 self-center text-sm hover:underline">
          Voltar
        </Link>
      </header>

      {/* Homologacao nao tem valor fiscal, e a legislacao exige que isso apareca.
          Escondê-lo faria alguem entregar ao cliente uma nota que nao vale. */}
      {nota.ambiente === "2" ? (
        <p className="rounded-lg border-l-4 border-warning bg-surface p-3 text-sm">
          Emitida em <strong>ambiente de homologação</strong>: esta nota não tem valor fiscal e não
          serve para acompanhar mercadoria.
        </p>
      ) : null}

      <section className="rounded-lg border border-border bg-surface p-4">
        <dl className="grid gap-3 sm:grid-cols-2">
          <Linha rotulo="Destinatário" valor={nota.destinatario ?? "Consumidor não identificado"} />
          <Linha rotulo="Documento" valor={nota.documentoDoDestinatario ?? "—"} mono />
          <Linha rotulo="Emitida em" valor={dataHora(nota.emitidoEm)} />
          <Linha rotulo="Autorizada em" valor={dataHora(nota.autorizadoEm)} />
          <Linha rotulo="Protocolo" valor={nota.protocolo ?? "—"} mono />
          <Linha rotulo="Total" valor={dinheiro(nota.total, moeda)} />
          <div className="sm:col-span-2">
            <dt className="text-sm text-text-muted">Chave de acesso</dt>
            <dd className="break-all font-mono text-sm">{chaveLegivel(nota.chave)}</dd>
          </div>
          {nota.mensagemDaSefaz ? (
            <div className="sm:col-span-2">
              <dt className="text-sm text-text-muted">Retorno da SEFAZ</dt>
              <dd>
                {nota.codigoDaSefaz ? (
                  <span className="font-mono">{nota.codigoDaSefaz} · </span>
                ) : null}
                {nota.mensagemDaSefaz}
              </dd>
            </div>
          ) : null}
        </dl>
      </section>

      <AcoesDaNota
        documentId={nota.id}
        situacao={nota.situacao}
        podeEmitir={pode(sessao, "fiscal.document.issue")}
        podeCancelar={pode(sessao, "fiscal.document.cancel")}
        transmitir={transmitir}
        consultar={consultar}
        cancelar={cancelar}
      />

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="mb-3 text-lg">Itens</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-text-muted">
                <th className="py-2 pr-3">#</th>
                <th className="py-2 pr-3">Produto</th>
                <th className="py-2 pr-3">NCM</th>
                <th className="py-2 pr-3">CFOP</th>
                <th className="py-2 pr-3">CST</th>
                <th className="py-2 pr-3 text-right">Qtd.</th>
                <th className="py-2 pr-3 text-right">Total</th>
                <th className="py-2 text-right">ICMS</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {nota.itens.map((item) => (
                <tr key={item.id} className="border-b border-border last:border-0">
                  <td className="py-2 pr-3">{item.lineNumber}</td>
                  <td className="py-2 pr-3">
                    <span className="font-mono text-xs text-text-muted">{item.productCode}</span>
                    <br />
                    {item.description}
                  </td>
                  <td className="py-2 pr-3 font-mono">{item.ncm ?? "—"}</td>
                  <td className="py-2 pr-3 font-mono">{item.cfop}</td>
                  <td className="py-2 pr-3 font-mono">{item.icmsSituation}</td>
                  <td className="py-2 pr-3 text-right">{item.quantity}</td>
                  <td className="py-2 pr-3 text-right">{dinheiro(item.lineTotal, moeda)}</td>
                  <td className="py-2 text-right">{dinheiro(item.icmsValue, moeda)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="mb-1 text-lg">O que a SEFAZ respondeu</h2>
        <p className="mb-3 text-sm text-text-muted">
          Cada linha é um fato com protocolo e data. Esta trilha não é reescrita nem apagada.
        </p>
        {nota.eventos.length === 0 ? (
          <p className="text-text-muted">Nenhum evento ainda.</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {nota.eventos.map((evento) => (
              <li key={evento.id} className="border-l-2 border-border pl-3">
                <p className="font-medium">
                  {ROTULO_DO_EVENTO[evento.kind] ?? evento.kind}
                  {evento.sequence > 1 ? ` (${evento.sequence}ª)` : ""}
                </p>
                <p className="text-sm text-text-muted">
                  {dataHora(evento.occurredAt)}
                  {evento.protocol ? ` · protocolo ${evento.protocol}` : ""}
                  {evento.sefazStatus ? ` · código ${evento.sefazStatus}` : ""}
                </p>
                {evento.sefazMessage ? <p className="text-sm">{evento.sefazMessage}</p> : null}
                {evento.reason ? (
                  <p className="text-sm text-text-muted">Justificativa: {evento.reason}</p>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function Linha({
  rotulo,
  valor,
  mono = false,
}: {
  readonly rotulo: string;
  readonly valor: string;
  readonly mono?: boolean;
}) {
  return (
    <div>
      <dt className="text-sm text-text-muted">{rotulo}</dt>
      <dd className={mono ? "font-mono" : undefined}>{valor}</dd>
    </div>
  );
}
