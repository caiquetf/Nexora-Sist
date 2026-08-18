import { BadRequestException, Injectable, type PipeTransform } from "@nestjs/common";
import { ApiErrorCode } from "@nexora/contracts";
import type { ZodType } from "zod";

/**
 * Validacao de entrada por schema Zod.
 *
 * O NEXORA valida com Zod, e nao com class-validator, porque o mesmo schema e
 * consumido pela interface web a partir de `@nexora/contracts`
 * (ARCHITECTURE.md 2.2). Um schema, uma verdade: o formato aceito pela API e
 * literalmente o mesmo que o frontend usa para montar e conferir o payload.
 *
 * Uso:
 *   @Post()
 *   create(@Body(new ZodValidationPipe(createProductSchema)) dto: CreateProduct) {}
 */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;

    // Cada campo invalido vira uma entrada em `details`, para que a interface
    // consiga destacar o campo errado em vez de exibir um erro solto no topo
    // do formulario (briefing 55: mensagens de erro compreensiveis).
    throw new BadRequestException({
      code: ApiErrorCode.VALIDATION_FAILED,
      message: "Dados invalidos.",
      details: result.error.issues.map((issue) => ({
        field: issue.path.join(".") || "(raiz)",
        message: issue.message,
      })),
    });
  }
}
