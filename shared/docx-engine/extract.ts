/**
 * Paso 1: extracción de texto para la IA.
 * La IA solo recibe TEXTO (nunca el .docx) numerado por párrafo,
 * y responde con los fragmentos variables. No reescribe nada.
 */
import { contentParts, loadZip, mapParagraphs, partLabel, readPart } from "./paragraphs";

export interface ExtractedParagraph {
  part: string;
  partLabel: string;
  index: number;
  text: string;
}

export interface ExtractedDocument {
  paragraphs: ExtractedParagraph[];
  /** Texto listo para enviar al modelo: "[n] texto" por línea, agrupado por sección. */
  promptText: string;
}

export function extractDocument(bytes: Uint8Array | ArrayBuffer): ExtractedDocument {
  const zip = loadZip(bytes);
  const paragraphs: ExtractedParagraph[] = [];
  for (const part of contentParts(zip)) {
    const doc = readPart(zip, part);
    for (const p of mapParagraphs(doc)) {
      if (p.text.trim() === "") continue;
      paragraphs.push({ part, partLabel: partLabel(part), index: p.index, text: p.text });
    }
  }
  const lines: string[] = [];
  let lastPart = "";
  paragraphs.forEach((p, i) => {
    if (p.part !== lastPart) {
      lines.push(`## ${p.partLabel}`);
      lastPart = p.part;
    }
    lines.push(`[${i + 1}] ${p.text.replace(/\n/g, " ⏎ ").replace(/\t/g, " ⇥ ")}`);
  });
  return { paragraphs, promptText: lines.join("\n") };
}

/** Todo el texto visible (para detectar delimitadores libres y anonimizar). */
export function fullText(bytes: Uint8Array | ArrayBuffer): string {
  return extractDocument(bytes).paragraphs.map((p) => p.text).join("\n");
}
