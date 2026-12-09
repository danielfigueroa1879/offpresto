import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: "user" | "admin";
  account_status: "pendiente" | "activa" | "suspendida";
}

export interface SubscriptionState {
  effective_status: "pendiente" | "activa" | "vencida" | "suspendida";
  expires_at: string | null;
}

interface AuthCtx {
  session: Session | null;
  profile: Profile | null;
  sub: SubscriptionState | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>({ session: null, profile: null, sub: null, loading: true, refresh: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [sub, setSub] = useState<SubscriptionState | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (s: Session | null) => {
    setSession(s);
    if (!s) {
      setProfile(null);
      setSub(null);
      setLoading(false);
      return;
    }
    const [{ data: p }, { data: st }] = await Promise.all([
      supabase.from("profiles").select("id, email, full_name, role, account_status").eq("id", s.user.id).single(),
      supabase.from("my_subscription").select("effective_status, expires_at").maybeSingle(),
    ]);
    setProfile(p as Profile | null);
    setSub(st as SubscriptionState | null);
    setLoading(false);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => load(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => load(s));
    return () => data.subscription.unsubscribe();
  }, [load]);

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    await load(data.session);
  }, [load]);

  return <Ctx.Provider value={{ session, profile, sub, loading, refresh }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

export const isActive = (sub: SubscriptionState | null) => sub?.effective_status === "activa";
