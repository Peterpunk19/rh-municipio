import { NextResponse, type NextRequest } from "next/server";
import { notFound, requireActiveAdmin } from "@/lib/production-guards";
import { prisma } from "@/lib/prisma";
import { handleHttpResponse } from "@/common/response/handler";
import { HttpResponse } from "@/common/response/model";
import { EmployeeService } from "@/app/api/services/employee.service";
import { HttpMessages } from "@/common/response/messages";
import type { IEmployee } from "@/app/api/employees/interface";
import { EmployeeTypeService } from "@/app/api/services/employeeType.service";
import { SchoolingService } from "@/app/api/services/schooling.service";
import { ProfessionService } from "@/app/api/services/profession.service";
import { OccupationService } from "@/app/api/services/occupation.service";
import { MunicipalityService } from "@/app/api/services/municipality.service";
import { LocationService } from "@/app/api/services/location.service";
import { CategoryService } from "@/app/api/services/category.service";
import { DireccionService } from "@/app/api/services/direccion.service";

type EmployeeImportSuccess = IEmployee & { success: true };

interface EmployeeImportError {
  curp: string;
  success: false;
  message: string;
}

async function mapToIEmployee(data: any): Promise<IEmployee> {
  const locationId = data.location_display_name
    ? await LocationService.getLocationByDisplayNameToImport(data.location_display_name)
    : null;
  const schoolingId = data.schooling_display_name
    ? await SchoolingService.getSchoolingByDisplayName(data.schooling_display_name)
    : null;
  const municipalityId = data.municipality_code
    ? await MunicipalityService.getMunicipalityByCveCode(String(data.municipality_code))
    : null;
  const categoryId = await CategoryService.getCategoryByDisplayName(data.category_display_name);
  const profesionId = data.profession_code
    ? await ProfessionService.getProfessionById(Number(data.profession_code))
    : null;
  const occupationId = data.occupation_code
    ? await OccupationService.getOccupationById(Number(data.occupation_code))
    : null;
  const direccionId = data.secretaria_display_name
    ? await DireccionService.getDireccionByDisplayNameToImport(data.secretaria_display_name)
    : null;
  const employeeTypeId = await EmployeeTypeService.getEmployeeTypeByDisplayName(data.employee_type_display_name);
  // El nombre interno se obtiene del mismo catálogo que resolvió el ID.
  const resolvedEmployeeTypeId = Number(employeeTypeId);
  if (!Number.isSafeInteger(resolvedEmployeeTypeId) || resolvedEmployeeTypeId <= 0) {
    throw new Error("Tipo de empleado no encontrado en el catálogo");
  }
  const employeeType = await prisma.employeeType.findUnique({
    where: { id: resolvedEmployeeTypeId },
    select: { name: true },
  });
  if (!employeeType) {
    throw new Error("Tipo de empleado no encontrado en el catálogo");
  }


  return {
    numberEmployee: String(data.number_employee),
    name: data.first_name,
    paternalLastName: data.paternal_last_name,
    maternalLastName: data.maternal_last_name,
    birthday: data.birthday ? new Date(data.birthday).toISOString() : null,
    rfc: data.rfc || "",
    curp: data.curp || "",
    addressLine1: data.address_line_1 || "",
    addressLine2: data.address_line_2 || "",
    addressLine3: data.address_line_3 || "",
    addressLine4: data.address_line_4 || "",
    postalCode: data.postal_code || "",
    postalCodeSat: data.postal_code_sat || "",
    municipalityId: municipalityId || "",
    genderId: data.gender_id,
    startJobDate: data.original_hire_date ? new Date(data.original_hire_date).toISOString() : new Date().toISOString(),
    endJobDate: data.employment_end_date ? new Date(data.employment_end_date).toISOString() : null,
    categoryId: categoryId,
    employeeTypeId: employeeTypeId,
    employeeTypeName: employeeType.name,
    direccionId: direccionId,
    maritalStatusId: data.marital_status_id,
    schoolingId: schoolingId,
    professionId: profesionId,
    occupationId: occupationId,
    identificationTypeId: data.identification_type_id || null,
    identificationFolio: data.identification_folio || null,
    locationId: locationId,
    attendanceId: data.attendance_id,
  };
}

export async function POST(request: NextRequest) {
  if (process.env.ENABLE_EMPLOYEE_IMPORT !== "true") return notFound();
  try {
    const administrator = await requireActiveAdmin();
    if (administrator instanceof NextResponse) return administrator;

    const body = await request.json();
    if (!Array.isArray(body) || body.length === 0 || body.length > 500) {
      return NextResponse.json({ message: "El lote debe contener entre 1 y 500 empleados" }, { status: 400 });
    }
    if (body.some((row) => !row || typeof row !== "object" || Array.isArray(row) ||
      !["string", "number"].includes(typeof row.number_employee) || !String(row.number_employee).trim())) {
      return NextResponse.json({ message: "Cada empleado debe tener un número de empleado válido" }, { status: 400 });
    }
    const createdEmployees: EmployeeImportSuccess[] = [];
    const errors: EmployeeImportError[] = [];

    for (const employeeData of body) {
      const existingNumberEmployee = await EmployeeService.getByNumberEmployee(String(employeeData.number_employee));
      if (existingNumberEmployee) {
        errors.push({
          curp: String(employeeData.curp ?? ""),
          success: false,
          message: `Ya existe un empleado con el número de empleado: ${employeeData.number_employee}`,
        });
        continue;
      }

      const employeeMapped: IEmployee = await mapToIEmployee(employeeData);

      const existingEmployee = await EmployeeService.getEmployeeByRfcCurp(employeeMapped.rfc, employeeMapped.curp);

      if (!existingEmployee) {
        if (employeeMapped.numberEmployee == null || employeeMapped.numberEmployee === "") {
          employeeMapped.numberEmployee = await EmployeeService.getNumberEmployee();
        }

        await EmployeeService.createEmployee(employeeMapped);
        createdEmployees.push({ ...employeeMapped, success: true });
      } else {
        errors.push({
          curp: employeeMapped.curp ?? "",
          success: false,
          message: `Ya existe un empleado con la curp: ${employeeMapped.curp} o rfc: ${employeeMapped.rfc}`,
        });
      }
    }

    const response = HttpResponse.success(HttpMessages.employee.createdSuccess, {
      createdEmployees,
      errors,
    });

    return handleHttpResponse(response);
  } catch (error: any) {
    console.error("Error en importación de empleados");

    const response = HttpResponse.internalServerError(HttpMessages.error.internalServerError, {});

    return handleHttpResponse(response);
  }
}
