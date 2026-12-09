import PizZip from "pizzip";

/**
 * Documento de prueba que imita un oficio real de Word:
 *  - nombre y RUT partidos en varios runs (como hace Word con el corrector),
 *  - formatos distintos (Times 12 normal, negrita en el monto, Arial en el pie),
 *  - encabezado, pie de firma, tabla, imagen (timbre) y tamaño oficio.
 */
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
const TNR = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/></w:rPr>';
const TNR_B = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:b/><w:sz w:val="24"/></w:rPr>';
const r = (rpr: string, t: string) => `<w:r>${rpr}<w:t xml:space="preserve">${t}</w:t></w:r>`;

export function buildFixture(): Uint8Array {
  const body = [
    `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${r(TNR_B, "OFICIO N° 245")}</w:p>`,
    // Nombre partido en 3 runs con el mismo formato + proofErr entre medio
    `<w:p><w:pPr><w:jc w:val="both"/><w:ind w:firstLine="708"/><w:spacing w:line="360" w:lineRule="auto"/></w:pPr>` +
      r(TNR, "Por medio del presente, don ") +
      `<w:proofErr w:type="spellStart"/>` + r(TNR, "Ju") + r(TNR, "an Pé") + `<w:proofErr w:type="spellEnd"/>` +
      r(TNR, "rez Soto, RUT ") + r(TNR, "12.345") + r(TNR, ".678-5") +
      r(TNR, ", domiciliado en Los Aromos 123, Coquimbo, declara recibir la suma de ") +
      r(TNR_B, "$15.000.000.- (quince millones de pesos)") +
      r(TNR, " el día 9 de diciembre de 2026 a las 14:30 hrs.") + `</w:p>`,
    // Tabla
    `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>` +
      `<w:tr><w:tc><w:p>${r(TNR, "Nombre")}</w:p></w:tc><w:tc><w:p>${r(TNR, "Juan Pérez Soto")}</w:p></w:tc></w:tr></w:tbl>`,
    // Formato mixto: "María" en negrita y "González" normal dentro del mismo dato
    `<w:p>${r(TNR, "Testigo: ")}${r(TNR_B, "María ")}${r(TNR, "González")}</w:p>`,
    // Timbre (imagen) anclado
    `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="900000" cy="900000"/><wp:docPr id="1" name="Timbre"/></wp:inline></w:drawing></w:r></w:p>`,
    `<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="12240" w:h="18720"/><w:pgMar w:top="1417" w:right="1701" w:bottom="1417" w:left="1701" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`,
  ].join("");

  const zip = new PizZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/timbre.png"/></Relationships>`);
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${body}</w:body></w:document>`);
  zip.file("word/header1.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr ${W}><w:p><w:pPr><w:jc w:val="right"/></w:pPr>${r(TNR, "Coquimbo, 9 de diciembre de 2026")}</w:p></w:hdr>`);
  zip.file("word/footer1.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr ${W}><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${r('<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="18"/></w:rPr>', "JUAN PÉREZ SOTO – Sargento 1°")}</w:p></w:ftr>`);
  zip.file("word/media/timbre.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]));
  return zip.generate({ type: "uint8array", compression: "DEFLATE" }) as Uint8Array;
}
