/**
 * Paso 2: marcar {campo} dentro del MISMO .docx original.
 *
 * Algoritmo (por cada parte: cuerpo, encabezados, pies, notas):
 *  1. Construir el mapa de texto de cada párrafo (ver paragraphs.ts).
 *  2. Buscar TODAS las apariciones de cada texto_literal (de mayor a menor
 *     longitud para que "Juan Pérez Soto" gane a "Juan"), exigiendo límites
 *     de palabra y que no se solapen con otro campo ya ubicado.
 *  3. Reemplazar cada aparición de derecha a izquierda:
 *       - el primer <w:t> que toca la coincidencia recibe "{campo}" en la
 *         posición exacta → el marcador hereda el <w:rPr> de ese run
 *         (fuente, tamaño, negrita, color...);
 *       - a los <w:t> siguientes se les quita solo la porción cubierta
 *         (los runs divididos por Word quedan "unificados" en el primero);
 *       - no se crean ni se borran runs, párrafos, estilos ni propiedades:
 *         todo lo que no es el texto variable queda byte a byte igual.
 *  4. Solo se reserializan las partes XML que efectivamente cambiaron.
 *
 * Si una coincidencia abarca runs con formatos distintos (p. ej. la mitad en
 * negrita) se emite una advertencia: la prueba de fidelidad lo detectará y la
 * plantilla no se guardará hasta que el usuario ajuste ese campo.
 */
import { contentParts, loadZip, mapParagraphs, partLabel, readPart, Segment } from "./paragraphs";
import { canonical, serializeXml, XML_NS } from "./xml";
import type { Delimiters, FieldProposal, MarkResult, MarkWarning } from "./types";
import { FIELD_NAME_RE, sanitizeFieldName } from "../fieldname";

const DELIMITER_CANDIDATES: Delimiters[] = [
  { start: "{", end: "}" },
  { start: "[[", end: "]]" },
  { start: "«", end: "»" },
  { start: "⟦", end: "⟧" },
];

const WORD_CHAR = /[\p{L}\p{N}]/u;
export { FIELD_NAME_RE, sanitizeFieldName };

/** Normaliza lo que la IA pudo devolver con los símbolos visuales del prompt. */
export function normalizeLiteral(lit: string): string {
  return lit.replace(/ ⏎ /g, "\n").replace(/ ⇥ /g, "\t");
}

/** Elige delimitadores que no existan en el texto del documento (evita romper llaves literales). */
export function chooseDelimiters(allText: string): Delimiters {
  for (const d of DELIMITER_CANDIDATES) {
    if (!allText.includes(d.start) && !allText.includes(d.end)) return d;
  }
  throw new Error("El documento contiene todos los delimitadores posibles; no se puede marcar de forma segura.");
}

interface Match {
  start: number;
  end: number;
  field: string;
}

