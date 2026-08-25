import { redirect } from "next/navigation";

/** A raiz do Financeiro leva ao que se usa todo dia. */
export default function FinanceiroPage() {
  redirect("/financeiro/titulos");
}
