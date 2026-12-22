# @nexora/module-central

Central de Licenças: clientes, planos, computadores, licenças emitidas e
cobranças de quem **vende** o NEXORA.

O módulo é licenciado só para o fabricante. Uma loja comum nunca o vê no menu,
e mesmo ligado ele não emite nada sem a chave privada — que nunca chega ao
servidor (ver `LICENSING.md` §8.1).

## Fluxo

1. **Planos** — o que se vende: módulos, limites, prazo, preço.
2. **Clientes** → **Cadastrar computador** com o código da tela Licença do
   cliente (`NXR-XXXX-XXXX-XXXX`).
3. **Emitir licença** — o servidor monta, a tela mostra, o navegador assina com
   o `.pem` escolhido no disco, o servidor confere e grava.
4. **Copiar mensagem para o WhatsApp** — o cliente cola na tela Licença dele.
5. **Cobranças** — lançar, dar baixa, desfazer, cancelar com motivo.

## Invariantes (testadas, inclusive por SQL cru)

- `central_licenses` é append-only; as colunas derivadas saem do gatilho, do
  próprio payload, e o gatilho recusa payload de outra instalação.
- Cobrança paga não se cancela; cobrança cancelada exige motivo.
- Cobrança de um computador precisa ser do mesmo cliente: a FK carrega
  `(company_id, installation_id, client_id)`.
- Perpétua só em Business ou Enterprise, no banco e na API.
