import {
  WebSocketGateway, SubscribeMessage, MessageBody, WebSocketServer,
  ConnectedSocket, WsException,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { JwtService } from '@nestjs/jwt';
import { MessagesService } from './messages.service';
import { CreateMessageDto } from './dto/create-message.dto';
import { PrismaService } from '../prisma.service';
import { AccessToken, isAccessToken } from '../auth/access-token';
import { CURRENT_POLICY_VERSION } from '../consents/consents.service';

interface ActiveCall {
  doctorId: number;
  appointmentId: string;
}

@WebSocketGateway({
  cors: {
    origin: (origin, callback) => {
      const allowed = (process.env.FRONTEND_URL ?? '').split(',').map(value => value.trim());
      const local = /^http:\/\/(localhost|127\.0\.0\.1):(5173|4173)$/.test(origin ?? '');
      const tunnel = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(origin ?? '');
      callback(null, !origin || allowed.includes(origin) || (process.env.NODE_ENV !== 'production' && (local || tunnel)));
    },
  },
  maxHttpBufferSize: 1e7,
})
export class MessagesGateway {
  @WebSocketServer()
  server!: Server;

  private activeCalls = new Map<string, ActiveCall>();
  private socketToAppointment = new Map<string, string>();

  constructor(
    private readonly messagesService: MessagesService,
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  afterInit(server: Server) {
    server.use(async (client, next) => {
      try {
        const token = client.handshake.auth?.token;
        if (typeof token !== 'string') return next(new Error('Unauthorized'));
        const claims: unknown = await this.jwt.verifyAsync(token);
        if (!isAccessToken(claims)) return next(new Error('Unauthorized'));
        const user = await this.prisma.user.findUnique({
          where: { id: claims.sub },
          select: { id: true, role: true, isActive: true, fullName: true },
        });
        if (!user?.isActive || user.role !== claims.role) return next(new Error('Unauthorized'));
        client.data.claims = claims;
        client.data.fullName = user.fullName;
        const expiry = setTimeout(() => client.disconnect(true), Math.min(2_147_483_647, Math.max(0, claims.exp * 1000 - Date.now())));
        expiry.unref();
        client.once("disconnect", () => clearTimeout(expiry));
        next();
      } catch {
        next(new Error('Unauthorized'));
      }
    });
  }

  private currentUser(client: Socket): AccessToken {
    if (!isAccessToken(client.data.claims)) {
      client.disconnect(true);
      throw new WsException('Unauthorized');
    }
    return client.data.claims;
  }

  private async authorizeAppointment(client: Socket, rawId: unknown, requireConsent = true) {
    const user = this.currentUser(client);
    if (!/^[1-9]\d*$/.test(String(rawId)) || !Number.isSafeInteger(Number(rawId))) {
      throw new WsException('Invalid appointment');
    }
    const appointment = await this.prisma.appointment.findUnique({
      where: { id: Number(rawId) },
      select: { id: true, patientId: true, doctorId: true, status: true },
    });
    if (!appointment || !(
      (user.role === 'PATIENT' && appointment.patientId === user.sub) ||
      (user.role === 'DOCTOR' && appointment.doctorId === user.sub)
    )) {
      throw new WsException('Forbidden');
    }
    const consent = requireConsent ? await this.prisma.consultationConsent.findUnique({
      where: { appointmentId_userId: { appointmentId: appointment.id, userId: user.sub } },
      select: { policyVersion: true },
    }) : null;
    if (requireConsent && consent?.policyVersion !== CURRENT_POLICY_VERSION) throw new WsException('Consultation consent required');
    return { user, appointment, room: `room_${appointment.id}`, id: String(appointment.id) };
  }

  handleDisconnect(client: Socket) {
    const id = this.socketToAppointment.get(client.id);
    this.socketToAppointment.delete(client.id);
    if (id && ![...this.socketToAppointment.values()].includes(id)) this.activeCalls.delete(id);
  }

  @SubscribeMessage('joinRoom')
  async handleJoinRoom(@MessageBody() rawId: string, @ConnectedSocket() client: Socket) {
    const user = this.currentUser(client);
    if (typeof rawId !== 'string') throw new WsException('Invalid room');
    if (rawId.startsWith('doctor_')) {
      if (user.role !== 'DOCTOR' || rawId !== `doctor_${user.sub}`) throw new WsException('Forbidden');
      await client.join(rawId);
      return { ok: true };
    }
    const { room } = await this.authorizeAppointment(client, rawId);
    await client.join(room);
    return { ok: true };
  }

  @SubscribeMessage('leaveRoom')
  async handleLeaveRoom(@MessageBody() rawId: string, @ConnectedSocket() client: Socket) {
    if (/^[1-9]\d*$/.test(String(rawId))) await client.leave(`room_${rawId}`);
  }

  @SubscribeMessage('sendMessage')
  async handleMessage(@MessageBody() dto: CreateMessageDto, @ConnectedSocket() client: Socket) {
    const { user, appointment, room } = await this.authorizeAppointment(client, dto?.appointmentId);
    if (!dto || typeof dto.content !== 'string' || !dto.content.trim() ||
        dto.content.length > 9_000_000 || !['TEXT', 'IMAGE', 'FILE'].includes(dto.messageType)) {
      throw new WsException('Invalid message');
    }
    const savedMessage = await this.messagesService.create({
      appointmentId: appointment.id, senderId: user.sub, messageType: dto.messageType, content: dto.content,
    }, user);
    this.server.to(room).emit('newMessage', savedMessage.data);
    return savedMessage;
  }

  @SubscribeMessage('offer')
  async handleOffer(@MessageBody() payload: { offer: unknown; appointmentId: string }, @ConnectedSocket() client: Socket) {
    const { room } = await this.authorizeAppointment(client, payload?.appointmentId);
    client.to(room).emit('offer', payload.offer);
  }

  @SubscribeMessage('answer')
  async handleAnswer(@MessageBody() payload: { answer: unknown; appointmentId: string }, @ConnectedSocket() client: Socket) {
    const { room } = await this.authorizeAppointment(client, payload?.appointmentId);
    client.to(room).emit('answer', payload.answer);
  }

  @SubscribeMessage('candidate')
  async handleCandidate(@MessageBody() payload: { candidate: unknown; appointmentId: string }, @ConnectedSocket() client: Socket) {
    const { room } = await this.authorizeAppointment(client, payload?.appointmentId);
    client.to(room).emit('candidate', payload.candidate);
  }

  @SubscribeMessage('call:invite')
  async handleCallInvite(@MessageBody() payload: { appointmentId: string }, @ConnectedSocket() client: Socket) {
    const { user, appointment, room, id } = await this.authorizeAppointment(client, payload?.appointmentId);
    if (['CANCELLED', 'COMPLETED'].includes(appointment.status)) throw new WsException('Appointment closed');
    const busy = [...this.activeCalls.values()].some(call => call.doctorId === appointment.doctorId && call.appointmentId !== id);
    if (busy) {
      client.emit('call:busy', { doctorId: appointment.doctorId, appointmentId: id, message: 'Bác sĩ đang bận. Vui lòng chờ hoặc đặt lịch khác.' });
      return;
    }
    await client.join(room);
    const invite = { appointmentId: id, doctorId: appointment.doctorId, fromName: client.data.fullName, fromRole: user.role };
    client.to(room).to(`doctor_${appointment.doctorId}`).emit('call:invite', invite);
  }

  @SubscribeMessage('call:accept')
  async handleCallAccept(@MessageBody() payload: { appointmentId: string }, @ConnectedSocket() client: Socket) {
    const { user, appointment, room, id } = await this.authorizeAppointment(client, payload?.appointmentId);
    if (user.role !== 'DOCTOR' || ['CANCELLED', 'COMPLETED'].includes(appointment.status)) throw new WsException('Forbidden');
    await client.join(room);
    this.activeCalls.set(id, { doctorId: appointment.doctorId, appointmentId: id });
    this.socketToAppointment.set(client.id, id);
    client.to(room).emit('call:accept');
  }

  @SubscribeMessage('call:decline')
  async handleCallDecline(@MessageBody() payload: { appointmentId: string }, @ConnectedSocket() client: Socket) {
    const { room, user } = await this.authorizeAppointment(client, payload?.appointmentId, false);
    if (user.role !== 'DOCTOR') throw new WsException('Forbidden');
    client.to(room).emit('call:decline');
  }

  @SubscribeMessage('call:end')
  async handleCallEnd(@MessageBody() payload: { appointmentId: string }, @ConnectedSocket() client: Socket) {
    const { room, id } = await this.authorizeAppointment(client, payload?.appointmentId);
    this.activeCalls.delete(id);
    this.socketToAppointment.delete(client.id);
    client.to(room).emit('call:end');
    // The authenticated completion endpoint, not a network event, completes the consultation.
  }

  @SubscribeMessage('call:emergency')
  async handleCallEmergency(@MessageBody() payload: { appointmentId: string; emergencyType: string; details?: string }, @ConnectedSocket() client: Socket) {
    const { user, appointment, id } = await this.authorizeAppointment(client, payload?.appointmentId);
    if (user.role !== 'PATIENT' || ['CANCELLED', 'COMPLETED'].includes(appointment.status)) throw new WsException('Forbidden');
    this.server.to(`doctor_${appointment.doctorId}`).emit('call:emergency', {
      appointmentId: id, doctorId: appointment.doctorId, fromName: client.data.fullName,
      emergencyType: String(payload.emergencyType ?? '').slice(0, 200),
      details: String(payload.details ?? '').slice(0, 2000),
    });
  }

  @SubscribeMessage('call:emergency:override')
  async handleEmergencyOverride(@MessageBody() payload: { emergencyAppointmentId: string; previousAppointmentId?: string }, @ConnectedSocket() client: Socket) {
    const { user, appointment, room, id } = await this.authorizeAppointment(client, payload?.emergencyAppointmentId);
    if (user.role !== 'DOCTOR') throw new WsException('Forbidden');
    if (payload.previousAppointmentId) {
      const previous = await this.authorizeAppointment(client, payload.previousAppointmentId);
      this.activeCalls.delete(previous.id);
      this.server.to(previous.room).emit('call:end', { reason: 'EMERGENCY_OVERRIDE' });
    }
    await client.join(room);
    this.activeCalls.set(id, { doctorId: appointment.doctorId, appointmentId: id });
    client.to(room).emit('call:accept');
    this.server.to(`doctor_${appointment.doctorId}`).emit('call:emergency:handled', { appointmentId: id });
  }
}
