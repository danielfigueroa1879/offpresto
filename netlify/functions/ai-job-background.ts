/**
 * Netlify BACKGROUND Function (hasta 15 min): procesa un trabajo de IA.
 * El cliente crea antes la fila en ai_jobs (RLS: solo la suya, estado
 * 'pendiente'), llama a esta función (responde 202 al instante) y luego
 * consulta ai_jobs hasta que quede 'listo' o 'error'.
 *
 * POST /.netlify/functions/ai-job-background   { job_id }
 */
import { z } from "zod";
import { db, requireActiveSubscription, requireUser } from "./_lib/supabase";
import { analyzeFields, Answers, draftDocument, transcribePdf } from "./_lib/ai";
import { assertOwnKey, getBytes } from "./_lib/r2";

const Input = z.object({ job_id: z.string().uuid() });

const AnalyzeInput = z.object({ answers: Answers, prompt_text: z.string().min(1).max(400_000) });
const DraftInput = z.object({ answers: Answers });
const PdfInput = z.object({ answers: Answers, pdf_key: z.string() });

export default async (req: Request) => {
  let jobId: string | null = null;
  try {
    const user = await requireUser(req);
    jobId = Input.parse(await req.json()).job_id;

    // Toma el trabajo de forma atómica (evita dobles ejecuciones).
    const { data: job } = await db()
      .from("ai_jobs")
      .update({ status: "procesando" })
      .eq("id", jobId).eq("user_id", user.id).eq("status", "pendiente")
      .select("*").single();
    if (!job) return;
    await requireActiveSubscription(user.id);

    let result: unknown;
    switch (job.kind) {
      case "analizar_docx": {
        const i = AnalyzeInput.parse(job.input);
        result = await analyzeFields(i.prompt_text, i.answers);
        break;
      }
      case "borrador_ia": {
        const i = DraftInput.parse(job.input);
        result = await draftDocument(i.answers);
        break;
      }
      case "transcribir_pdf": {
        const i = PdfInput.parse(job.input);
        assertOwnKey(user.id, i.pdf_key);
        result = await transcribePdf(await getBytes(i.pdf_key), i.answers);
        break;
      }
    }
    // El texto enviado ya no se necesita: se borra del input (minimización de datos).
    await db().from("ai_jobs")
      .update({ status: "listo", result, input: { ...job.input, prompt_text: undefined } })
      .eq("id", jobId);
  } catch (e) {
    console.error("ai-job", jobId, e);
    if (jobId) {
      const msg = e instanceof Error ? e.message : "Error desconocido";
      await db().from("ai_jobs").update({ status: "error", error: msg.slice(0, 500) }).eq("id", jobId);
    }
  }
};
