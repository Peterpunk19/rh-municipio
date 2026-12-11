import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

export const ATTENDANCE_TIME_ZONE = "America/Mexico_City";

// Dates from Prisma/API represent real UTC instants, not local clock values.
export function attendanceLocal(value: string | Date) {
  return dayjs(value).tz(ATTENDANCE_TIME_ZONE);
}

export function attendanceDayKey(value: string | Date): string {
  return attendanceLocal(value).format("YYYY-MM-DD");
}

// A calendar date is a label in the municipal time zone.
export function attendanceDayBounds(day: string, offsetDays = 0) {
  const target = dayjs.utc(day).add(offsetDays, "day").format("YYYY-MM-DD");
  const next = dayjs.utc(target).add(1, "day").format("YYYY-MM-DD");
  const start = dayjs.tz(`${target}T00:00:00`, ATTENDANCE_TIME_ZONE).toDate();
  const endExclusive = dayjs.tz(`${next}T00:00:00`, ATTENDANCE_TIME_ZONE).toDate();
  return { start, end: new Date(endExclusive.getTime() - 1) };
}

export function attendanceBoundsForInstant(value: string | Date, offsetDays = 0) {
  return attendanceDayBounds(attendanceDayKey(value), offsetDays);
}

// Date-only filters and UTC-midnight calendar labels must retain their selected day.
export function attendanceFilterBounds(value: string | Date) {
  const raw = typeof value === "string" ? value : value.toISOString();
  const label = /^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.0+)?Z)?$/.exec(raw);
  return label ? attendanceDayBounds(label[1]) : attendanceBoundsForInstant(value);
}

export function formatAttendanceDate(value: string | Date, pattern: string): string {
  const date = attendanceLocal(value);
  return date.isValid() ? date.format(pattern) : "";
}
