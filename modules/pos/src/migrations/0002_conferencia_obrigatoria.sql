-- A conferencia do fechamento e OBRIGATORIA na sessao fechada.
--
-- A migration 0001 exigia `counted_amount` - o que o operador contou -, e nao
-- o `expected_amount` nem a `difference_amount`. Faltava metade: a leitura da
-- sessao fechada devolve o esperado e a diferenca GRAVADOS, porque eles sao o
-- fato daquele fechamento e nao se recalculam. Com a coluna podendo ser nula, o
-- unico desfecho possivel era a tela mostrar zero para um turno cuja
-- conferencia nao existe - e zero, aqui, significa "bateu".
--
-- "Nao ha o que mostrar" e "bateu" sao coisas diferentes, e a diferenca e
-- exatamente a que este modulo existe para apurar. O banco passa a garanti-la.
--
-- A constraint antiga e substituida, e nao acrescentada ao lado: duas
-- constraints sobre o mesmo estado divergem na primeira que alguem alterar.
ALTER TABLE "pos_sessions"
  DROP CONSTRAINT "pos_sessions_fechamento_check";

ALTER TABLE "pos_sessions"
  ADD CONSTRAINT "pos_sessions_fechamento_check" CHECK (
    ("status" = 'open'
      AND "closed_at" IS NULL
      AND "counted_amount" IS NULL
      AND "expected_amount" IS NULL
      AND "difference_amount" IS NULL)
    OR
    ("status" = 'closed'
      AND "closed_at" IS NOT NULL
      AND "counted_amount" IS NOT NULL
      AND "expected_amount" IS NOT NULL
      AND "difference_amount" IS NOT NULL)
  );
