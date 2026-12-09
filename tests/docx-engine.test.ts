import { describe, expect, it } from "vitest";
import PizZip from "pizzip";
import {
  anonymize, compareDocx, deanonymize, extractDocument, markDocx, renderDocx, validateTemplate,
  buildDocx, templateFieldNames, type FieldProposal,
} from "../shared/docx-engine";
import { applyFormat, isValidRut, numeroALetras } from "../shared/formatters";
import { buildFixture } from "./fixture";

const proposals: FieldProposal[] = [
  { texto_literal: "Juan Pérez Soto", nombre_campo: "nombre_declarante", tipo: "nombre" },
  { texto_literal: "12.345.678-5", nombre_campo: "rut_declarante", tipo: "rut" },
  { texto_literal: "Los Aromos 123, Coquimbo", nombre_campo: "domicilio", tipo: "direccion" },
  { texto_literal: "$15.000.000.- (quince millones de pesos)", nombre_campo: "monto", tipo: "monto" },
  { texto_literal: "9 de diciembre de 2026", nombre_campo: "fecha", tipo: "fecha" },
  { texto_literal: "14:30 hrs.", nombre_campo: "hora", tipo: "hora" },
  { texto_literal: "245", nombre_campo: "numero_oficio", tipo: "numero" },
];

describe("extracción", () => {
  it("une runs divididos y recorre cuerpo, tablas, encabezado y pie", () => {
    const ex = extractDocument(buildFixture());
    const texts = ex.paragraphs.map((p) => p.text);
    expect(texts.some((t) => t.includes("don Juan Pérez Soto, RUT 12.345.678-5"))).toBe(true);
    expect(texts).toContain("Juan Pérez Soto"); // celda de tabla
    expect(ex.paragraphs.find((p) => p.part === "word/header1.xml")?.text).toBe("Coquimbo, 9 de diciembre de 2026");
    expect(ex.promptText).toContain("## Pie de página");
  });
});

describe("marcado + prueba de fidelidad", () => {
  it("marca campos partidos en varios runs y la prueba sale IDÉNTICA", () => {
    const original = buildFixture();
    const marked = markDocx(original, proposals);
    expect(marked.delimiters).toEqual({ start: "{", end: "}" });
    expect(marked.occurrences.nombre_declarante).toBe(2); // cuerpo + tabla (el pie está en MAYÚSCULAS)
    expect(marked.occurrences.fecha).toBe(2); // cuerpo + encabezado
    expect(marked.warnings.filter((w) => w.code !== "no_encontrado")).toEqual([]);

    const names = templateFieldNames(marked.bytes, marked.delimiters).sort();
    expect(names).toEqual(proposals.map((p) => p.nombre_campo).sort());

    const report = validateTemplate(original, marked.bytes, marked.originalValues, marked.delimiters);
    expect(report.diffs).toEqual([]);
    expect(report.identical).toBe(true);
    expect(report.checkedCharacters).toBeGreaterThan(100);
  });

  it("el marcador hereda el formato (negrita) del texto original", () => {
    const marked = markDocx(buildFixture(), proposals);
    const xml = new PizZip(marked.bytes).file("word/document.xml")!.asText();
    expect(xml).toMatch(/<w:b\/><w:sz w:val="24"\/><\/w:rPr><w:t xml:space="preserve">\{monto\}<\/w:t>/);
    // la imagen, la tabla y el tamaño oficio siguen ahí
    expect(xml).toContain('w:h="18720"');
    expect(xml).toContain("<w:tbl>");
    expect(new PizZip(marked.bytes).file("word/media/timbre.png")).toBeTruthy();
  });

  it("rechaza un campo con formato mixto y muestra qué cambió", () => {
    const original = buildFixture();
    const marked = markDocx(original, [
      ...proposals,
      { texto_literal: "María González", nombre_campo: "testigo", tipo: "nombre" },
    ]);
    expect(marked.warnings.some((w) => w.code === "formato_mixto" && w.field === "testigo")).toBe(true);
    const report = validateTemplate(original, marked.bytes, marked.originalValues, marked.delimiters);
    expect(report.identical).toBe(false);
    const d = report.diffs[0];
    expect(d.kind).toBe("formato");
    expect(d.location).toContain("Cuerpo del documento");
    expect(d.expected).not.toContain("negrita");
    expect(d.actual).toContain("negrita");
  });

  it("detecta cambios de texto y de estructura", () => {
    const original = buildFixture();
    const marked = markDocx(original, proposals);
    const wrong = renderDocx(marked.bytes, { ...marked.originalValues, monto: "$1" }, { delimiters: marked.delimiters });
    const r1 = compareDocx(original, wrong);
    expect(r1.identical).toBe(false);
    expect(r1.diffs[0].kind).toBe("texto");

    const zip = new PizZip(original);
    zip.file("word/document.xml", zip.file("word/document.xml")!.asText().replace('w:h="18720"', 'w:h="15840"'));
    const r2 = compareDocx(original, zip.generate({ type: "uint8array" }) as Uint8Array);
    expect(r2.diffs.some((d) => d.kind === "estructura")).toBe(true);
  });

  it("usa delimiters alternativos si el documento ya contiene llaves", () => {
    const doc = buildDocx([{ texto: "Art. {5} de la ley. Nombre: Ana Rojas" }]);
    const m = markDocx(doc, [{ texto_literal: "Ana Rojas", nombre_campo: "nombre", tipo: "nombre" }]);
    expect(m.delimiters.start).toBe("[[");
    expect(validateTemplate(doc, m.bytes, m.originalValues, m.delimiters).identical).toBe(true);
  });
});

