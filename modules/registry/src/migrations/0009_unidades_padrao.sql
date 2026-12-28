-- Unidades de medida padrao.
--
-- Cadastrar o primeiro produto exigia cadastrar antes uma unidade - e a loja
-- nao sabe que precisa, nem por que "UN" nao vem pronta. A lista continua sendo
-- da EMPRESA (0002 explica por que nao e global): estas sao so o ponto de
-- partida, e a loja desativa, renomeia ou acrescenta o que quiser.
--
-- Duas pontas, porque sao dois momentos:
-- 1. Empresas que ja existem recebem as que faltam, aqui.
-- 2. Empresa criada depois recebe pelo gatilho em "companies" - venha da
--    instalacao, da tela de empresas ou de onde vier. Depender de cada caminho
--    de criacao lembrar de semear e depender de ninguem esquecer.
--
-- "Que faltam" compara pelo codigo sem caixa, a mesma regra do indice unico
-- (uq_registry_unit_code): a loja que ja tem "un" nao ganha um "UN" repetido.
CREATE FUNCTION registry_semear_unidades(empresa uuid) RETURNS void AS $$
BEGIN
  INSERT INTO registry_units (id, company_id, code, name, decimals)
  SELECT gen_random_uuid(), empresa, p.code, p.name, p.decimals
    FROM (VALUES
      ('UN',   'Unidade',     0),
      ('PC',   'Peça',        0),
      ('PAR',  'Par',         0),
      ('JG',   'Jogo',        0),
      ('KIT',  'Kit',         0),
      ('CX',   'Caixa',       0),
      ('PCT',  'Pacote',      0),
      ('DZ',   'Dúzia',       0),
      ('MC',   'Maço',        0),
      ('ROLO', 'Rolo',        0),
      ('CM',   'Centímetro',  1),
      ('M',    'Metro',       2),
      ('ML',   'Mililitro',   0),
      ('L',    'Litro',       3),
      ('G',    'Grama',       0),
      ('KG',   'Quilograma',  3)
    ) AS p(code, name, decimals)
   WHERE NOT EXISTS (
     SELECT 1 FROM registry_units u
      WHERE u.company_id = empresa AND upper(u.code) = upper(p.code)
   );
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

-- O gatilho publica o escopo da empresa nova so durante a semeadura e devolve
-- o que havia antes: a tabela tem RLS forcada, e sem `app.company_id` a
-- insercao seria negada pela propria protecao. Devolver importa porque quem
-- criou a empresa pode estar no escopo de OUTRA (a tela de empresas roda
-- dentro da sessao de quem a usa) e seguiria trabalhando nele.
CREATE FUNCTION registry_unidades_da_empresa_nova() RETURNS trigger AS $$
DECLARE
  anterior text := current_setting('app.company_id', true);
BEGIN
  PERFORM set_config('app.company_id', NEW.id::text, true);
  PERFORM registry_semear_unidades(NEW.id);
  PERFORM set_config('app.company_id', coalesce(anterior, ''), true);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER registry_unidades_padrao AFTER INSERT ON "companies"
  FOR EACH ROW EXECUTE FUNCTION registry_unidades_da_empresa_nova();
--> statement-breakpoint

-- As empresas que ja existem, uma a uma no proprio escopo: com RLS forcada,
-- nem o dono da tabela insere sem ele.
DO $$
DECLARE
  empresa uuid;
  anterior text := current_setting('app.company_id', true);
BEGIN
  FOR empresa IN SELECT id FROM companies LOOP
    PERFORM set_config('app.company_id', empresa::text, true);
    PERFORM registry_semear_unidades(empresa);
  END LOOP;
  PERFORM set_config('app.company_id', coalesce(anterior, ''), true);
END;
$$;
