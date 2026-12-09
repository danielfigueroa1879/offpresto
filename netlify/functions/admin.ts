/**
 * Panel de Administración — /api/admin/*
 *  GET  /api/admin/payments?status=en_revision     comprobantes (con URL firmada)
 *  POST /api/admin/payments/:id/approve            activa suscripción
 *  POST /api/admin/payments/:id/reject  {reason}   rechaza (el usuario vuelve a elegir plan/pago)
 *  GET  /api/admin/users                           usuarios + vencimiento
 *  POST /api/admin/users/:id/extend {months, note} período manual (cortesía/efectivo futuro)
 *  POST /api/admin/users/:id/status {status}       activa | suspendida
 * Toda acción queda en audit_log.
 */
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { body, handler, HttpError, json } from "./_lib/http";
import { audit, db, requireAdmin } from "./_lib/supabase";
import { presignGet } from "./_lib/r2";

const Reject = z.object({ reason: z.string().min(3).max(500) });
const Extend = z.object({ months: z.number().int().min(1).max(36), note: z.string().max(300).default("") });
const Status = z.object({ status: z.enum(["activa", "suspendida"]) });

export default handler(async (req) => {
  const admin = await requireAdmin(req);
  const url = new URL(req.url);
  const seg = url.pathname.replace(/^\/api\/admin\/?/, "").split("/").filter(Boolean);

  // ---- Pagos
  if (seg[0] === "payments" && req.method === "GET") {
    const status = url.searchParams.get("status") ?? "en_revision";
    const { data, error } = await db().from("payments")
      .select("id, user_id, plan_id, method, amount_clp, status, receipt_key, rejection_reason, created_at, reviewed_at, profiles!payments_user_id_fkey(email, full_name)")
      .eq("status", status).order("created_at", { ascending: true }).limit(200);
    if (error) throw error;
    const rows = await Promise.all((data ?? []).map(async (p) => ({
      ...p,
      receipt_url: p.receipt_key ? await presignGet(p.receipt_key, undefined, 600) : null,
    })));
    return json(rows);
  }
  if (seg[0] === "payments" && seg[2] === "approve" && req.method === "POST") {
    const { data, error } = await db().rpc("activate_payment", { p_payment_id: seg[1], p_reviewer: admin.id });
    if (error) throw new HttpError(400, error.message);
    return json({ ok: true, subscription: data });
  }
  if (seg[0] === "payments" && seg[2] === "reject" && req.method === "POST") {
    const { reason } = await body(req, Reject);
    const { data, error } = await db().from("payments")
      .update({ status: "rechazado", rejection_reason: reason, reviewed_by: admin.id, reviewed_at: new Date().toISOString() })
      .eq("id", seg[1]).eq("status", "en_revision").select("user_id").single();
    if (error || !data) throw new HttpError(400, "El pago no está en revisión");
    await audit(admin.id, "pago_rechazado", data.user_id, { payment_id: seg[1], reason });
    return json({ ok: true });
  }

  // ---- Usuarios / suscripciones
  if (seg[0] === "users" && req.method === "GET" && !seg[1]) {
    const { data, error } = await db().from("profiles")
      .select("id, email, full_name, role, account_status, created_at, subscriptions(expires_at, starts_at, plan_id)")
      .order("created_at", { ascending: false }).limit(500);
    if (error) throw error;
    return json((data ?? []).map((u) => {
      const subs = (u.subscriptions ?? []) as Array<{ expires_at: string }>;
      const expires = subs.map((s) => s.expires_at).sort().at(-1) ?? null;
      return { ...u, subscriptions: undefined, expires_at: expires };
    }));
  }
  if (seg[0] === "users" && seg[2] === "extend" && req.method === "POST") {
    const { months, note } = await body(req, Extend);
    const { data: current } = await db().rpc("subscription_expires_at", { p_user: seg[1] });
    const from = new Date(Math.max(Date.now(), current ? new Date(current as string).getTime() : 0));
    const to = new Date(from);
    to.setMonth(to.getMonth() + months);
    const { error } = await db().from("subscriptions").insert({
      user_id: seg[1], plan_id: "BASE", starts_at: from.toISOString(), expires_at: to.toISOString(),
    });
    if (error) throw error;
    await db().from("profiles").update({ account_status: "activa" }).eq("id", seg[1]).eq("account_status", "pendiente");
    await audit(admin.id, "suscripcion_extendida", seg[1], { months, note, expires_at: to.toISOString() });
    return json({ ok: true, expires_at: to.toISOString() });
  }
  if (seg[0] === "users" && seg[2] === "status" && req.method === "POST") {
    const { status } = await body(req, Status);
    if (seg[1] === admin.id) throw new HttpError(400, "No puede cambiar su propio estado");
    const { error } = await db().from("profiles").update({ account_status: status }).eq("id", seg[1]);
    if (error) throw error;
    await audit(admin.id, "estado_cuenta", seg[1], { status });
    return json({ ok: true });
  }
  throw new HttpError(404, "Ruta no encontrada");
});

export const config: Config = { path: "/api/admin/*" };
