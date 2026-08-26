-- O gatilho precisa BLOQUEAR contra o fechamento, e nao so ler o status.
--
-- A versao da 0001 lia `pos_sessions.status` com `SELECT` simples. `SELECT`
-- simples nao espera pelo `FOR UPDATE` de quem esta fechando o caixa, e a
-- janela entre as duas coisas e real:
--
--   1. o fechamento trava a sessao com `FOR UPDATE`, soma os pagamentos e
--      calcula o esperado;
--   2. um pagamento em dinheiro chega nesse intervalo, le `status = 'open'` -
--      porque o fechamento ainda nao commitou - e entra;
--   3. o fechamento grava o `expected_amount` que apurou ANTES desse
--      pagamento, e fecha.
--
-- O dinheiro esta na gaveta e fora da conta. A diferenca que o operador assina
-- acusa uma sobra que ninguem explica, e o pagamento que a causou esta
-- registrado na sessao, visivel, contradizendo o proprio fechamento.
--
-- `FOR SHARE` resolve na raiz: o pagamento espera o fechamento commitar e ai le
-- `closed`, sendo recusado. Fechamento e pagamento passam a ser serializados
-- pelo banco, que e o unico lugar onde isso pode ser garantido.
--
-- Nao ha deadlock: quem paga trava a linha da sessao e a propria linha nova;
-- quem fecha trava a sessao e escreve nela. Ninguem espera pelo outro em ordem
-- invertida.
CREATE OR REPLACE FUNCTION nexora_pos_exigir_sessao_aberta() RETURNS trigger AS $$
DECLARE
  situacao text;
BEGIN
  SELECT s.status INTO situacao
    FROM pos_sessions s
   WHERE s.company_id = NEW.company_id AND s.id = NEW.session_id
     FOR SHARE;

  IF situacao IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION
      'a sessao de caixa % nao esta aberta: nao recebe movimento nem pagamento.',
      NEW.session_id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
