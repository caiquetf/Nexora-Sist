/**
 * A mensagem de recusa, em portugues do usuario.
 *
 * A API responde com codigo e mensagem tecnica; quem le a tela precisa saber o
 * que fazer. Copiada do padrao das outras telas de modulo.
 */
export function mensagemDeRecusa(codigo: string, mensagem: string, oQue: string): string {
  if (codigo === "MODULE_INACTIVE") {
    return `O módulo Financeiro não está ativo nesta empresa. Ative-o em Módulos para ver ${oQue}.`;
  }
  if (codigo === "PERMISSION_DENIED") {
    return `Seu perfil não tem permissão para ver ${oQue}. Peça a quem administra a empresa.`;
  }
  return mensagem || `Não foi possível carregar ${oQue}.`;
}
