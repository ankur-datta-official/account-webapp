import {
  ConflictException,
  InternalServerErrorException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';

import { PrismaService } from '../../database/prisma.service';
import { AuthenticatedUser } from './decorators/current-user.decorator';
import { RegisterDto } from './dto/register.dto';

type UserRecord = {
  id: string;
  email: string;
  passwordHash: string;
  firstName: string;
  lastName: string;
  status: string;
};

type MembershipWithAccess = {
  id: string;
  organizationId: string;
  userId: string;
  branchId: string | null;
  roleId: string;
  status: string;
  role: {
    id: string;
    key: string;
    rolePermissions: Array<{
      permission: {
        key: string;
      };
    }>;
  };
};

type TokenPair = {
  accessToken: string;
  refreshToken: string;
};

@Injectable()
export class AuthService {
  private readonly accessTokenTtl: string;
  private readonly refreshTokenTtl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {
    this.accessTokenTtl =
      this.configService.get<string>('JWT_ACCESS_EXPIRES_IN') ?? '15m';
    this.refreshTokenTtl =
      this.configService.get<string>('JWT_REFRESH_EXPIRES_IN') ?? '7d';
  }

  async register(dto: RegisterDto) {
    const existingOrganization = await this.prisma.organization.findUnique({
      where: { slug: dto.organizationSlug },
      select: { id: true },
    });

    if (existingOrganization) {
      throw new ConflictException('Organization slug is already in use');
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
      select: { id: true },
    });

    if (existingUser) {
      throw new ConflictException('User email is already in use');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    const result = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: dto.organizationName,
          slug: dto.organizationSlug,
        },
      });

      const branch = await tx.branch.create({
        data: {
          organizationId: organization.id,
          name: 'Main Branch',
          code: 'MAIN',
        },
      });

      const user = await tx.user.create({
        data: {
          email: dto.email.toLowerCase(),
          firstName: dto.firstName,
          lastName: dto.lastName,
          passwordHash,
          status: 'ACTIVE',
        },
      });

      const role = await tx.role.create({
        data: {
          organizationId: organization.id,
          name: 'Owner',
          key: 'owner',
          isSystem: true,
        },
      });

      const permissions = await Promise.all(
        ['users:read', 'users:invite', 'users:update'].map((key) =>
          tx.permission.create({
            data: {
              organizationId: organization.id,
              key,
              name: key,
            },
          }),
        ),
      );

      await tx.rolePermission.createMany({
        data: permissions.map((permission) => ({
          roleId: role.id,
          permissionId: permission.id,
        })),
      });

      const membership = await tx.membership.create({
        data: {
          organizationId: organization.id,
          userId: user.id,
          branchId: branch.id,
          roleId: role.id,
          status: 'ACTIVE',
        },
        include: this.membershipAccessInclude(),
      });

      const session = await tx.session.create({
        data: {
          organizationId: organization.id,
          userId: user.id,
          branchId: branch.id,
          refreshTokenHash: 'pending',
          status: 'ACTIVE',
          expiresAt: this.refreshExpiryDate(),
        },
      });

      return { organization, branch, user, membership, session };
    });

    const tokens = await this.createTokenPair(result.user, result.membership, {
      sessionId: result.session.id,
    });
    await this.storeRefreshToken(result.session.id, tokens.refreshToken);

    return {
      user: this.sanitizeUser(result.user),
      organization: result.organization,
      branch: result.branch,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async validateUser(email: string, password: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });

    if (!user || user.status === 'SUSPENDED') {
      throw new UnauthorizedException('Invalid credentials');
    }

    const passwordMatches = await bcrypt.compare(password, user.passwordHash);

    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid credentials');
    }

    return this.sanitizeUser(user);
  }

  async login(user: { id: string; email: string }) {
    const fullUser = await this.prisma.user.findUnique({
      where: { id: user.id },
    });

    if (!fullUser || fullUser.status === 'SUSPENDED') {
      throw new UnauthorizedException('Invalid credentials');
    }

    const membership = await this.findActiveMembershipForUser(fullUser.id);
    const session = await this.prisma.session.create({
      data: {
        organizationId: membership.organizationId,
        userId: fullUser.id,
        branchId: membership.branchId,
        refreshTokenHash: 'pending',
        status: 'ACTIVE',
        expiresAt: this.refreshExpiryDate(),
      },
    });

    const tokens = await this.createTokenPair(fullUser, membership, {
      sessionId: session.id,
    });
    await this.storeRefreshToken(session.id, tokens.refreshToken);

    return {
      user: this.sanitizeUser(fullUser),
      organizationId: membership.organizationId,
      branchId: membership.branchId,
      roleId: membership.roleId,
      permissions: this.permissionsFromMembership(membership),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async refresh(refreshToken: string) {
    const payload = await this.verifyRefreshToken(refreshToken);
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sessionId },
    });

    if (
      !session ||
      session.status !== 'ACTIVE' ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const tokenMatches = await bcrypt.compare(
      refreshToken,
      session.refreshTokenHash,
    );

    if (!tokenMatches) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: session.userId },
    });

    if (!user || user.status === 'SUSPENDED') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const membership = await this.findActiveMembershipForUser(
      user.id,
      session.organizationId,
    );
    const tokens = await this.createTokenPair(user, membership, {
      sessionId: session.id,
    });

    await this.prisma.session.update({
      where: { id: session.id },
      data: {
        refreshTokenHash: await bcrypt.hash(tokens.refreshToken, 12),
        expiresAt: this.refreshExpiryDate(),
      },
    });

    return tokens;
  }

  async logout(currentUser: AuthenticatedUser) {
    await this.prisma.session.updateMany({
      where: {
        id: currentUser.sessionId,
        userId: currentUser.id,
        organizationId: currentUser.organizationId,
        status: 'ACTIVE',
      },
      data: { status: 'REVOKED' },
    });

    return { success: true };
  }

  async createTokenPair(
    user: { id: string; email: string },
    membership: MembershipWithAccess,
    options: { sessionId: string },
  ): Promise<TokenPair> {
    const permissions = this.permissionsFromMembership(membership);
    const accessPayload = {
      sub: user.id,
      email: user.email,
      organizationId: membership.organizationId,
      branchId: membership.branchId,
      roleId: membership.roleId,
      roleKey: membership.role.key,
      permissions,
      sessionId: options.sessionId,
    };
    const refreshPayload = {
      sub: user.id,
      organizationId: membership.organizationId,
      sessionId: options.sessionId,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(accessPayload, {
        secret: this.jwtSecret('JWT_ACCESS_SECRET'),
        expiresIn: this.accessTokenTtl,
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: this.jwtSecret('JWT_REFRESH_SECRET'),
        expiresIn: this.refreshTokenTtl,
      }),
    ]);

    return { accessToken, refreshToken };
  }

  private async findActiveMembershipForUser(
    userId: string,
    organizationId?: string,
  ): Promise<MembershipWithAccess> {
    const membership = await this.prisma.membership.findFirst({
      where: {
        userId,
        organizationId,
        status: 'ACTIVE',
      },
      include: this.membershipAccessInclude(),
      orderBy: { createdAt: 'asc' },
    });

    if (!membership) {
      throw new UnauthorizedException('No active organization membership found');
    }

    return membership;
  }

  private async storeRefreshToken(sessionId: string, refreshToken: string) {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: {
        refreshTokenHash: await bcrypt.hash(refreshToken, 12),
        expiresAt: this.refreshExpiryDate(),
      },
    });
  }

  private async verifyRefreshToken(refreshToken: string) {
    try {
      return await this.jwtService.verifyAsync<{
        sub: string;
        organizationId: string;
        sessionId: string;
      }>(refreshToken, {
        secret: this.jwtSecret('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
  }

  private permissionsFromMembership(membership: MembershipWithAccess) {
    return membership.role.rolePermissions.map(
      (rolePermission) => rolePermission.permission.key,
    );
  }

  private membershipAccessInclude() {
    return {
      role: {
        include: {
          rolePermissions: {
            include: {
              permission: true,
            },
          },
        },
      },
    } as const;
  }

  private sanitizeUser(user: UserRecord) {
    const { passwordHash: _passwordHash, ...safeUser } = user;
    return safeUser;
  }

  private refreshExpiryDate() {
    return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  }

  private jwtSecret(key: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET') {
    const secret = this.configService.get<string>(key);

    if (!secret) {
      throw new InternalServerErrorException(`${key} is not configured`);
    }

    return secret;
  }

  createInvitePasswordHash() {
    return bcrypt.hash(`invited:${randomUUID()}`, 12);
  }
}
