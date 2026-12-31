import { Controller, Get, Post, Body, Patch, Param, UseGuards } from '@nestjs/common';
import { AppointmentsService } from './appointments.service';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CurrentUser } from '../auth/current-user.decorator';

@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointmentsService: AppointmentsService) { }

  // 1. Cổng đặt lịch hẹn mới: POST http://localhost:3000/appointments
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('PATIENT', 'DOCTOR', 'ADMIN')
  @Post()
  create(@Body() createAppointmentDto: CreateAppointmentDto, @CurrentUser() user: { sub: number; role: string }) {
    return this.appointmentsService.create(createAppointmentDto, user);
  }

  // 1.5. Cổng tạo ca cấp cứu SOS: POST http://localhost:3000/appointments/emergency
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('PATIENT')
  @Post('emergency')
  createEmergency(@Body('emergencyType') emergencyType: string, @CurrentUser() user: { sub: number; role: string }) {
    return this.appointmentsService.createEmergency(emergencyType, user);
  }

  // 2. Cổng lấy danh sách lịch hẹn: GET http://localhost:3000/appointments
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'DOCTOR', 'PATIENT')
  @Get()
  findAll(@CurrentUser() user: { sub: number; role: string }) {
    return this.appointmentsService.findAll(user);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('DOCTOR', 'PATIENT')
  @Get('reminders')
  findUpcomingReminders(@CurrentUser() user: { sub: number; role: string }) {
    return this.appointmentsService.findUpcomingReminders(user);
  }

  // 3. Cổng duyệt/hủy lịch hẹn: PATCH http://localhost:3000/appointments/:id/status
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'DOCTOR', 'PATIENT')
  @Patch(':id/status')
  updateStatus(@Param('id') id: string, @Body('status') status: string, @CurrentUser() user: { sub: number; role: string }) {
    return this.appointmentsService.updateStatus(+id, status, user);
  }

  // 4. Cổng hoàn tất khám và kê đơn: POST http://localhost:3000/appointments/:id/complete
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('DOCTOR')
  @Post(':id/complete')
  completeConsultation(
    @Param('id') id: string,
    @Body('diagnosis') diagnosis: string,
    @Body('medicines') medicines: string,
    @CurrentUser() user: { sub: number; role: string }
  ) {
    return this.appointmentsService.completeConsultation(+id, diagnosis, medicines, user);
  }

  // 5. Cổng lấy lịch sử bệnh án tổng hợp AI: GET http://localhost:3000/appointments/patient/:patientId/history
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'DOCTOR', 'PATIENT')
  @Get('patient/:patientId/history')
  getPatientHistory(@Param('patientId') patientId: string, @CurrentUser() user: { sub: number; role: string }) {
    return this.appointmentsService.getPatientMedicalHistory(+patientId, user);
  }

  // 6. Cổng đánh giá bác sĩ sau khi khám: POST http://localhost:3000/appointments/:id/review
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('PATIENT')
  @Post(':id/review')
  submitReview(
    @Param('id') id: string,
    @Body('rating') rating: number,
    @Body('comment') comment: string,
    @CurrentUser() user: { sub: number; role: string }
  ) {
    return this.appointmentsService.submitReview(+id, rating, comment, user);
  }
}