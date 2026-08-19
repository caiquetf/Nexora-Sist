import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import {
  createUserSchema,
  listUsersQuerySchema,
  updateUserSchema,
  type CreateUserInput,
  type ListUsersQuery,
  type UpdateUserInput,
} from "@nexora/contracts";
import { RequiresPermission } from "../auth/permissions.decorator";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { Ctx, type RequestContext } from "../context/request-context";
import { UsersService } from "./users.service";

@Controller("users")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequiresPermission("core.user.view")
  list(
    @Query(new ZodValidationPipe(listUsersQuerySchema)) query: ListUsersQuery,
    @Ctx() ctx: RequestContext,
  ) {
    return this.users.list(ctx.companyId, query);
  }

  /**
   * Assentos ocupados e o teto da licenca.
   *
   * Rota propria para que a tela mostre o limite ANTES de o administrador
   * preencher um cadastro inteiro e receber a recusa no fim.
   */
  @Get("seats")
  @RequiresPermission("core.user.view")
  seats() {
    return this.users.seats();
  }

  /**
   * Declarada DEPOIS de `seats`: o Nest casa rotas na ordem de declaracao, e
   * `:userId` acima capturaria `/users/seats` como um identificador.
   */
  @Get(":userId")
  @RequiresPermission("core.user.view")
  get(@Param("userId", ParseUUIDPipe) userId: string, @Ctx() ctx: RequestContext) {
    return this.users.get(ctx.companyId, userId);
  }

  @Post()
  @RequiresPermission("core.user.manage")
  create(
    @Body(new ZodValidationPipe(createUserSchema)) body: CreateUserInput,
    @Ctx() ctx: RequestContext,
    @Req() request: Request,
  ) {
    return this.users.create(ctx.companyId, ctx.userId, body, { ipAddress: request.ip });
  }

  @Patch(":userId")
  @RequiresPermission("core.user.manage")
  update(
    @Param("userId", ParseUUIDPipe) userId: string,
    @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserInput,
    @Ctx() ctx: RequestContext,
    @Req() request: Request,
  ) {
    return this.users.update(ctx.companyId, ctx.userId, userId, body, {
      ipAddress: request.ip,
    });
  }
}
