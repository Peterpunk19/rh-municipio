import type { ColumnTypeConfig } from "@/interfaces/ColumnTypeConfig";
import {formatAttendanceDate} from "@/utils/attendance-timezone";

export const columnTypeConfig: Record<string, ColumnTypeConfig> = {
  "organism_public.display_name": { renderType: "text" },
  "employee.name": { renderType: "text" },
  "type_attendance.display_name": { renderType: "text" },
  "location.display_name": { renderType: "text" },
  check_in: { renderType: "checkIn" },
  check_out: { renderType: "checkOut" },
  job_schedule_employee_id: { renderType: "text" },
  job_schedule_calendar_id: { renderType: "text" },
  "incident.display_name": { renderType: "incidentType" },
  created_at: { renderType: "date", format: (value) => formatAttendanceDate(value, "DD/MM/YYYY HH:mm") },
  actions: { renderType: "action", redirectPath: "/admin/employees-attendances/" },
};
