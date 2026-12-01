import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { EmployeeService } from "@/app/api/services/employee.service";
import { HttpMessages } from "@/common/response/messages";
import { logger } from "@/lib/logger";
import type { NextRequest } from "next/server";
import { EmployeeAttendanceService } from "@/app/api/services/employee-attendance.service";
import { validateRequest } from "@/common/request/validateRequest";
import { EmployeeAttendanceBulkInsertSchema } from "@/schemas/employee-attendance";
import { requireAttendanceImporter } from "@/lib/production-guards";
import { NextResponse } from "next/server";
import { AttendanceValidator } from "@/app/api/common/attendance-validator.service";

interface AttendanceRequest {
  id: number;
  numberEmployee: string;
  dateTime: string;
  isEntry: number;
}

interface AttendanceResponse extends AttendanceRequest {
  status: "success" | "error";
  errorMessage?: string;
}

export async function POST(request: NextRequest) {
  try {
    const importer = await requireAttendanceImporter(request);
    if (importer instanceof NextResponse) return importer;

    const validatedRequest = await validateRequest<AttendanceRequest[]>(request, EmployeeAttendanceBulkInsertSchema);
    if (validatedRequest.response) return validatedRequest.response;

    const body = validatedRequest.data;
    if (!body || !Array.isArray(body)) {
      return handleHttpResponse(HttpResponse.failure(HttpMessages.error.invalidRequest, {}));
    }

    if (body.length === 0 || body.length > 1000) {
      return NextResponse.json({ message: "El lote debe contener entre 1 y 1000 checadas" }, { status: 400 });
    }
    if (body.some((record) => record.isEntry !== 0 && record.isEntry !== 1)) {
      return NextResponse.json({ message: "isEntry debe ser 0 o 1" }, { status: 400 });
    }

    const employeeNumbers = Array.from(new Set(body.map((emp) => String(emp.numberEmployee))));

    const timestamps = body.map((r) => new Date(r.dateTime)).filter((d) => !isNaN(d.getTime()));

    if (!timestamps.length) {
      return handleHttpResponse(HttpResponse.failure(HttpMessages.employeeAttendance.invalidDates, {}));
    }

    const minTime = Math.min(...timestamps.map((d) => d.getTime()));
    const maxTime = Math.max(...timestamps.map((d) => d.getTime()));

    if (maxTime - minTime > 31 * 24 * 60 * 60 * 1000) {
      return NextResponse.json({ message: "El lote no puede abarcar más de 31 días" }, { status: 400 });
    }

    const minDate = new Date(minTime);
    const maxDate = new Date(maxTime);

    const from = new Date(minDate);
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - 1);

    const to = new Date(maxDate);
    to.setHours(23, 59, 59, 999);
    to.setDate(to.getDate() + 1);

    const employees = await EmployeeService.getEmployeesForBulkAttendance(employeeNumbers, {
      from,
      to,
    });

    const createdById = importer.userId;
    const processedRecords: AttendanceResponse[] = [];

    for (const record of body) {
      const responseRecord: AttendanceResponse = {
        ...record,
        status: "success",
      };

      try {
        const { numberEmployee, isEntry, dateTime } = record;
        const timestamp = new Date(dateTime);

        if (isNaN(timestamp.getTime())) {
          throw new Error(HttpMessages.employeeAttendance.invalidFormatDate);
        }

        const employee = employees.find((e) => e.number_employee === numberEmployee);
        if (!employee) {
          throw new Error(HttpMessages.employee.idNotFound);
        }

        const allowedTypes = ["digital_clock", "intercalated"];
        const type = employee.employee_attendance_type[0]?.attendance?.name;

        if (typeof type !== "string" || !allowedTypes.includes(type)) {
          responseRecord.status = "error";
          responseRecord.errorMessage = HttpMessages.employeeAttendanceType.notValid;
          processedRecords.push(responseRecord);
          continue;
        }
        if (!employee.employee_ascriptions.length) {
          responseRecord.status = "error";
          responseRecord.errorMessage = HttpMessages.employeeAscription.notFound;
          processedRecords.push(responseRecord);
          continue;
        }

        if (!employee.employee_location.length) {
          responseRecord.status = "error";
          responseRecord.errorMessage = HttpMessages.employeeLocation.notFound;
          processedRecords.push(responseRecord);
          continue;
        }

        if (!employee.employee_attendance_type.length) {
          responseRecord.status = "error";
          responseRecord.errorMessage = HttpMessages.employeeAttendanceType.notFound;
          processedRecords.push(responseRecord);
          continue;
        }

        const [ascription, location, attendanceType] = [
          employee.employee_ascriptions[0],
          employee.employee_location[0],
          employee.employee_attendance_type[0],
        ];

        const shouldSave = await AttendanceValidator.shouldSaveAttendance(numberEmployee, isEntry, dateTime);

        if (!shouldSave) {
          responseRecord.status = "error";
          responseRecord.errorMessage = "Ya existe un registro con esta fecha";
          processedRecords.push(responseRecord);
          continue;
        }

        let existingRecord = null;
        if (isEntry === 1) {
          existingRecord = await EmployeeAttendanceService.findMatchingRecordForCheckIn(numberEmployee, timestamp);
        } else {
          existingRecord = await EmployeeAttendanceService.findMatchingRecordForCheckOut(numberEmployee, timestamp);
        }

        const incidentId = await AttendanceValidator.validateAttendance(record, employee);

        if (existingRecord) {
          if (isEntry === 1) {
            await EmployeeAttendanceService.updateAttendanceCheckIn(existingRecord.id, timestamp, incidentId);
          } else {
            await EmployeeAttendanceService.updateAttendanceCheckOut(existingRecord.id, timestamp);
          }
        } else {
          const scheduleInfo = AttendanceValidator.getScheduleForPersistence(employee, isEntry, timestamp);

          const attendanceData = {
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
            job_schedule_employee_id: scheduleInfo.jobScheduleEmployeeId,
            job_schedule_calendar_id: scheduleInfo.jobScheduleCalendarId,
          };

          await EmployeeAttendanceService.createSingleAttendance(attendanceData);
        }
      } catch (error) {
        logger.error(error instanceof Error ? error : { error });
        responseRecord.status = "error";
        const message = error instanceof Error ? error.message : "";
        responseRecord.errorMessage =
          message === HttpMessages.employeeAttendance.invalidFormatDate || message === HttpMessages.employee.idNotFound
            ? message
            : "No se pudo procesar la checada";
      }

      processedRecords.push(responseRecord);
    }

    return handleHttpResponse(HttpResponse.success(HttpMessages.employeeAttendance.processed, processedRecords));
  } catch (error) {
    logger.error(error instanceof Error ? error : { error: "Unknown error" });
    return handleHttpResponse(HttpResponse.internalServerError(HttpMessages.error.internalServerError, {}));
  }
}
