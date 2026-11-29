import {
  ConflictException,
  Injectable,
  Logger,
  type OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { INSECURE_COOKIE_WARNING, isInsecureCookie } from './refresh-cookie';
import * as argon2 from 'argon2';
import { Prisma, type User } from '@gotardo/db';
import { PrismaService } from '../prisma/prisma.module';
import type { JwtPayload } from '../common/auth-user';
import { parseDuration, randomToken, sha256 } from '../common/tokens';
import type { RegisterDto } from './dto/register.dto';
import type { LoginDto } from './dto/login.dto';
import type { AcceptInvitationDto } from './dto/accept-invitation.dto';

/** Corpo das respostas de sessão: o refresh token vai só no cookie. */
export type AuthTokens = {
  accessToken: string;
  expiresIn: number;
};

/** Sessão emitida: o controller grava `refreshToken` no cookie e devolve o resto. */
export type IssuedSession = AuthTokens & {
  refreshToken: string;
  refreshTokenId: string;
  refreshMaxAgeMs: number;
};

/**
 * Um token já trocado reapresentado até 10 s depois da troca é tratado como
 * corrida (duas abas renovando com o mesmo cookie): 401 sem revogar nada.
 * Depois disso, é reuso: alguém guardou um token antigo.
 */
export const REUSE_GRACE_MS = 10_000;

type Db = Pick<PrismaService, 'refreshToken'>;

const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  familyId: true,
  createdAt: true,
} as const;

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  /** Avisa na subida quando o cookie de sessão sai sem Secure em produção. */
  onModuleInit(): void {
    if (this.config.get<string>('NODE_ENV') === 'production' && isInsecureCookie(this.config)) {
      this.logger.warn(INSECURE_COOKIE_WARNING);
    }
  }

  async register(dto: RegisterDto): Promise<IssuedSession> {
    const email = dto.email.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('Email já cadastrado');
    }
    const passwordHash = await argon2.hash(dto.password);
    try {
      const user = await this.prisma.user.create({
        data: {
          email,
          name: dto.name,
          passwordHash,
          role: 'OWNER',
          family: { create: { name: dto.familyName } },
        },
      });
      return this.issueTokens(user);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Email já cadastrado');
      }
      throw error;
    }
  }

  async login(dto: LoginDto): Promise<IssuedSession> {
    const email = dto.email.toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !(await argon2.verify(user.passwordHash, dto.password))) {
      throw new UnauthorizedException('Credenciais inválidas');
    }
    return this.issueTokens(user);
  }

  /**
   * Troca o refresh token (rotação). Um token já trocado (`replacedById`) é
   * reuso: revoga todos os refresh tokens ativos do usuário, exceto nos
   * primeiros `REUSE_GRACE_MS` depois da troca (corrida entre abas).
   */
  async refresh(refreshToken: string | undefined): Promise<IssuedSession> {
    if (!refreshToken) {
      throw new UnauthorizedException('Sessão expirada');
    }
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: true },
    });
    if (!stored) {
      throw new UnauthorizedException('Token inválido');
    }
    if (stored.replacedById) {
      const rotatedAt = stored.revokedAt?.getTime() ?? 0;
      if (Date.now() - rotatedAt > REUSE_GRACE_MS) {
        const revoked = await this.prisma.refreshToken.updateMany({
          where: { userId: stored.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        this.logger.warn(
          `Reuso de refresh token já trocado (usuário ${stored.userId}, token ${stored.id}): ` +
            `${revoked.count} sessão(ões) revogada(s)`,
        );
      }
      throw new UnauthorizedException('Token inválido');
    }
    if (stored.revokedAt) {
      throw new UnauthorizedException('Token inválido');
    }
    if (stored.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Token expirado');
    }
    // Emissão e troca na mesma transação: se outro pedido trocou este token
    // antes (count 0), o token novo não fica gravado.
    return this.prisma.$transaction(async (tx) => {
      const session = await this.issueTokens(stored.user, tx);
      const rotated = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null, replacedById: null },
        data: { revokedAt: new Date(), replacedById: session.refreshTokenId },
      });
      if (rotated.count === 0) {
        throw new UnauthorizedException('Token inválido');
      }
      return session;
    });
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        ...PUBLIC_USER_SELECT,
        family: { select: { id: true, name: true, currency: true, createdAt: true } },
      },
    });
    if (!user) {
      throw new UnauthorizedException();
    }
    return user;
  }

  async acceptInvitation(dto: AcceptInvitationDto): Promise<IssuedSession> {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: sha256(dto.token) },
    });
    if (!invitation) {
      throw new UnauthorizedException('Convite inválido');
    }
    if (invitation.acceptedAt) {
      throw new ConflictException('Convite já utilizado');
    }
    if (invitation.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Convite expirado');
    }
    const email = invitation.email.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('Email já cadastrado');
    }
    const passwordHash = await argon2.hash(dto.password);
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email,
            name: dto.name,
            passwordHash,
            role: invitation.role,
            familyId: invitation.familyId,
          },
        });
        await tx.invitation.update({
          where: { id: invitation.id },
          data: { acceptedAt: new Date() },
        });
        return created;
      });
      return this.issueTokens(user);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Email já cadastrado');
      }
      throw error;
    }
  }

  private async issueTokens(user: User, db: Db = this.prisma): Promise<IssuedSession> {
    const accessTtl = this.config.get<string>('JWT_ACCESS_TTL', '15m');
    const refreshTtl = this.config.get<string>('JWT_REFRESH_TTL', '30d');
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      familyId: user.familyId,
      role: user.role,
    };
    const accessTtlMs = parseDuration(accessTtl);
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: accessTtlMs / 1000 });
    const refreshToken = randomToken(48);
    const refreshMaxAgeMs = parseDuration(refreshTtl);
    const refreshTokenId = (
      await db.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256(refreshToken),
          expiresAt: new Date(Date.now() + refreshMaxAgeMs),
        },
      })
    ).id;
    return {
      accessToken,
      expiresIn: accessTtlMs,
      refreshToken,
      refreshTokenId,
      refreshMaxAgeMs,
    };
  }
}
