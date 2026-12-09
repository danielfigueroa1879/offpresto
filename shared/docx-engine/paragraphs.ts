/**
 * Mapa de texto de párrafos.
 *
 * Word divide el texto de un párrafo en muchos "runs" (<w:r>) por motivos
 * ajenos al usuario (corrector ortográfico, historial de edición, rsid...).
 * Ej.: "Juan Pérez" puede quedar como <w:r><w:t>Ju</w:t></w:r><w:r><w:t>an Pérez</w:t></w:r>.
 *
 * Aquí construimos, por cada párrafo, el texto continuo + una tabla de
 * segmentos que indica qué nodo <w:t> aporta cada rango de caracteres.
 * Con eso podemos buscar un fragmento literal aunque esté repartido en
 * varios runs, y luego reescribir solo esos nodos.
 */
import PizZip from "pizzip";
import { ELEMENT_NODE, XDocument, XElement, closestW, firstW, isW, parseXml } from "./xml";

export type Segment =
  | { kind: "t"; node: XElement; run: XElement; start: number; end: number }
  /** Carácter no editable (tabulación, salto de línea, guion duro...). */
  | { kind: "x"; run: XElement | null; start: number; end: number; char: string };

export interface ParagraphMap {
  el: XElement;
  index: number;
  text: string;
  segments: Segment[];
}

/** Partes del paquete que contienen texto del documento. */
export const CONTENT_PART_RE = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/;

export function contentParts(zip: PizZip): string[] {
  const names = Object.keys(zip.files).filter((n) => CONTENT_PART_RE.test(n) && !zip.files[n].dir);
  const rank = (n: string) =>
    n === "word/document.xml" ? 0 : n.includes("header") ? 1 : n.includes("footer") ? 2 : 3;
  return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "en", { numeric: true }));
}

export function partLabel(part: string): string {
  const m = part.match(/word\/(\w+?)(\d*)\.xml$/);
  if (!m) return part;
  const n = m[2] ? ` ${m[2]}` : "";
  switch (m[1]) {
    case "document": return "Cuerpo del documento";
    case "header": return `Encabezado${n}`;
    case "footer": return `Pie de página${n}`;
    case "footnotes": return "Notas al pie";
    case "endnotes": return "Notas finales";
    case "comments": return "Comentarios";
    default: return part;
  }
}

const SKIP_DESCEND = new Set(["pPr", "rPr", "delText", "instrText", "del", "moveFrom", "txbxContent"]);

const SPECIAL_CHARS: Record<string, string> = {
  tab: "\t",
  br: "\n",
  cr: "\n",
  noBreakHyphen: "‑",
  softHyphen: "­",
  sym: "￼",
};

export function mapParagraphs(doc: XDocument): ParagraphMap[] {
  const out: ParagraphMap[] = [];
  const all = doc.getElementsByTagNameNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "p");
  for (let i = 0; i < all.length; i++) {
    const p = all[i];
    const segments: Segment[] = [];
    let text = "";

    const walk = (el: XElement) => {
      for (let c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== ELEMENT_NODE) continue;
        if (isW(c, "p")) continue; // párrafo anidado (cuadro de texto): tiene su propio mapa
        if (c.namespaceURI === "http://schemas.openxmlformats.org/wordprocessingml/2006/main") {
          const ln = c.localName as string;
          if (ln === "t") {
            const t = (c.textContent ?? "") as string;
            const run = closestW(c, "r");
            segments.push({ kind: "t", node: c, run, start: text.length, end: text.length + t.length });
            text += t;
            continue;
          }
          if (ln in SPECIAL_CHARS && isW(c.parentNode, "r")) {
            const ch = SPECIAL_CHARS[ln];
            segments.push({ kind: "x", run: c.parentNode, start: text.length, end: text.length + 1, char: ch });
            text += ch;
            continue;
          }
          if (SKIP_DESCEND.has(ln)) continue;
        }
        walk(c);
      }
    };
    walk(p);
    out.push({ el: p, index: i, text, segments });
  }
  return out;
}

export function runProps(run: XElement | null): XElement | null {
  return run ? firstW(run, "rPr") : null;
}

export function readPart(zip: PizZip, name: string): XDocument {
  return parseXml(zip.file(name)!.asText());
}

export function loadZip(bytes: Uint8Array | ArrayBuffer): PizZip {
  return new PizZip(bytes);
}