describe("uso diario (sin IA)", () => {
  it("genera el documento con nuevos datos conservando formato", () => {
    const marked = markDocx(buildFixture(), proposals);
    const out = renderDocx(marked.bytes, {
      nombre_declarante: "Ana Rojas Díaz",
      rut_declarante: applyFormat("rut_puntos", "98765432-5"),
      domicilio: "Av. del Mar 456, La Serena",
      monto: applyFormat("monto_palabras", "2500000"),
      fecha: applyFormat("fecha_larga", "2026-12-10"),
      hora: applyFormat("hora_hrs", "09:15"),
      numero_oficio: "246",
    }, { delimiters: marked.delimiters });
    const text = extractDocument(out).paragraphs.map((p) => p.text).join("\n");
    expect(text).toContain("don Ana Rojas Díaz, RUT 98.765.432-5");
    expect(text).toContain("$2.500.000.- (dos millones quinientos mil pesos)");
    expect(text).toContain("el día 10 de diciembre de 2026 a las 09:15 hrs.");
  });
});

describe("anonimización y formatos", () => {
  it("oculta RUT y nombres y los recupera", () => {
    const src = "Don Juan Pérez Soto, RUT 12.345.678-5, correo juan@x.cl";
    const a = anonymize(src, [{ value: "Juan Pérez Soto", kind: "nombre" }]);
    expect(a.text).not.toContain("Juan");
    expect(a.text).not.toContain("12.345.678-5");
    expect(a.text).not.toContain("juan@x.cl");
    expect(deanonymize(a.text, a.entries)).toBe(src);
  });

  it("números a palabras y RUT", () => {
    expect(numeroALetras(15_000_000)).toBe("quince millones");
    expect(numeroALetras(21_001)).toBe("veintiún mil uno");
    expect(numeroALetras(1_500_100)).toBe("un millón quinientos mil cien");
    expect(applyFormat("monto_palabras", "15000000")).toBe("$15.000.000.- (quince millones de pesos)");
    expect(isValidRut("12.345.678-5")).toBe(true);
    expect(isValidRut("12.345.678-9")).toBe(false);
  });
});

describe("detección sin IA", () => {
  it("encuentra montos, fechas, RUT, horas, correos y teléfonos sin solaparse", async () => {
    const { detectFields } = await import("../shared/docx-engine");
    const f = detectFields([
      "Don Juan Pérez Soto, RUT 12.345.678-5, recibe $15.000.000.- (quince millones de pesos) el 9 de diciembre de 2026 a las 14:30 hrs.",
      "Coquimbo, 9 de diciembre de 2026. Fono +56 9 1234 5678, correo juan@x.cl, plazo al 10/01/2027.",
      "Testigo: RUT 9.876.543-3 y pago de $3.000 (tres mil pesos).",
    ]);
    const lits = f.map((x) => `${x.nombre_campo}=${x.texto_literal}`);
    expect(lits).toEqual([
      "monto=$15.000.000.- (quince millones de pesos)",
      "fecha=9 de diciembre de 2026",
      "rut=12.345.678-5",
      "hora=14:30 hrs.",
      "fecha_2=10/01/2027",
      "correo=juan@x.cl",
      "telefono=+56 9 1234 5678",
      "monto_2=$3.000 (tres mil pesos)",
      "rut_2=9.876.543-3",
    ]);
  });

  it("lo detectado pasa la prueba de fidelidad sobre el documento de ejemplo", async () => {
    const { detectFields } = await import("../shared/docx-engine");
    const original = buildFixture();
    const props = detectFields(extractDocument(original).paragraphs.map((p) => p.text));
    expect(props.map((p) => p.tipo)).toEqual(expect.arrayContaining(["monto", "fecha", "rut", "hora"]));
    const m = markDocx(original, props);
    expect(validateTemplate(original, m.bytes, m.originalValues, m.delimiters).identical).toBe(true);
  });
});
