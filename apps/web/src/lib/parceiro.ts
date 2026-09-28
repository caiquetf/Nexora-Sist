import { chamarApi } from "./acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "./formulario";

export interface ComoResolverParceiro {
  /** O `<select>` com a lista: "customerId". */
  readonly campoDoId: string;
  /** O campo livre do documento: "customerDocument". */
  readonly campoDoDocumento: string;
  /** Sem papel, qualquer parceiro serve - o titulo avulso e assim. */
  readonly papel?: "customer" | "supplier";
  /** Como a mensagem chama quem se procura: "cliente". */
  readonly quem: string;
  /** Como a tela chama o documento: "CPF/CNPJ". */
  readonly documento: string;
}

/**
 * O parceiro de um formulario: o escolhido na lista, ou o resolvido pelo
 * documento.
 *
 * As listas de escolha trazem os primeiros duzentos, e num cadastro maior o
 * duzentos-e-um nao podia ser escolhido de jeito nenhum - a tela nao dizia
 * isso, e quem procurava concluia que o cadastro nao existe (CLAUDE.md,
 * defeito 3). O documento e a saida, e a correspondencia e EXATA - pelo filtro
 * `document` da API, e nao pela busca por trecho: o titulo no nome do parceiro
 * errado cobra quem nao deve nada.
 *
 * Um lugar so porque ja eram tres telas - venda, compra e titulo avulso -, e a
 * terceira copia seria a garantia de que uma delas divergiria.
 */
export async function resolverParceiro(
  dados: FormData,
  como: ComoResolverParceiro,
): Promise<{ ok: true; id: string } | EstadoDeFormulario> {
  const escolhido = texto(dados, como.campoDoId);
  if (escolhido) return { ok: true, id: escolhido };

  const documento = texto(dados, como.campoDoDocumento);
  if (!documento) {
    return {
      ok: false,
      mensagem: `Escolha o ${como.quem} na lista, ou informe o ${como.documento} dele.`,
      campos: { [como.campoDoId]: "Obrigatório." },
      traceId: TRACE_LOCAL,
    };
  }

  // Sem pontuacao ja aqui: e assim que o documento e guardado, e o limite do
  // campo na API e o do documento, e nao o da mascara.
  const limpo = documento.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  const papel = como.papel ? `role=${como.papel}&` : "";
  const resposta = await chamarApi<{ items: { id: string }[] }>(
    `/registry/partners?${papel}document=${encodeURIComponent(limpo)}&pageSize=2`,
  );
  if (!resposta.ok) {
    return { ok: false, mensagem: resposta.error.message, traceId: resposta.error.traceId };
  }

  const achados = resposta.data.items;
  if (achados.length === 1) return { ok: true, id: achados[0]!.id };
  return {
    ok: false,
    mensagem:
      achados.length > 1
        ? `Mais de um ${como.quem} com este documento.`
        : `Nenhum ${como.quem} ativo com o documento "${documento}". Confira o cadastro.`,
    campos: { [como.campoDoDocumento]: "Não encontrado." },
    traceId: TRACE_LOCAL,
  };
}

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}
