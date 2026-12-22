import { Global, Module } from "@nestjs/common";
import {
  CHAVES_DE_LICENCA,
  MODULOS_VENDAVEIS,
  type ModulosVendaveis,
} from "@nexora/module-central";
import { licenseKeyRing } from "../licensing/keys";
import { LICENSE_ENV, type LicenseEnv } from "../licensing/license.tokens";
import { INSTALLED_MODULES } from "../modules/installed";

/**
 * As portas da Central de Licencas.
 *
 * As chaves sao as MESMAS que conferem a licenca do proprio sistema, montadas
 * pela mesma funcao - inclusive a recusa de `LICENSE_PUBLIC_KEYS` em producao.
 * Uma segunda montagem aqui poderia aceitar uma chave que o verificador do
 * cliente recusa, e a Central registraria como entregue uma licenca que nao
 * abre nada.
 */
@Global()
@Module({
  providers: [
    {
      provide: CHAVES_DE_LICENCA,
      inject: [LICENSE_ENV],
      useFactory: (env: LicenseEnv) => licenseKeyRing(env),
    },
    {
      provide: MODULOS_VENDAVEIS,
      // O nucleo nao entra: ele nao e licenciavel, e uma licenca que o listasse
      // nao mudaria nada - so confundiria quem le o plano.
      useValue: INSTALLED_MODULES.filter((m) => m.licensable !== false).map((m) => ({
        id: m.id,
        name: m.name,
      })) satisfies ModulosVendaveis,
    },
  ],
  exports: [CHAVES_DE_LICENCA, MODULOS_VENDAVEIS],
})
export class PontesDaCentralModule {}
