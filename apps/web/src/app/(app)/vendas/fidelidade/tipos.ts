import { dinheiro } from "../tipos";

export interface ProgramaDeFidelidade {
  readonly isActive: boolean;
  readonly stepAmount: string;
  readonly stampsForReward: number;
  readonly rewardAmount: string;
}

export interface CartaoNaLista {
  readonly customerId: string;
  readonly customerName: string;
  readonly stamps: number;
}

export interface PaginaDeCartoes {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly programa: ProgramaDeFidelidade;
  readonly items: readonly CartaoNaLista[];
}

export interface CartaoDoCliente {
  readonly customerId: string;
  readonly stamps: number;
  readonly premioDisponivel: boolean;
  readonly programa: ProgramaDeFidelidade;
}

// Fora do painel, que e "use client": a pagina (servidor) tambem monta este
// texto, e funcao de modulo de cliente nao pode ser chamada no servidor.
/** "10 selos (R$ 1.000,00 em compras) valem R$ 150,00." */
export function resumoDaRegra(p: ProgramaDeFidelidade, moeda: string): string {
  const passo = Number(p.stepAmount);
  return (
    `Um selo a cada ${dinheiro(p.stepAmount, moeda)} na mesma compra. ` +
    `${p.stampsForReward} selos (${dinheiro(String(passo * p.stampsForReward), moeda)} em compras) ` +
    `valem ${dinheiro(p.rewardAmount, moeda)} em produtos, usados numa compra só.`
  );
}
