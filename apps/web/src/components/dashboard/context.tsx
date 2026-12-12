"use client";

import React, { createContext, useContext, useEffect, useMemo, useRef } from "react";
import type { SessionUser } from "@/lib/api";
import { useResource, type Resource } from "@/lib/hooks";
import type { Member } from "@/lib/types";

interface FamilyScope {
  user: SessionUser;
  familyId: string;
  tick: number;
  lastEvent: string | null;
  members: Member[];
  refresh: () => void;
}

const Ctx = createContext<FamilyScope | null>(null);

export function FamilyScopeProvider({ value, children }: { value: FamilyScope; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFamily(): FamilyScope {
  const v = useContext(Ctx);
  if (!v) throw new Error("useFamily must be used inside FamilyScopeProvider");
  return v;
}

/** A family-scoped resource that reloads whenever a realtime event (or poll / refocus) arrives. */
export function useFamilyResource<T>(suffix: string | null): Resource<T> {
  const { familyId, tick } = useFamily();
  const res = useResource<T>(suffix === null ? null : `/family/${familyId}${suffix}`);
  const first = useRef(true);
  const { reload } = res;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void reload();
  }, [tick, reload]);
  return res;
}

export function useMemberNames(): Record<string, string> {
  const { members } = useFamily();
  return useMemo(() => Object.fromEntries(members.map((m) => [m.user_id, m.name])), [members]);
}
