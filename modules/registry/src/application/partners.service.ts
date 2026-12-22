import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, asc, count, eq, ilike, isNull, or, sql } from "drizzle-orm";
import type {
  CreatePartnerInput,
  ListPartnersQuery,
  UpdatePartnerInput,
} from "../api/partners.dto.js";
import { documentoParaGravar } from "../api/partners.dto.js";
import { partnerAddresses, partnerContacts, partners } from "../schema/partners.js";
import { violouUnicidade } from "./erros.js";

/**
 * A linha de parceiro como o banco a devolve.
 *
 * O `ScopedDb.selectFrom` entrega a linha frouxamente tipada - o `.from()` do
 * Drizzle passa a tabela por um tipo condicional que nao resolve para o
 * generico que `TenantTable` precisa ser. O estreitamento acontece AQUI, uma
 * vez, e nao a cada consulta.
 */
type LinhaDeParceiro = typeof partners.$inferSelect;

/**
 * Clientes e fornecedores.
 *
 * Todo acesso passa pelo `ScopedDb` dentro de `withTenantTransaction`: a
 * primeira barreira impede escrever a consulta sem filtro de empresa, e a
 * segunda - a policy de RLS - segura o que escapar. Nenhuma das duas basta
 * sozinha, e e por isso que as duas existem.
 */
export interface PartnerSummary {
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

export interface PartnerDetail extends PartnerSummary {
  readonly stateRegistration: string | null;
  readonly municipalRegistration: string | null;
  readonly icmsTaxpayer: string;
  readonly notes: string | null;
  /** Tabela de preco do cliente; null e o preco de venda do produto. */
  readonly priceTableId: string | null;
  readonly addresses: readonly Record<string, unknown>[];
  readonly contacts: readonly Record<string, unknown>[];
}

export interface PartnerPage {
  readonly items: readonly PartnerSummary[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string;
  readonly userAgent?: string;
}

@Injectable()
export class PartnersService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(ator: Ator, consulta: ListPartnersQuery): Promise<PartnerPage> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const filtro = this.filtroDaBusca(consulta);

        // Contagem e pagina na MESMA transacao e com o MESMO filtro: contar
        // fora dela devolveria um total que nao corresponde a lista quando
        // alguem cadastra no meio, e a paginacao passaria a pular ou repetir
        // registro sem nenhum sinal.
        const [total] = await tx
          .select({ total: count() })
          .from(partners)
          .where(escopo.where(partners, filtro));

        const linhas = await escopo
          .selectFrom(partners, filtro)
          // Ordem estavel: sem ela, duas paginas podem trazer o mesmo registro.
          // `id` desempata porque e UUID v7 - ordenavel no tempo.
          .orderBy(asc(partners.legalName), asc(partners.id))
          .limit(consulta.pageSize)
          .offset((consulta.page - 1) * consulta.pageSize);

