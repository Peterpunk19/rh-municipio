import { NextResponse, type NextRequest } from "next/server";
import { authMiddleware } from "@/middleware/authMiddleware";
import { getRoleValueById, validateDireccionAccess } from "@/common/utils";
import { ROLES } from "@/common/constants/Roles";
import { EmployeeService } from "@/app/api/services/employee.service";
import { RequestsPermissionsValidator } from "@/app/api/services/requests-permissions-validator.service";
import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { HttpMessages } from "@/common/response/messages";
import { EmployeeRequestService } from "@/app/api/services/employee-request.service";
import { formatDate } from "@/utils/formatter";
import type { RequestTemplateData } from "@/components/shared/pdfs/templates/requests/types";
import { REQUEST_TYPES_NAME } from "@/common/constants/RequestTypes";
import { logger } from "@/lib/logger";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authData = await authMiddleware();
    if (authData instanceof NextResponse) return authData;
    const role = getRoleValueById(authData.roleId);
    if (!role) {
      return handleHttpResponse(HttpResponse.failure("No autorizado", {}, 403));
    }

    const { id } = await params;
    const requestId = Number(id);
    if (!id || !/^[-]?\d+$/.test(id)) {
      const response = HttpResponse.failure(HttpMessages.employeeRequests.invalidId, {});
      return handleHttpResponse(response);
    }

    // Prisma Int uses the signed 32-bit range. Do not send invalid IDs to MySQL.
    if (!Number.isSafeInteger(requestId) || requestId <= 0 || requestId > 2147483647) {
      return handleHttpResponse(HttpResponse.notFound(HttpMessages.employeeRequests.requestNotFound, {}));
    }

    const employeeRequest = await EmployeeRequestService.getEmployeeRequestForPDF(requestId);

    if (!employeeRequest) {
      const response = HttpResponse.notFound(HttpMessages.employeeRequests.requestNotFound, {});
      return handleHttpResponse(response);
    }

    const targetEmployeeId = employeeRequest.employee.id;
    if (role === ROLES.EMPLEADO && Number(authData.employeeId) !== targetEmployeeId) {
      return handleHttpResponse(HttpResponse.failure("No autorizado para consultar esta solicitud", {}, 403));
    }

    const directionAccess = await validateDireccionAccess(
      role, authData.userId, targetEmployeeId, EmployeeService,
    );
    const canView = await RequestsPermissionsValidator.validatePermission(
      authData.roleId, employeeRequest.request.id, "can_view",
    );
    if (!directionAccess.allowed || !canView) {
      return handleHttpResponse(HttpResponse.failure("No autorizado para consultar esta solicitud", {}, 403));
    }

    if (!employeeRequest.rhDirector || !employeeRequest.requestDetail?.id) {
      const response = HttpResponse.notFound(HttpMessages.employeeRequests.incompleteDataForPDF, {});
      return handleHttpResponse(response);
    }

    const needDestinationDirector: string[] = [REQUEST_TYPES_NAME.ADSCRIPTION];
    if (needDestinationDirector.includes(employeeRequest.request.name) && !employeeRequest.destinationDirector) {
      const response = HttpResponse.notFound(HttpMessages.employeeRequests.incompleteDataForPDF, {});
      return handleHttpResponse(response);
    }

    // Dirección registrada al crear la solicitud (no la adscripción actual).
    const originalDirection = employeeRequest.requestDetail.direccion;
    const pdfData: RequestTemplateData = {
      folio: employeeRequest.folio,
      oficio: employeeRequest.oficio ?? "",
      request_date: formatDate(employeeRequest.request_date, "dd/MM/yyyy"),
      created_at: formatDate(employeeRequest.created_at, "dd/MM/yyyy"),
      employee: {
        name: employeeRequest.employee.name,
        paternal_last_name: employeeRequest.employee.paternal_last_name,
        maternal_last_name: employeeRequest.employee.maternal_last_name,
        number_employee: employeeRequest.employee.number_employee,
        rfc: employeeRequest.employee.rfc,
        curp: employeeRequest.employee.curp,
        employee_hiring:
          employeeRequest.employee.employee_hiring?.map((hiring) => ({
            direccion: originalDirection
              ? {
                display_name: originalDirection.display_name,
                secretaria: originalDirection.secretaria
                  ? {
                    display_name: originalDirection.secretaria.display_name,
                  }
                  : undefined,
              }
              : undefined,
            employee_type: hiring.employee_type
              ? {
                display_name: hiring.employee_type.display_name,
              }
              : undefined,
            category: hiring.category
              ? {
                display_name: hiring.category.display_name,
              }
              : undefined,
          })) || [],
        job_schedule_employee:
          employeeRequest.employee.job_schedule_employee?.map((jobSchedule) => ({
            start_day: jobSchedule.start_day,
            end_day: jobSchedule.end_day,
            start_hour: jobSchedule.start_hour,
            end_hour: jobSchedule.end_hour,
          })) || [],
        employee_attendance_type: {
          attendance: {
            display_name: employeeRequest.employee.employee_attendance_type?.[0]?.attendance?.display_name ?? "",
          },
        },
      },
      request: {
        name: employeeRequest.request.name,
        display_name: employeeRequest.request.display_name,
      },
      description: employeeRequest.description,
      rhDirector: employeeRequest.rhDirector,
      signatory: employeeRequest.signatory,
      destinationDirector: employeeRequest.destinationDirector,
      changeDate: formatDate(employeeRequest.changeDate, "dd/MM/yyyy"),
      leaveDate: formatDate(employeeRequest.leaveDate, "dd/MM/yyyy"),
      requestDetail: employeeRequest.requestDetail,
    };
    const response = HttpResponse.success(HttpMessages.employeeRequests.pdfDataObtainedSuccess, pdfData);
    return handleHttpResponse(response);
  } catch (error) {
    logger.error({
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    const response = HttpResponse.internalServerError(HttpMessages.employeeRequests.internalServerError, {
      details: "Error al procesar datos para PDF",
    });
    return handleHttpResponse(response);
  }
}
