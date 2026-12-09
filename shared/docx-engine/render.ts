/**
 * Generación determinista (uso diario, SIN IA).
 * docxtemplater reemplaza cada {campo} dentro del mismo <w:t>, por lo que el
 * valor hereda exactamente el formato del texto original.
 */
import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import type { Delimiters } from "./types";

export interface RenderOptions {
  delimiters: Delimiters;
  /** true: si falta un valor se lanza error (prueba de fidelidad). false: queda vacío. */
  strict?: boolean;
}

export class MissingFieldError extends Error {
  constructor(public field: string) {
    super(`Falta el valor del campo "${field}"`);
  }
}

export function renderDocx(
  templateBytes: Uint8Array | ArrayBuffer,
  data: Record<string, string>,
  opts: RenderOptions,
): Uint8Array {
  const zip = new PizZip(templateBytes);
  const doc = new Docxtemplater(zip, {
    delimiters: opts.delimiters,
    paragraphLoop: true,
    // Saltos de línea dentro de un valor (p.ej. "resumen de circunstancias")
    // se convierten en <w:br/> dentro del mismo run: mismo formato.
    linebreaks: true,
    nullGetter(part: { value?: string; module?: string }) {
      if (opts.strict && !part.module) throw new MissingFieldError(String(part.value));
      return "";
    },
  });
  doc.render(data);
  return doc.getZip().generate({ type: "uint8array", compression: "DEFLATE" }) as Uint8Array;
}

/** Nombres de campos presentes en una plantilla ya marcada. */
export function templateFieldNames(templateBytes: Uint8Array | ArrayBuffer, delimiters: Delimiters): string[] {
  const zip = new PizZip(templateBytes);
  const doc = new Docxtemplater(zip, { delimiters, paragraphLoop: true, linebreaks: true });
  const text = doc.getFullText();
  const names = new Set<string>();
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`${esc(delimiters.start)}\\s*([a-z][a-z0-9_]*)\\s*${esc(delimiters.end)}`, "g");
  for (const m of text.matchAll(re)) names.add(m[1]);
  return [...names];
}
