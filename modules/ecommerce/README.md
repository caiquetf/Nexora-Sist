# @nexora/module-ecommerce

Loja.

Gerado por `pnpm nexora:module:new ecommerce`. Ver `docs/HOW_TO_CREATE_MODULE.md`.

## Estrutura

    src/module.manifest.ts   identidade, dependencias, permissoes, slots
    src/domain/              regra de negocio pura, sem framework
    src/migrations/          tabelas deste modulo
    src/index.ts             o que o modulo exporta

## Regras que valem aqui

- Este modulo **nunca** importa outro modulo. Use evento de dominio ou porta
  declarada por quem consome.
- Toda tabela nasce com `company_id` e RLS.
- Dinheiro em `NUMERIC`, nunca `float`. Use os helpers de `@nexora/core`.
