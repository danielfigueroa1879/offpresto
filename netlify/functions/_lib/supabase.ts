import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";
import { HttpError } from "./http";

let admin: SupabaseClient | null = null;

/** Cliente con service_role: SOLO en el servidor. Siempre filtrar por user_id explícitamente. */
export function db(): SupabaseClient {
  admin ??= createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}

export interface AuthUser {
  id: string;
  email: string;
  role: "user" | "admin";
}

/** Verifica el JWT de Supabase enviado como "Authorization: Bearer <token>". */
export async function requireUser(req: Request): Promise<AuthUser> {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Sesión requerida");
  const { data, error } = await db().auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Sesión inválida o expirada");
  const { data: profile } = await db().from("profiles").select("role").eq("id", data.user.id).single();
  return { id: data.user.id, email: data.user.email ?? "", role: (profile?.role ?? "user") as AuthUser["role"] };
}

export async function requireAdmin(req: Request): Promise<AuthUser> {
  const u = await requireUser(req);
  if (u.role !== "admin") throw new HttpError(403, "Solo administradores");
  return u;
}

export async function requireActiveSubscription(userId: string): Promise<void> {
  const { data, error } = await db().rpc("has_active_subscription", { p_user: userId });
  if (error) throw error;
  if (!data) throw new HttpError(402, "Su suscripción no está activa. Renueve su plan para generar documentos.");
}

export async function audit(actorId: string | null, action: string, targetUser: string | null, meta: object = {}) {
  await db().from("audit_log").insert({ actor_id: actorId, action, target_user: targetUser, meta });
}
