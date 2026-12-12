"use client";

import { ChildDashboard } from "@/components/dashboard/ChildDashboard";
import { FullPageLoader } from "@/components/dor/ui";
import { useSessionGuard } from "@/lib/hooks";

export default function DashboardPage() {
  const user = useSessionGuard("CHILD");
  if (!user) return <FullPageLoader label="Opening your family dashboard…" />;
  return <ChildDashboard user={user} />;
}
