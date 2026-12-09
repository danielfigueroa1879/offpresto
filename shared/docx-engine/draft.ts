/**
 * Construye un .docx nuevo cuando NO hay documento de ejemplo (borrador IA)
 * o cuando el usuario solo tiene PDF (transcripción, marcada como
 * "requiere revisión de formato"). En ambos casos el resultado pasa por el
 * MISMO flujo de marcado + prueba de fidelidad que un Word subido.
 */
import PizZip from "pizzip";

export interface DraftParagraph {
  texto: string;
  alineacion?: "izquierda" | "centro" | "derecha" | "justificado";
  negrita?: boolean;
  subrayado?: boolean;
  tamano_pt?: number;
}

export interface DraftOptions {
  fuente?: string;
  tamano_pt?: number;
  hoja?: "carta" | "oficio";
}

const JC: Record<string, string> = { izquierda: "left", centro: "center", derecha: "right", justificado: "both" };

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function buildDocx(paragraphs: DraftParagraph[], opts: DraftOptions = {}): Uint8Array {
  const font = opts.fuente ?? "Arial";
  const size = Math.round((opts.tamano_pt ?? 12) * 2);
  // Carta 8,5"x11"; Oficio chileno 8,5"x13" (en twips)
  const [w, h] = opts.hoja === "oficio" ? [12240, 18720] : [12240, 15840];

  const body = paragraphs.map((p) => {
    const ppr = `<w:pPr><w:jc w:val="${JC[p.alineacion ?? "justificado"]}"/><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr>`;
    const rpr = `<w:rPr>${p.negrita ? "<w:b/>" : ""}${p.subrayado ? '<w:u w:val="single"/>' : ""}${p.tamano_pt ? `<w:sz w:val="${Math.round(p.tamano_pt * 2)}"/>` : ""}</w:rPr>`;
    const lines = p.texto.split("\n");
    const runs = lines.map((l, i) => `<w:r>${rpr}${i > 0 ? "<w:br/>" : ""}<w:t xml:space="preserve">${esc(l)}</w:t></w:r>`).join("");
    return `<w:p>${ppr}${runs}</w:p>`;
  }).join("");

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"/><w:pgMar w:top="1417" w:right="1701" w:bottom="1417" w:left="1701" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${esc(font)}" w:hAnsi="${esc(font)}" w:cs="${esc(font)}" w:eastAsia="${esc(font)}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:lang w:val="es-CL"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;

  const zip = new PizZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file("word/document.xml", documentXml);
  zip.file("word/styles.xml", stylesXml);
  return zip.generate({ type: "uint8array", compression: "DEFLATE" }) as Uint8Array;
}
