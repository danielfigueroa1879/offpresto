/**
 * GET /api/files/download?type=generated|template_original|template&id=<uuid>
 * URL firmada de 2 minutos para descargar un archivo propio desde R2.
 * (La consulta del dueño se hace con service_role + filtro user_id explícito.)
 */
import type { Config } from "@netlify/functions";
import { handler, HttpError, json } from "./_lib/http";
import { db, requireUser } from "./_lib/supabase";
import { assertOwnKey, presignGet } from "./_lib/r2";

export default handler(async (req) => {
  const user = await requireUser(req);
  const url = new URL(req.url);
  const type = url.searchParams.get("type");
  const id = url.searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, "id inválido");

  let key: string, name: string;
  if (type === "generated") {
    const { data } = await db().from("generated_documents").select("file_key, title").eq("id", id).eq("user_id", user.id).single();
    if (!data) throw new HttpError(404, "Documento no encontrado");
    key = data.file_key;
    name = `${data.title}.docx`;
  } else if (type === "template_original" || type === "template") {
    const { data } = await db().from("templates").select("original_key, template_key, name").eq("id", id).eq("user_id", user.id).single();
    if (!data) throw new HttpError(404, "Plantilla no encontrada");
    key = type === "template" ? data.template_key : data.original_key;
    name = `${data.name}${type === "template" ? " (plantilla)" : " (original)"}.docx`;
  } else {
    throw new HttpError(400, "Tipo inválido");
  }
  assertOwnKey(user.id, key);
  return json({ url: await presignGet(key, name.replace(/[\\/:*?"<>|]+/g, "-")) });
});

export const config: Config = { path: "/api/files/download" };
