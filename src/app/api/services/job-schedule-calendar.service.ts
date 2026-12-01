import { prisma } from "@/lib/prisma";
import type { IJobScheduleCalendar } from "@/app/api/job-schedule-calendar/create/types";
import type { JobScheduleCalendar, Prisma } from "@prisma/client";
import type { IJobScheduleCalendarFilters } from "@/app/api/job-schedule-calendar/types";

// El campo date representa un día de calendario, almacenado a medianoche UTC.
function normalizeDate(value: string | Date): Date {
  const key = value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) {
    throw new Error("Fecha de calendario inválida");
  }
  const date = new Date(`${key}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== key) {
    throw new Error("Fecha de calendario inválida");
  }
  return date;
}

export const JobScheduleCalendarService = {
  async getJobScheduleCalendar(filters: IJobScheduleCalendarFilters) {
    const { search = null, from = null, to = null } = filters;
    const page = Number(filters.page ?? 1);
    const limit = Number(filters.limit ?? 10);

    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1) {
      throw new Error("Paginación inválida");
    }

    const skip = (page - 1) * limit;
    if (!Number.isSafeInteger(skip)) throw new Error("Paginación inválida");
    if (from && to && normalizeDate(from) > normalizeDate(to)) {
      throw new Error("Rango de fechas inválido");
    }

    const employeeWhere: Prisma.EmployeeWhereInput = {};

    if (search) {
      const terms = search.split(" ").filter(Boolean);

      employeeWhere.AND = terms.map((term: string) => ({
        OR: [
          { name: { contains: term } },
          { paternal_last_name: { contains: term } },
          { maternal_last_name: { contains: term } },
          { rfc: { contains: term } },
          { curp: { contains: term } },
          { number_employee: { contains: term } },
        ],
      }));
    }

    const [employees, total] = await Promise.all([
      prisma.employee.findMany({
        where: employeeWhere,
        skip,
        take: limit,
        orderBy: { id: "desc" },
        select: {
          id: true,
          name: true,
          paternal_last_name: true,
          maternal_last_name: true,
          number_employee: true,
          birthday: true,
          rfc: true,
          curp: true,
          gender_id: true,
          status_employee_id: true,
          active: true,
          created_at: true,
          updated_at: true,
          status_employee: true,
          gender: true,
          employee_ascriptions: {
            select: {
              id: true,
              direccion: {
                select: {
                  id: true,
                  name: true,
                  display_name: true,
                  secretaria: {
                    select: {
                      id: true,
                      name: true,
                      display_name: true,
                    },
                  },
                },
              },
            },
          },
          job_schedule_calendar: {
            where: {
              active: true,
              date: {
                ...(from && { gte: normalizeDate(from) }),
                ...(to && { lte: normalizeDate(to) }),
              },
            },
            orderBy: [{ date: "asc" }],
            select: {
              id: true,
              date: true,
              check_in: true,
              check_out: true,
              start_hour_id: true,
              end_hour_id: true,
              start_hour: {
                select: {
                  id: true,
                  display_name: true,
                },
              },
              end_hour: {
                select: {
                  id: true,
                  display_name: true,
                },
              },
            },
          },
        },
      }),

      prisma.employee.count({ where: employeeWhere }),
    ]);

    const totalPages = Math.ceil(total / limit);

    return {
      data: employees,
      total,
      totalPages,
      currentPage: page,
    };
  },

  async saveJobScheduleCalendar(payload: IJobScheduleCalendar, createdById: number) {
    const { employees, schedules, from, to } = payload;

    return prisma.$transaction(async (tx) => {
      const results: JobScheduleCalendar[] = [];
      const warnings: string[] = [];
      let disabled = 0;

      if ((!schedules || schedules.length === 0) && from && to) {
        const minDate = normalizeDate(from);
        const maxDate = normalizeDate(to);
        if (minDate > maxDate) throw new Error("Rango de fechas inválido");
        for (const employeeId of employees) {
          const existing = await tx.jobScheduleCalendar.findMany({
            where: {
              employee_id: Number(employeeId),
              active: true,
              date: {
                gte: minDate,
                lte: maxDate,
              },
            },
          });

          for (const schedule of existing) {
            const usedInAttendance = await tx.employeeAttendance.findFirst({
              where: { job_schedule_calendar_id: schedule.id, active: true },
              select: { id: true },
            });
            if (usedInAttendance) {
              warnings.push(`No se puede desactivar la fecha ${schedule.date.toISOString()} (ID ${schedule.id}) porque ya tiene asistencia registrada`);
              continue;
            }

            await tx.jobScheduleCalendar.update({
              where: { id: schedule.id },
              data: { active: false },
            });
            disabled++;
          }
        }

        return { results, warnings, disabled };
      }

      if (!schedules || schedules.length === 0) {
        throw new Error("Proporciona horarios o un rango completo para desactivarlos");
      }

      const hourIds = schedules.flatMap((s) => [Number(s.startHourId), Number(s.endHourId)]);

      const hoursCatalog = await tx.hour.findMany({
        where: { id: { in: hourIds } },
      });

      const getHourFromId = (id: string | number) => {
        const h = hoursCatalog.find((x) => x.id === Number(id));
        return h?.display_name;
      };

      const payloadDates = schedules.map((s) => normalizeDate(s.date).getTime());
      let minDate = new Date(Math.min(...payloadDates));
      let maxDate = new Date(Math.max(...payloadDates));

      if (from) {
        const fromDate = normalizeDate(from);
        if (fromDate < minDate) minDate = fromDate;
      }
      if (to) {
        const toDate = normalizeDate(to);
        if (toDate > maxDate) maxDate = toDate;
      }

      const scheduleDates = schedules.map((s) => normalizeDate(s.date).toISOString().slice(0, 10));
      const datesToKeep = new Set(scheduleDates);
      if (datesToKeep.size !== scheduleDates.length) {
        throw new Error("Hay fechas de horario duplicadas");
      }
      if (from && to && normalizeDate(from) > normalizeDate(to)) {
        throw new Error("Rango de fechas inválido");
      }

      for (const employeeId of employees) {
        const existing = await tx.jobScheduleCalendar.findMany({
          where: {
            employee_id: Number(employeeId),
            active: true,
            date: {
              gte: minDate,
              lte: maxDate,
            },
          },
        });

        const datesToDisable = existing.filter((e) => {
          const dateStr = e.date.toISOString().split("T")[0];
          return !datesToKeep.has(dateStr);
        });

        for (const old of datesToDisable) {
          const usedInAttendance = await tx.employeeAttendance.findFirst({
            where: {
              job_schedule_calendar_id: old.id,
              active: true,
            },
          });

          if (usedInAttendance) {
            const msg = `No se puede desactivar la fecha ${old.date.toISOString()} (ID ${old.id}) porque ya tiene asistencia registrada`;
            warnings.push(msg);
            continue;
          }

          await tx.jobScheduleCalendar.update({
            where: { id: old.id },
            data: { active: false },
          });
          disabled++;
        }

        for (const c of schedules) {
          const { startHourId, endHourId } = c;
          const baseDate = normalizeDate(c.date);
          const date = baseDate.toISOString().slice(0, 10);

          const startHour = getHourFromId(startHourId);
          const endHour = getHourFromId(endHourId);

          if (!startHour || !endHour) {
            throw new Error(`HourId inválido: ${startHourId} o ${endHourId}`);
          }

          const checkIn = new Date(`${date}T${startHour}`);
          let checkOut = new Date(`${date}T${endHour}`);

          if (Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) {
            throw new Error(`Hora inválida para la fecha ${date}`);
          }

          if (checkOut < checkIn) {
            checkOut.setDate(checkOut.getDate() + 1);
          }

          const prev = existing.find((e) => e.date.toISOString().split("T")[0] === date);

          const isSame =
            prev &&
            prev.check_in.toISOString() === checkIn.toISOString() &&
            prev.check_out.toISOString() === checkOut.toISOString();

          if (isSame) {
            continue;
          }

          if (prev) {
            const usedInAttendance = await tx.employeeAttendance.findFirst({
              where: {
                job_schedule_calendar_id: prev.id,
                active: true,
              },
            });

            if (usedInAttendance) {
              const msg = `No se puede modificar la fecha ${date} porque ya tiene asistencias registradas. Se mantiene la configuración anterior.`;
              warnings.push(msg);
              continue;
            }

            await tx.jobScheduleCalendar.update({
              where: { id: prev.id },
              data: { active: false },
            });
          }

          const insert = await tx.jobScheduleCalendar.create({
            data: {
              employee_id: Number(employeeId),
              date: baseDate,
              check_in: checkIn,
              check_out: checkOut,
              start_hour_id: Number(startHourId),
              end_hour_id: Number(endHourId),
              active: true,
              created_by_id: createdById,
            },
          });

          results.push(insert);
        }
      }

      return { results, warnings, disabled };
    });
  },
};
