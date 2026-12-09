/**
 * POST /api/payments/mercadopago  { plan_id }
 * Crea el pago 'pendiente' y una preferencia de Checkout Pro.
 * La activación NO ocurre aquí: solo el webhook verificado activa la suscripción.
 */
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { body, handler, HttpError, json, requireMethod } from "./_lib/http";
import { db, requireUser } from "./_lib/supabase";
import { SITE_URL } from "./_lib/env";

const Input = z.object({ plan_id: z.string().min(1).max(40) });

export default handler(async (req) => {
  requireMethod(req, "POST");
  const user = await requireUser(req);
  const { plan_id } = await body(req, Input);
  const mpToken = process.env.MP_ACCESS_TOKEN;
  if (!mpToken) throw new HttpError(503, "El pago con Mercado Pago aún no está disponible. Use transferencia.");

  const { data: plan } = await db().from("plans").select("*").eq("id", plan_id).eq("active", true).single();
  if (!plan || !plan.allowed_methods.includes("mercadopago")) throw new HttpError(400, "Plan no disponible para Mercado Pago");

  const { data: payment, error } = await db().from("payments").insert({
    user_id: user.id, plan_id: plan.id, method: "mercadopago", amount_clp: plan.price_clp, status: "pendiente",
  }).select("id").single();
  if (error) throw error;

  const site = SITE_URL();
  const res = await fetch("https://api.mercadopago.com/checkout/preferences", {
    method: "POST",
    headers: {
      authorization: `Bearer ${mpToken}`,
      "content-type": "application/json",
      "x-idempotency-key": payment.id,
    },
    body: JSON.stringify({
      items: [{ id: plan.id, title: `OffPresto – ${plan.name}`, quantity: 1, unit_price: plan.price_clp, currency_id: "CLP" }],
      payer: { email: user.email },
      external_reference: payment.id,
      notification_url: `${site}/api/payments/mercadopago/webhook`,
      back_urls: {
        success: `${site}/plan?pago=ok`,
        pending: `${site}/plan?pago=pendiente`,
        failure: `${site}/plan?pago=error`,
      },
      auto_return: "approved",
      statement_descriptor: "OFFPRESTO",
    }),
  });
  if (!res.ok) {
    console.error("MP preference", res.status, await res.text());
    await db().from("payments").update({ status: "cancelado" }).eq("id", payment.id);
    throw new HttpError(502, "No se pudo iniciar el pago con Mercado Pago");
  }
  const pref = (await res.json()) as { id: string; init_point: string };
  await db().from("payments").update({ mp_preference_id: pref.id }).eq("id", payment.id);
  return json({ payment_id: payment.id, init_point: pref.init_point });
});

export const config: Config = { path: "/api/payments/mercadopago" };
