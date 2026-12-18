import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../../../prisma/prisma.service';
import type { JwtUser } from '../decorators/current-user.decorator';

// Lets through only users with `is_admin`, read fresh from the database so a revoked flag
// takes effect at once. Runs after the global JWT guard, which sets `request.user`.
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest<Request & { user?: JwtUser }>().user;
    const account =
      user === undefined
        ? null
        : await this.prisma.users.findUnique({ where: { id: Number(user.userId) }, select: { is_admin: true } });

    if (account?.is_admin !== true) throw new ForbiddenException('ADMIN_ONLY');

    return true;
  }
}
