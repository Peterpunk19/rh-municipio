import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { HttpMessages } from "@/common/response/messages";
import { auth } from "@/auth";
import { EmployeeService } from "@/app/api/services/employee.service";
import { prisma } from "@/lib/prisma";
import { StatusCodes } from "http-status-codes";
import { getRoleValueById } from "@/common/utils";

export async function authMiddleware() {
  const session = await auth();

  if (!session?.user?.id) {
    return handleHttpResponse(HttpResponse.failure(HttpMessages.error.notAuthorized, {}, StatusCodes.UNAUTHORIZED));
  }

  const userId = Number(session.user.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    return handleHttpResponse(HttpResponse.failure(HttpMessages.error.notAuthorized, {}, StatusCodes.UNAUTHORIZED));
  }

  // Consultar la cuenta real: una sesión antigua no conserva permisos revocados.
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      active: true,
      must_change_password: true,
      role_id: true,
      role: { select: { name: true, active: true } },
    },
  });
  if (!user?.active || !user.role.active) {
    return handleHttpResponse(HttpResponse.failure(HttpMessages.error.notAuthorized, {}, StatusCodes.FORBIDDEN));
  }
  const roleId = user.role_id;
  const roleName = getRoleValueById(roleId);
  if (!roleName || roleName !== user.role.name) {
    return handleHttpResponse(HttpResponse.failure(HttpMessages.error.notAuthorized, {}, StatusCodes.FORBIDDEN));
  }

  const employee = await EmployeeService.getEmployeeByUserId(userId);

  return {
    userId,
    employeeId: employee ? employee.employee_id : null,
    roleId,
    roleName,
    mustChangePassword: user.must_change_password,
    session,
  };
}
