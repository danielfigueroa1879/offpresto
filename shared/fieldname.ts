/** Módulo liviano (sin dependencias) para usar en pantallas que no cargan el motor .docx. */
export const FIELD_NAME_RE = /^[a-z][a-z0-9_]{0,62}$/;

export function sanitizeFieldName(raw: string): string {
  const s = raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 63);
  return /^[a-z]/.test(s) ? s : `campo_${s || "x"}`;
}
