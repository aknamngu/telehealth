import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma.service';
import { MailService } from '../src/mail/mail.service';

describe('API integration (mock database)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  const prisma = {
    prescription: { findMany: jest.fn().mockResolvedValue([]) },
    user: {
      findUnique: jest.fn(({ where, select }) => {
        const user = { id: where.id, fullName: 'Demo patient', email: 'test@example.com', role: 'PATIENT', isActive: where.id !== 99, password: 'secret', twoFactorSecret: 'secret2' };
        return Promise.resolve(select ? Object.fromEntries(Object.entries(user).filter(([key]) => select[key])) : user);
      }),
    },
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(prisma)
      .overrideProvider(MailService).useValue({ isConfigured: () => false })
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    jwt = app.get(JwtService);
  });

  afterAll(async () => { await app?.close(); });

  const token = (sub: number, role = 'PATIENT') => jwt.sign({ sub, role });

  it('GET / returns 200', () => request(app.getHttpServer()).get('/').expect(200).expect('Hello World!'));
  it('rejects anonymous users', () => request(app.getHttpServer()).get('/users/profile/me').expect(401));
  it('rejects a validly signed 2FA challenge token', () =>
    request(app.getHttpServer()).get('/users/profile/me')
      .set('Authorization', 'Bearer ' + jwt.sign({ sub: 1, purpose: 'two-factor-login' })).expect(401));
  it('rejects a locked account', () =>
    request(app.getHttpServer()).get('/users/profile/me')
      .set('Authorization', 'Bearer ' + token(99)).expect(401));
  it('rejects another patient’s profile', () =>
    request(app.getHttpServer()).get('/users/2')
      .set('Authorization', 'Bearer ' + token(1)).expect(403));
  it('rejects a mismatched role', () =>
    request(app.getHttpServer()).get('/users')
      .set('Authorization', 'Bearer ' + token(1, 'ADMIN')).expect(401));
  it('returns own profile without password or 2FA secrets', async () => {
    const response = await request(app.getHttpServer()).get('/users/profile/me')
      .set('Authorization', 'Bearer ' + token(1)).expect(200);
    expect(response.body.data.id).toBe(1);
    expect(response.body.data).not.toHaveProperty('password');
    expect(response.body.data).not.toHaveProperty('twoFactorSecret');
  });
  it('rejects invalid appointment dates before DB writes', () =>
    request(app.getHttpServer()).post('/appointments')
      .set('Authorization', 'Bearer ' + token(1))
      .send({ doctorId: 2, appointmentDate: '2026-02-30', symptoms: 'test', startTime: '09:00', endTime: '09:30' }).expect(400));
});
