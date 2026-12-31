import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma.service';
import { isAccessToken } from './access-token';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authorization = request.headers.authorization as string | undefined;

    if (!authorization?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Bạn cần đăng nhập trước đã!');
    }

    const token = authorization.slice(7);

    try {
      const payload = await this.jwtService.verifyAsync(token);
      if (!isAccessToken(payload)) throw new UnauthorizedException();
      const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { role: true, isActive: true } });
      if (!user?.isActive || user.role !== payload.role) throw new UnauthorizedException();
      request.user = payload;
      return true;
    } catch {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ hoặc đã hết hạn!');
    }
  }
}