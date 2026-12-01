import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { HttpMessages } from "@/common/response/messages";
import { EmployeeIncidentsService } from "@/app/api/services/employee-incidents.service";
import type { IEmployeeIncident } from "@/app/api/employee-incidents/types";
import { ROLES } from "@/common/constants/Roles";
import { INCIDENT_STATUS_ID } from "@/common/constants/IncidentStatus";

function isTestDatabase(connection: string | undefined): boolean {
  if (!connection) return false;
  try {
    const url = new URL(connection);
    return url.protocol === "mysql:" && /(?:_test|_testing)$/i.test(
      decodeURIComponent(url.pathname.slice(1)),
    );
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

function mapToIEmployeeIncident(
  employeeId: number,
  folio: string,
  createdBy: number,
  incidentId: number,
): IEmployeeIncident {
  const first = getRandomDate(new Date("2000-01-01"), new Date("2025-01-01"));
  const second = getRandomDate(new Date("2000-01-01"), new Date("2025-01-01"));

  return {
    folio,
    employeeId,
    startDate: first <= second ? first : second,
    endDate: first <= second ? second : first,
    incidentId,
    incidentStatusId: INCIDENT_STATUS_ID.CREADA,
    description: "TEST IMPORT",
    createdBy,
    // El generador anterior solo creaba cabeceras; no simula días ni nómina.
    incidentDates: [],
  };
}

export async function POST() {
  // Generador de datos ficticios, no es un importador de incidencias reales.
  if (
    (process.env.NODE_ENV !== "development" && process.env.NODE_ENV !== "test") ||
    process.env.ENABLE_TEST_INCIDENT_IMPORT !== "true" ||
    !isTestDatabase(process.env.DATABASE_URL) ||
    (process.env.DATABASE_URL_NON_POOLING &&
      !isTestDatabase(process.env.DATABASE_URL_NON_POOLING))
  ) {
    return NextResponse.json({ message: "Not found" }, { status: 404 });
  }

  try {
    const session = await auth();
    const userId = Number(session?.user?.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    // created_by referencia Employee, no User.
    const creator = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        active: true,
        must_change_password: true,
        role: { select: { name: true, active: true } },
        employee: { select: { id: true, active: true } },
      },
    });

    if (
      !creator?.active ||
      creator.must_change_password ||
      !creator.role.active ||
      creator.role.name !== ROLES.ADMIN ||
      !creator.employee?.active
    ) {
      return NextResponse.json(
        { message: "Se requiere un administrador activo con empleado asociado." },
        { status: 403 },
      );
    }

    const [employees, incidentTypes] = await Promise.all([
      prisma.employee.findMany({
        where: { active: true },
        select: { id: true },
        orderBy: { id: "asc" },
        take: 50,
      }),
      prisma.incident.findMany({
        where: { active: true, id: { in: [1, 2, 3, 4, 5] } },
        select: { id: true },
      }),
    ]);

    if (!incidentTypes.length) {
      return NextResponse.json(
        { message: "No hay tipos de incidencia de prueba disponibles." },
        { status: 400 },
      );
    }

    let folio = Number(await EmployeeIncidentsService.getFolio());
    if (!Number.isSafeInteger(folio) || folio <= 0) {
      throw new Error("Folio inválido");
    }

    const createdEmployeesIncidents: unknown[] = [];

    for (const employee of employees) {
      const incidentId = incidentTypes[getRandomNumber(0, incidentTypes.length - 1)].id;
      const employeeMapped = mapToIEmployeeIncident(
        employee.id,
        formatFolio(folio),
        creator.employee.id,
        incidentId,
      );

      const result = await EmployeeIncidentsService.createEmployeeIncidents(employeeMapped);
      // El servicio devuelve el objeto si no hay fechas y una tupla si las hay.
      const created = Array.isArray(result) ? result[0] : result;
      createdEmployeesIncidents.push(created);
      folio += 1;
    }

    return handleHttpResponse(
      HttpResponse.success(HttpMessages.employeeIncidents.createdSuccess, {
        createdEmployeesIncidents,
      }),
    );
  } catch (error: unknown) {
    console.error("Error en el generador de incidencias de prueba:", error);
    return handleHttpResponse(
      HttpResponse.internalServerError(HttpMessages.error.internalServerError, {}),
    );
  }
}
