import type { ComponentProps } from "react";
import type CustomSelect from "@/app/components/forms/theme-elements/CustomSelect";

export interface CustomFieldProps {
  field: {
    id: string;
    name: string;
    catalog: string;
    placeholder?: string | null;
    keyValue?: string;
    label?: string;
    value?: unknown;
  };
  handleChange: NonNullable<ComponentProps<typeof CustomSelect>["onChange"]>;
}
