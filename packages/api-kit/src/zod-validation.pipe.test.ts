import { ZodValidationPipe } from "./zod-validation.pipe.js";
import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { z } from "zod";
const schema = z.object({
  sku: z.string().min(1),
  price: z.string().regex(/^\d+(\.\d+)?$/, "deve ser um numero decimal em texto"),
});

describe("ZodValidationPipe", () => {
  it("devolve o valor tipado quando a entrada e valida", () => {
    const pipe = new ZodValidationPipe(schema);
    expect(pipe.transform({ sku: "ABC", price: "10.50" })).toEqual({ sku: "ABC", price: "10.50" });
  });

  it("descarta campo nao declarado, em vez de repassar ao caso de uso", () => {
    const pipe = new ZodValidationPipe(schema);
    const out = pipe.transform({ sku: "ABC", price: "1", isAdmin: true }) as Record<
      string,
      unknown
    >;
    expect(out.isAdmin).toBeUndefined();
  });

  it("nomeia cada campo invalido para a interface poder destaca-lo", () => {
    const pipe = new ZodValidationPipe(schema);
    try {
      pipe.transform({ sku: "", price: "abc" });
      expect.unreachable("deveria ter lancado");
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      const body = (error as BadRequestException).getResponse() as {
        code: string;
        details: { field: string }[];
      };
      expect(body.code).toBe("VALIDATION_FAILED");
      expect(body.details.map((d) => d.field).sort()).toEqual(["price", "sku"]);
    }
  });
});
