"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Aviso, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, comChave, type EstadoDeFormulario } from "../../../lib/formulario";
import { ROTULO_DE_ICMS, ROTULO_DE_PESSOA, type Endereco, type ParceiroDetalhe } from "./tipos";

/**
 * Ficha do parceiro.
 *
 * O formulario inteiro em UMA tela, e nao em passos: quem cadastra um cliente
 * costuma ter a ficha inteira na mao - ou o cliente na frente - e um assistente
 * de tres etapas transforma um preenchimento de trinta segundos em tres
 * navegacoes. Endereco e contato entram junto, porque cadastrar o cliente e
 * depois procurar onde cadastrar o endereco dele e o caminho por onde o
 * endereco simplesmente nao e cadastrado.
 */
export function FormularioDeParceiro({
  parceiro,
  acao,
}: {
  readonly parceiro?: ParceiroDetalhe;
  readonly acao: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);
  const edicao = parceiro !== undefined;

  const [tipoDePessoa, definirTipo] = useState(parceiro?.personType ?? "company");
  // Cada linha carrega uma chave propria, em vez de ser identificada pelo
  // indice: os campos sao NAO controlados - o valor mora no DOM -, e com
  // `key={indice}` remover a linha do meio faz o React reaproveitar o no da
  // seguinte. O que a pessoa digitou fica deslocado uma posicao, e como o
  // servico substitui a lista inteira, o endereco apagado nao e o que ela
  // removeu. Ver lib/formulario.ts.
  const [enderecos, definirEnderecos] = useState<readonly LinhaDeEndereco[]>(() =>
    parceiro?.addresses.length
      ? parceiro.addresses.map((e) => comChave(e))
      : [comChave(vazioEndereco())],
  );
  const [contatos, definirContatos] = useState<readonly LinhaDeContato[]>(() =>
    parceiro?.contacts.length
      ? parceiro.contacts.map((c) => comChave(c))
      : [comChave({ name: "" })],
  );
  // O padrao tambem passa a ser guardado pela chave, e nao pelo indice: com o
  // indice, remover o primeiro endereco movia a marca de "padrao" para o
  // endereco de baixo sem ninguem ter tocado nela - e a nota sairia para o
  // lugar errado.
  const [padrao, definirPadrao] = useState(
    () => enderecos.find((e) => e.isDefault)?.chave ?? enderecos[0]?.chave ?? "",
  );

  function removerEndereco(chave: string): void {
    const restantes = enderecos.filter((e) => e.chave !== chave);
    definirEnderecos(restantes);
    // Remover o endereco padrao nao pode deixar o cadastro sem nenhum: sem
    // radio marcado, o formulario voltaria sem padrao nenhum.
    if (padrao === chave) definirPadrao(restantes[0]?.chave ?? "");
  }

  const estrangeiro = tipoDePessoa === "foreign";
  const fisica = tipoDePessoa === "individual";

  return (
    <form action={enviar} className="flex flex-col gap-6">
      <Aviso estado={estado} />
      {edicao ? <input type="hidden" name="partnerId" value={parceiro.id} /> : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Identificação</h2>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">O que este cadastro é *</legend>
          {/* Caixas, e nao um seletor de um valor so: a mesma empresa e cliente
              e fornecedor com frequencia, e obrigar a escolher um dos dois faria
              o operador cadastra-la duas vezes. */}
          <div className="flex flex-wrap gap-4">
            {(["customer", "supplier"] as const).map((papel) => (
              <label key={papel} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="roles"
                  value={papel}
                  defaultChecked={parceiro?.roles.includes(papel) ?? papel === "customer"}
                  className="size-4 rounded-sm border border-border-control accent-primary"
                />
                {papel === "customer" ? "Cliente" : "Fornecedor"}
              </label>
            ))}
          </div>
          {estado.campos?.roles ? (
            <p className="text-sm text-danger">{estado.campos.roles}</p>
          ) : null}
        </fieldset>

        <Field label="Tipo de pessoa" required error={estado.campos?.personType}>
          {(controle) => (
            <select
              {...controle}
              name="personType"
              value={tipoDePessoa}
              onChange={(e) => definirTipo(e.target.value)}
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            >
              {Object.entries(ROTULO_DE_PESSOA).map(([valor, rotulo]) => (
                <option key={valor} value={valor}>
                  {rotulo}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field
          label={fisica ? "Nome completo" : "Razão social"}
          name="legalName"
          required
          defaultValue={parceiro?.legalName ?? ""}
          error={estado.campos?.legalName}
        />

        <Field
          label={fisica ? "Como é chamado" : "Nome fantasia"}
          name="tradeName"
          defaultValue={parceiro?.tradeName ?? ""}
          hint="É por aqui que o operador procura no dia a dia."
          error={estado.campos?.tradeName}
        />

        {/* Estrangeiro nao tem CPF nem CNPJ. Manter o campo obrigaria a inventar
            um numero para conseguir salvar - o que se ve em ERP brasileiro, e o
            que quebra na primeira exportacao. */}
        {estrangeiro ? null : (
          <Field
            label={fisica ? "CPF" : "CNPJ"}
            name="document"
            mono
            defaultValue={parceiro?.document ?? ""}
            hint="Pode digitar com pontuação. O CNPJ novo aceita letras."
            error={estado.campos?.document}
          />
        )}
      </section>

      {estrangeiro ? null : (
        <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">Fiscal</h2>
          {/* Coletado na Fase 5, e nao na 11: descobrir la que o dado nunca foi
              coletado significaria voltar a falar com todos os clientes ja
              cadastrados. */}
          <Field
            label="Contribuinte de ICMS"
            hint="Decide a tributação da nota quando o módulo fiscal entrar."
            error={estado.campos?.icmsTaxpayer}
          >
            {(controle) => (
              <select
                {...controle}
                name="icmsTaxpayer"
                defaultValue={parceiro?.icmsTaxpayer ?? "not_contributor"}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                {Object.entries(ROTULO_DE_ICMS).map(([valor, rotulo]) => (
                  <option key={valor} value={valor}>
                    {rotulo}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Inscrição estadual"
              name="stateRegistration"
              mono
              defaultValue={parceiro?.stateRegistration ?? ""}
              error={estado.campos?.stateRegistration}
            />
            <Field
              label="Inscrição municipal"
              name="municipalRegistration"
              mono
              defaultValue={parceiro?.municipalRegistration ?? ""}
              error={estado.campos?.municipalRegistration}
            />
          </div>
        </section>
      )}

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Contato</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="E-mail"
            name="email"
            type="email"
            defaultValue={parceiro?.email ?? ""}
            error={estado.campos?.email}
          />
          <Field
            label="Telefone"
            name="phone"
            defaultValue={parceiro?.phone ?? ""}
            error={estado.campos?.phone}
          />
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Endereços</h2>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => definirEnderecos([...enderecos, comChave(vazioEndereco())])}
          >
            Adicionar endereço
          </Button>
        </div>

        {enderecos.map((endereco, i) => (
          <fieldset
            key={endereco.chave}
            className="flex flex-col gap-3 rounded-md border border-border p-3"
          >
            <legend className="px-1 text-sm text-text-muted">Endereço {i + 1}</legend>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field
                label="CEP"
                name="addresses.zipCode"
                mono
                defaultValue={endereco.zipCode ?? ""}
                className="sm:col-span-1"
              />
              <Field
                label="Logradouro"
                name="addresses.street"
                defaultValue={endereco.street}
                error={estado.campos?.[`addresses.${i}.street`]}
                className="sm:col-span-3"
              />
              <Field label="Número" name="addresses.number" defaultValue={endereco.number ?? ""} />
              <Field
                label="Complemento"
                name="addresses.complement"
                defaultValue={endereco.complement ?? ""}
              />
              <Field
                label="Bairro"
                name="addresses.district"
                defaultValue={endereco.district ?? ""}
              />
              <Field
                label="Cidade"
                name="addresses.city"
                defaultValue={endereco.city}
                error={estado.campos?.[`addresses.${i}.city`]}
              />
              <Field
                label="UF"
                name="addresses.state"
                mono
                maxLength={2}
                defaultValue={endereco.state}
                error={estado.campos?.[`addresses.${i}.state`]}
              />
              <Field label="Tipo">
                {(controle) => (
                  <select
                    {...controle}
                    name="addresses.kind"
                    defaultValue={endereco.kind}
                    className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                  >
                    <option value="main">Principal</option>
                    <option value="billing">Cobrança</option>
                    <option value="shipping">Entrega</option>
                  </select>
                )}
              </Field>
              <label className="flex min-h-11 items-center gap-2 self-end text-sm">
                {/* Um RADIO, e nao caixa: dois enderecos padrao seriam recusados
                    pelo banco, e a recusa chegaria depois de preencher tudo. */}
                <input
                  type="radio"
                  name="addresses.default"
                  value={String(i)}
                  checked={padrao === endereco.chave}
                  onChange={() => definirPadrao(endereco.chave)}
                  className="size-4 accent-primary"
                />
                Padrão
              </label>
            </div>
            {enderecos.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removerEndereco(endereco.chave)}
              >
                Remover este endereço
              </Button>
            ) : null}
          </fieldset>
        ))}
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Pessoas de contato</h2>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => definirContatos([...contatos, comChave({ name: "" })])}
          >
            Adicionar contato
          </Button>
        </div>

        {contatos.map((contato, i) => (
          <fieldset
            key={contato.chave}
            className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-4"
          >
            <legend className="px-1 text-sm text-text-muted">Contato {i + 1}</legend>
            <Field label="Nome" name="contacts.name" defaultValue={contato.name} />
            <Field label="Cargo" name="contacts.role" defaultValue={contato.role ?? ""} />
            <Field
              label="E-mail"
              name="contacts.email"
              type="email"
              defaultValue={contato.email ?? ""}
            />
            <Field label="Telefone" name="contacts.phone" defaultValue={contato.phone ?? ""} />
          </fieldset>
        ))}
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <Field label="Observações" error={estado.campos?.notes}>
          {(controle) => (
            <textarea
              {...controle}
              name="notes"
              rows={3}
              defaultValue={parceiro?.notes ?? ""}
              className="w-full rounded-md border border-border-control bg-surface p-3"
            />
          )}
        </Field>

        {edicao ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="isActive"
              defaultChecked={parceiro.isActive}
              className="size-4 rounded-sm border border-border-control accent-primary"
            />
            Ativo
          </label>
        ) : null}
      </section>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" busy={enviando}>
          {edicao ? "Salvar" : "Cadastrar"}
        </Button>
        <Link
          href="/parceiros"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 hover:bg-background"
        >
          Cancelar
        </Link>
      </div>
    </form>
  );
}

type LinhaDeEndereco = Endereco & { readonly chave: string };
type LinhaDeContato = ParceiroDetalhe["contacts"][number] & { readonly chave: string };

function vazioEndereco(): Endereco {
  return {
    kind: "main",
    street: "",
    city: "",
    state: "",
    country: "BR",
    isDefault: false,
  };
}
