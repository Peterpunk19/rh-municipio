import type { DefaultSession } from "next-auth";
import "@auth/core/jwt";
import type { generateMenuItems } from "@/utils/menu-generator";

type MenuItems = ReturnType<typeof generateMenuItems>;

interface RHUserFields {
  employee_id: string;
  number_employee: string;
  role: string;
  role_name: string;
  role_display_name: string;
  must_change_password: boolean;
  picture?: string | null;
}

export type ExtendedUser = NonNullable<DefaultSession["user"]> &
  RHUserFields & {
  id: string;
  session?: string;
  accessToken?: string;
  menuItems?: MenuItems;
  errorMessage?: string;
};

declare module "next-auth" {
  interface User extends Partial<RHUserFields> {
    accessToken?: string;
    menuItems?: MenuItems;
    errorMessage?: string;
  }

  interface Session {
    user: ExtendedUser;
    accessToken: string;
    menuItems: MenuItems;
  }
}

declare module "@auth/core/jwt" {
  interface JWT extends Partial<RHUserFields> {
    id?: string;
    accessToken?: string;
    menuItems?: MenuItems;
    jwt?: string;
  }
}