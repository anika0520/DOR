"use client";

import { FullPageLoader } from "@/components/dor/ui";
import { ParentApp } from "@/components/parent/ParentApp";
import { useSessionGuard } from "@/lib/hooks";

export default function ParentPage() {
  const user = useSessionGuard("PARENT");
  if (!user) return <FullPageLoader label="Opening DOR…" />;
  return <ParentApp user={user} />;
}
