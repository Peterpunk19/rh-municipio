import type { LoginSchema } from "@/schemas/authentication";
import type * as z from "zod";

const getAuthBaseUrl = (): string => {
  if (typeof window !== "undefined") {
    return "/api/authentication";
  }

  const internalBaseUrl =
    process.env.INTERNAL_BASE_URL ?? "http://127.0.0.1:3000";

  return `${internalBaseUrl.replace(/\/+$/, "")}/api/authentication`;
};

export const login = async (
  authCredentials: z.infer<typeof LoginSchema>
) => {
  const { username, password } = authCredentials;
  const body = JSON.stringify({ username, password });

  try {
    const response = await fetch(`${getAuthBaseUrl()}/login`, {
      method: "POST",
      body,
      headers: {
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });

    const data = await response.json();

    if (!response.ok) {
      return {
        success: false,
        message: data.message || "Failed to login",
        responseObject: null,
      };
    }

    return data;
  } catch (error) {
    console.error("Error fetching user login data", error);

    return {
      success: false,
      message: "Error de conexión al servidor",
      responseObject: null,
    };
  }
};