        return {
          items: (linhas as LinhaDeParceiro[]).map((l) => this.resumo(l)),
          page: consulta.page,
          pageSize: consulta.pageSize,
          total: total?.total ?? 0,
        };
      },
      ator.userId,
    );
  }

  async get(ator: Ator, id: string): Promise<PartnerDetail> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [parceiro] = await escopo.selectFrom(partners, eq(partners.id, id)).limit(1);
        if (!parceiro || parceiro.deletedAt) {
          throw new NotFoundException("Parceiro não encontrado nesta empresa.");
        }

        const enderecos = await escopo
          .selectFrom(partnerAddresses, eq(partnerAddresses.partnerId, id))
          .orderBy(asc(partnerAddresses.createdAt));
        const contatos = await escopo
          .selectFrom(partnerContacts, eq(partnerContacts.partnerId, id))
          .orderBy(asc(partnerContacts.createdAt));

        return {
          ...this.resumo(parceiro as LinhaDeParceiro),
          stateRegistration: parceiro.stateRegistration,
          municipalRegistration: parceiro.municipalRegistration,
          icmsTaxpayer: parceiro.icmsTaxpayer,
          notes: parceiro.notes,
          priceTableId: parceiro.priceTableId,
          addresses: enderecos as unknown as Record<string, unknown>[],
          contacts: contatos as unknown as Record<string, unknown>[],
        };
      },
      ator.userId,
    );
  }

  async create(ator: Ator, entrada: CreatePartnerInput): Promise<PartnerDetail> {
    const documento = documentoParaGravar(entrada.document);

    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await this.exigirDocumentoLivre(escopo, documento, null);

        const [criado] = await escopo
          .insertInto(partners, {
            roles: entrada.roles,
            personType: entrada.personType,
            legalName: entrada.legalName,
            tradeName: entrada.tradeName ?? null,
            document: documento,
            stateRegistration: entrada.stateRegistration ?? null,
            municipalRegistration: entrada.municipalRegistration ?? null,
            icmsTaxpayer: entrada.icmsTaxpayer,
            email: entrada.email ?? null,
            phone: entrada.phone ?? null,
            notes: entrada.notes ?? null,
            isActive: entrada.isActive,
            createdBy: ator.userId,
          })
          .returning({ id: partners.id });

        await this.gravarFilhos(escopo, criado!.id, entrada.addresses, entrada.contacts, ator);

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.partner.create",
          entityType: "registry_partner",
          entityId: criado!.id,
          after: { legalName: entrada.legalName, document: documento, roles: entrada.roles },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
          ...(ator.userAgent ? { userAgent: ator.userAgent } : {}),
        });

        return criado!.id;
      },
      ator.userId,
    ).catch(conflitoDeDocumento);

    return this.get(ator, id);
  }

  async update(ator: Ator, id: string, entrada: UpdatePartnerInput): Promise<PartnerDetail> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [antes] = await escopo.selectFrom(partners, eq(partners.id, id)).limit(1);
        if (!antes || antes.deletedAt) {
          throw new NotFoundException("Parceiro não encontrado nesta empresa.");
        }

        const documento =
          entrada.document === undefined ? antes.document : documentoParaGravar(entrada.document);
        if (documento !== antes.document) {
          await this.exigirDocumentoLivre(escopo, documento, id);
        }

        // `updatedAt` e `updatedBy` sao do gatilho do banco (0005), e nao daqui:
        // a alternativa depende de lembrar em cada caso de uso, para sempre.
        //
        // `updatedBy` entra no SET mesmo assim, e por um motivo pratico: um
        // PATCH que so troca a lista de enderecos nao tem NENHUM campo escalar,
        // e um UPDATE sem SET e recusado pelo driver - a rota respondia 500. O
        // defeito ficava escondido enquanto o schema injetava `isActive` em
        // todo corpo; some junto com aquele. O gatilho carimba o mesmo valor.
        await escopo.update(
          partners,
          {
            updatedBy: ator.userId,
            ...(entrada.roles !== undefined ? { roles: entrada.roles } : {}),
            ...(entrada.personType !== undefined ? { personType: entrada.personType } : {}),
            ...(entrada.legalName !== undefined ? { legalName: entrada.legalName } : {}),
            ...(entrada.tradeName !== undefined ? { tradeName: entrada.tradeName ?? null } : {}),
            ...(entrada.document !== undefined ? { document: documento } : {}),
            ...(entrada.stateRegistration !== undefined
              ? { stateRegistration: entrada.stateRegistration ?? null }
              : {}),
            ...(entrada.municipalRegistration !== undefined
              ? { municipalRegistration: entrada.municipalRegistration ?? null }
              : {}),
            ...(entrada.icmsTaxpayer !== undefined ? { icmsTaxpayer: entrada.icmsTaxpayer } : {}),
            ...(entrada.email !== undefined ? { email: entrada.email ?? null } : {}),
            ...(entrada.phone !== undefined ? { phone: entrada.phone ?? null } : {}),
            ...(entrada.notes !== undefined ? { notes: entrada.notes ?? null } : {}),
            ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
          },
          eq(partners.id, id),
        );

        // Enderecos e contatos: quem manda a lista manda a lista INTEIRA. Um
        // PATCH por item exigiria id estavel de cada linha na tela e um
        // protocolo de diferenca; substituir e o que a tela realmente faz.
        if (entrada.addresses !== undefined || entrada.contacts !== undefined) {
          if (entrada.addresses !== undefined) {
            await tx
              .delete(partnerAddresses)
              .where(
                and(
                  eq(partnerAddresses.companyId, ator.companyId),
                  eq(partnerAddresses.partnerId, id),
                ),
              );
          }
          if (entrada.contacts !== undefined) {
            await tx
              .delete(partnerContacts)
              .where(
                and(
                  eq(partnerContacts.companyId, ator.companyId),
                  eq(partnerContacts.partnerId, id),
                ),
              );
          }
          await this.gravarFilhos(escopo, id, entrada.addresses, entrada.contacts, ator);
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.partner.update",
          entityType: "registry_partner",
          entityId: id,
          before: { legalName: antes.legalName, document: antes.document, roles: antes.roles },
          after: { legalName: entrada.legalName ?? antes.legalName, document: documento },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
          ...(ator.userAgent ? { userAgent: ator.userAgent } : {}),
        });
      },
      ator.userId,
    ).catch(conflitoDeDocumento);

    return this.get(ator, id);
  }

  /**
   * Remocao LOGICA.
   *
   * Cadastro se desativa; movimento se estorna. Apagar de verdade quebraria
   * toda venda, compra e nota que apontam para este parceiro - e o historico e
   * justamente o que ninguem pode perder.
   */
  async remove(ator: Ator, id: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [antes] = await escopo.selectFrom(partners, eq(partners.id, id)).limit(1);
        if (!antes || antes.deletedAt) {
          throw new NotFoundException("Parceiro não encontrado nesta empresa.");
        }

        await escopo.update(
          partners,
          { deletedAt: new Date(), isActive: false },
          eq(partners.id, id),
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.partner.delete",
          entityType: "registry_partner",
          entityId: id,
          before: { legalName: antes.legalName, document: antes.document },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
          ...(ator.userAgent ? { userAgent: ator.userAgent } : {}),
        });
      },
      ator.userId,
    );
  }

  /**
   * O filtro da listagem.
   *
   * `ilike` com `%termo%` de proposito, apesar de o indice so servir para
   * prefixo: quem procura "padaria" espera achar "Comercial Padaria Central".
   * Enquanto o cadastro couber na casa das dezenas de milhares isso e uma
   * varredura rapida; quando passar disso, o caminho e busca por trigrama, e a
   * troca acontece aqui, num lugar so.
   */
  private filtroDaBusca(consulta: ListPartnersQuery) {
    const condicoes = [isNull(partners.deletedAt)];
    if (!consulta.includeInactive) condicoes.push(eq(partners.isActive, true));
    if (consulta.role) {
      condicoes.push(sql`${partners.roles} @> ARRAY[${consulta.role}]::text[]`);
    }
    if (consulta.q) {
      const termo = `%${consulta.q}%`;
      const digitos = consulta.q.replace(/[^0-9]/g, "");
      condicoes.push(
        or(
          ilike(partners.legalName, termo),
          ilike(partners.tradeName, termo),
          // Documento sem pontuacao: quem digita "11.222" nao acha nada se o
          // termo for usado cru. O que se guarda e so digito e letra.
          ilike(partners.document, `%${consulta.q.replace(/[^0-9A-Za-z]/g, "").toUpperCase()}%`),
          // Telefone so por digito, dos dois lados: o cadastro guarda como foi
          // digitado - "(11) 98765-4321" - e o balcao procura "987654321". A
          // partir de quatro digitos: menos que isso acharia meio cadastro.
          ...(digitos.length >= 4
            ? [
                sql`regexp_replace(coalesce(${partners.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${digitos}%`}`,
              ]
            : []),
        )!,
      );
    }
    return and(...condicoes)!;
  }

  /**
   * O mesmo documento nao entra duas vezes NA MESMA empresa.
   *
   * O indice unico do banco tambem garante, e e ele que vale sob concorrencia.
   * Esta conferencia existe para a MENSAGEM: ela sabe o NOME de quem ja tem
   * aquele documento, e o indice nao. O caminho de corrida - duas pessoas
   * cadastrando o mesmo fornecedor ao mesmo tempo - cai no indice e e traduzido
   * por `conflitoDeDocumento`, no fim deste arquivo; sem essa traducao o
   * duplicado chegava como 500.
   */
  private async exigirDocumentoLivre(
    escopo: ScopedDb,
    documento: string | null,
    excetoId: string | null,
  ): Promise<void> {
    if (!documento) return;
    const existentes = await escopo.selectFrom(
      partners,
      and(eq(partners.document, documento), isNull(partners.deletedAt))!,
    );
    const conflito = existentes.find((p) => p.id !== excetoId);
    if (conflito) {
      throw new ConflictException(
        `Já existe um cadastro com este documento nesta empresa: ${conflito.legalName}.`,
      );
    }
  }

  private async gravarFilhos(
    escopo: ScopedDb,
    partnerId: string,
    enderecos: CreatePartnerInput["addresses"] | undefined,
    contatos: CreatePartnerInput["contacts"] | undefined,
    ator: Ator,
  ): Promise<void> {
    for (const endereco of enderecos ?? []) {
      await escopo.insertInto(partnerAddresses, {
        partnerId,
        label: endereco.label ?? null,
        kind: endereco.kind,
        zipCode: endereco.zipCode ?? null,
        street: endereco.street,
        number: endereco.number ?? null,
        complement: endereco.complement ?? null,
        district: endereco.district ?? null,
        city: endereco.city,
        state: endereco.state,
        country: endereco.country,
        isDefault: endereco.isDefault,
        createdBy: ator.userId,
      });
    }
    for (const contato of contatos ?? []) {
      await escopo.insertInto(partnerContacts, {
        partnerId,
        name: contato.name,
        role: contato.role ?? null,
        email: contato.email ?? null,
        phone: contato.phone ?? null,
        notes: contato.notes ?? null,
        createdBy: ator.userId,
      });
    }
  }

  private resumo(linha: LinhaDeParceiro): PartnerSummary {
    return {
      id: linha.id,
      roles: linha.roles,
      personType: linha.personType,
      legalName: linha.legalName,
      tradeName: linha.tradeName,
      document: linha.document,
      email: linha.email,
      phone: linha.phone,
      isActive: linha.isActive,
    };
  }
}

/**
 * A corrida que a consulta previa nao pega.
 *
 * `exigirDocumentoLivre` consulta antes de gravar, e entre a consulta e o
 * `INSERT` cabe outra requisicao com o mesmo documento. Quem garante de verdade
 * e o indice unico do banco - mas a violacao dele chega embrulhada pelo Drizzle
 * e viraria 500, dizendo "erro interno" para o que e um cadastro duplicado.
 * Duas pessoas cadastrando o mesmo fornecedor ao mesmo tempo e o cenario comum
 * numa loja com duas pessoas no balcao.
 */
function conflitoDeDocumento(erro: unknown): never {
  if (violouUnicidade(erro)) {
    throw new ConflictException("Já existe um cadastro com este documento nesta empresa.");
  }
  throw erro;
}

export type { Executor };
