import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService, type AuthTokens, type IssuedSession } from './auth.service';
import type { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { AcceptInvitationDto } from './dto/accept-invitation.dto';
import { readCookie, REFRESH_COOKIE, refreshCookieOptions } from './refresh-cookie';

/**
 * Sessão: o access token vai no corpo (a web guarda no localStorage, vida
 * curta) e o refresh token só no cookie httpOnly `gotardo_refresh`. Refresh e
 * logout leem o cookie; refresh pelo corpo não é mais aceito.
 */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokens> {
    return this.startSession(res, await this.auth.register(dto));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokens> {
    return this.startSession(res, await this.auth.login(dto));
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokens> {
    const session = await this.auth.refresh(readCookie(req.headers.cookie, REFRESH_COOKIE));
    return this.startSession(res, session);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(readCookie(req.headers.cookie, REFRESH_COOKIE));
    res.cookie(REFRESH_COOKIE, '', refreshCookieOptions(this.config, 0));
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('accept-invitation')
  @HttpCode(200)
  async acceptInvitation(
    @Body() dto: AcceptInvitationDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokens> {
    return this.startSession(res, await this.auth.acceptInvitation(dto));
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  /** Grava o refresh token no cookie e devolve só o que vai no corpo. */
  private startSession(res: Response, session: IssuedSession): AuthTokens {
    res.cookie(
      REFRESH_COOKIE,
      session.refreshToken,
      refreshCookieOptions(this.config, session.refreshMaxAgeMs),
    );
    return { accessToken: session.accessToken, expiresIn: session.expiresIn };
  }
}
