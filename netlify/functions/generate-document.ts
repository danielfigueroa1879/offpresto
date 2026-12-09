/**
 * POST /api/documents/generate   — USO DIARIO, 100% determinista, SIN IA.
 * 1. Verifica sesión y suscripción ACTIVA (si venció: 402, conserva todo pero no genera).
 * 2. Descarga la plantilla marcada desde R2.
 * 3. docxtemplater reemplaza {campos} heredando el formato original.
 * 4. Guarda el .docx en R2 + historial y devuelve URL firmada de descarga.
 */
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { body, handler, HttpError, json, requireMethod } from "./_lib/http";
import { db, requireActiveSubscription, requireUser } from "./_lib/supabase";
import { assertOwnKey, getBytes, keys, presignGet, putBytes } from "./_lib/r2";
import { renderDocx, type Delimiters } from "../../shared/docx-engine";

const Input = z.object({
  template_id: z.string().uuid(),
  values: z.record(z.string(), z.string().max(20_000)),
  title: z.string().max(200).optional(),
});

export default handler(async (req) => {
  requireMethod(req, "POST");
  const user = await requireUser(req);
  const input = await body(req, Input);
  await requireActiveSubscription(user.id);

  const { data: tpl } = await db()
    .from("templates")
    .select("id, name, area_id, template_key, delimiters, template_fields(name, label, required)")
    .eq("id", input.template_id).eq("user_id", user.id).single();
  if (!tpl) throw new HttpError(404, "Plantilla no encontrada");
  assertOwnKey(user.id, tpl.template_key);

  const fields = (tpl.template_fields ?? []) as Array<{ name: string; label: string; required: boolean }>;
  const missing = fields.filter((f) => f.required && !input.values[f.name]?.trim()).map((f) => f.label);
  if (missing.length) throw new HttpError(422, `Faltan datos: ${missing.join(", ")}`);
  const values = Object.fromEntries(fields.map((f) => [f.name, input.values[f.name] ?? ""]));

  const templateBytes = await getBytes(tpl.template_key);
  const out = renderDocx(templateBytes, values, { delimiters: tpl.delimiters as Delimiters });

  const docId = crypto.randomUUID();
  const key = keys.generated(user.id, docId);
  await putBytes(key, out);

  const title = input.title?.trim() || `${tpl.name} – ${new Date().toLocaleDateString("es-CL", { timeZone: "America/Santiago" })}`;
  const { error } = await db().from("generated_documents").insert({
    id: docId, user_id: user.id, template_id: tpl.id, area_id: tpl.area_id, title, file_key: key, data: values,
  });
  if (error) throw error;

  const fileName = `${title.replace(/[\\/:*?"<>|]+/g, "-")}.docx`;
  return json({ document_id: docId, url: await presignGet(key, fileName) }, 201);
});

export const config: Config = { path: "/api/documents/generate" };
