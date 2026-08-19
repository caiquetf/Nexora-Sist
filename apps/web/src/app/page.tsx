import { Badge, Button, Field } from "../ui";

/**
 * Pagina provisoria.
 *
 * Existe para provar que a cadeia inteira funciona - token, tema, componente,
 * build - enquanto as telas de verdade nao chegam. Sai na peca do shell.
 */
export default function Home() {
  return (
    <main className="mx-auto flex max-w-md flex-col gap-6 p-6">
      <h1 className="text-text">NEXORA</h1>
      <p className="text-text-muted">Plataforma ERP modular.</p>
      <Field label="E-mail" type="email" hint="usuario@empresa.com.br" required />
      <div className="flex flex-wrap gap-2">
        <Button>Entrar</Button>
        <Button variant="secondary">Cancelar</Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Badge tone="success">Ativo</Badge>
        <Badge tone="warning">Vence em 7 dias</Badge>
        <Badge tone="danger">Vencido</Badge>
      </div>
    </main>
  );
}
