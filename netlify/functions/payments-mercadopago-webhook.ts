/**
 * POST /api/payments/mercadopago/webhook
 * 1. Verifica la firma x-signature (HMAC-SHA256 con la clave secreta del webhook).
 * 2. NO confía en el cuerpo: consulta el pago a la API de Mercado Pago.
 * 3. Si está 'approved', el monto y la moneda calzan → activate_payment() (idempotente).
 */
import type { Config } from "@netlify/functions";
import { createHmac, timingSafeEqual } from "node:crypto";
import { json } from "./_lib/http";
import { audit, db } from "./_lib/supabase";
import { env } from "./_lib/env";

function validSignature(req: Request, dataId: string): boolean {
  const sig = req.headers.get("x-signature") ?? "";
  const requestId = req.headers.get("x-request-id") ?? "";
  const parts = Object.fromEntries(sig.split(",").map((p) => p.trim().split("=") as [string, string]));
  if (!parts.ts || !parts.v1) return false;
  const manifest = `id:${dataId};request-id:${requestId};ts:${parts.ts};`;
  const expected = createHmac("sha256", env("MP_WEBHOOK_SECRET")).update(manifest).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async (req: Request) => {
  if (req.method !== "POST") return json({ ok: true });
  const url = new URL(req.url);
  let payload: { type?: string; data?: { id?: string } } = {};
  try { payload = await req.json(); } catch { /* MP a veces envía solo query params */ }

  const type = payload.type ?? url.searchParams.get("type") ?? url.searchParams.get("topic");
  const rawId = url.searchParams.get("data.id") ?? payload.data?.id ?? "";
  if (type !== "payment" || !rawId) return json({ ignored: true });
  const dataId = /^[a-z0-9]+$/i.test(rawId) ? rawId.toLowerCase() : rawId;

  if (!validSignature(req, dataId)) {
    console.warn("MP webhook: firma inválida", dataId);
    return json({ error: "firma inválida" }, 401);
  }

  const res = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(dataId)}`, {
    headers: { authorization: `Bearer ${env("MP_ACCESS_TOKEN")}` },
  });
  if (!res.ok) return json({ error: "no se pudo consultar el pago" }, 502); // MP reintentará
  const mp = (await res.json()) as {
    id: number; status: string; external_reference: string; transaction_amount: number; currency_id: string;
  };

  const { data: payment } = await db().from("payments").select("*").eq("id", mp.external_reference).single();
  if (!payment) return json({ ignored: "referencia desconocida" });

  if (mp.status === "approved") {
    if (mp.currency_id !== "CLP" || Math.round(mp.transaction_amount) !== payment.amount_clp) {
      await audit(null, "mp_monto_no_coincide", payment.user_id, { payment_id: payment.id, mp_id: mp.id });
      return json({ error: "monto no coincide" });
    }
    await db().from("payments").update({ mp_payment_id: String(mp.id) }).eq("id", payment.id);
    const { error } = await db().rpc("activate_payment", { p_payment_id: payment.id, p_reviewer: null });
    if (error) throw error;
  } else if (["rejected", "cancelled", "refunded", "charged_back"].includes(mp.status) && payment.status !== "aprobado") {
    await db().from("payments").update({ status: "rechazado", mp_payment_id: String(mp.id), rejection_reason: `Mercado Pago: ${mp.status}` }).eq("id", payment.id);
  }
  return json({ ok: true });
};

export const config: Config = { path: "/api/payments/mercadopago/webhook" };
