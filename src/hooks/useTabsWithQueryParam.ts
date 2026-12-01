"use client";

import { useEffect, useState } from "react";
import type { SyntheticEvent } from "react";
import { useSearchParams, useRouter } from "next/navigation";

export function useTabsWithQueryParam<T extends Record<string, number>>(tabMap: T, defaultTab: keyof T) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [value, setValue] = useState<number>(tabMap[defaultTab]);

  useEffect(() => {
    const tab = searchParams.get("tab");
    const validTab = tab !== null && Object.prototype.hasOwnProperty.call(tabMap, tab);
    setValue(validTab ? tabMap[tab as keyof T] : tabMap[defaultTab]);
  }, [searchParams, tabMap, defaultTab]);

  const handleTabChange = (_: SyntheticEvent, newValue: number) => {
    const tabKey = Object.keys(tabMap).find((key) => tabMap[key as keyof T] === newValue);
    if (tabKey === undefined) return;

    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", tabKey);
    router.replace(`?${params.toString()}`, { scroll: false });
    setValue(newValue);
  };

  return { value, handleTabChange };
}
