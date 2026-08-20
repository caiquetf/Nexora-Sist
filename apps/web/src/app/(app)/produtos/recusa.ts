/**
 * Modulo desligado, nao contratado e permissao negada sao conversas diferentes.
 *
 * Uma pede falar com quem administra a instalacao; outra e assunto comercial
 * com o fabricante; a terceira pede falar com quem administra as permissoes da
 * empresa. Mostrar a mesma frase para as tres manda a pessoa procurar quem nao
 * pode ajudar.
 */
export function mensagemDeRecusa(code: string, mensagem: string, oQue: string): string {
  if (code === "MODULE_NOT_ACTIVE") {
    return "O módulo Cadastros não está ativo nesta empresa. Quem administra a instalação pode ligá-lo na tela de Módulos.";
  }
  if (code === "MODULE_NOT_LICENSED") {
    return "O módulo Cadastros não está contratado nesta licença.";
  }
  if (code === "PERMISSION_DENIED") {
    return `Você não tem permissão para ver ${oQue} desta empresa.`;
  }
  return mensagem;
}
