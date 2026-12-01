import { setSelectedYear, fetchSalariesByYear } from "@/store/reference/salaries/SalaryConfigSlice";
import type { AppDispatch } from "@/store/store";
import type { FiltersConfig } from "@/interfaces/FiltersConfig";

interface ConfigYear {
  year: number;
}

export const getSalariesFiltersConfig = (
  configYears: { responseObject: ConfigYear[] } | undefined,
  dispatch: AppDispatch,
  selectedYear: number,
  currentYear: number,
): FiltersConfig[] => {
  return [
    {
      key: "year",
      label: "Año",
      type: "select",
      options: (configYears?.responseObject || []).map((year) => ({
        value: String(year.year),
        label: year.year.toString(),
      })),
      onChange: (value: string | number) => {
        const year = value ? Number(value) : currentYear;
        dispatch(setSelectedYear(year));
        dispatch(fetchSalariesByYear({ year }));
      },
      defaultValue: selectedYear ? String(selectedYear) : currentYear.toString(),
    },
  ];
};
