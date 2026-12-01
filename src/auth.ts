import NextAuth from "next-auth";

import authConfig from "@/auth.config";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/prisma";

export const {
  handlers: { GET, POST },
  auth,
  signIn,
  signOut,
} = NextAuth({
  ...authConfig,
  pages: {
    signIn: "/login",
    error: "/error",
    signOut: "/login",
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.employee_id = user.employee_id ?? "";
        token.name = user.name ?? "";
        token.role = user.role ?? "";
        token.role_name = user.role_name ?? "";
        token.role_display_name = user.role_display_name ?? "";
        token.number_employee = user.number_employee ?? "";
        token.accessToken = user.accessToken;
        token.menuItems = user.menuItems ?? [];
        token.must_change_password = user.must_change_password ?? false;
        token.jwt = "JWT";
      }

      return token;
    },
    async session({ session, token }) {
      session.user = {
        ...session.user,
        id: token.id ?? token.sub ?? "",
        employee_id: token.employee_id ?? "",
        name: token.name ?? "",
        role: token.role ?? "",
        role_name: token.role_name ?? "",
        role_display_name: token.role_display_name ?? "",
        number_employee: token.number_employee ?? "",
        must_change_password: token.must_change_password ?? false,
        session: "SESSION",
      };

      session.accessToken = token.accessToken ?? "";
      session.menuItems = token.menuItems ?? [];

      return session;
    },
  },
  adapter: PrismaAdapter(prisma),
  secret: process.env.NEXTAUTH_SECRET,
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 8,
  },
});
