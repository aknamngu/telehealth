import { Module } from '@nestjs/common';
import { MedicationRemindersService } from './medication-reminders.service';
import { MedicationRemindersController } from './medication-reminders.controller';

@Module({
  controllers: [MedicationRemindersController],
  providers: [MedicationRemindersService],
  exports: [MedicationRemindersService],
})
export class MedicationRemindersModule {}