export function markDocx(original: Uint8Array | ArrayBuffer, proposals: FieldProposal[]): MarkResult {
  const zip = loadZip(original);
  const parts = contentParts(zip);
  const warnings: MarkWarning[] = [];

  // Validar y agrupar campos
  const fields = new Map<string, Set<string>>(); // nombre -> literales
  const originalValues: Record<string, string> = {};
  for (const p of proposals) {
    const name = p.nombre_campo;
    const literal = normalizeLiteral(p.texto_literal);
    if (!FIELD_NAME_RE.test(name)) {
      warnings.push({ code: "nombre_invalido", field: name, message: `Nombre de campo inválido: "${name}"` });
      continue;
    }
    if (!literal.trim()) continue;
    if (!fields.has(name)) fields.set(name, new Set());
    fields.get(name)!.add(literal);
    // Si un mismo campo tiene literales distintos, la prueba usará el primero
    // y detectará la diferencia en los demás (comportamiento deseado).
    if (!(name in originalValues)) originalValues[name] = literal;
  }

  const ordered: Array<{ name: string; literal: string }> = [];
  for (const [name, lits] of fields) for (const literal of lits) ordered.push({ name, literal });
  ordered.sort((a, b) => b.literal.length - a.literal.length);

  // Texto total para elegir delimitadores
  const docs = parts.map((part) => ({ part, doc: readPart(zip, part) }));
  const maps = docs.map(({ part, doc }) => ({ part, doc, paras: mapParagraphs(doc) }));
  const allText = maps.flatMap((m) => m.paras.map((p) => p.text)).join("\n");
  const delimiters = chooseDelimiters(allText);

  const occurrences: Record<string, number> = {};
  for (const name of fields.keys()) occurrences[name] = 0;

  for (const { part, doc, paras } of maps) {
    let changed = false;
    for (const para of paras) {
      if (!para.text) continue;
      const taken = new Uint8Array(para.text.length);
      const matches: Match[] = [];

      for (const { name, literal } of ordered) {
        let from = 0;
        for (;;) {
          const at = para.text.indexOf(literal, from);
          if (at < 0) break;
          from = at + 1;
          const end = at + literal.length;
          const before = at > 0 ? para.text[at - 1] : "";
          const after = end < para.text.length ? para.text[end] : "";
          if ((before && WORD_CHAR.test(before) && WORD_CHAR.test(literal[0])) ||
              (after && WORD_CHAR.test(after) && WORD_CHAR.test(literal[literal.length - 1]))) continue;
          let overlap = false;
          for (let k = at; k < end; k++) if (taken[k]) { overlap = true; break; }
          if (overlap) continue;

          const covered = para.segments.filter((s) => s.end > at && s.start < end);
          if (covered.some((s) => s.kind === "x")) {
            warnings.push({
              code: "cruza_tabulacion", field: name,
              message: `"${literal}" cruza una tabulación o salto de línea; márquelo en partes.`,
              location: `${partLabel(part)}, párrafo ${para.index + 1}`,
            });
            continue;
          }
          const tsegs = covered as Array<Extract<Segment, { kind: "t" }>>;
          const firstKey = canonical(tsegs[0]?.run ? firstRPr(tsegs[0].run) : null);
          if (tsegs.some((s) => canonical(firstRPr(s.run)) !== firstKey)) {
            warnings.push({
              code: "formato_mixto", field: name,
              message: `"${literal}" tiene partes con formato distinto (p. ej. solo una parte en negrita). El campo tomará el formato del primer tramo.`,
              location: `${partLabel(part)}, párrafo ${para.index + 1}`,
            });
          }
          for (let k = at; k < end; k++) taken[k] = 1;
          matches.push({ start: at, end, field: name });
        }
      }

      // Aplicar de derecha a izquierda para no invalidar offsets previos.
      matches.sort((a, b) => b.start - a.start);
      for (const m of matches) {
        applyMatch(para.segments, m, `${delimiters.start}${m.field}${delimiters.end}`);
        occurrences[m.field]++;
        changed = true;
      }
    }
    if (changed) zip.file(part, serializeXml(doc));
  }

  for (const [name, n] of Object.entries(occurrences)) {
    if (n === 0) {
      warnings.push({
        code: "no_encontrado", field: name,
        message: `No se encontró el texto de "${name}" en el documento (revise espacios, tildes o comillas).`,
      });
    }
  }

  const bytes = zip.generate({ type: "uint8array", compression: "DEFLATE" }) as Uint8Array;
  return { bytes, delimiters, occurrences, originalValues, warnings };
}

function firstRPr(run: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let c = run?.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 1 && c.localName === "rPr") return c;
  }
  return null;
}

function applyMatch(segments: Segment[], m: Match, tag: string) {
  const covered = segments.filter((s) => s.kind === "t" && s.end > m.start && s.start < m.end) as Array<
    Extract<Segment, { kind: "t" }>
  >;
  covered.forEach((seg, i) => {
    const current = textOf(seg.node);
    const localStart = Math.max(0, m.start - seg.start);
    const localEnd = Math.min(seg.end, m.end) - seg.start;
    const next = i === 0
      ? current.slice(0, localStart) + tag + current.slice(localEnd)
      : current.slice(0, localStart) + current.slice(localEnd);
    setText(seg.node, next);
  });
}

function textOf(t: any): string { // eslint-disable-line @typescript-eslint/no-explicit-any
  return (t.textContent ?? "") as string;
}

function setText(t: any, value: string) { // eslint-disable-line @typescript-eslint/no-explicit-any
  while (t.firstChild) t.removeChild(t.firstChild);
  t.appendChild(t.ownerDocument.createTextNode(value));
  if (/^\s|\s$/.test(value)) t.setAttributeNS(XML_NS, "xml:space", "preserve");
}

