-- A chave por empresa que faltou no PARCEIRO.
--
-- A migration 0004 publicou `(company_id, id)` em produto, unidade e categoria,
-- e esqueceu o parceiro - que e justamente o que o primeiro modulo dependente a
-- referenciar precisava: uma venda aponta para o cliente.
--
-- O efeito de faltar nao e sutil: o banco recusa a chave estrangeira composta
-- com "no unique constraint matching given keys", e o modulo que depende nem
-- sobe. Melhor assim do que a alternativa - aceitar a chave simples e deixar
-- uma venda da Acme apontar para o cliente da Globex.
ALTER TABLE "registry_partners"
  ADD CONSTRAINT "uq_registry_partner_por_empresa" UNIQUE ("company_id", "id");
