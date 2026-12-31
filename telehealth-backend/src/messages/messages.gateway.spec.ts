import { MessagesGateway } from './messages.gateway';
import { MessagesService } from './messages.service';
import { PrismaService } from '../prisma.service';
import { JwtService } from '@nestjs/jwt';
import { Socket } from 'socket.io';

describe('MessagesGateway authorization', () => {
  const prisma = { appointment: { findUnique: jest.fn() }, consultationConsent: { findUnique: jest.fn() } };
  const service = { create: jest.fn().mockResolvedValue({ data: { id: 1 } }) };
  const gateway = new MessagesGateway(service as unknown as MessagesService, prisma as unknown as PrismaService, {} as JwtService);
  const emit = jest.fn();
  gateway.server = { to: jest.fn().mockReturnValue({ emit }) } as never;
  const client = (sub: number, role: string, exp = Date.now() / 1000 + 1000) => ({
    id: 'socket', data: { claims: { sub, role, exp }, fullName: 'Test' },
    join: jest.fn(), leave: jest.fn(), disconnect: jest.fn(), to: jest.fn().mockReturnValue({ emit, to: jest.fn().mockReturnValue({ emit }) }),
  }) as unknown as Socket;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.consultationConsent.findUnique.mockResolvedValue({ policyVersion: '2026-08-11' });
    prisma.appointment.findUnique.mockResolvedValue({ id: 10, patientId: 1, doctorId: 2, status: 'CONFIRMED' });
  });

  it('rejects joining another patient’s appointment', async () => {
    const socket = client(3, 'PATIENT');
    await expect(gateway.handleJoinRoom('10', socket)).rejects.toThrow('Forbidden');
    expect(socket.join).not.toHaveBeenCalled();
  });
  it('requires consent before joining a consultation room', async () => {
    prisma.consultationConsent.findUnique.mockResolvedValueOnce(null);
    const socket = client(1, 'PATIENT');
    await expect(gateway.handleJoinRoom('10', socket)).rejects.toThrow('Consultation consent required');
    expect(socket.join).not.toHaveBeenCalled();
  });
  it('allows the assigned doctor to join their own room', async () => {
    const socket = client(2, 'DOCTOR');
    await gateway.handleJoinRoom('doctor_2', socket);
    expect(socket.join).toHaveBeenCalledWith('doctor_2');
  });
  it('rejects doctor-room impersonation', async () => {
    await expect(gateway.handleJoinRoom('doctor_2', client(1, 'PATIENT'))).rejects.toThrow('Forbidden');
  });
  it('rejects expired credentials', async () => {
    await expect(gateway.handleJoinRoom('10', client(1, 'PATIENT', 0))).rejects.toThrow('Unauthorized');
  });
  it('rejects unsolicited signaling from an outsider', async () => {
    await expect(gateway.handleOffer({ appointmentId: '10', offer: {} }, client(3, 'PATIENT'))).rejects.toThrow('Forbidden');
    expect(emit).not.toHaveBeenCalled();
  });
  it('ignores spoofed sender IDs', async () => {
    await gateway.handleMessage({ appointmentId: 10, senderId: 999, messageType: 'TEXT', content: 'Hello' }, client(1, 'PATIENT'));
    expect(service.create).toHaveBeenCalledWith(expect.objectContaining({ senderId: 1 }), expect.objectContaining({ sub: 1 }));
  });
  it('rejects attempts to end a different appointment', async () => {
    await expect(gateway.handleCallEnd({ appointmentId: '10' }, client(3, 'PATIENT'))).rejects.toThrow('Forbidden');
  });
});
