/**
 * POST /api/payments/transfer  { plan_id, receipt_key }
 * El comprobante ya fue subido a R2 con /api/r2/presign (kind=receipt).
 * Queda 'en_revision' hasta que el administrador lo apruebe o rechace.
 */
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { body, handler, HttpError, json, requireMethod } from "./_lib/http";
import { audit, db, requireUser } from "./_lib/supabase";
import { assertOwnKey, exists } from "./_lib/r2";

const Input = z.object({ plan_id: z.string().min(1).max(40), receipt_key: z.string().min(10).max(300) });

export default handler(async (req) => {
  requireMethod(req, "POST");
  const user = await requireUser(req);
  const input = await body(req, Input);
  assertOwnKey(user.id, input.receipt_key);
  if (!input.receipt_key.startsWith(`users/${user.id}/receipts/`)) throw new HttpError(400, "Comprobante inválido");
  if (!(await exists(input.receipt_key))) throw new HttpError(400, "El comprobante no se subió correctamente");

  const { data: plan } = await db().from("plans").select("*").eq("id", input.plan_id).eq("active", true).single();
  if (!plan || !plan.allowed_methods.includes("transferencia")) throw new HttpError(400, "Plan no disponible para transferencia");

  const { count } = await db().from("payments").select("id", { count: "exact", head: true })
    .eq("user_id", user.id).eq("status", "en_revision");
  if ((count ?? 0) >= 3) throw new HttpError(429, "Ya tiene comprobantes en revisión. Espere la respuesta del administrador.");

  const { data, error } = await db().from("payments").insert({
    user_id: user.id, plan_id: plan.id, method: "transferencia", amount_clp: plan.price_clp,
    status: "en_revision", receipt_key: input.receipt_key,
  }).select("id, status").single();
  if (error) throw error;
  await audit(user.id, "comprobante_subido", user.id, { payment_id: data.id });
  return json(data, 201);
});

export const config: Config = { path: "/api/payments/transfer" };
