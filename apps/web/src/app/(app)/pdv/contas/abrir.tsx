"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "../../../../ui";
import type { BuscarClientes } from "../cliente";

/**
 * Achar um cliente que ainda nao tem conta, para liberar o crediario dele. A
 * busca e a mesma do caixa; quando nao acha, diz para refinar - e nao que o
 * cliente nao existe (CLAUDE.md, defeito 3).
 */
export function AbrirConta({ buscarClientes }: { readonly buscarClientes: BuscarClientes }) {
  const [termo, setTermo] = useState("");
  const [achados, setAchados] = useState<readonly { id: string; nome: string }[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg">Abrir a conta de um cliente</h2>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (termo.trim().length < 2) return;
          void buscarClientes(termo.trim()).then((r) => {
            if (r.ok) {
              setErro(null);
              setAchados(r.clientes);
            } else {
              setErro(r.mensagem);
            }
          });
        }}
      >
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
          <span>Nome, CPF ou telefone</span>
          <input
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
            autoComplete="off"
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          />
        </label>
        <Button type="submit" variant="secondary">
          Buscar
        </Button>
      </form>
      {erro ? (
        <p role="alert" className="text-sm text-danger">
          {erro}
        </p>
      ) : null}
      {achados ? (
        achados.length === 0 ? (
          <p className="text-sm text-text-muted">
            Nada com esse termo. Tente parte do nome ou o CPF completo.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {achados.map((c) => (
              <li key={c.id}>
                <Link href={`/pdv/contas/${c.id}`} className="underline">
                  {c.nome}
                </Link>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}
