import type { NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { LoginSchema } from "@/schemas/authentication";
import { login } from "@/services/authentication";

// Utilizar cookies seguras cuando la URL pública sea HTTPS.
const useSecureCookies = (
  process.env.AUTH_URL ??
  process.env.NEXTAUTH_URL ??
  ""
).startsWith("https://");

export default {
  cookies: {
    sessionToken: {
      name: useSecureCookies
        ? "__Secure-next-auth.session-token"
        : "next-auth.session-token",
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: useSecureCookies,
      },
    },
  },

  providers: [
    Credentials({
      async authorize(credentials) {
        const validatedFields = LoginSchema.safeParse(credentials);

        if (!validatedFields.success) {
          return null;
        }

        const response = await login(validatedFields.data);

        if (!response?.success || !response?.responseObject?.payload) {
          return null;
        }

        const { payload, token } = response.responseObject;

        return {
          id: payload.id.toString(),
          employee_id: payload.employee_id?.toString() ?? "",
          number_employee: payload.number_employee ?? "",
          name: payload.name,
          email: payload.email,
          role: payload.role_id.toString(),
          role_name: payload.role_name.toString(),
          role_display_name: payload.role_display_name.toString(),
          accessToken: token,
          menuItems: payload.menuItems,
          must_change_password:
            payload.must_change_password ?? false,
          errorMessage: response.message,
        };
      },
    }),
  ],

  secret: process.env.NEXTAUTH_SECRET,

  trustHost: true,
} satisfies NextAuthConfig;