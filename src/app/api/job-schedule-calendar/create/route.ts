import { NextRequest, NextResponse } from "next/server";
import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { validateRequest } from "@/common/request/validateRequest";
import { HttpMessages } from "@/common/response/messages";
import { IJobScheduleCalendar } from "@/app/api/job-schedule-calendar/create/types";
import { logger } from "@/lib/logger";
import { JobScheduleCalendarPostSchema } from "@/schemas/job-schedule-calendar";
import { EmployeeService } from "@/app/api/services/employee.service";
import { JobScheduleCalendarService } from "@/app/api/services/job-schedule-calendar.service";
import { authMiddleware } from "@/middleware/authMiddleware";

export async function POST(request: NextRequest) {
  const authResponse = await authMiddleware();
  if (authResponse instanceof NextResponse) {
    return authResponse;
  }

  const { response, data: body } = await validateRequest<IJobScheduleCalendar>(request, JobScheduleCalendarPostSchema);
  if (response) {
    return response;
  }

  if (!body) return handleHttpResponse(HttpResponse.failure(HttpMessages.error.validationFields, {}));

  try {
    const employees = await EmployeeService.getEmployeesWithAttendanceType(body.employees);

    if (employees.length === 0) {
      return handleHttpResponse(HttpResponse.failure(HttpMessages.employee.idsNotFound, {}));
    }

    const validEmployees = employees.filter((e) => e.employee_attendance_type[0]?.attendance?.name === "intercalated");

    if (validEmployees.length === 0) {
      return handleHttpResponse(
        HttpResponse.failure("Ninguno de los empleados tiene asistencia tipo INTERCALADO.", {}),
      );
    }

    const invalidEmployees = employees.filter(
      (e) => e.employee_attendance_type[0]?.attendance?.name !== "intercalated",
    );

    if (invalidEmployees.length > 0) {
      return handleHttpResponse(
        HttpResponse.failure(
          `Los siguientes empleados NO son tipo intercalado: ${invalidEmployees.map((i) => i.id).join(", ")}`,
          {},
        ),
      );
    }

    const employeeIds = validEmployees.map((employee) => Number(employee.id));
    if (employeeIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      return handleHttpResponse(HttpResponse.failure(HttpMessages.employee.idsNotFound, {}));
    }

    body.employees = employeeIds;

    const duplicated = body.schedules.map((s) => s.date).filter((date, index, arr) => arr.indexOf(date) !== index);

    if (duplicated.length > 0) {
      return handleHttpResponse(
        HttpResponse.failure(
          `No puedes enviar más de un horario para la misma fecha: ${Array.from(new Set(duplicated)).join(", ")}`,
          {},
        ),
      );
    }

    const { results, warnings, disabled } = await JobScheduleCalendarService.saveJobScheduleCalendar(
      body,
      authResponse.userId,
    );

    if ((results && results.length > 0) || (disabled && disabled > 0)) {
      return handleHttpResponse(
        HttpResponse.success(HttpMessages.jobScheduleCalendar.createdSuccess, {
          created: results,
          disabled,
          warnings: warnings.length > 0 ? warnings : null,
        }),
      );
    }

    if (warnings.length > 0) {
      return handleHttpResponse(
        HttpResponse.failure(HttpMessages.jobScheduleCalendar.notCreated, {
          created: [],
          disabled,
          warnings,
        }),
      );
    }

    return handleHttpResponse(
      HttpResponse.failure(HttpMessages.jobScheduleCalendar.notCreated, {
        created: [],
        disabled,
        warnings: null,
      }),
    );
  } catch (error: any) {
    logger.error({ error: error.message, stack: error.stack });

    const response = HttpResponse.internalServerError(HttpMessages.error.internalServerError, {
      error: HttpMessages.error.internalServerError,
    });

    return handleHttpResponse(response);
  }
}
