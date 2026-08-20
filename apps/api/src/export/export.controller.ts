import { Controller, Get, Header, Res } from "@nestjs/common";
import type { Response } from "express";
import { RequiresPermission } from "../auth/permissions.decorator";
import { Ctx, type RequestContext } from "../context/request-context";
import { LicenseExempt } from "../licensing/license.decorators";
import { ExportService } from "./export.service";

@Controller("export")
export class ExportController {
  constructor(private readonly exportacao: ExportService) {}

  /**
   * Todos os dados desta empresa, em NDJSON.
   *
   * `@LicenseExempt` e o ponto da rota, e nao um detalhe: os dados sao do
   * cliente, e nenhum estado de licenca pode impedi-lo de leva-los embora
   * (LICENSING.md 2). Como e um GET, o gate de escrita nem chegaria a barrar -
   * a isencao esta aqui para que continue assim mesmo que alguem transforme
   * esta rota num POST amanha.
   *
   * Escreve em FLUXO. Uma instalacao com anos de movimento nao cabe na memoria
   * do servidor, e montar a resposta inteira antes de enviar derrubaria o
   * processo justamente na base maior - a que mais depende disto funcionar.
   */
  @Get()
  @RequiresPermission("core.data.export")
  @LicenseExempt("exportar os proprios dados funciona em qualquer estado de licenca")
  @Header("content-type", "application/x-ndjson; charset=utf-8")
  @Header("cache-control", "no-store")
  async exportar(@Ctx() ctx: RequestContext, @Res() res: Response): Promise<void> {
    const nome = `nexora-dados-${new Date().toISOString().slice(0, 10)}.ndjson`;
    res.setHeader("content-disposition", `attachment; filename="${nome}"`);

    res.write(`${JSON.stringify(await this.exportacao.manifesto(ctx.companyId))}\n`);

    for await (const registro of this.exportacao.exportar(ctx.companyId)) {
      // Respeita a contrapressao: sem esperar o `drain`, uma base grande enche
      // o buffer de escrita do socket e o processo cresce ate morrer - com a
      // exportacao pela metade.
      if (!res.write(`${JSON.stringify(registro)}\n`)) {
        // `drain` NUNCA chega se quem baixa desistir no meio - e o download de
        // uma base grande e exatamente onde alguem desiste. Sem `close` e
        // `error`, a promessa nunca resolveria e este handler ficaria pendurado
        // para sempre, segurando conexao do pool a cada tentativa abandonada.
        await new Promise<void>((pronto) => {
          const seguir = (): void => {
            res.off("drain", seguir);
            res.off("close", seguir);
            res.off("error", seguir);
            pronto();
          };
          res.once("drain", seguir);
          res.once("close", seguir);
          res.once("error", seguir);
        });
      }
      if (res.writableEnded || res.destroyed) return;
    }

    res.end();
  }
}
