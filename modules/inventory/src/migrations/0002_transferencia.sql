-- Transferencia entre depositos, e a politica de saldo negativo.

-- As duas pernas de UMA transferencia.
--
-- Transferir e tirar de um deposito e por no outro: duas linhas no livro, e nao
-- uma. Uma linha so - "mudou de deposito" - deixaria o historico de cada
-- deposito incompleto, e o saldo de cada um deixaria de ser a soma dos
-- movimentos DELE, que e a garantia que este modulo inteiro sustenta.
--
-- O que amarra as duas e este identificador. Sem ele, a saida e a entrada
-- ficariam soltas: a pergunta "de onde veio esta mercadoria" teria como
-- resposta apenas "entrou", e quem confere a divergencia perderia o outro lado.
ALTER TABLE "inventory_moves" ADD COLUMN "transfer_id" uuid;
--> statement-breakpoint

CREATE INDEX "ix_inventory_moves_transferencia"
  ON "inventory_moves" ("company_id", "transfer_id")
  WHERE "transfer_id" IS NOT NULL;
--> statement-breakpoint

-- Saldo negativo: POLITICA, e por deposito.
--
-- As duas escolhas sao legitimas e o produto nao pode decidir pelo cliente:
--
--   Bloquear (padrao) e o que mantem o estoque confiavel. Saldo negativo e
--   quase sempre lancamento faltando - a compra que ninguem deu entrada -, e
--   deixar passar transforma o numero da tela em palpite.
--
--   Permitir e o que mantem o balcao andando. Numa loja movimentada a nota de
--   entrada chega depois da venda, e recusar a saida faria a fila parar por um
--   problema administrativo que nao e do cliente que esta na frente.
--
-- O padrao e bloquear, porque o custo de descobrir tarde e maior: um estoque
-- que aceita ficar negativo em silencio so revela o problema no inventario, e
-- ai ja sao meses de movimento para reconstituir.
ALTER TABLE "inventory_warehouses"
  ADD COLUMN "allow_negative" boolean NOT NULL DEFAULT false;
--> statement-breakpoint

-- A politica e feita valer no GATILHO, junto com a soma - e nao na aplicacao.
--
-- Na aplicacao seria uma conferencia ANTES do lancamento, e entre a conferencia
-- e a gravacao cabe outro lancamento: dois pedidos simultaneos de 6 unidades
-- sobre um saldo de 10 passariam os dois, e o estoque terminaria em -2 com a
-- regra "ligada". Aqui a decisao acontece dentro da mesma instrucao que soma,
-- ja com a linha bloqueada, e nao ha janela.
CREATE OR REPLACE FUNCTION nexora_inventory_aplicar_movimento() RETURNS trigger AS $$
DECLARE
  delta      numeric(18,6);
  resultante numeric(18,6);
  permite    boolean;
BEGIN
  -- O sinal vem do TIPO, sempre, e a quantidade e sempre positiva.
  delta := CASE NEW.kind
             WHEN 'in'          THEN NEW.quantity
             WHEN 'adjust_in'   THEN NEW.quantity
             WHEN 'transfer_in' THEN NEW.quantity
             ELSE -NEW.quantity
           END;

  INSERT INTO inventory_balances AS b
    (company_id, warehouse_id, product_id, quantity, average_cost, updated_at)
  VALUES
    (NEW.company_id, NEW.warehouse_id, NEW.product_id, delta,
     COALESCE(NEW.unit_cost, 0), now())
  ON CONFLICT (company_id, warehouse_id, product_id) DO UPDATE
  SET quantity = b.quantity + delta,
      -- Media ponderada, e so na ENTRADA com custo informado. Saida nao mexe na
      -- media: o que sai vale o que a media ja dizia. Entrada sem custo tambem
      -- nao mexe - um custo em branco nao pode puxar a media para zero, que e
      -- como o custo do estoque inteiro se perde de uma vez.
      average_cost = CASE
        WHEN delta > 0 AND NEW.unit_cost IS NOT NULL AND b.quantity + delta > 0
          THEN (GREATEST(b.quantity, 0) * b.average_cost + delta * NEW.unit_cost)
               / (GREATEST(b.quantity, 0) + delta)
        ELSE b.average_cost
      END,
      updated_at = now()
  RETURNING b.quantity INTO resultante;

  IF resultante < 0 THEN
    SELECT allow_negative INTO permite
    FROM inventory_warehouses
    WHERE id = NEW.warehouse_id;

    IF NOT COALESCE(permite, false) THEN
      RAISE EXCEPTION
        'saldo insuficiente: o movimento deixaria % unidade(s) neste deposito',
        resultante
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
