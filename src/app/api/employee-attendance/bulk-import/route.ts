import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { EmployeeService } from "@/app/api/services/employee.service";
import { HttpMessages } from "@/common/response/messages";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import type { Prisma, ZlinkEvent } from "@prisma/client";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { EmployeeAttendanceService } from "@/app/api/services/employee-attendance.service";
import { validateRequest } from "@/common/request/validateRequest";
import { EmployeeAttendanceBulkInsertSchema } from "@/schemas/employee-attendance";
import { requireAttendanceImporter } from "@/lib/production-guards";
import { AttendanceValidator, AttendanceReviewError } from "@/app/api/common/attendance-validator.service";
import { attendanceBoundsForInstant } from "@/utils/attendance-timezone";
import { normalizeZlinkEvents, summarizePlan, ZlinkReview } from "@/app/api/common/zlink-attendance-normalizer.mjs";

// Existing import contract remains unchanged. Zlink sends references instead of isEntry.
interface AttendanceRequest {
  id: number;
  numberEmployee: string;
  dateTime: string;
  isEntry: number;
}
interface AttendanceResponse extends AttendanceRequest {
  status: "success" | "error";
  attendanceId?: number;
  incidentId?: number | null;
  errorMessage?: string;
}
type NormalizedRecord = Omit<AttendanceRequest, "id"> & { id: number | string };
type ImportEmployee = {
  id: number;
  employee_ascriptions: { id: number }[];
  employee_location: { id: number }[];
  employee_attendance_type: { id: number; attendance?: { name: string } | null }[];
};
const transactionOptions = { isolationLevel: "Serializable" as const, timeout: 15000, maxWait: 5000 };

// SINGLE business/persistence path, shared by traditional imports and normalized Zlink events.
// No incidence is committed separately from its attendance.
async function importAttendanceRecord(
  tx: Prisma.TransactionClient,
  record: NormalizedRecord,
  employee: ImportEmployee | undefined | null,
  createdById: number,
  expected?: { attendanceId: number | null; scheduleId: number },
) {
  const { numberEmployee, isEntry, dateTime } = record;
  const timestamp = new Date(dateTime);
  if (isNaN(timestamp.getTime())) throw new AttendanceReviewError(HttpMessages.employeeAttendance.invalidFormatDate);
  if (!employee) throw new AttendanceReviewError(HttpMessages.employee.idNotFound);
  const type = employee.employee_attendance_type[0]?.attendance?.name;
  if (typeof type !== "string" || !["digital_clock", "intercalated"].includes(type)) {
    throw new AttendanceReviewError(HttpMessages.employeeAttendanceType.notValid);
  }
  if (!employee.employee_ascriptions.length) throw new AttendanceReviewError(HttpMessages.employeeAscription.notFound);
  if (!employee.employee_location.length) throw new AttendanceReviewError(HttpMessages.employeeLocation.notFound);
  if (!employee.employee_attendance_type.length) throw new AttendanceReviewError(HttpMessages.employeeAttendanceType.notFound);
  const [ascription, location, attendanceType] = [employee.employee_ascriptions[0], employee.employee_location[0], employee.employee_attendance_type[0]];

  const shouldSave = await AttendanceValidator.shouldSaveAttendance(numberEmployee, isEntry, dateTime, tx);
  if (!shouldSave) throw new AttendanceReviewError("Ya existe un registro con esta fecha");
  const existing = isEntry === 1
    ? await EmployeeAttendanceService.findMatchingRecordForCheckIn(numberEmployee, timestamp, tx)
    : expected
      ? (expected.attendanceId == null ? null : await tx.employeeAttendance.findUnique({ where: { id: expected.attendanceId } }))
      : await EmployeeAttendanceService.findMatchingRecordForCheckOut(numberEmployee, timestamp, tx);
  // Zlink normalization selected an exact linked attendance. Never silently use another row.
  if (expected && (existing?.id ?? null) !== expected.attendanceId) {
    throw new AttendanceReviewError("La asistencia seleccionada por el importador no coincide con el marcaje Zlink");
  }
  if (expected && isEntry === 0 && (!existing?.active || existing.employee_id !== employee.id || existing.job_schedule_employee_id !== expected.scheduleId || existing.job_schedule_calendar_id != null || !existing.check_in || existing.check_out || +existing.check_in >= +timestamp)) {
    throw new AttendanceReviewError("Salida sin entrada confirmada o asistencia ya cerrada");
  }
  const scheduleInfo = !existing ? AttendanceValidator.getScheduleForPersistence(employee, isEntry, timestamp) : null;
  if (expected && !existing && (scheduleInfo?.jobScheduleEmployeeId !== expected.scheduleId || scheduleInfo?.jobScheduleCalendarId != null)) {
    throw new AttendanceReviewError("El horario de persistencia no coincide con el horario clasificado");
  }
  // The existing validator is the only place that determines lateness and creates incidents.
  const incidentId = await AttendanceValidator.validateAttendance(record, employee, tx);
  if (existing) {
    const saved = isEntry === 1
      ? await EmployeeAttendanceService.updateAttendanceCheckIn(existing.id, timestamp, incidentId, tx)
      : await EmployeeAttendanceService.updateAttendanceCheckOut(existing.id, timestamp, tx);
    return { attendanceId: saved.id, incidentId };
  }
  const saved = await EmployeeAttendanceService.createSingleAttendance({
    employee_id: employee.id,
    check_in: isEntry === 1 ? timestamp : null,
    check_out: isEntry === 0 ? timestamp : null,
    active: true,
    created_by_id: createdById,
    employee_ascription_id: ascription.id,
    employee_location_id: location.id,
    employee_attendance_type_id: attendanceType.id,
    employee_incident_id: incidentId,
    description: isEntry === 1 ? "Entrada registrada" : "Salida registrada",
    job_schedule_employee_id: scheduleInfo?.jobScheduleEmployeeId ?? null,
    job_schedule_calendar_id: scheduleInfo?.jobScheduleCalendarId ?? null,
  }, tx);
  return { attendanceId: saved.id, incidentId };
}

