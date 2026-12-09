/**
 * Paso 3: PRUEBA DE FIDELIDAD OBLIGATORIA.
 *
 * Se genera un documento con la plantilla marcada inyectando los valores
 * originales, y se compara con el .docx original a cuatro niveles:
 *
 *  1. Paquete: mismo conjunto de archivos internos. Imágenes, logos, timbres,
 *     fuentes incrustadas y demás binarios deben ser idénticos byte a byte.
 *  2. Partes XML no textuales (estilos, numeración, temas, configuración,
 *     relaciones): igualdad canónica.
 *  3. Esqueleto de cada parte de contenido (cuerpo, encabezados, pies):
 *     se compara todo el XML excepto el texto de <w:t> → detecta cualquier
 *     cambio en párrafos, sangrías, interlineado, alineación, tablas,
 *     márgenes, tamaño de hoja (w:sectPr), saltos, dibujos y su posición.
 *  4. Flujo carácter a carácter por párrafo: cada carácter debe ser igual y
 *     estar en un run con el mismo <w:rPr> (fuente, tamaño, negrita, cursiva,
 *     subrayado, color...). Detecta cambios de texto, signos, tildes,
 *     mayúsculas y formato.
 *
 * Si los cuatro niveles coinciden, Word/LibreOffice renderizan ambos archivos
 * de forma idéntica (misma entrada → misma salida). Cualquier diferencia se
 * reporta con ubicación exacta y la plantilla NO se guarda.
 */
import PizZip from "pizzip";
import { CONTENT_PART_RE, mapParagraphs, partLabel, ParagraphMap, runProps } from "./paragraphs";
import { canonical, describeRunProps, isW, parseXml, XElement } from "./xml";
import { renderDocx } from "./render";
import { DiffItem, ENGINE_VERSION, ValidationReport, type Delimiters } from "./types";

const MAX_DIFFS = 50;

export function validateTemplate(
  originalBytes: Uint8Array | ArrayBuffer,
  templateBytes: Uint8Array | ArrayBuffer,
  originalValues: Record<string, string>,
  delimiters: Delimiters,
): ValidationReport {
  let rendered: Uint8Array;
  try {
    rendered = renderDocx(templateBytes, originalValues, { delimiters, strict: true });
  } catch (e) {
    return report([{
      kind: "estructura", part: "-", location: "Generación de prueba",
      message: `No se pudo generar el documento de prueba: ${describeError(e)}`,
    }], 0, 0, 0);
  }
  return compareDocx(originalBytes, rendered);
}

export function compareDocx(aBytes: Uint8Array | ArrayBuffer, bBytes: Uint8Array | ArrayBuffer): ValidationReport {
  const a = new PizZip(aBytes);
  const b = new PizZip(bBytes);
  const diffs: DiffItem[] = [];
  const push = (d: DiffItem) => { if (diffs.length < MAX_DIFFS) diffs.push(d); };
  let parts = 0, paragraphs = 0, chars = 0;

  const files = (z: PizZip) => Object.keys(z.files).filter((n) => !z.files[n].dir).sort();
  const fa = files(a), fb = new Set(files(b));
  for (const n of fa) if (!fb.has(n)) push({ kind: "archivo", part: n, location: n, message: "Falta un archivo interno del documento original" });
  for (const n of fb) if (!fa.includes(n)) push({ kind: "archivo", part: n, location: n, message: "Apareció un archivo interno que no estaba en el original" });

  for (const name of fa) {
    if (!fb.has(name)) continue;
    parts++;
    const ua = a.file(name)!.asUint8Array();
    const ub = b.file(name)!.asUint8Array();
    if (bytesEqual(ua, ub)) {
      if (CONTENT_PART_RE.test(name)) {
        const pm = mapParagraphs(parseXml(a.file(name)!.asText()));
        paragraphs += pm.length;
        chars += pm.reduce((s, p) => s + p.text.length, 0);
      }
      continue;
    }
    const isXml = /\.(xml|rels)$/i.test(name);
    if (!isXml) {
      push({ kind: "archivo", part: name, location: name, message: "Un recurso binario (imagen, logo, timbre o fuente) cambió" });
      continue;
    }
    const da = parseXml(a.file(name)!.asText());
    const db = parseXml(b.file(name)!.asText());

    if (!CONTENT_PART_RE.test(name)) {
      if (canonical(da.documentElement) !== canonical(db.documentElement)) {
        push({ kind: "estructura", part: name, location: name, message: "Cambió una definición interna (estilos, numeración, configuración o relaciones)" });
      }
      continue;
    }

    // Nivel 3: esqueleto sin texto
    const skA = canonical(da.documentElement, skeletonFilter);
    const skB = canonical(db.documentElement, skeletonFilter);
    if (skA !== skB) {
      const at = firstDifference(skA, skB);
      push({
        kind: "estructura", part: name, location: partLabel(name),
        message: "Cambió la estructura o el formato de página/párrafo (márgenes, sangrías, tablas, imágenes, saltos o posición de elementos)",
        expected: skA.slice(Math.max(0, at - 80), at + 80),
        actual: skB.slice(Math.max(0, at - 80), at + 80),
      });
      continue; // el flujo de caracteres no es comparable si cambió la estructura
    }

    // Nivel 4: carácter a carácter con formato
    const pa = mapParagraphs(da), pb = mapParagraphs(db);
    paragraphs += pa.length;
    for (let i = 0; i < pa.length; i++) {
      chars += pa[i].text.length;
      const d = compareParagraph(pa[i], pb[i], name);
      if (d) push(d);
    }
  }
  return report(diffs, parts, paragraphs, chars);
}

