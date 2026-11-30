import { Body, Controller, Get, Put } from '@nestjs/common';
import type { StudentDto } from '@jarvis/shared';
import { Auth, type AuthCtx } from '../auth/auth.types';
import { StudentsService } from './students.service';

/** 학생 명단(교사만) */
@Controller('students')
export class StudentsController {
  constructor(private readonly students: StudentsService) {}

  @Get()
  list(@Auth() ctx: AuthCtx): Promise<StudentDto[]> {
    return this.students.list(ctx.user.id);
  }

  @Put()
  save(@Auth() ctx: AuthCtx, @Body() body: any): Promise<StudentDto[]> {
    return this.students.save(ctx.user.id, body?.text);
  }
}
