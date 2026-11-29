import { Controller, Get, Param, Post } from '@nestjs/common';
import type { SuggestionDto } from '@jarvis/shared';
import { Auth, type AuthCtx } from '../auth/auth.types';
import { uuid } from '../common/http';
import { SuggestionsService } from './suggestions.service';

/** 오늘의 제안함(2026-11-29) */
@Controller('suggestions')
export class SuggestionsController {
  constructor(private readonly suggestions: SuggestionsService) {}

  @Get()
  list(@Auth() ctx: AuthCtx): Promise<SuggestionDto[]> {
    return this.suggestions.list(ctx.user.id);
  }

  @Post(':id/accept')
  accept(@Auth() ctx: AuthCtx, @Param('id') id: string) {
    return this.suggestions.accept(ctx.user, uuid(id));
  }

  @Post(':id/dismiss')
  async dismiss(@Auth() ctx: AuthCtx, @Param('id') id: string): Promise<{ ok: true }> {
    await this.suggestions.dismiss(ctx.user.id, uuid(id));
    return { ok: true };
  }
}
