/**
 * O formato que a API de Cadastros devolve.
 *
 * Aqui, e nao em `@nexora/contracts`: contratos e o que o KERNEL publica, e um
 * modulo de negocio nao deve empurrar tipo para dentro dele - senao o pacote
 * compartilhado cresce a cada modulo e volta a acoplar tudo a tudo, que e
 * exatamente o que o sistema de modulos existe para evitar.
 */
export interface ParceiroResumo {
  readonly id: string;
  readonly roles: readonly string[];
  readonly personType: string;
  readonly legalName: string;
  readonly tradeName: string | null;
  readonly document: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly isActive: boolean;
}

export interface Endereco {
  readonly id?: string;
  readonly label?: string | null;
  readonly kind: string;
  readonly zipCode?: string | null;
  readonly street: string;
  readonly number?: string | null;
  readonly complement?: string | null;
  readonly district?: string | null;
  readonly city: string;
  readonly state: string;
  readonly country: string;
  readonly isDefault: boolean;
}

export interface Contato {
  readonly id?: string;
  readonly name: string;
  readonly role?: string | null;
  readonly email?: string | null;
  readonly phone?: string | null;
  readonly notes?: string | null;
}

export interface ParceiroDetalhe extends ParceiroResumo {
  readonly stateRegistration: string | null;
  readonly municipalRegistration: string | null;
  readonly icmsTaxpayer: string;
  readonly notes: string | null;
  /** Tabela de preco do cliente; null e o preco de venda. */
  readonly priceTableId: string | null;
  readonly addresses: readonly Endereco[];
  readonly contacts: readonly Contato[];
}

export interface PaginaDeParceiros {
  readonly items: readonly ParceiroResumo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export const ROTULO_DE_PAPEL: Record<string, string> = {
  customer: "Cliente",
  supplier: "Fornecedor",
};

export const ROTULO_DE_PESSOA: Record<string, string> = {
  individual: "Pessoa física",
  company: "Pessoa jurídica",
  foreign: "Estrangeiro",
};

export const ROTULO_DE_ICMS: Record<string, string> = {
  contributor: "Contribuinte",
  exempt: "Isento",
  not_contributor: "Não contribuinte",
};
