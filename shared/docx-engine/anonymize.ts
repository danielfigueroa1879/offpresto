/**
 * Ocultamiento de datos reales ANTES de enviar texto a la IA
 * (Ley 19.628 / Ley 21.719: minimización y seudonimización).
 *
 * Se ejecuta en el NAVEGADOR: los datos reales nunca salen del equipo del
 * usuario hacia el proveedor de IA. La tabla de equivalencias queda solo en
 * memoria y se usa para traducir de vuelta los fragmentos que devuelve la IA.
 */

export interface PseudonymEntry {
  real: string;
  fake: string;
  kind: "rut" | "correo" | "telefono" | "nombre" | "domicilio" | "otro";
}

export interface AnonymizeResult {
  text: string;
  entries: PseudonymEntry[];
}

const RUT_RE = /\b\d{1,2}\.?\d{3}\.?\d{3}\s?-\s?[\dkK]\b/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const PHONE_RE = /(\+?56\s?)?(\(?\d\)?\s?)?\d{4}\s?\d{4}\b/g;

const FAKE_NAMES = [
  "Andrés Ficticio Uno", "Beatriz Ficticia Dos", "Carlos Ficticio Tres", "Daniela Ficticia Cuatro",
  "Esteban Ficticio Cinco", "Francisca Ficticia Seis", "Gonzalo Ficticio Siete", "Helena Ficticia Ocho",
];
const FAKE_ADDRESSES = [
  "Calle Ficticia 101", "Avenida Ejemplo 202", "Pasaje Modelo 303", "Camino Supuesto 404",
];

/**
 * @param text Texto extraído del documento.
 * @param manual Términos que el usuario marca como sensibles (nombres, domicilios...).
 */
export function anonymize(
  text: string,
  manual: Array<{ value: string; kind: PseudonymEntry["kind"] }> = [],
): AnonymizeResult {
  const entries: PseudonymEntry[] = [];
  const used = new Set<string>();
  let counter = 0;

  const fakeFor = (real: string, kind: PseudonymEntry["kind"]): string => {
    const existing = entries.find((e) => e.real === real);
    if (existing) return existing.fake;
    let fake: string;
    do {
      counter++;
      switch (kind) {
        case "rut": {
          const base = 10_000_000 + counter * 1_111_111;
          fake = `${formatThousands(base)}-${rutDv(base)}`;
          break;
        }
        case "correo": fake = `persona${counter}@correo-ficticio.cl`; break;
        case "telefono": fake = `+56 9 0000 ${String(1000 + counter).slice(-4)}`; break;
        case "nombre": fake = FAKE_NAMES[(counter - 1) % FAKE_NAMES.length] + (counter > FAKE_NAMES.length ? ` ${counter}` : ""); break;
        case "domicilio": fake = FAKE_ADDRESSES[(counter - 1) % FAKE_ADDRESSES.length] + (counter > FAKE_ADDRESSES.length ? `-${counter}` : ""); break;
        default: fake = `DATO OCULTO ${counter}`;
      }
    } while (used.has(fake) || text.includes(fake));
    used.add(fake);
    entries.push({ real, fake, kind });
    return fake;
  };

  let out = text;
  // Manuales primero (más largos primero para no cortar nombres compuestos)
  for (const m of [...manual].filter((m) => m.value.trim()).sort((a, b) => b.value.length - a.value.length)) {
    const fake = fakeFor(m.value, m.kind);
    out = out.split(m.value).join(fake);
  }
  out = out.replace(RUT_RE, (m) => fakeFor(m, "rut"));
  out = out.replace(EMAIL_RE, (m) => fakeFor(m, "correo"));
  out = out.replace(PHONE_RE, (m) => (m.replace(/\D/g, "").length >= 8 ? fakeFor(m, "telefono") : m));
  return { text: out, entries };
}

/** Devuelve los datos reales dentro de un fragmento que llegó de la IA. */
export function deanonymize(fragment: string, entries: PseudonymEntry[]): string {
  let out = fragment;
  for (const e of [...entries].sort((a, b) => b.fake.length - a.fake.length)) {
    out = out.split(e.fake).join(e.real);
  }
  return out;
}

function formatThousands(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function rutDv(body: number): string {
  let sum = 0, mul = 2;
  for (const d of body.toString().split("").reverse()) {
    sum += Number(d) * mul;
    mul = mul === 7 ? 2 : mul + 1;
  }
  const r = 11 - (sum % 11);
  return r === 11 ? "0" : r === 10 ? "K" : String(r);
}
