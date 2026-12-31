import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtModule } from '@nestjs/jwt';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';
import { ConfigService } from '@nestjs/config';

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>('JWT_SECRET') || 'SieuBaoMatTeleHealth2026';
        if (config.get<string>('NODE_ENV') === 'production') {
          for (const name of ['JWT_SECRET', 'TWO_FACTOR_ENCRYPTION_KEY', 'PRESCRIPTION_SIGNING_KEY']) {
            const value = config.get<string>(name);
            if (!value || value.length < 32 || /^replace-with/i.test(value)) {
              throw new Error(name + ' must be a random secret of at least 32 characters in production');
            }
          }
        }
        return { secret, signOptions: { expiresIn: '1d' } };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard, RolesGuard],
})
export class AuthModule {}
