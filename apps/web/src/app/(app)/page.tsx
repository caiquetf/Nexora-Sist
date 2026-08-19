import { exigirSessao } from "../../lib/sessao-servidor";

/**
 * Painel.
 *
 * Placa de "cheguei" por enquanto: os cartoes e graficos dependem de modulo de
 * negocio, que so existe a partir da Fase 5. Montar um painel com numero
 * inventado agora seria pior do que nao ter - dado falso numa tela de ERP mina a
 * confianca em tudo o que estiver ao lado.
 */
export default async function Painel() {
  const sessao = await exigirSessao();

  return (
    <div className="flex flex-col gap-4">
      <h1>Painel</h1>
      <p className="text-text-muted">
        Bem-vindo, <span className="font-medium text-text">{sessao.email}</span>.
      </p>
      <div className="rounded-lg border border-border bg-surface p-4">
        <p className="text-sm text-text-muted">
          Os indicadores aparecem aqui conforme os modulos de negocio forem contratados e ativados.
        </p>
      </div>
    </div>
  );
}
