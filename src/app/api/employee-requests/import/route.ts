import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { prisma } from "@/lib/prisma";
import { ROLES } from "@/common/constants/Roles";
import { HttpMessages } from "@/common/response/messages";
import { EmployeeRequestService } from "@/app/api/services/employee-request.service";
import type { IEmployeeRequest } from "@/app/api/employee-requests/types";
import { authMiddleware } from "@/middleware/authMiddleware";
import { NextResponse } from "next/server";

function isTestDatabase(connection: string | undefined): boolean {
  if (!connection) return false;
  try {
    const url = new URL(connection);
    return url.protocol === "mysql:" && /(?:_test|_testing)$/i.test(decodeURIComponent(url.pathname.slice(1)));
  } catch {
    return false;
  }
}

function getRandomNumber(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function getRandomDate(start: Date, end: Date): string {
  return new Date(start.getTime() + Math.random() * (end.getTime() - start.getTime())).toISOString();
}

function formatFolio(folio: number): string {
  return String(folio).padStart(6, "0");
}

function mapToIEmployeeRequest(
  employeeId: number,
  folio: string,
  userId: number,
  requestId: number,
  requestStatusId: number,
  locationId: number,
): IEmployeeRequest {
  const first = getRandomDate(new Date("2000-01-01"), new Date("2025-01-01"));
  const second = getRandomDate(new Date("2000-01-01"), new Date("2025-01-01"));
  const startDate = first <= second ? first : second;
  const endDate = first <= second ? second : first;
  const baseData = {
    folio,
    oficio: "",
    description: "TEST IMPORT - Solicitud ficticia",
    requestId: requestId,
    employeeId,
    requestStatusId,
    requestDate: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    requestedById: userId,
  };
  switch (requestId) {
    case 1:
      return {
        ...baseData,
        startDate,
        endDate,
        schedule: [
          {
            startDayId: 1,
            endDayId: 5,
            startHourId: 17,
            endHourId: 33,
          },
        ],
      };
    case 2:
      return {
        ...baseData,
        startDate,
        endDate,
        locationId,
      };
    case 3:
      return {
        ...baseData,
        attendanceId: 1,
        attendanceDate: getRandomDate(new Date("2025-01-01"), new Date("2025-04-02")),
      };
    case 4:
      return {
        ...baseData,
        locationId,
      };
    default:
      throw new Error(`Tipo de solicitud de prueba no soportado: ${requestId}`);
  }
}

export async function POST() {
  // Este endpoint genera solicitudes ficticias. No utilizar en producción.
  if (
    (process.env.NODE_ENV !== "development" && process.env.NODE_ENV !== "test") ||
    process.env.ENABLE_TEST_REQUEST_IMPORT !== "true" ||
    !isTestDatabase(process.env.DATABASE_URL) ||
    (process.env.DATABASE_URL_NON_POOLING && !isTestDatabase(process.env.DATABASE_URL_NON_POOLING))
  ) {
    return NextResponse.json({ message: "Not found" }, { status: 404 });
  }

  try {
    const authResponse = await authMiddleware();
    if (authResponse instanceof NextResponse) {
      return authResponse;
    }

    const userId = Number(authResponse.userId);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const creator = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        active: true,
        must_change_password: true,
        role: { select: { name: true, active: true } },
      },
    });
    if (!creator?.active || creator.must_change_password || !creator.role.active || creator.role.name !== ROLES.ADMIN) {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    const [employees, requestTypes, status, locations] = await Promise.all([
      prisma.employee.findMany({
        where: { active: true },
        select: { id: true },
        orderBy: { id: "asc" },
        take: 10,
      }),
      prisma.request.findMany({ where: { active: true, id: { in: [1, 2, 3, 4] } }, select: { id: true } }),
      prisma.requestStatus.findFirst({ where: { active: true, name: "creada" }, select: { id: true } }),
      prisma.location.findMany({ where: { active: true, id: { in: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] } }, select: { id: true } }),
    ]);
    if (!requestTypes.length || !status || !locations.length) {
      return NextResponse.json({ message: "Faltan catálogos de solicitudes de prueba." }, { status: 400 });
    }

    let folio = Number(await EmployeeRequestService.getFolio());
    if (!Number.isSafeInteger(folio) || folio <= 0) {
      throw new Error("Folio inválido");
    }

    // El servicio devuelve registros persistidos, no el DTO IEmployeeRequest de entrada.
    const createdEmployeesRequests: unknown[] = [];
    for (const employee of employees) {
      const requestId = requestTypes[getRandomNumber(0, requestTypes.length - 1)].id;
      const locationId = locations[getRandomNumber(0, locations.length - 1)].id;
      const employeeMapped = mapToIEmployeeRequest(employee.id, formatFolio(folio), userId, requestId, status.id, locationId);
      const [created] = await EmployeeRequestService.createEmployeeRequest(employeeMapped);
      if (!created) throw new Error("El servicio no devolvió la solicitud creada");
      createdEmployeesRequests.push(created);
      folio += 1;
    }

    const response = HttpResponse.success(HttpMessages.employeeRequests.createdSuccess, {
      createdEmployeesRequests,
    });

    return handleHttpResponse(response);
  } catch (error: unknown) {
    console.error("Error en el generador de solicitudes de prueba:", error);

    const response = HttpResponse.internalServerError(HttpMessages.error.internalServerError, {});

    return handleHttpResponse(response);
  }
}
