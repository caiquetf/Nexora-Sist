import { Transform, type TransformCallback } from "node:stream";
import { TAMANHO_TAG } from "./format.js";

/**
 * Anexa a tag de autenticacao ao fim do fluxo cifrado.
 *
 * A tag do GCM so existe depois do ultimo byte, entao ela nao pode ser escrita
 * antes - e escreve-la num arquivo separado criaria a possibilidade de alguem
 * ter o backup sem ela, que e o mesmo que nao ter backup verificavel.
 */
export function anexarTag(cifra: { getAuthTag(): Buffer }): Transform {
  return new Transform({
    transform(pedaco: Buffer, _codificacao: BufferEncoding, pronto: TransformCallback) {
      pronto(null, pedaco);
    },
    flush(pronto: TransformCallback) {
      pronto(null, cifra.getAuthTag());
    },
  });
}

/**
 * Separa os ultimos 16 bytes do fluxo: eles sao a tag, e nao dado.
 *
 * Guarda sempre uma cauda de 16 bytes e so a repassa quando chega mais coisa
 * depois dela. E a unica forma de fazer isso lendo o arquivo UMA vez, sem
 * carrega-lo inteiro na memoria - um backup de ERP com anos de movimento nao
 * cabe na memoria de um servidor de cliente, e "carregue tudo primeiro" e
 * exatamente o tipo de atalho que so falha na instalacao maior.
 */
export class SeparadorDeTag extends Transform {
  private cauda: Buffer = Buffer.alloc(0);

  override _transform(
    pedaco: Buffer,
    _codificacao: BufferEncoding,
    pronto: TransformCallback,
  ): void {
    const juntos = Buffer.concat([this.cauda, pedaco]);
    if (juntos.length <= TAMANHO_TAG) {
      this.cauda = juntos;
      pronto();
      return;
    }
    const corte = juntos.length - TAMANHO_TAG;
    this.cauda = juntos.subarray(corte);
    pronto(null, juntos.subarray(0, corte));
  }

  override _flush(pronto: TransformCallback): void {
    // Menos de 16 bytes no total significa arquivo truncado: nao ha tag, e nao
    // ha como distinguir um backup cortado de um arquivo qualquer. Falhar aqui
    // e melhor do que entregar bytes que ninguem autenticou.
    if (this.cauda.length < TAMANHO_TAG) {
      pronto(new Error("backup truncado: o arquivo termina antes da tag de autenticacao"));
      return;
    }
    pronto();
  }

  /** So faz sentido depois do fim do fluxo. */
  get tag(): Buffer {
    return this.cauda;
  }
}
