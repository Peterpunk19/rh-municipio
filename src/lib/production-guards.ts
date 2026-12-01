import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { authMiddleware } from "@/middleware/authMiddleware";
import { prisma } from "@/lib/prisma";
import { ROLES } from "@/common/constants/Roles";

export const notFound = () => NextResponse.json({ message: "Not found" }, { status: 404 });

function isTestDatabase(connection: string | undefined): boolean {
  if (!connection) return false;
  try {
    const url = new URL(connection);
    return url.protocol === "mysql:" && /(?:_test|_testing)$/i.test(decodeURIComponent(url.pathname.slice(1)));
  } catch {
    return false;
  }
}

export function isEnabledTestEnvironment(enabled: string | undefined): boolean {
  return (
    (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") &&
    enabled === "true" &&
    isTestDatabase(process.env.DATABASE_URL) &&
    (!process.env.DATABASE_URL_NON_POOLING || isTestDatabase(process.env.DATABASE_URL_NON_POOLING))
  );
}

export async function requireActiveAdmin() {
  const data = await authMiddleware();
  if (data instanceof NextResponse) return data;
  if (data.roleName !== ROLES.ADMIN || data.mustChangePassword) {
    return NextResponse.json({ message: "Forbidden" }, { status: 403 });
  }
  return data;
}

// Credencial exclusiva para importar checadas. No es un token de sesión ni un JWT.
export async function requireAttendanceImporter(request: Request): Promise<{ userId: number } | NextResponse> {
  const provided = request.headers.get("x-attendance-import-key");
  if (provided === null) {
    return requireActiveAdmin();
  }

  const secret = process.env.ATTENDANCE_IMPORT_TOKEN;
  const userId = Number(process.env.ATTENDANCE_IMPORT_USER_ID);
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret) || !Number.isSafeInteger(userId) || userId <= 0) {
    return NextResponse.json({ message: "Attendance integration disabled" }, { status: 503 });
  }
  if (!/^[a-f0-9]{64}$/i.test(provided) || !timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(secret, "utf8"))) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { active: true, must_change_password: true, role: { select: { active: true } } },
  });
  if (!user?.active || user.must_change_password || !user.role.active) {
    return NextResponse.json({ message: "Forbidden" }, { status: 403 });
  }
  return { userId };
}
