import dayjs from "dayjs";
import { prisma } from "@/lib/prisma";
import { createCalendarDay } from "./createCalendar";
import { createAttendance } from "./createAttendance";

export interface IntercalatedJornada {
  startHourId: number;
  endHourId: number;
  checkIn: string;
  checkOut: string;
}

export interface GenerateIntercalatedAttendancesParams {
  employeeId: number;
  locationId: number;
  ascriptionId: number;
  attendanceTypeId: number;
  scheduleDays?: readonly string[];
  excludeDays?: readonly string[];
  jornada: IntercalatedJornada;
}

export interface IntercalatedAttendanceResult {
  date: string;
  calendarId: number;
}

function timeWithSeconds(time: string): string {
  if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return `${time}:00`;
  if (/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)) return time;
  throw new Error(`Hora inválida: ${time}`);
}

function calendarTimes(day: string, jornada: IntercalatedJornada) {
  const date = dayjs(day);
  const endDay = jornada.startHourId > jornada.endHourId
    ? date.add(1, "day").format("YYYY-MM-DD")
    : day;

  return {
    checkIn: `${day}T${timeWithSeconds(jornada.checkIn)}`,
    checkOut: `${endDay}T${timeWithSeconds(jornada.checkOut)}`,
  };
}

/** Crea únicamente el horario calendarizado usando las horas del catálogo. */
export async function createCalendarDayFromHours(
  employeeId: number,
  day: string,
  jornada: Pick<IntercalatedJornada, "startHourId" | "endHourId">,
) {
  const [startHour, endHour] = await Promise.all([
    prisma.hour.findUniqueOrThrow({ where: { id: jornada.startHourId } }),
    prisma.hour.findUniqueOrThrow({ where: { id: jornada.endHourId } }),
  ]);

  const times = calendarTimes(day, {
    ...jornada,
    checkIn: startHour.display_name,
    checkOut: endHour.display_name,
  });

  return createCalendarDay(employeeId, day, { ...jornada, ...times });
}

/**
 * Genera asistencias para horarios intercalados usando calendar days.
 *
 * @param scheduleDays Array de fechas calendarizadas (YYYY-MM-DD)
 * @param jornada Objeto con startHourId, endHourId, checkIn, checkOut
 */
export async function generateIntercalatedAttendances({
                                                        employeeId,
                                                        locationId,
                                                        ascriptionId,
                                                        attendanceTypeId,
                                                        scheduleDays = [],
                                                        excludeDays = [],
                                                        jornada,
                                                      }: GenerateIntercalatedAttendancesParams): Promise<IntercalatedAttendanceResult[]> {
  const results: IntercalatedAttendanceResult[] = [];

  for (const day of scheduleDays) {
    const { checkIn: calendarCheckIn, checkOut: calendarCheckOut } = calendarTimes(day, jornada);

    // 1️⃣ Crear siempre el Calendar Day
    const calendarDay = await createCalendarDay(employeeId, day, {
      startHourId: jornada.startHourId,
      endHourId: jornada.endHourId,
      checkIn: calendarCheckIn,
      checkOut: calendarCheckOut,
    });

    // 2️⃣ Crear asistencia SOLO si no está excluido
    if (!excludeDays.includes(day)) {
      await createAttendance(employeeId, locationId, ascriptionId, attendanceTypeId, {
        checkIn: calendarCheckIn,
        checkOut: calendarCheckOut,
        jobScheduleCalendarId: calendarDay.id,
      });
    }

    results.push({
      date: day,
      calendarId: calendarDay.id,
    });
  }

  return results;
}
