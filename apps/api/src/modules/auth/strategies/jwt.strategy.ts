import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';

import { AuthenticatedUser } from '../decorators/current-user.decorator';

type JwtPayload = {
  sub: string;
  email: string;
  organizationId: string;
  branchId?: string | null;
  roleId: string;
  roleKey?: string;
  permissions?: string[];
  sessionId: string;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(configService: ConfigService) {
    const secretOrKey = configService.get<string>('JWT_ACCESS_SECRET');

    if (!secretOrKey) {
      throw new UnauthorizedException('JWT_ACCESS_SECRET is not configured');
    }

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey,
    });
  }

  validate(payload: JwtPayload): AuthenticatedUser {
    if (!payload.sub || !payload.organizationId || !payload.sessionId) {
      throw new UnauthorizedException('Invalid token payload');
    }

    return {
      id: payload.sub,
      email: payload.email,
      organizationId: payload.organizationId,
      branchId: payload.branchId,
      roleId: payload.roleId,
      roleKey: payload.roleKey,
      permissions: payload.permissions ?? [],
      sessionId: payload.sessionId,
    };
  }
}
