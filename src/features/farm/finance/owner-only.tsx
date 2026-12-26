import { Redirect } from "expo-router";
import type { ReactNode } from "react";

import { useFarm } from "@/features/farm/farm-context";

// The money of a farm is its owner's: a worker who comes here by the address is
// on the Farm tab instead, where nothing leads to it.
export function OwnerOnly({ children }: { children: ReactNode }) {
  const { farm } = useFarm();

  return farm?.role === "owner" ? children : <Redirect href="/farm" />;
}
