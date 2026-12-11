import dayjs from "dayjs";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import isoWeek from "dayjs/plugin/isoWeek";
import { attendanceLocal, attendanceDayKey, attendanceDayBounds } from "@/utils/attendance-timezone";
import { EmployeeIncidentsService } from "@/app/api/services/employee-incidents.service";
import { INCIDENT_TYPES_ID } from "@/common/constants/IncidentTypes";
import { INCIDENT_STATUS_ID } from "@/common/constants/IncidentStatus";
import { EmployeeAttendanceService } from "@/app/api/services/employee-attendance.service";

dayjs.extend(isoWeek);

interface AttendanceInput {
  id: number | string;
  numberEmployee: string;
  isEntry: number;
  dateTime: string;
}

export class AttendanceReviewError extends Error {}

export class AttendanceValidator {
  static async shouldSaveAttendance(numberEmployee: string, isEntry: number, dateTime: string, client: Prisma.TransactionClient = prisma): Promise<boolean> {
    const attendanceDate = new Date(dateTime);

    const existingRecords = await EmployeeAttendanceService.findByEmployeeAndDateTime(numberEmployee, attendanceDate, client);

    if (isEntry === 1) {
      const hasExistingEntry = existingRecords.some(
        (record) => record.check_in !== null && this.isSameDay(record.check_in, attendanceDate),
      );
      return !hasExistingEntry;
    }

    if (isEntry === 0) {
      const hasExistingExit = existingRecords.some(
        (record) => record.check_out !== null && this.isSameDay(record.check_out, attendanceDate),
      );
      return !hasExistingExit;
    }

    return true;
  }

  private static isSameDay(date1: Date, date2: Date): boolean {
    return attendanceDayKey(date1) === attendanceDayKey(date2);
  }

  static async validateAttendance(record: AttendanceInput, employeeData: any, client?: Prisma.TransactionClient): Promise<number | null> {
    if (!client) return prisma.$transaction((tx) => this.validateAttendance(record, employeeData, tx), { isolationLevel: "Serializable" });
    if (record.isEntry !== 1) return null;

    const attendanceDate = attendanceLocal(record.dateTime);
    if (!attendanceDate.isValid()) {
      throw new Error("Formato de fecha inválido");
    }

    // 1. Intentar obtener horario intercalado (JobScheduleCalendar)
    const calendarSchedule = this.getIntercaladoScheduleForRecord(employeeData, attendanceDate);

    if (calendarSchedule) {
      return await this.validateWithCalendarSchedule(record, employeeData, attendanceDate, calendarSchedule, client);
    }

    // 2. Si no hay calendario, usar horario fijo (JobScheduleEmployee)
    const fixedSchedule = this.getFixedSchedule(employeeData, attendanceDate);
    if (fixedSchedule) {
      return await this.validateWithFixedSchedule(record, employeeData, attendanceDate, fixedSchedule, client);
    }
    return null;
  }

  private static getIntercaladoScheduleForRecord(employeeData: any, attendanceDate: dayjs.Dayjs) {
    const calendars = employeeData.job_schedule_calendar || [];
    if (!calendars.length) return null;

    const schedule = calendars.find((cal: any) => {
      const checkIn = attendanceLocal(cal.check_in);
      const checkOut = attendanceLocal(cal.check_out);

      return (
        attendanceDate.isSame(checkIn) ||
        attendanceDate.isSame(checkOut) ||
        (attendanceDate.isAfter(checkIn) && attendanceDate.isBefore(checkOut))
      );
    });

    return schedule || null;
  }

  private static async validateWithCalendarSchedule(
    record: AttendanceInput,
    employeeData: any,
    attendanceDate: dayjs.Dayjs,
    schedule: any,
    client: Prisma.TransactionClient,
  ): Promise<number | null> {
    // Si es entrada, validamos retardo contra check_in/start_hour
    if (record.isEntry === 1) {
      const [startHour, startMinute] = schedule.start_hour.display_name.split(":");
      const scheduledStart = attendanceLocal(schedule.check_in)
        .hour(parseInt(startHour, 10))
        .minute(parseInt(startMinute, 10))
        .second(0).millisecond(0);

      const diffMinutes = attendanceDate.diff(scheduledStart, "minute");

      // ENTRE 16 Y 30 → retardo normal
      if (diffMinutes >= 16 && diffMinutes <= 30) {
        return await this.createLateIncident(record, employeeData, attendanceDate, INCIDENT_TYPES_ID.RETARDO, client);
      }

      // DESPUÉS DE 31 → retardo mayor
      if (diffMinutes >= 31) {
        return await this.createLateIncident(record, employeeData, attendanceDate, INCIDENT_TYPES_ID.RETARDO_MAYOR, client);
      }
    }

    // lógica específica para salidas (isEntry === 0) salida anticipada, etc.

    return null;
  }

  private static getFixedSchedule(employeeData: any, attendanceDate: dayjs.Dayjs) {
    const dayOfWeek = attendanceDate.isoWeekday();

    const schedule = employeeData.job_schedule_employee.find((s: any) => {
      const startDay = s.start_day.id;
      const endDay = s.end_day.id;
      return dayOfWeek >= startDay && dayOfWeek <= endDay;
    });

    if (!schedule) return null;

    return schedule;
  }

