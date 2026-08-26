import type { BranchSummary, CompanySummary } from "@nexora/contracts";

/**
 * Empresa e filial de teste, com os campos que a tela nao usa ja preenchidos.
 *
 * O emitente fiscal acrescentou treze campos a `BranchSummary`, e escrever os
 * treze em cada `render` de teste transformaria qualquer campo novo em uma
 * rodada de edicao mecanica em arquivos que nada tem a ver com ele. Aqui o
 * campo novo entra uma vez.
 */
export function empresaDeTeste(extra: Partial<CompanySummary> = {}): CompanySummary {
  return {
    id: "c1",
    legalName: "Comercio Exemplo LTDA",
    tradeName: "Exemplo",
    document: "12345678000190",
    baseCurrency: "BRL",
    isActive: true,
    taxRegime: null,
    ...extra,
  };
}

export function filialDeTeste(extra: Partial<BranchSummary> = {}): BranchSummary {
  return {
    id: "f1",
    code: "001",
    name: "Matriz",
    document: null,
    isHeadquarters: true,
    isActive: true,

    stateRegistration: null,
    municipalRegistration: null,
    stRegistration: null,
    cnae: null,

    zipCode: null,
    street: null,
    number: null,
    complement: null,
    district: null,
    cityCode: null,
    city: null,
    state: null,
    phone: null,
    ...extra,
  };
}
