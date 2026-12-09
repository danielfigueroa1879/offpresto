/**
 * POST /api/templates
 * Guarda una plantilla SOLO si la prueba de fidelidad, re-ejecutada en el
 * servidor, sale idéntica. El navegador ya la ejecutó para dar feedback
 * inmediato, pero la decisión final es del backend (no se confía en el cliente).
 */
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { body, handler, HttpError, json, requireMethod } from "./_lib/http";
import { audit, db, requireActiveSubscription, requireUser } from "./_lib/supabase";
import { getBytes, keys, putBytes, remove } from "./_lib/r2";
import { ENGINE_VERSION, FIELD_NAME_RE, FIELD_TYPES, templateFieldNames, validateTemplate } from "../../shared/docx-engine";

const Input = z.object({
  area_id: z.string().uuid(),
  draft_id: z.string().uuid(),
  name: z.string().min(1).max(200),
  doc_type: z.string().max(200).optional(),
  usage_notes: z.string().max(2000).optional(),
  signer: z.string().max(300).optional(),
  source: z.enum(["docx", "pdf", "ia"]),
  requires_format_review: z.boolean().default(false),
  delimiters: z.object({ start: z.string().min(1).max(2), end: z.string().min(1).max(2) }),
  fields: z.array(z.object({
    name: z.string().regex(FIELD_NAME_RE),
    label: z.string().min(1).max(200),
    type: z.enum(FIELD_TYPES as [string, ...string[]]),
    format: z.string().max(40).nullable().optional(),
    help: z.string().max(500).nullable().optional(),
    required: z.boolean().default(true),
    occurrences: z.number().int().min(0).default(1),
    /** Valor original del documento: se usa SOLO para la prueba y no se almacena. */
    original_value: z.string().max(20_000),
  })).min(1).max(200),
});

export default handler(async (req) => {
  requireMethod(req, "POST");
  const user = await requireUser(req);
  const input = await body(req, Input);
  await requireActiveSubscription(user.id);

  const { data: area } = await db().from("areas").select("id").eq("id", input.area_id).eq("user_id", user.id).single();
  if (!area) throw new HttpError(404, "Área no encontrada");

  const originalKey = keys.draft(user.id, input.draft_id, "original.docx");
  const markedKey = keys.draft(user.id, input.draft_id, "marked.docx");
  const [original, marked] = await Promise.all([getBytes(originalKey), getBytes(markedKey)]);

  // Los campos declarados deben coincidir exactamente con los marcadores del .docx
  const inDoc = new Set(templateFieldNames(marked, input.delimiters));
  const declared = new Set(input.fields.map((f) => f.name));
  const missing = [...inDoc].filter((n) => !declared.has(n));
  if (missing.length) throw new HttpError(422, `Campos sin declarar en la plantilla: ${missing.join(", ")}`);

  const values = Object.fromEntries(input.fields.map((f) => [f.name, f.original_value]));
  const report = validateTemplate(original, marked, values, input.delimiters);
  if (!report.identical) {
    return json({ error: "La prueba de fidelidad encontró diferencias. La plantilla NO se guardó.", report }, 422);
  }

  const templateId = crypto.randomUUID();
  const finalOriginal = keys.templateOriginal(user.id, templateId);
  const finalMarked = keys.templateMarked(user.id, templateId);
  await Promise.all([putBytes(finalOriginal, original), putBytes(finalMarked, marked)]);

  const { error: tErr } = await db().from("templates").insert({
    id: templateId,
    user_id: user.id,
    area_id: input.area_id,
    name: input.name,
    doc_type: input.doc_type,
    usage_notes: input.usage_notes,
    signer: input.signer,
    source: input.source,
    original_key: finalOriginal,
    template_key: finalMarked,
    delimiters: input.delimiters,
    requires_format_review: input.requires_format_review || input.source === "pdf",
    validation_report: report, // no contiene valores, solo conteos y fecha
    engine_version: ENGINE_VERSION,
  });
  if (tErr) {
    await Promise.allSettled([remove(finalOriginal), remove(finalMarked)]);
    throw tErr;
  }

  const fieldRows = input.fields
    .filter((f) => inDoc.has(f.name))
    .map((f, i) => ({
      template_id: templateId,
      user_id: user.id,
      name: f.name,
      label: f.label,
      type: f.type,
      format: f.format ?? null,
      help: f.help ?? null,
      required: f.required,
      occurrences: f.occurrences,
      sort_order: i,
    }));
  const { error: fErr } = await db().from("template_fields").insert(fieldRows);
  if (fErr) {
    await db().from("templates").delete().eq("id", templateId);
    throw fErr;
  }

  await Promise.allSettled([remove(originalKey), remove(markedKey)]);
  await audit(user.id, "plantilla_creada", user.id, { template_id: templateId, fields: fieldRows.length });
  return json({ template_id: templateId, report }, 201);
});

export const config: Config = { path: "/api/templates" };
