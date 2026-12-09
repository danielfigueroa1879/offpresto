import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { markDocx, validateTemplate, renderDocx, extractDocument } from "../shared/docx-engine";

// Documento real generado por python-docx (plantilla Word completa: styles, settings, theme, docProps).
const path = process.env.REAL_DOCX;
describe.skipIf(!path || !existsSync(path))("docx real", () => {
  it("marca, valida idéntico y genera", () => {
    const original = new Uint8Array(readFileSync(path!));
    const m = markDocx(original, [
      { texto_literal: "9 de diciembre de 2026", nombre_campo: "fecha", tipo: "fecha" },
      { texto_literal: "Rosa Muñoz Vega", nombre_campo: "nombre", tipo: "nombre" },
      { texto_literal: "15.678.901-2", nombre_campo: "rut", tipo: "rut" },
      { texto_literal: "$3.000 (tres mil pesos)", nombre_campo: "monto", tipo: "monto" },
      { texto_literal: "1.234", nombre_campo: "numero_oficio", tipo: "numero" },
    ]);
    expect(m.occurrences).toEqual({ fecha: 1, nombre: 1, rut: 1, monto: 1, numero_oficio: 1 });
    const rep = validateTemplate(original, m.bytes, m.originalValues, m.delimiters);
    expect(rep.diffs).toEqual([]);
    const out = renderDocx(m.bytes, { fecha: "1 de enero de 2027", nombre: "Ana Soto", rut: "9.876.543-3", monto: "$5.000 (cinco mil pesos)", numero_oficio: "77" }, { delimiters: m.delimiters });
    const txt = extractDocument(out).paragraphs.map((p) => p.text).join("\n");
    expect(txt).toContain("a 1 de enero de 2027, comparece doña Ana Soto, cédula 9.876.543-3.");
    expect(txt).toContain("Oficio N° 77");
  });
});
