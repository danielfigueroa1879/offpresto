/**
 * IA (Claude) — se usa SOLO al crear plantillas, nunca en el uso diario.
 * La IA NO reescribe documentos: recibe texto y devuelve JSON con los
 * fragmentos variables exactos (texto_literal, nombre_campo, tipo).
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { FIELD_TYPES } from "../../../shared/docx-engine/types";

const MODEL = "claude-opus-5-5";

let client: Anthropic | null = null;
const ai = () => {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("La IA aún no está configurada (falta ANTHROPIC_API_KEY en Netlify). Avise al administrador.");
  }
  return (client ??= new Anthropic()); // lee ANTHROPIC_API_KEY
};

export const Answers = z.object({
  tipo_documento: z.string().max(200),
  uso: z.string().max(1000).default(""),
  firmante: z.string().max(300).default(""),
  detalles: z.string().max(4000).default(""),
});
export type Answers = z.infer<typeof Answers>;

const Campo = z.object({
  texto_literal: z.string(),
  nombre_campo: z.string(),
  tipo: z.enum(FIELD_TYPES as [string, ...string[]]),
  etiqueta: z.string(),
  descripcion: z.string(),
});

export const FieldsResult = z.object({ campos: z.array(Campo) });

export const DraftResult = z.object({
  hoja: z.enum(["carta", "oficio"]),
  fuente: z.string(),
  tamano_pt: z.number(),
  parrafos: z.array(z.object({
    texto: z.string(),
    alineacion: z.enum(["izquierda", "centro", "derecha", "justificado"]),
    negrita: z.boolean(),
    subrayado: z.boolean(),
  })),
  campos: z.array(Campo),
});

const SYSTEM = `Eres un asistente experto en documentos jurídicos, notariales, policiales y administrativos de Chile
(oficios, resoluciones, denuncias, partes, poderes, promesas de compraventa, directivas, autorizaciones).
Tu tarea es identificar los DATOS VARIABLES de un documento modelo para convertirlo en plantilla reutilizable.

Reglas estrictas:
- No reescribas, corrijas ni resumas el documento. Solo señalas fragmentos.
- "texto_literal" debe ser una copia EXACTA, carácter por carácter, de un fragmento del texto entregado
  (mismas mayúsculas, tildes, puntuación, espacios y comillas). Si el dato aparece varias veces igual, inclúyelo una vez.
- Marca como variable lo que cambia de un documento a otro del mismo tipo: nombres de personas, RUT, domicilios,
  fechas, horas, lugares de los hechos, montos (incluida su expresión en palabras, como un solo fragmento junto al número
  si están juntos), números de oficio/rol/causa, patentes, descripciones de circunstancias o relatos de hechos.
- NO marques texto fijo: títulos, fórmulas legales, citas de leyes, nombre de la institución emisora, cargos fijos
  del firmante habitual, encabezados y pies que no cambian.
- Si un relato o resumen de circunstancias ocupa un párrafo completo, márcalo como un solo campo de tipo "parrafo".
- "nombre_campo": snake_case en español sin tildes, único y descriptivo (ej. nombre_denunciante, rut_vendedor, fecha_hechos).
- "etiqueta": texto corto para el formulario (ej. "Nombre del denunciante").
- "descripcion": ayuda breve para quien llena el formulario, indicando el formato esperado.
- Los datos pueden venir seudonimizados (ej. "Andrés Ficticio Uno", "DATO OCULTO 2"): trátalos como datos reales variables.`;

function parse<T>(schema: z.ZodType<T>, msg: Anthropic.Beta.BetaMessage): T {
  if (msg.stop_reason === "refusal") throw new Error("La IA no pudo procesar este documento.");
  if (msg.stop_reason === "max_tokens") throw new Error("El documento es demasiado largo para analizarlo de una vez.");
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return schema.parse(JSON.parse(text));
}

async function call<T>(schema: z.ZodType<T>, content: Anthropic.Beta.BetaContentBlockParam[]): Promise<T> {
  const stream = ai().beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "medium", format: zodOutputFormat(schema) },
    system: SYSTEM,
    messages: [{ role: "user", content }],
  });
  return parse(schema, await stream.finalMessage());
}

function describeAnswers(a: Answers): string {
  return `Tipo de documento: ${a.tipo_documento}\nUso: ${a.uso || "-"}\nQuién firma: ${a.firmante || "-"}\nDetalles: ${a.detalles || "-"}`;
}

/** Documento Word subido: identificar campos en el texto extraído (posiblemente seudonimizado). */
export async function analyzeFields(promptText: string, answers: Answers) {
  const result = await call(FieldsResult, [{
    type: "text",
    text: `${describeAnswers(answers)}\n\nTexto del documento (cada párrafo numerado; ⏎ = salto de línea, ⇥ = tabulación):\n\n${promptText}\n\nDevuelve la lista de campos variables.`,
  }]);
  // Defensa: descartar fragmentos que no existan literalmente en el texto.
  const campos = result.campos.filter((c) => c.texto_literal.trim() && promptText.includes(c.texto_literal));
  return { campos, descartados: result.campos.length - campos.length };
}

/** Sin documento: la IA redacta un borrador con datos de ejemplo + sus campos. */
export async function draftDocument(answers: Answers) {
  const r = await call(DraftResult, [{
    type: "text",
    text: `${describeAnswers(answers)}\n\nNo hay documento modelo. Redacta un borrador formal y completo de este tipo de documento según la práctica chilena,
con datos de EJEMPLO verosímiles (ficticios) en cada dato variable. Devuelve los párrafos en orden con su alineación y
negrita, el tamaño de hoja y fuente habituales, y la lista de campos cuyo texto_literal sea exactamente el dato de ejemplo usado.`,
  }]);
  return keepFoundFields(r);
}

/** Solo PDF: transcripción fiel del texto (requiere revisión de formato). */
export async function transcribePdf(pdf: Uint8Array, answers: Answers) {
  const r = await call(DraftResult, [
    { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf).toString("base64") } },
    {
      type: "text",
      text: `${describeAnswers(answers)}\n\nTranscribe este PDF párrafo por párrafo SIN cambiar una sola palabra ni signo,
indicando alineación y negrita de cada párrafo, tamaño de hoja y fuente aproximada. Luego identifica los campos variables
cuyo texto_literal aparezca exactamente en tu transcripción.`,
    },
  ]);
  return keepFoundFields(r);
}

function keepFoundFields(r: z.infer<typeof DraftResult>) {
  const all = r.parrafos.map((p) => p.texto).join("\n");
  return { ...r, campos: r.campos.filter((c) => c.texto_literal.trim() && all.includes(c.texto_literal)) };
}
