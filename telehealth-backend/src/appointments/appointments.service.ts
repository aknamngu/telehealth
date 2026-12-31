import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { UpdateAppointmentDto } from './dto/update-appointment.dto';
import { MessagesGateway } from '../messages/messages.gateway';
import { isDefaultAppointmentSlot } from '../scheduling/default-appointment-slots';
import { ConfigService } from '@nestjs/config';
import { createPrescriptionVerification } from '../prescriptions/prescription-verification';
import { randomBytes } from 'node:crypto';
import {
  AppointmentEmailDetails,
  MailService,
} from '../mail/mail.service';

@Injectable()
export class AppointmentsService implements OnModuleInit, OnModuleDestroy {
  private reminderTimer?: NodeJS.Timeout;
  private reminderJobRunning = false;

  // Tiêm các dịch vụ DB, socket, cấu hình và email.
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: MessagesGateway,
    private readonly config: ConfigService,
    private readonly mail: MailService,
  ) {}

  onModuleInit() {
    if (!this.mail.isConfigured()) {
      return;
    }

    this.reminderTimer = setInterval(
      () => void this.sendDueAppointmentReminders(),
      60_000,
    );
    this.reminderTimer.unref();
    void this.sendDueAppointmentReminders();
  }

  onModuleDestroy() {
    if (this.reminderTimer) {
      clearInterval(this.reminderTimer);
    }
  }

  async create(
    createAppointmentDto: CreateAppointmentDto,
    user: { sub: number; role: string },
  ) {
    const { patientId, doctorId, appointmentDate, startTime, endTime } =
      createAppointmentDto;
    const symptoms = typeof createAppointmentDto.symptoms === "string" ? createAppointmentDto.symptoms.trim() : "";
    const paymentMethod =
      createAppointmentDto.paymentMethod === 'CASSO' ? 'CASSO' : 'WALLET';

    if (!appointmentDate || !startTime || !endTime) {
      throw new BadRequestException(
        'Vui lòng chọn đầy đủ ngày khám và khung giờ còn trống.',
      );
    }
    if (!symptoms) {
      throw new BadRequestException(
        'Vui lòng mô tả triệu chứng trước khi đặt lịch.',
      );
    }

    const validDate = typeof appointmentDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(appointmentDate)
      && Number.isFinite(Date.parse(appointmentDate)) && new Date(appointmentDate).toISOString().slice(0, 10) === appointmentDate;
    if (!validDate || symptoms.length > 5000) throw new BadRequestException("Ngày khám hoặc mô tả triệu chứng không hợp lệ.");
    const resolvedPatientId = user.role === 'PATIENT' ? user.sub : patientId;
    const resolvedDoctorId = user.role === 'DOCTOR' ? user.sub : doctorId;

    if (![resolvedPatientId, resolvedDoctorId].every(id => Number.isSafeInteger(id) && id > 0)) {
      throw new BadRequestException("Mã bệnh nhân hoặc bác sĩ không hợp lệ.");
    }

    // 1. Kiểm tra xem Bệnh nhân (Patient) có tồn tại trong hệ thống không
    const patient = await this.prisma.user.findUnique({
      where: { id: resolvedPatientId },
    });
    if (!patient || patient.role !== 'PATIENT') {
      throw new BadRequestException(
        'Bệnh nhân không tồn tại trên hệ thống rồi bạn ơi!',
      );
    }

    // 2. Kiểm tra xem Bác sĩ (Doctor) có tồn tại và đúng role không
    const doctor = await this.prisma.user.findUnique({
      where: { id: resolvedDoctorId },
    });
    if (!doctor || doctor.role !== 'DOCTOR') {
      throw new BadRequestException('Bác sĩ không tồn tại hoặc không hợp lệ!');
    }

    if (user.role === 'PATIENT' && user.sub !== resolvedPatientId) {
      throw new ForbiddenException('Bạn chỉ có thể tạo lịch cho chính mình!');
    }

    if (user.role === 'DOCTOR' && user.sub !== resolvedDoctorId) {
      throw new ForbiddenException(
        'Bác sĩ chỉ có thể tạo lịch cho chính mình!',
      );
    }

    if (!isDefaultAppointmentSlot(startTime, endTime)) {
      throw new BadRequestException(
        'Khung giờ không thuộc lịch khám mặc định 09:00–18:00.',
      );
    }

    // 2.5 Kiểm tra xem Bác sĩ đã có lịch trùng ngày và khung giờ này chưa
    const targetDate = new Date(appointmentDate);
    const dateStart = new Date(
      targetDate.getFullYear(),
      targetDate.getMonth(),
      targetDate.getDate(),
    );
    const dateEnd = new Date(
      targetDate.getFullYear(),
      targetDate.getMonth(),
      targetDate.getDate(),
      23,
      59,
      59,
    );

    const existingConflict = await this.prisma.appointment.findFirst({
      where: {
        doctorId: resolvedDoctorId,
        appointmentDate: {
          gte: dateStart,
          lte: dateEnd,
        },
        startTime,
        status: {
          in: ['PENDING', 'CONFIRMED', 'ACCEPTED'],
        },
      },
    });

    if (existingConflict) {
      throw new BadRequestException(
        `Bác sĩ đã có lịch khám vào khung giờ ${startTime} - ${endTime} ngày ${targetDate.toLocaleDateString('vi-VN')} rồi! Vui lòng chọn khung giờ khác.`,
      );
    }

    // 2.6 Kiểm tra xem Bệnh nhân đã có lịch trùng ngày và khung giờ này với bác sĩ khác chưa
    const existingPatientConflict = await this.prisma.appointment.findFirst({
      where: {
        patientId: resolvedPatientId,
        appointmentDate: {
          gte: dateStart,
          lte: dateEnd,
        },
        startTime,
        status: {
          in: ['PENDING', 'CONFIRMED', 'ACCEPTED'],
        },
      },
    });

    if (existingPatientConflict) {
      throw new BadRequestException(
        `Bạn đã có lịch hẹn khám vào khung giờ ${startTime} - ${endTime} ngày ${targetDate.toLocaleDateString('vi-VN')} rồi! Mỗi khung giờ chỉ được đặt 1 bác sĩ.`,
      );
    }

    // 2.7 Kiểm tra nguồn thanh toán tương ứng.
    const FEE = 100000;
    if (paymentMethod === 'WALLET') {
      const wallet = await this.prisma.wallet.findUnique({
        where: { userId: resolvedPatientId },
      });
      if (!wallet || wallet.balance < FEE) {
        throw new BadRequestException(
          'Số dư ví không đủ để đặt lịch hẹn! (100.000 VNĐ)',
        );
      }
    } else if (
      !this.config.get<string>('PAYMENT_BANK_ID')?.trim() ||
      !this.config.get<string>('PAYMENT_ACCOUNT_NO')?.trim()
    ) {
      throw new BadRequestException(
        'Chưa cấu hình tài khoản ngân hàng để tạo mã QR thanh toán.',
      );
    }

    // 3. Lưu lịch hẹn và tạo hoá đơn. Casso giữ PENDING đến khi webhook tới.
    const result = await this.prisma.$transaction(async (prisma) => {
      const selectedSchedule = await prisma.doctorSchedule.upsert({
        where: {
          doctorId_date_startTime: {
            doctorId: resolvedDoctorId,
            date: appointmentDate,
            startTime,
          },
        },
        update: { endTime },
        create: {
          doctorId: resolvedDoctorId,
          date: appointmentDate,
          startTime,
          endTime,
          isBooked: false,
        },
      });
      const reservedSlot = await prisma.doctorSchedule.updateMany({
        where: { id: selectedSchedule.id, isBooked: false },
        data: { isBooked: true },
      });
      if (reservedSlot.count !== 1) {
        throw new BadRequestException(
          'Khung giờ vừa được người khác đặt. Vui lòng chọn khung giờ khác.',
        );
      }

      const appt = await prisma.appointment.create({
        data: {
          patientId: resolvedPatientId,
          doctorId: resolvedDoctorId,
          appointmentDate: new Date(appointmentDate),
          startTime,
          endTime,
          symptoms,
          status: 'PENDING',
        },
        include: { patient: { select: { fullName: true } } },
      });

      if (paymentMethod === 'WALLET') {
        const debit = await prisma.wallet.updateMany({
          where: { userId: resolvedPatientId, balance: { gte: FEE } },
          data: { balance: { decrement: FEE } },
        });
        if (debit.count !== 1) throw new BadRequestException("Số dư ví không đủ để đặt lịch hẹn!");
      }

      const paymentCode =
        paymentMethod === 'CASSO'
          ? `TH${appt.id}${randomBytes(2).toString('hex').toUpperCase()}`
          : null;
      const invoice = await prisma.invoice.create({
        data: {
          appointmentId: appt.id,
          patientId: resolvedPatientId,
          amount: FEE,
          status: paymentMethod === 'CASSO' ? 'PENDING' : 'PAID',
          paymentMethod,
          paymentCode,
          paidAt: paymentMethod === 'WALLET' ? new Date() : null,
        },
      });

      return { appointment: appt, invoice };
    });

    // 4. Emit real-time socket notification tới phòng bác sĩ
    try {
      this.gateway.server
        .to(`doctor_${resolvedDoctorId}`)
        .emit('appointment:new', {
          appointmentId: result.appointment.id,
          patientName: result.appointment.patient?.fullName ?? 'Bệnh nhân',
          date: appointmentDate,
          startTime,
        });
    } catch {
      /* Gateway chưa ready thì bỏ qua */
    }

    await this.notifyAppointmentParticipants(
      {
        id: result.appointment.id,
        appointmentDate: new Date(appointmentDate),
        startTime,
        endTime,
        status: result.appointment.status,
        patient: { email: patient.email, fullName: patient.fullName },
        doctor: { email: doctor.email, fullName: doctor.fullName },
      },
      'BOOKED',
    );

    const bankId = this.config.get<string>('PAYMENT_BANK_ID')?.trim() ?? '';
    const accountNo = this.config.get<string>('PAYMENT_ACCOUNT_NO')?.trim() ?? '';
    const accountName = this.config.get<string>('PAYMENT_ACCOUNT_NAME')?.trim() ?? '';
    const qrImageUrl = result.invoice.paymentCode
      ? `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(accountNo)}-compact2.png?amount=${FEE}&addInfo=${encodeURIComponent(result.invoice.paymentCode)}&accountName=${encodeURIComponent(accountName)}`
      : null;

    return {
      message:
        paymentMethod === 'CASSO'
          ? 'Đã giữ lịch. Vui lòng quét QR để hoàn tất thanh toán.'
          : 'Đặt lịch hẹn khám bệnh từ xa thành công! Chờ bác sĩ xác nhận.',
      data: {
        appointment: result.appointment,
        invoice: result.invoice,
        payment:
          paymentMethod === 'CASSO'
            ? {
                qrImageUrl,
                bankId,
                accountNo,
                accountName,
                amount: FEE,
                paymentCode: result.invoice.paymentCode,
              }
            : null,
      },
    };
  }

  // Tạo nhanh hồ sơ cấp cứu SOS (Lấy Bác sĩ đầu tiên làm dummy)
  async createEmergency(
    emergencyType: string,
    user: { sub: number; role: string },
  ) {
    if (user.role !== 'PATIENT') {
      throw new ForbiddenException(
        'Chỉ bệnh nhân mới được dùng tính năng cấp cứu!',
      );
    }

    // Tìm một bác sĩ bất kỳ (dummy) để gán vào record (vì bảng yêu cầu có doctorId)
    const doctor = await this.prisma.user.findFirst({
      where: { role: 'DOCTOR' },
    });
    if (!doctor) {
      throw new BadRequestException(
        'Hệ thống chưa có bác sĩ nào, không thể tạo ca cấp cứu!',
      );
    }

    const now = new Date();
    const appointment = await this.prisma.appointment.create({
      data: {
        patientId: user.sub,
        doctorId: doctor.id,
        appointmentDate: now,
        startTime: `${now.getHours()}:${now.getMinutes().toString().padStart(2, '0')}`,
        endTime: `${now.getHours() + 1}:${now.getMinutes().toString().padStart(2, '0')}`,
        symptoms: emergencyType,
        status: 'PENDING',
      },
    });

    return {
      message: 'Tạo ca cấp cứu thành công!',
      data: {
        appointmentId: appointment.id,
        doctorId: doctor.id,
      },
    };
  }

  // Lightweight polling endpoint: only near-term appointments and display fields.
  async findUpcomingReminders(user: { sub: number; role: string }) {
    const start = new Date();
    // Dates are stored at UTC midnight for the Vietnam civil date.
    const dateInVietnam = new Date(start.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
    const from = new Date(dateInVietnam);
    const until = new Date(from.getTime() + 2 * 86400_000);
    const appointments = await this.prisma.appointment.findMany({
      where: {
        ...(user.role === 'DOCTOR' ? { doctorId: user.sub } : { patientId: user.sub }),
        status: { in: ['PENDING', 'CONFIRMED', 'ACCEPTED'] },
        appointmentDate: { gte: from, lt: until },
      },
      select: {
        id: true, appointmentDate: true, startTime: true, endTime: true, status: true,
        patient: { select: { fullName: true } }, doctor: { select: { fullName: true } },
      },
    });
    return { data: appointments };
  }

  async findAll(user: { sub: number; role: string }) {
    // Bốc toàn bộ danh sách lịch hẹn lên, nối bảng lấy kèm tên bệnh nhân và bác sĩ cho trực quan
    const where =
      user.role === 'ADMIN'
        ? undefined
        : user.role === 'DOCTOR'
          ? { doctorId: user.sub }
          : { patientId: user.sub };

    const appointments = await this.prisma.appointment.findMany({
      where,
      include: {
        patient: {
          select: { fullName: true, email: true },
        },
        doctor: {
          select: { fullName: true },
        },
        prescriptions: true,
        review: true,
        aiSummaries: true,
      },
    });

    return {
      message: 'Lấy danh sách toàn bộ lịch hẹn thành công!',
      data: appointments,
    };
  }

  // Logic cập nhật trạng thái lịch hẹn (Duyệt/Hủy lịch)
  async updateStatus(
    id: number,
    status: string,
    user: { sub: number; role: string },
  ) {
    // 1. Kiểm tra xem lịch hẹn này có tồn tại trong DB không
    const appointment = await this.prisma.appointment.findUnique({
      where: { id },
      include: {
        patient: { select: { email: true, fullName: true } },
        doctor: { select: { email: true, fullName: true } },
      },
    });

    if (!appointment) {
      throw new NotFoundException('Không tìm thấy lịch hẹn này bạn ơi!');
    }

    // 2. Kiểm tra tính hợp lệ của trạng thái gửi lên
    const validStatuses = [
      'PENDING',
      'ACCEPTED',
      'CONFIRMED',
      'CANCELLED',
      'COMPLETED',
    ];
    if (!validStatuses.includes(status)) {
      throw new BadRequestException('Trạng thái cập nhật không hợp lệ!');
    }

    // 3. Phân quyền: Bệnh nhân chỉ được tự hủy lịch của mình (CANCELLED only)
    if (user.role === 'PATIENT') {
      if (appointment.patientId !== user.sub) {
        throw new ForbiddenException('Bạn chỉ có thể hủy lịch của chính mình!');
      }
      if (status !== 'CANCELLED') {
        throw new ForbiddenException('Bệnh nhân chỉ được phép hủy lịch hẹn!');
      }
      if (!['PENDING', 'CONFIRMED'].includes(appointment.status)) {
        throw new BadRequestException(
          'Lịch hẹn này không thể hủy (đã hoàn thành hoặc đã hủy trước đó)!',
        );
      }
    }

    if (user.role === 'DOCTOR' && appointment.doctorId !== user.sub) {
      throw new ForbiddenException(
        'Bác sĩ chỉ có thể cập nhật lịch của chính mình!',
      );
    }

    // 4. Tiến hành cập nhật xuống MySQL Docker
    let updatedAppointment;

    if (status === 'CANCELLED') {
      updatedAppointment = await this.prisma.$transaction(async (prisma) => {
        const appt = await prisma.appointment.update({
          where: { id },
          data: { status },
        });
        await prisma.invoice.updateMany({
          where: { appointmentId: id, status: 'PAID' },
          data: { status: 'PENDING_REFUND' },
        });
        await prisma.doctorSchedule.updateMany({
          where: {
            doctorId: appointment.doctorId,
            date: appointment.appointmentDate.toISOString().slice(0, 10),
            startTime: appointment.startTime,
            endTime: appointment.endTime,
          },
          data: { isBooked: false },
        });
        return appt;
      });
    } else {
      updatedAppointment = await this.prisma.appointment.update({
        where: { id },
        data: { status },
      });
    }

    await this.notifyAppointmentParticipants(
      { ...appointment, status },
      'STATUS_CHANGED',
    );

    return {
      message: `Cập nhật trạng thái lịch hẹn sang [${status}] thành công!`,
      data: updatedAppointment,
    };
  }

  // Hoàn tất ca khám: Ghi chẩn đoán, kê đơn thuốc và đổi trạng thái thành COMPLETED
  async completeConsultation(
    id: number,
    diagnosis: string,
    medicines: string,
    user: { sub: number; role: string },
  ) {
    if (user.role !== 'DOCTOR') {
      throw new ForbiddenException(
        'Chỉ bác sĩ mới có quyền kê đơn và hoàn tất ca khám!',
      );
    }

    const appointment = await this.prisma.appointment.findUnique({
      where: { id },
    });
    if (!appointment) {
      throw new NotFoundException('Không tìm thấy lịch hẹn này!');
    }

    if (appointment.doctorId !== user.sub) {
      throw new ForbiddenException(
        'Bạn chỉ có thể kê đơn cho bệnh nhân của mình!',
      );
    }

    const existingPrescription = await this.prisma.prescription.findFirst({
      where: { appointmentId: id },
    });

    if (existingPrescription) {
      throw new BadRequestException(
        'Cuộc hẹn này đã được hoàn tất và kê đơn rồi!',
      );
    }

    // Dùng transaction để đảm bảo lưu đơn thuốc và đổi status cùng lúc
    const result = await this.prisma.$transaction(async (prisma) => {
      const verification = createPrescriptionVerification(
        {
          appointmentId: id,
          doctorId: appointment.doctorId,
          patientId: appointment.patientId,
          diagnosis,
          medicines,
        },
        this.config.get<string>('PRESCRIPTION_SIGNING_KEY') ||
          this.config.get<string>('JWT_SECRET') ||
          'telehealth-local-prescription-key',
      );

      // 1. Tạo đơn thuốc
      const prescription = await prisma.prescription.create({
        data: {
          appointmentId: id,
          diagnosis,
          medicines,
          ...verification,
        },
      });

      // 2. Cập nhật trạng thái cuộc hẹn
      const updatedAppt = await prisma.appointment.update({
        where: { id },
        data: { status: 'COMPLETED' },
      });

      return { prescription, appointment: updatedAppt };
    });

    return {
      message: 'Lưu chẩn đoán, đơn thuốc và hoàn tất ca khám thành công!',
      data: result,
    };
  }

  // Cổng đánh giá bác sĩ
  async submitReview(
    id: number,
    rating: number,
    comment: string,
    user: { sub: number; role: string },
  ) {
    if (user.role !== 'PATIENT') {
      throw new ForbiddenException('Chỉ bệnh nhân mới có quyền đánh giá!');
    }

    const appointment = await this.prisma.appointment.findUnique({
      where: { id },
    });
    if (!appointment) {
      throw new NotFoundException('Không tìm thấy lịch hẹn này!');
    }

    if (appointment.patientId !== user.sub) {
      throw new ForbiddenException(
        'Bạn chỉ có thể đánh giá ca khám của chính mình!',
      );
    }

    if (appointment.status !== 'COMPLETED') {
      throw new BadRequestException(
        'Chỉ có thể đánh giá sau khi ca khám đã hoàn tất!',
      );
    }

    const existingReview = await this.prisma.review.findUnique({
      where: { appointmentId: id },
    });

    if (existingReview) {
      throw new BadRequestException('Bạn đã đánh giá ca khám này rồi!');
    }

    if (rating < 1 || rating > 5) {
      throw new BadRequestException('Số sao đánh giá phải từ 1 đến 5!');
    }

    const review = await this.prisma.review.create({
      data: {
        appointmentId: id,
        patientId: user.sub,
        doctorId: appointment.doctorId,
        rating,
        comment,
      },
    });

    return {
      message: 'Đánh giá thành công!',
      data: review,
    };
  }

  // HÀM MỚI TÍCH HỢP TỔNG HỢP BỆNH ÁN AI: Bốc toàn bộ lịch sử y tế của một Bệnh nhân
  async getPatientMedicalHistory(
    patientId: number,
    user: { sub: number; role: string },
  ) {
    if (user.role === 'PATIENT' && user.sub !== patientId) {
      throw new ForbiddenException(
        'Bạn chỉ có thể xem lịch sử của chính mình!',
      );
    }

    // Tìm tất cả các cuộc hẹn của bệnh nhân này và gom toàn bộ dữ liệu vệ tinh liên quan
    const medicalHistory = await this.prisma.appointment.findMany({
      where: {
        patientId: patientId,
        status: 'COMPLETED', // Chỉ lôi những ca khám đã hoàn thành xong xuôi
      },
      include: {
        doctor: {
          select: { fullName: true, email: true },
        },
        prescriptions: true, // Đơn thuốc điện tử bác sĩ kê
        vitalSigns: true, // Chỉ số kèm nguồn: nhập tay, Bluetooth hoặc mô phỏng
        aiSummaries: true, // Tóm tắt cuộc thoại tự động của Trợ lý AI
        callLogs: true, // Nhật ký cuộc gọi
      },
      orderBy: {
        appointmentDate: 'desc', // Ca khám gần đây nhất đẩy lên đầu
      },
    });

    return {
      message:
        'Tải thành công lịch sử hồ sơ bệnh án điện tử tích hợp AI của bệnh nhân!',
      data: medicalHistory,
    };
  }

  private async sendDueAppointmentReminders() {
    if (this.reminderJobRunning || !this.mail.isConfigured()) {
      return;
    }

    this.reminderJobRunning = true;
    try {
      const now = new Date();
      const searchStart = new Date(now.getTime() - 60 * 60 * 1000);
      const searchEnd = new Date(now.getTime() + 25 * 60 * 60 * 1000);
      const appointments = await this.prisma.appointment.findMany({
        where: {
          appointmentDate: { gte: searchStart, lte: searchEnd },
          status: { in: ['PENDING', 'CONFIRMED', 'ACCEPTED'] },
          OR: [
            { reminderEmailSentAt: null },
            { reminder30mEmailSentAt: null },
          ],
        },
        include: {
          patient: { select: { email: true, fullName: true } },
          doctor: { select: { email: true, fullName: true } },
        },
      });

      for (const appointment of appointments) {
        const scheduledAt = this.getScheduledAt(appointment);
        const millisecondsUntilAppointment =
          scheduledAt.getTime() - now.getTime();
        if (millisecondsUntilAppointment <= 0) {
          continue;
        }

        const thirtyMinutes = 30 * 60 * 1000;
        const twentyFourHours = 24 * 60 * 60 * 1000;

        if (
          millisecondsUntilAppointment <= thirtyMinutes &&
          !appointment.reminder30mEmailSentAt
        ) {
          const delivered = await this.notifyAppointmentParticipants(
            appointment,
            'REMINDER_30M',
          );
          if (delivered) {
            await this.prisma.appointment.update({
              where: { id: appointment.id },
              data: { reminder30mEmailSentAt: new Date() },
            });
          }
          continue;
        }

        if (
          millisecondsUntilAppointment <= twentyFourHours &&
          !appointment.reminderEmailSentAt
        ) {
          const delivered = await this.notifyAppointmentParticipants(
            appointment,
            'REMINDER_24H',
          );
          if (delivered) {
            await this.prisma.appointment.update({
              where: { id: appointment.id },
              data: { reminderEmailSentAt: new Date() },
            });
          }
        }
      }
    } catch (error) {
      console.warn(
        'Job nhắc lịch email gặp lỗi:',
        error instanceof Error ? error.message : 'Unknown error',
      );
    } finally {
      this.reminderJobRunning = false;
    }
  }

  private getScheduledAt(appointment: {
    appointmentDate: Date;
    startTime: string;
  }) {
    const date = appointment.appointmentDate.toISOString().slice(0, 10);
    return new Date(`${date}T${appointment.startTime}:00+07:00`);
  }

  private async notifyAppointmentParticipants(
    appointment: {
      id: number;
      appointmentDate: Date;
      startTime: string;
      endTime: string;
      status: string;
      patient: { email: string; fullName: string };
      doctor: { email: string; fullName: string };
    },
    kind: AppointmentEmailDetails['kind'],
  ) {
    const common = {
      appointmentId: appointment.id,
      patientName: appointment.patient.fullName,
      doctorName: appointment.doctor.fullName,
      appointmentDate: appointment.appointmentDate,
      startTime: appointment.startTime,
      endTime: appointment.endTime,
      status: appointment.status,
      kind,
    };

    const results = await Promise.all([
      this.mail.sendAppointmentEmail(appointment.patient.email, {
        ...common,
        recipientName: appointment.patient.fullName,
      }),
      this.mail.sendAppointmentEmail(appointment.doctor.email, {
        ...common,
        recipientName: appointment.doctor.fullName,
      }),
    ]);
    return results.some(Boolean);
  }

  findOne(id: number) {
    return `This action returns a #${id} appointment`;
  }

  update(id: number, updateAppointmentDto: UpdateAppointmentDto) {
    return `This action updates a #${id} appointment`;
  }

  remove(id: number) {
    return `This action removes a #${id} appointment`;
  }
}


