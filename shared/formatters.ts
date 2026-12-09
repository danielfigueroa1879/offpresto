/**
 * Formatos chilenos para que los valores ingresados en el formulario diario
 * conserven el MISMO estilo que tenían en el documento original
 * (p. ej. "$15.000.000.- (quince millones de pesos)").
 */
import { rutDv } from "./docx-engine/anonymize";

export type FormatKey =
  | "rut_puntos"        // 12.345.678-9
  | "rut_sin_puntos"    // 12345678-9
  | "monto_simple"      // $15.000.000
  | "monto_guion"       // $15.000.000.-
  | "monto_palabras"    // $15.000.000.- (quince millones de pesos)
  | "fecha_larga"       // 9 de diciembre de 2026
  | "fecha_larga_mayus" // 9 DE DICIEMBRE DE 2026
  | "fecha_corta"       // 09/12/2026
  | "fecha_guiones"     // 09-12-2026
  | "hora_24"           // 14:30
  | "hora_hrs"          // 14:30 hrs.
  | "mayusculas"
  | "libre";

export const FORMAT_LABELS: Record<FormatKey, string> = {
  rut_puntos: "RUT con puntos (12.345.678-9)",
  rut_sin_puntos: "RUT sin puntos (12345678-9)",
  monto_simple: "Monto ($15.000.000)",
  monto_guion: "Monto con guion ($15.000.000.-)",
  monto_palabras: "Monto y palabras ($15.000.000.- (quince millones de pesos))",
  fecha_larga: "Fecha larga (9 de diciembre de 2026)",
  fecha_larga_mayus: "Fecha larga en mayúsculas",
  fecha_corta: "Fecha 09/12/2026",
  fecha_guiones: "Fecha 09-12-2026",
  hora_24: "Hora 14:30",
  hora_hrs: "Hora 14:30 hrs.",
  mayusculas: "TODO EN MAYÚSCULAS",
  libre: "Tal como se escribe",
};

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Deduce el formato a partir del texto original del documento. */
export function detectFormat(type: string, literal: string): FormatKey {
  const s = literal.trim();
  if (type === "rut") return /\d\.\d{3}\.\d{3}/.test(s) ? "rut_puntos" : "rut_sin_puntos";
  if (type === "monto") {
    if (/\(.*pesos.*\)/i.test(s)) return "monto_palabras";
    if (/\.-\s*$/.test(s)) return "monto_guion";
    return "monto_simple";
  }
  if (type === "fecha") {
    if (/ DE [A-ZÁÉÍÓÚ]+ DE /.test(s)) return "fecha_larga_mayus";
    if (/ de [a-záéíóú]+ de /i.test(s)) return "fecha_larga";
    if (/^\d{1,2}-\d{1,2}-\d{4}$/.test(s)) return "fecha_guiones";
    return "fecha_corta";
  }
  if (type === "hora") return /hrs?\.?/i.test(s) ? "hora_hrs" : "hora_24";
  if (s.length > 3 && s === s.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(s)) return "mayusculas";
  return "libre";
}

export function applyFormat(format: FormatKey | null | undefined, raw: string): string {
  const v = raw.trim();
  if (!v) return v;
  switch (format) {
    case "rut_puntos": return formatRut(v, true);
    case "rut_sin_puntos": return formatRut(v, false);
    case "monto_simple": return `$${thousands(toInt(v))}`;
    case "monto_guion": return `$${thousands(toInt(v))}.-`;
    case "monto_palabras": {
      const n = toInt(v);
      return `$${thousands(n)}.- (${numeroALetras(n)} ${n === 1 ? "peso" : n % 1_000_000 === 0 && n > 0 ? "de pesos" : "pesos"})`;
    }
    case "fecha_larga": return fechaLarga(v);
    case "fecha_larga_mayus": return fechaLarga(v).toUpperCase();
    case "fecha_corta": return fechaNum(v, "/");
    case "fecha_guiones": return fechaNum(v, "-");
    case "hora_24": return v.slice(0, 5);
    case "hora_hrs": return `${v.slice(0, 5)} hrs.`;
    case "mayusculas": return v.toLocaleUpperCase("es-CL");
    default: return raw;
  }
}

// ----------------------------------------------------------------- RUT
export function cleanRut(rut: string): { body: number; dv: string } | null {
  const c = rut.replace(/[^0-9kK]/g, "").toUpperCase();
  if (c.length < 2) return null;
  return { body: Number(c.slice(0, -1)), dv: c.slice(-1) };
}

export function isValidRut(rut: string): boolean {
  const r = cleanRut(rut);
  return !!r && r.body > 0 && rutDv(r.body) === r.dv;
}

export function formatRut(rut: string, dots = true): string {
  const r = cleanRut(rut);
  if (!r) return rut;
  return `${dots ? thousands(r.body) : r.body}-${r.dv}`;
}

// --------------------------------------------------------------- Números
function toInt(v: string): number {
  return Number(v.replace(/[^\d]/g, "")) || 0;
}

export function thousands(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

const UNIDADES = ["", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez",
  "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte",
  "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const DECENAS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const CENTENAS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

function hasta999(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "cien";
  const c = Math.floor(n / 100), r = n % 100;
  let out = CENTENAS[c];
  if (r) {
    let dec: string;
    if (r < 30) dec = UNIDADES[r];
    else {
      const d = Math.floor(r / 10), u = r % 10;
      dec = DECENAS[d] + (u ? ` y ${UNIDADES[u]}` : "");
    }
    out = out ? `${out} ${dec}` : dec;
  }
  return out;
}

/** Número entero a palabras en español de Chile ("quince millones"). */
export function numeroALetras(n: number): string {
  if (n === 0) return "cero";
  const parts: string[] = [];
  const millones = Math.floor(n / 1_000_000);
  const miles = Math.floor((n % 1_000_000) / 1000);
  const resto = n % 1000;
  if (millones) parts.push(millones === 1 ? "un millón" : `${apocope(numeroALetras(millones))} millones`);
  if (miles) parts.push(miles === 1 ? "mil" : `${apocope(hasta999(miles))} mil`);
  if (resto) parts.push(hasta999(resto));
  return parts.join(" ");
}

function apocope(s: string): string {
  return s.replace(/veintiuno$/, "veintiún").replace(/uno$/, "un");
}

// ---------------------------------------------------------------- Fechas
function parseDate(v: string): Date | null {
  const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const cl = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (cl) return new Date(Number(cl[3]), Number(cl[2]) - 1, Number(cl[1]));
  return null;
}

export function fechaLarga(v: string): string {
  const d = parseDate(v);
  return d ? `${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}` : v;
}

function fechaNum(v: string, sep: string): string {
  const d = parseDate(v);
  if (!d) return v;
  const p = (x: number) => String(x).padStart(2, "0");
  return `${p(d.getDate())}${sep}${p(d.getMonth() + 1)}${sep}${d.getFullYear()}`;
}
