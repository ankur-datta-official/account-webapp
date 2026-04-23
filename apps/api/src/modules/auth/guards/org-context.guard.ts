import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { PrismaService } from '../../../database/prisma.service';
import { AuthenticatedUser } from '../decorators/current-user.decorator';

@Injectable()
export class OrgContextGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user as AuthenticatedUser | undefined;

    if (!user?.id || !user.organizationId) {
      throw new UnauthorizedException('Organization context is required');
    }

    const [membership, session] = await Promise.all([
      this.prisma.membership.findFirst({
        where: {
          userId: user.id,
          organizationId: user.organizationId,
          status: 'ACTIVE',
        },
        select: { id: true },
      }),
      this.prisma.session.findFirst({
        where: {
          id: user.sessionId,
          userId: user.id,
          organizationId: user.organizationId,
          status: 'ACTIVE',
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      }),
    ]);

    if (!membership) {
      throw new UnauthorizedException('Active organization membership required');
    }

    if (!session) {
      throw new UnauthorizedException('Active session required');
    }

    return true;
  }
}