  private static async validateWithFixedSchedule(
    record: AttendanceInput,
    employeeData: any,
    attendanceDate: dayjs.Dayjs,
    schedule: any,
    client: Prisma.TransactionClient,
  ): Promise<number | null> {
    if (record.isEntry === 1) {
      const [startHour, startMinute] = schedule.start_hour.display_name.split(":");
      const scheduledStart = attendanceDate.hour(parseInt(startHour)).minute(parseInt(startMinute)).second(0).millisecond(0);

      const diffMinutes = attendanceDate.diff(scheduledStart, "minute");

      if (diffMinutes >= 16 && diffMinutes <= 30) {
        return await this.createLateIncident(record, employeeData, attendanceDate, INCIDENT_TYPES_ID.RETARDO, client);
      }

      if (diffMinutes >= 31) {
        return await this.createLateIncident(record, employeeData, attendanceDate, INCIDENT_TYPES_ID.RETARDO_MAYOR, client);
      }
    }

    // lógica para salidas
    return null;
  }

  // Shared by every source. Preserve existing safeguards from the tested Zlink pilot:
  // no duplicate tardiness, no automatic cancellation/approval of other incidents.
  private static async createLateIncident(
    record: AttendanceInput,
    employeeData: any,
    attendanceDate: dayjs.Dayjs,
    incidentId: number,
    client: Prisma.TransactionClient,
  ): Promise<number> {
    const day = attendanceDate.format("YYYY-MM-DD");
    const base = new Date(day + "T00:00:00Z");
    const next = new Date(+base + 86400000);
    const bounds = attendanceDayBounds(day);
    const catalog = await client.incident.findUnique({ where: { id: incidentId } });
    const status = await client.incidentStatus.findUnique({ where: { id: INCIDENT_STATUS_ID.CREADA } });
    const expectedName = incidentId === INCIDENT_TYPES_ID.RETARDO ? "retardo" : "retardo_mayor";
    if (!catalog?.active || catalog.name !== expectedName || !status?.active || status.name !== "creada") {
      throw new AttendanceReviewError("Catálogos de retardo/estado no coinciden con RH");
    }
    const related = await client.employeeIncidents.findMany({
      where: { employee_id: Number(employeeData.id), OR: [
        { start_date: { lt: next }, end_date: { gte: base } },
        { employee_incident_days: { some: { OR: [{ date: base }, { date: { gte: bounds.start, lte: bounds.end } }] } } },
      ] },
      include: { employee_incident_days: true, employee_attendance_incident: true },
    });
    const currentStates: number[] = [INCIDENT_STATUS_ID.CREADA, INCIDENT_STATUS_ID.VALIDADA, INCIDENT_STATUS_ID.APROBADA];
    const lateTypes: number[] = [INCIDENT_TYPES_ID.RETARDO, INCIDENT_TYPES_ID.RETARDO_MAYOR];
    const relevant = related.filter(i => lateTypes.includes(i.incident_id) || (i.active && currentStates.includes(i.incident_status_id)));
    if (relevant.length) {
      const i = relevant[0];
      if (relevant.length === 1 && i.active && currentStates.includes(i.incident_status_id) &&
          i.incident_id === incidentId && +i.start_date === +base && +i.end_date === +base &&
          i.employee_incident_days.length === 1 && +i.employee_incident_days[0].date === +new Date(record.dateTime) &&
          i.employee_attendance_incident.length === 0) return i.id;
      throw new AttendanceReviewError("Incidencia existente no compatible o ya vinculada: revisar");
    }
    const folio = await EmployeeIncidentsService.getFolio(client);
    if (!/^\d{6}$/.test(folio) || Number(folio) < 1) throw new AttendanceReviewError("Folio numérico inválido o agotado");
    const direccionId = employeeData.employee_ascriptions?.[0]?.direccion_id;
    const [incident] = await EmployeeIncidentsService.createEmployeeIncidents({
      folio,
      incidentId,
      description: incidentId === INCIDENT_TYPES_ID.RETARDO ? "Retardo en entrada." : "Retardo mayor (+31 minutos). Descuento de 1 día.",
      startDate: base.toISOString(),
      endDate: base.toISOString(),
      incidentDates: [record.dateTime],
      employeeId: employeeData.id,
      incidentStatusId: INCIDENT_STATUS_ID.CREADA,
      createdBy: employeeData.id,
      direccionId: direccionId ? Number(direccionId) : null,
    }, client);
    return incident.id;
  }

  static getScheduleForPersistence(employeeData: any, isEntry: number, date: Date) {
    const attendanceDate = attendanceLocal(date);

    const calendarSchedule = this.getIntercaladoScheduleForRecord(employeeData, attendanceDate);
    if (calendarSchedule) {
      return {
        jobScheduleCalendarId: calendarSchedule.id,
        jobScheduleEmployeeId: null,
      };
    }

    let fixedSchedule = this.getFixedSchedule(employeeData, attendanceDate);
    if (fixedSchedule) {
      return {
        jobScheduleEmployeeId: fixedSchedule.id,
        jobScheduleCalendarId: null,
      };
    }

    if (isEntry === 0) {
      const previousDay = attendanceDate.subtract(1, "day");
      fixedSchedule = this.getFixedSchedule(employeeData, previousDay);
      if (fixedSchedule) {
        return {
          jobScheduleEmployeeId: fixedSchedule.id,
          jobScheduleCalendarId: null,
        };
      }
    }

    return {
      jobScheduleEmployeeId: null,
      jobScheduleCalendarId: null,
    };
  }
}
