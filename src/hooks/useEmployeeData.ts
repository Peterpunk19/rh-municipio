"use client";

import { useEffect, useState } from "react";
import { useCurrentUser } from "@/hooks/use-current-user";
import { getEmployeeById } from "@/services/employees";
import { StatusCodes } from "http-status-codes";
import { logger } from "@/lib/logger";

type EmployeeResult = {
  employeeId: string;
  userId: string;
  employeeData: any;
  error: string | null;
};

export const useEmployeeData = () => {
  const { user, status } = useCurrentUser();
  const employeeId = user?.employee_id?.trim() ?? "";
  const userId = user?.id ?? "";
  const validEmployeeId = /^[1-9]\d*$/.test(employeeId) && Number.isSafeInteger(Number(employeeId));
  const canFetch = status === "authenticated" && Boolean(userId) && validEmployeeId;
  const [result, setResult] = useState<EmployeeResult | null>(null);

  useEffect(() => {
    setResult(null);
    if (!canFetch) return;

    let cancelled = false;
    const fetchEmployee = async () => {
      try {
        const response = await getEmployeeById(employeeId);
        if (cancelled) return;
        if (response.statusCode === StatusCodes.OK) {
          setResult({ employeeId, userId, employeeData: response.responseObject, error: null });
        } else {
          setResult({ employeeId, userId, employeeData: null, error: "Employee not found" });
        }
      } catch (error) {
        if (cancelled) return;
        logger.error({
          error: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        });
        setResult({ employeeId, userId, employeeData: null, error: "Failed to fetch employee data" });
      }
    };

    void fetchEmployee();
    return () => { cancelled = true; };
  }, [canFetch, employeeId, userId]);

  const current = canFetch && result?.employeeId === employeeId && result.userId === userId ? result : null;
  return {
    employeeData: current?.employeeData ?? null,
    loading: status === "loading" || (canFetch && current === null),
    error: status === "authenticated" && !canFetch ? "No se pudo verificar el empleado asociado a la sesión." : current?.error ?? null,
    sessionStatus: status,
  };
};
