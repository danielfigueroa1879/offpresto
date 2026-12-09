/**
 * Detección de campos SIN IA (determinista, instantánea, nada sale del navegador).
 * Encuentra datos con formato reconocible: montos, fechas, RUT, horas, correos
 * y teléfonos. Nombres, lugares y relatos los marca el usuario en la revisión.
 */
import type { FieldProposal, FieldType } from "./types";

const MESES = "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";

interface Rule {
  tipo: FieldType;
  base: string;      // prefijo del nombre de campo
  etiqueta: string;
  descripcion: string;
  re: RegExp;
}

// El orden importa: lo más largo/específico primero (un monto contiene dígitos que parecen otras cosas).
const RULES: Rule[] = [
  {
    tipo: "monto", base: "monto", etiqueta: "Monto", descripcion: "Monto en pesos; se escribe solo el número",
    re: /\$\s?\d{1,3}(?:\.\d{3})*(?:,\d+)?(?:\.-)?(?:\s*\([^()]*?pesos?\))?/gi,
  },
  {
    tipo: "fecha", base: "fecha", etiqueta: "Fecha", descripcion: "Fecha del documento",
    re: new RegExp(`\\b\\d{1,2}\\s+de\\s+(?:${MESES})\\s+(?:de|del)\\s+(?:año\\s+)?\\d{4}\\b`, "gi"),
  },
  {
    tipo: "rut", base: "rut", etiqueta: "RUT", descripcion: "RUT con dígito verificador",
    re: /\b\d{1,2}\.?\d{3}\.?\d{3}\s?-\s?[\dkK]\b/g,
  },
  {
    tipo: "fecha", base: "fecha", etiqueta: "Fecha", descripcion: "Fecha (dd/mm/aaaa)",
    re: /\b\d{1,2}[/-]\d{1,2}[/-]\d{4}\b/g,
  },
  {
    tipo: "hora", base: "hora", etiqueta: "Hora", descripcion: "Hora (hh:mm)",
    re: /\b(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:hrs?\.?|horas))?/gi,
  },
  {
    tipo: "texto", base: "correo", etiqueta: "Correo electrónico", descripcion: "Correo electrónico",
    re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g,
  },
  {
    tipo: "numero", base: "telefono", etiqueta: "Teléfono", descripcion: "Número de teléfono",
    re: /(?:\+?56\s?)?9\s?\d{4}\s?\d{4}\b/g,
  },
];

/**
 * @param paragraphs Texto de cada párrafo (cuerpo, tablas, encabezados, pies).
 * @returns Propuestas con el mismo formato que devuelve la IA. Un mismo texto
 *          repetido produce un solo campo (se marcan todas sus apariciones).
 */
export function detectFields(paragraphs: string[]): FieldProposal[] {
  const byLiteral = new Map<string, FieldProposal>();
  const counters: Record<string, number> = {};

  for (const text of paragraphs) {
    const taken = new Uint8Array(text.length);
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      for (const m of text.matchAll(rule.re)) {
        const literal = m[0].trim();
        const start = m.index! + m[0].indexOf(literal);
        const end = start + literal.length;
        let overlap = false;
        for (let k = start; k < end; k++) if (taken[k]) { overlap = true; break; }
        if (overlap || !literal) continue;
        for (let k = start; k < end; k++) taken[k] = 1;
        if (byLiteral.has(literal)) continue;

        const n = (counters[rule.base] = (counters[rule.base] ?? 0) + 1);
        byLiteral.set(literal, {
          texto_literal: literal,
          nombre_campo: n === 1 ? rule.base : `${rule.base}_${n}`,
          tipo: rule.tipo,
          etiqueta: n === 1 ? rule.etiqueta : `${rule.etiqueta} ${n}`,
          descripcion: rule.descripcion,
        });
      }
    }
  }
  return [...byLiteral.values()];
}