// Request metadata is not authoritative. The original punch and employee are read from MySQL.
interface ZlinkInput {
  source: "zlink";
  eventIds: string[];
  companyId: string;
  database: string;
  dbPort: string;
  apply: boolean;
  locationId?: number | null;
  terminalSn?: string | null;
}
function isZlinkInput(value: unknown): value is ZlinkInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Partial<ZlinkInput>;
  return v.source === "zlink" && Array.isArray(v.eventIds) && v.eventIds.length >= 1 && v.eventIds.length <= 1000 &&
    v.eventIds.every(id => typeof id === "string" && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= BigInt("9223372036854775807")) &&
    new Set(v.eventIds).size === v.eventIds.length && typeof v.companyId === "string" && typeof v.database === "string" &&
    typeof v.dbPort === "string" && typeof v.apply === "boolean" &&
    (v.locationId == null || (Number.isInteger(v.locationId) && v.locationId > 0 && v.locationId <= 2147483647)) &&
    (v.terminalSn == null || (typeof v.terminalSn === "string" && /^[A-Za-z0-9_.-]{1,191}$/.test(v.terminalSn)));
}
function localDatabase() {
  try {
    const url = new URL(process.env.DATABASE_URL ?? "");
    const port = url.port || "3306";

    const isLocal = [
      "localhost",
      "127.0.0.1",
      "[::1]",
    ].includes(url.hostname);

    const isDocker =
      url.hostname === "mysql" &&
      port === "3306";

    if (url.protocol !== "mysql:") return null;

    // Bloquear el túnel hacia AWS.
    if (port === "3309") return null;

    // Permitir MySQL local o Docker.
    if (!isLocal && !isDocker) return null;

    return url;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const importer = await requireAttendanceImporter(request);
    if (importer instanceof NextResponse) return importer;
    const raw: unknown = await request.clone().json().catch(() => null);

    // Only the INPUT is different. Both formats invoke importAttendanceRecord above.
    if (raw && typeof raw === "object" && !Array.isArray(raw) && "source" in raw && raw.source === "zlink") {
      if (!request.headers.has("x-attendance-import-key")) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
      const db = localDatabase(), companyId = process.env.ZLINK_COMPANY_ID;
      if (!db || !companyId || process.env.ZLINK_ATTENDANCE_API_ENABLED !== "true") {
        return NextResponse.json({ message: "Integración Zlink local deshabilitada" }, { status: 503 });
      }
      if (!isZlinkInput(raw) || raw.companyId !== companyId || raw.database !== db.pathname || raw.dbPort !== (db.port || "3306")) {
        return NextResponse.json({ message: "Solicitud Zlink inválida o destino distinto" }, { status: 400 });
      }
      try {
        const result = await prisma.$transaction(async tx => {
          const actor = await tx.user.findUnique({ where: { id: importer.userId }, include: { role: true } });
          if (!actor?.active || actor.must_change_password || !actor.role?.active || actor.role.name !== "admin") {
            throw new ZlinkReview("Usuario importador no autorizado");
          }
          const plan = await normalizeZlinkEvents(tx, { companyId, eventIds: raw.eventIds, terminalSn: raw.terminalSn, locationId: raw.locationId });
          const summary = summarizePlan(plan);
          // Preview is classification only; validateAttendance creates incidents and must not run in dry-run.
          if (plan.status !== "READY" || !raw.apply) return summary;
          let attendanceId = plan.attendance?.id ?? null;
          const incidents: number[] = [];
          const mark = async (event: ZlinkEvent, status: "PROCESSED" | "DUPLICATE", dir: 0 | 1) => {
            if (attendanceId == null) throw new ZlinkReview("No se confirmó asistencia para el evento");
            const changed = await tx.zlinkEvent.updateMany({
              where: { id: event.id, source: "zkbio_zlink", companyId, processingStatus: "PENDING", employeeAttendanceId: null },
              data: { processingStatus: status, resolvedIsEntry: dir, employeeAttendanceId: attendanceId,
                processedAt: new Date(), processingReason: status === "DUPLICATE" ? "DUPLICATE_NEAR_CONFIRMED_PUNCH" : dir === 1 ? "REALTIME_ENTRY" : "REALTIME_EXIT" },
            });
            if (changed.count !== 1) throw new ZlinkReview("El evento cambió durante el procesamiento");
          };
          // isEntry is an INTERNAL value from the normalizer, never a field supplied by Zlink.
          for (const [event, dir] of [[plan.entry, 1], [plan.exit, 0]] as const) {
            if (!event) continue;
            const saved = await importAttendanceRecord(tx, { id: String(event.id), numberEmployee: event.employeeCode,
              dateTime: event.punchTimeUtc.toISOString(), isEntry: dir }, plan.employee, importer.userId,
              { attendanceId, scheduleId: plan.scheduleId });
            attendanceId = saved.attendanceId;
            if (saved.incidentId != null) incidents.push(saved.incidentId);
            await mark(event, "PROCESSED", dir);
          }
          for (const duplicate of plan.duplicates) await mark(duplicate.event, "DUPLICATE", duplicate.dir);
          return { ...summary, status: "APPLIED", attendanceId, incidentIds: incidents };
        }, transactionOptions);
        return NextResponse.json({ success: true, responseObject: result });
      } catch (error) {
        if (error instanceof ZlinkReview || error instanceof AttendanceReviewError) {
          return NextResponse.json({ success: true, responseObject: { status: "REVIEW", reason: error.message } });
        }
        throw error; // no transaction success or event acknowledgement on unexpected errors
      }
    }

    // Existing array schema for traditional bulk-import clients. No contract change.
    const validatedRequest = await validateRequest<AttendanceRequest[]>(request, EmployeeAttendanceBulkInsertSchema);
    if (validatedRequest.response) return validatedRequest.response;
    const body = validatedRequest.data;
    if (!body || !Array.isArray(body)) return handleHttpResponse(HttpResponse.failure(HttpMessages.error.invalidRequest, {}));
    if (body.length === 0 || body.length > 1000) return NextResponse.json({ message: "El lote debe contener entre 1 y 1000 checadas" }, { status: 400 });
    if (body.some(record => record.isEntry !== 0 && record.isEntry !== 1)) return NextResponse.json({ message: "isEntry debe ser 0 o 1" }, { status: 400 });
    const employeeNumbers = Array.from(new Set(body.map(emp => String(emp.numberEmployee))));
    const timestamps = body.map(r => new Date(r.dateTime)).filter(d => !isNaN(d.getTime()));
    if (!timestamps.length) return handleHttpResponse(HttpResponse.failure(HttpMessages.employeeAttendance.invalidDates, {}));
    const minTime = Math.min(...timestamps.map(d => d.getTime())), maxTime = Math.max(...timestamps.map(d => d.getTime()));
    if (maxTime - minTime > 31 * 24 * 60 * 60 * 1000) return NextResponse.json({ message: "El lote no puede abarcar más de 31 días" }, { status: 400 });
    const employees = await EmployeeService.getEmployeesForBulkAttendance(employeeNumbers, {
      from: attendanceBoundsForInstant(new Date(minTime), -1).start,
      to: attendanceBoundsForInstant(new Date(maxTime), 1).end,
    });
    const processedRecords: AttendanceResponse[] = [];
    for (const record of body) {
      const responseRecord: AttendanceResponse = { ...record, status: "success" };
      try {
        const employee = employees.find(e => e.number_employee === record.numberEmployee);
        const saved = await prisma.$transaction(tx => importAttendanceRecord(tx, record, employee, importer.userId), transactionOptions);
        Object.assign(responseRecord, saved);
      } catch (error) {
        logger.error(error instanceof Error ? error : { error });
        responseRecord.status = "error";
        responseRecord.errorMessage = error instanceof AttendanceReviewError ? error.message : "No se pudo procesar la checada";
      }
      processedRecords.push(responseRecord);
    }
    return handleHttpResponse(HttpResponse.success(HttpMessages.employeeAttendance.processed, processedRecords));
  } catch (error) {
    logger.error(error instanceof Error ? error : { error: "Unknown error" });
    return handleHttpResponse(HttpResponse.internalServerError(HttpMessages.error.internalServerError, {}));
  }
}
