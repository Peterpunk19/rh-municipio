"use client";

import CustomCalendarAttendance from "@/components/customComponents/CustomCalendarAttendance";
import { withEmployeeLayout } from "@/app/(protected)/employee/(home)/components/EmployeeLayoutWrapper";
import { ContentCard } from "@/app/(protected)/employee/(home)/components/ContentCard";
import { useCurrentUser } from "@/hooks/use-current-user";

const AttendanceContent = () => {
  const { user, status } = useCurrentUser();
  const employeeId = user?.employee_id?.trim();

  if (status === "loading") return null;

  if (status !== "authenticated" || !employeeId || !/^[1-9]\d*$/.test(employeeId) || !Number.isSafeInteger(Number(employeeId))) {
    return (
      <ContentCard>
        <div>No se pudo verificar el empleado asociado a tu sesión.</div>
      </ContentCard>
    );
  }

  return (
    <ContentCard>
      <CustomCalendarAttendance
        employeeData={{
          id: employeeId,
        }}
      />
    </ContentCard>
  );
};

export default withEmployeeLayout(AttendanceContent, "Asistencias", "Asistencias de empleados");
