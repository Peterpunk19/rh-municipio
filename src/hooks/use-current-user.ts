"use client";

import { useSession } from "next-auth/react";

function readField(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function readString(value: unknown, key: string): string | undefined {
  const field = readField(value, key);
  if (typeof field === "string") return field;
  if (typeof field === "number" && Number.isFinite(field)) return String(field);
  return undefined;
}

export const useCurrentUser = () => {
  const { data: session, status } = useSession();
  const currentUser = session?.user;
  const passwordChange = readField(currentUser, "must_change_password");
  const menuItems = readField(session, "menuItems");

  const user = currentUser
    ? {
      ...currentUser,
      employee_id: readString(currentUser, "employee_id"),
      number_employee: readString(currentUser, "number_employee"),
      role: readString(currentUser, "role"),
      role_name: readString(currentUser, "role_name"),
      role_display_name: readString(currentUser, "role_display_name"),
      must_change_password:
        typeof passwordChange === "boolean" ? passwordChange : undefined,
    }
    : undefined;

  return {
    user,
    menuItems: Array.isArray(menuItems) ? menuItems : [],
    status,
  };
};
