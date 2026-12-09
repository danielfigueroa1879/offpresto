import { supabase } from "./supabase";

export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: unknown) {
    super(message);
  }
}

async function token(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new ApiError(401, "Sesión expirada. Vuelva a ingresar.");
  return data.session.access_token;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json" },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Error ${res.status}`, data);
  return data as T;
}

export type UploadKind = "draft_original" | "draft_pdf" | "draft_marked" | "receipt";

/** Sube un archivo directo a Cloudflare R2 con URL firmada (no pasa por Netlify). */
export async function uploadToR2(kind: UploadKind, file: Blob, contentType: string, draftId?: string) {
  const signed = await api<{ url: string; key: string; draft_id?: string }>("/api/r2/presign", {
    body: { kind, draft_id: draftId, content_type: contentType, size: file.size },
  });
  const put = await fetch(signed.url, { method: "PUT", headers: { "content-type": contentType }, body: file });
  if (!put.ok) throw new ApiError(put.status, "No se pudo subir el archivo al almacenamiento seguro");
  return { key: signed.key, draftId: signed.draft_id };
}

/** Lanza la Background Function de IA y espera el resultado consultando ai_jobs. */
export async function runAiJob<T>(kind: string, input: unknown, onTick?: (s: string) => void): Promise<T> {
  const { data: u } = await supabase.auth.getUser();
  const { data: job, error } = await supabase.from("ai_jobs")
    .insert({ user_id: u.user!.id, kind, input }).select("id").single();
  if (error) throw new ApiError(400, error.message);

  await fetch("/.netlify/functions/ai-job-background", {
    method: "POST",
    headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json" },
    body: JSON.stringify({ job_id: job.id }),
  });

  const started = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 2500));
    const { data } = await supabase.from("ai_jobs").select("status, result, error").eq("id", job.id).single();
    onTick?.(data?.status ?? "pendiente");
    if (data?.status === "listo") return data.result as T;
    if (data?.status === "error") throw new ApiError(500, data.error ?? "La IA no pudo completar el análisis");
    if (Date.now() - started > 14 * 60_000) throw new ApiError(504, "El análisis tardó demasiado. Intente nuevamente.");
  }
}

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function downloadUrl(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
