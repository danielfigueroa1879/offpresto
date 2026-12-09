/**
 * POST /api/r2/presign
 * Entrega una URL firmada (5 min) para subir un archivo DIRECTO a R2,
 * sin pasar el binario por la función (evita el límite de payload de Netlify).
 */
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { body, handler, HttpError, json, requireMethod } from "./_lib/http";
import { requireActiveSubscription, requireUser } from "./_lib/supabase";
import { DOCX_MIME, keys, presignPut } from "./_lib/r2";

const MB = 1024 * 1024;

const Input = z.object({
  kind: z.enum(["draft_original", "draft_pdf", "draft_marked", "receipt"]),
  draft_id: z.string().uuid().optional(),
  content_type: z.string(),
  size: z.number().int().positive(),
});

const RULES = {
  draft_original: { types: [DOCX_MIME], max: 20 * MB },
  draft_marked: { types: [DOCX_MIME], max: 20 * MB },
  draft_pdf: { types: ["application/pdf"], max: 20 * MB },
  receipt: { types: ["application/pdf", "image/jpeg", "image/png", "image/webp"], max: 8 * MB },
} as const;

export default handler(async (req) => {
  requireMethod(req, "POST");
  const user = await requireUser(req);
  const input = await body(req, Input);
  const rule = RULES[input.kind];
  if (!(rule.types as readonly string[]).includes(input.content_type)) throw new HttpError(415, "Tipo de archivo no permitido");
  if (input.size > rule.max) throw new HttpError(413, `El archivo supera ${rule.max / MB} MB`);

  let key: string;
  let draftId = input.draft_id;
  if (input.kind === "receipt") {
    const ext = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[input.content_type]!;
    key = keys.receipt(user.id, crypto.randomUUID(), ext);
  } else {
    await requireActiveSubscription(user.id);
    draftId ??= crypto.randomUUID();
    const file = input.kind === "draft_original" ? "original.docx" : input.kind === "draft_marked" ? "marked.docx" : "source.pdf";
    key = keys.draft(user.id, draftId, file);
  }
  const url = await presignPut(key, input.content_type, input.size);
  return json({ url, key, draft_id: draftId });
});

export const config: Config = { path: "/api/r2/presign" };
