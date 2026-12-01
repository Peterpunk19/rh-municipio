import dayjs from "dayjs";
import { createWeeklySchedule } from "./createSchedule";
import { createAttendance } from "./createAttendance";

export interface WeeklyJornada {
  weekdays: readonly number[];
  startDay: number;
  endDay: number;
  startHourId: number;
  endHourId: number;
  checkIn: string;
  checkOut: string;
}

export interface GenerateMonthlyAttendancesParams {
  employeeId: number;
  locationId?: number;
  ascriptionId?: number;
  attendanceTypeId?: number;
  year: number;
  month: number;
  untilDay: number;
  excludeDays?: readonly string[];
  jornadas: Record<string, WeeklyJornada>;
  createAttendances?: boolean;
}

export interface MonthlyAttendanceResult {
  date: string;
  scheduleId: number;
  isNightShift: boolean;
}

export interface MonthlyAttendancesResult {
  results: MonthlyAttendanceResult[];
  scheduleMap: Record<string, number>;
}

/**
 * Genera asistencias mensuales por jornadas hasta un día específico.
 *
 * @param year Año (ej: 2025)
 * @param month Mes (ej: 12)
 * @param untilDay Último día que se desea generar (ej: 15)
 * @param excludeDays Fechas en formato YYYY-MM-DD que NO deben generarse
 */
export async function generateMonthlyAttendances({
                                                   employeeId,
                                                   locationId,
                                                   ascriptionId,
                                                   attendanceTypeId,
                                                   year,
                                                   month,
                                                   untilDay,
                                                   excludeDays = [],
                                                   jornadas,
                                                   createAttendances = true,
                                                 }: GenerateMonthlyAttendancesParams): Promise<MonthlyAttendancesResult> {
  const results: MonthlyAttendanceResult[] = [];

  const attendanceContext = locationId != null && ascriptionId != null && attendanceTypeId != null
    ? { locationId, ascriptionId, attendanceTypeId }
    : null;

  if (createAttendances && !attendanceContext) {
    throw new Error("Se requiere ubicación, adscripción y tipo de asistencia para generar asistencias");
  }

  const totalDaysInMonth = dayjs(`${year}-${String(month).padStart(2, "0")}-01`).daysInMonth();
  const maxDay = Math.min(untilDay, totalDaysInMonth);

  const scheduleMap: Record<string, number> = {};

  // 1️⃣ Crear los horarios semanales (job_schedule_employee)
  for (const key of Object.keys(jornadas)) {
    const j = jornadas[key];

    const schedule = await createWeeklySchedule(employeeId, {
      startDay: j.startDay,
      endDay: j.endDay,
      startHourId: j.startHourId,
      endHourId: j.endHourId,
    });

    scheduleMap[key] = schedule.id;
  }

  if (!createAttendances || !attendanceContext) {
    return { results, scheduleMap };
  }

  // 2️⃣ Generar asistencias día por día
  for (let day = 1; day <= maxDay; day++) {
    const date = dayjs(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
    const dateStr = date.format("YYYY-MM-DD");
    const weekday = date.day();

    // ❌ Omitir días excluidos
    if (excludeDays.includes(dateStr)) continue;

    // Revisar cada jornada (lunes, miércoles, viernes, etc.)
    for (const key of Object.keys(jornadas)) {
      const j = jornadas[key];

      // Day.js usa 0 para domingo; algunos escenarios usan 7.
      if (j.weekdays.includes(weekday) || (weekday === 0 && j.weekdays.includes(7))) {
        // 🔥 Detectar turno nocturno automáticamente
        const isNightShift = j.startHourId > j.endHourId;

        const checkInDate = `${dateStr}T${j.checkIn}`;

        // Si es nocturno, la salida es al día siguiente
        const checkOutDate = isNightShift
          ? `${date.add(1, "day").format("YYYY-MM-DD")}T${j.checkOut}`
          : `${dateStr}T${j.checkOut}`;

        await createAttendance(employeeId, attendanceContext.locationId, attendanceContext.ascriptionId, attendanceContext.attendanceTypeId, {
          checkIn: checkInDate,
          checkOut: checkOutDate,
          jobScheduleEmployeeId: scheduleMap[key],
        });

        results.push({
          date: dateStr,
          scheduleId: scheduleMap[key],
          isNightShift,
        });
      }
    }
  }

  return { results, scheduleMap };
}