/** Quita <w:t> y los runs que solo contenían texto: lo demás debe ser idéntico. */
function skeletonFilter(el: XElement): "drop" | "keep" {
  if (isW(el, "t")) return "drop";
  if (isW(el, "proofErr")) return "drop"; // marcas del corrector ortográfico, invisibles
  if (isW(el, "r")) {
    for (let c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1 && !isW(c, "rPr") && !isW(c, "t")) return "keep";
    }
    return "drop";
  }
  return "keep";
}

interface StyledChar { ch: string; key: string; rPr: XElement | null }

function styledChars(p: ParagraphMap): StyledChar[] {
  const out: StyledChar[] = [];
  for (const s of p.segments) {
    const rPr = runProps(s.run);
    const key = canonical(rPr);
    const text = s.kind === "t" ? p.text.slice(s.start, s.end) : s.char;
    for (const ch of text) out.push({ ch, key, rPr });
  }
  return out;
}

function compareParagraph(a: ParagraphMap, b: ParagraphMap | undefined, part: string): DiffItem | null {
  const location = `${partLabel(part)}, párrafo ${a.index + 1}`;
  if (!b) return { kind: "estructura", part, location, message: "El párrafo desapareció" };
  if (a.text !== b.text) {
    const at = firstDifference(a.text, b.text);
    return {
      kind: "texto", part, location,
      message: `El texto cambió en la posición ${at + 1}`,
      expected: context(a.text, at),
      actual: context(b.text, at),
    };
  }
  const ca = styledChars(a), cb = styledChars(b);
  for (let i = 0; i < ca.length; i++) {
    if (ca[i].key !== cb[i]?.key) {
      return {
        kind: "formato", part, location,
        message: `El formato cambió en "${context(a.text, i)}"`,
        expected: describeRunProps(ca[i].rPr),
        actual: describeRunProps(cb[i]?.rPr ?? null),
      };
    }
  }
  return null;
}

function context(s: string, at: number): string {
  const from = Math.max(0, at - 25);
  return (from > 0 ? "…" : "") + s.slice(from, at + 25) + (at + 25 < s.length ? "…" : "");
}

function firstDifference(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return n;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function describeError(e: unknown): string {
  // docxtemplater agrupa errores en properties.errors
  const any = e as { properties?: { errors?: Array<{ properties?: { explanation?: string } }> }; message?: string };
  const list = any?.properties?.errors?.map((x) => x.properties?.explanation).filter(Boolean);
  return list?.length ? list.join("; ") : String(any?.message ?? e);
}

function report(diffs: DiffItem[], parts: number, paragraphs: number, chars: number): ValidationReport {
  return {
    identical: diffs.length === 0,
    engineVersion: ENGINE_VERSION,
    checkedParts: parts,
    checkedParagraphs: paragraphs,
    checkedCharacters: chars,
    diffs,
    checkedAt: new Date().toISOString(),
  };
}
