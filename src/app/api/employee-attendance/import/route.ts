import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { prisma } from "@/lib/prisma";
import { isEnabledTestEnvironment, notFound, requireActiveAdmin } from "@/lib/production-guards";
import type { EmployeeAttendance } from "@prisma/client";
import { EmployeeService } from "@/app/api/services/employee.service";
import { HttpMessages } from "@/common/response/messages";
import { EmployeeAttendanceService } from "@/app/api/services/employee-attendance.service";
import { EmployeeLocationService } from "@/app/api/services/employee-location.service";
import { EmployeeAttendanceTypeService } from "@/app/api/services/employee-attendance-type.service";
import { getRandomDate, getRandomElement } from "@/common/utils";
import { StatusCodes } from "http-status-codes";
import { logger } from "@/lib/logger";
import { CatalogsService } from "@/app/api/services/catalogs.service";
import { NextResponse, type NextRequest } from "next/server";

export async function POST(request: NextRequest) {
  // Este endpoint genera datos ficticios: no es una importación real de checadas.
  if (!isEnabledTestEnvironment(process.env.ENABLE_TEST_ATTENDANCE_IMPORT)) return notFound();

  try {
    const authResponse = await requireActiveAdmin();
    if (authResponse instanceof NextResponse) return authResponse;
    const body = await request.json();
    const createdEmployeesAttendance: EmployeeAttendance[] = [];
    const createdById = authResponse.userId;

    const employeeId =
      body.employee_id === undefined || body.employee_id === null || body.employee_id === ""
        ? null
        : Number(body.employee_id);

    if (employeeId !== null && (!Number.isSafeInteger(employeeId) || employeeId < 1)) {
      return NextResponse.json({ message: "ID de empleado inválido" }, { status: 400 });
    }

    const employees = await prisma.employee.findMany({
      where: { active: true, ...(employeeId === null ? {} : { id: employeeId }) },
      orderBy: { id: "asc" },
      take: 1000,
      include: {
        employee_location: { where: { active: true }, orderBy: { id: "desc" }, take: 1 },
        employee_attendance_type: { where: { active: true }, orderBy: { id: "desc" }, take: 1 },
        employee_hiring: { where: { active: true }, orderBy: { id: "desc" }, take: 1 },
        employee_ascriptions: { where: { active: true }, orderBy: { id: "desc" }, take: 1 },
      },
    });

    if (!employees.length) {
      const response = HttpResponse.failure(HttpMessages.employeeAttendance.notFound, {
        data: [],
        total: 0,
        totalPages: 0,
        currentPage: 1,
      });
      return handleHttpResponse(response);
    }

    const [catalogLocation, catalogAttendance, catalogCategory, catalogEmployeeType, catalogDireccion] =
      await Promise.all([
        CatalogsService.getLocations(),
        CatalogsService.getAttendance(),
        CatalogsService.getCategory(),
        CatalogsService.getEmployeeTypes(),
        CatalogsService.getDirecciones(),
      ]);

    const randomLocation = getRandomElement(catalogLocation);
    const randomAttendance = getRandomElement(catalogAttendance);
    const randomCategory = getRandomElement(catalogCategory);
    const randomEmployeeType = getRandomElement(catalogEmployeeType);
    const randomDireccion = getRandomElement(catalogDireccion);

    const fromDate = body.from ? new Date(body.from) : null;
    const toDate = body.to ? new Date(body.to) : null;

    if (
      (fromDate && Number.isNaN(fromDate.getTime())) ||
      (toDate && Number.isNaN(toDate.getTime())) ||
      Boolean(fromDate) !== Boolean(toDate) ||
      (fromDate && toDate && fromDate > toDate)
    ) {
      return NextResponse.json({ message: "Rango de fechas inválido" }, { status: 400 });
    }

    if (fromDate && toDate && toDate.getTime() - fromDate.getTime() > 31 * 24 * 60 * 60 * 1000) {
      return NextResponse.json({ message: "El rango de prueba no puede superar 31 días" }, { status: 400 });
    }
    if (fromDate) fromDate.setHours(0, 0, 0, 0);
    if (toDate) toDate.setHours(0, 0, 0, 0);

    const workStartHour = 8;
    const workShiftLengthInHours = 8;

    for (const employeeData of employees) {
      let employeeLocationId: number;

      if (!employeeData.employee_location[0]?.id) {
        const employeeLocation = await EmployeeLocationService.createEmployeeLocation({
          employeeId: employeeData.id,
          locationId: randomLocation.id,
          active: true,
          createdBy: createdById,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });

        employeeLocationId = employeeLocation[0].id;
      } else {
        employeeLocationId = employeeData.employee_location[0].id;
      }

      let employeeAttendanceTypeId: number;
      if (!employeeData.employee_attendance_type[0]?.id) {
        const employeeAttendanceType = await EmployeeAttendanceTypeService.createEmployeeAttendanceType({
          employeeId: employeeData.id,
          attendanceId: randomAttendance.id,
          active: true,
          createdBy: createdById,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        employeeAttendanceTypeId = employeeAttendanceType[0].id;
      } else {
        employeeAttendanceTypeId = employeeData.employee_attendance_type[0].id;
      }

      if (!employeeData.employee_hiring[0]?.id) {
        await EmployeeService.createEmployeeHiring({
          employeeId: employeeData.id,
          startJobDate: new Date().toISOString(),
          endJobDate: new Date().toISOString(),
          categoryId: randomCategory.id,
          employeeTypeId: randomEmployeeType.id,
          direccionId: randomDireccion.id,
        });
      }

      // Volver a consultar: la contratación anterior pudo crear una nueva adscripción.
      const ascription = await prisma.employeeAscriptions.findFirst({
        where: { employee_id: employeeData.id, active: true },
        orderBy: { id: "desc" },
        select: { id: true },
      });

      if (!ascription) {
        return NextResponse.json(
          { message: `El empleado ${employeeData.id} no tiene adscripción activa` },
          { status: 409 },
        );
      }

      const employeeAscriptionId = ascription.id;

      if (fromDate && toDate) {
        for (let date = new Date(fromDate); date <= toDate; date.setDate(date.getDate() + 1)) {
          const checkInDateTime = new Date(date);
          checkInDateTime.setHours(workStartHour, 0, 0, 0);

          const checkOutDateTime = new Date(checkInDateTime);
          checkOutDateTime.setHours(checkInDateTime.getHours() + workShiftLengthInHours);

          const [attendance] = await EmployeeAttendanceService.createEmployeeAttendance({
            checkIn: checkInDateTime.toISOString(),
            checkOut: checkOutDateTime.toISOString(),
            employeeId: employeeData.id,
            employeeAscriptionId: employeeAscriptionId,
            employeeLocationId: employeeLocationId,
            employeeAttendanceTypeId: employeeAttendanceTypeId,
            createdById: createdById,
            active: true,
            description: "Asistencia generada automaticamente",
          });

          if (!attendance) {
            const response = HttpResponse.failure(
              HttpMessages.employeeAttendance.notCreated,
              {},
              StatusCodes.NOT_FOUND,
            );
            return handleHttpResponse(response);
          }

          createdEmployeesAttendance.push(attendance);
        }
      } else {
        const randomBaseDate = new Date(getRandomDate(new Date("2025-01-01"), new Date()));
        randomBaseDate.setHours(0, 0, 0, 0);

        const workStartHour = 8;
        const workShiftLengthInHours = 8;

        const checkInDateTime = new Date(randomBaseDate);
        checkInDateTime.setHours(workStartHour, 0, 0, 0);

        const checkOutDateTime = new Date(checkInDateTime);
        checkOutDateTime.setHours(checkInDateTime.getHours() + workShiftLengthInHours);

        const [employee] = await EmployeeAttendanceService.createEmployeeAttendance({
          checkIn: checkInDateTime.toISOString(),
          checkOut: checkOutDateTime.toISOString(),
          employeeId: employeeData.id,
          employeeAscriptionId: employeeAscriptionId,
          employeeLocationId: employeeLocationId,
          employeeAttendanceTypeId: employeeAttendanceTypeId,
          createdById: createdById,
          active: true,
          description: "Asistencia generada automaticamente",
        });

        if (!employee) {
          const response = HttpResponse.failure(HttpMessages.employeeAttendance.notCreated, {}, StatusCodes.NOT_FOUND);
          return handleHttpResponse(response);
        }
        createdEmployeesAttendance.push(employee);
      }
    }

    const response = HttpResponse.success(HttpMessages.employeeAttendance.createdSuccess, {
      createdEmployeesAttendance,
    });

    return handleHttpResponse(response);
  } catch (error: any) {
    logger.error({ error: error.message, stack: error.stack });
    const response = HttpResponse.internalServerError(HttpMessages.error.internalServerError, {
      error: HttpMessages.error.internalServerError,
    });
    return handleHttpResponse(response);
  }
}
