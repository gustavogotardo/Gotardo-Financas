import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { FamilyRole } from '@gotardo/db';
import { TransactionsService, type TransactionRecord } from './transactions.service';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { ListTransactionsQueryDto } from './dto/list-transactions-query.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';

export const NEXT_CURSOR_HEADER = 'X-Next-Cursor';

@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  /**
   * O corpo continua sendo a lista (uma página). Quando há mais linhas, o
   * cabeçalho X-Next-Cursor traz o `cursor` da próxima página.
   */
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListTransactionsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TransactionRecord[]> {
    const { items, nextCursor } = await this.transactions.list(user, query);
    if (nextCursor) {
      res.setHeader(NEXT_CURSOR_HEADER, nextCursor);
    }
    return items;
  }

  @Roles(FamilyRole.OWNER, FamilyRole.ADMIN)
  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateTransactionDto,
  ): Promise<TransactionRecord> {
    return this.transactions.create(user, dto);
  }

  @Get(':id')
  getById(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<TransactionRecord> {
    return this.transactions.getById(user, id);
  }

  @Roles(FamilyRole.OWNER, FamilyRole.ADMIN)
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTransactionDto,
  ): Promise<TransactionRecord> {
    return this.transactions.update(user, id, dto);
  }

  @Roles(FamilyRole.OWNER, FamilyRole.ADMIN)
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    await this.transactions.remove(user, id);
  }
}
