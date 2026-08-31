/**
 * Modulo desligado, nao contratado e permissao negada sao conversas diferentes.
 *
 * Uma pede falar com quem administra a instalacao; outra e assunto comercial
 * com o fabricante; a terceira pede falar com quem administra as permissoes.
 */
export function mensagemDeRecusa(code: string, mensagem: string, oQue: string): string {
  if (code === "MODULE_NOT_ACTIVE") {
    return "O módulo Fiscal não está ativo nesta empresa. Quem administra a instalação pode ligá-lo na tela de Módulos.";
  }
  if (code === "MODULE_NOT_LICENSED") {
    return "O módulo Fiscal não está contratado nesta licença.";
  }
  if (code === "PERMISSION_DENIED") {
    return `Você não tem permissão para ver ${oQue} desta empresa.`;
  }
  return mensagem;
}
