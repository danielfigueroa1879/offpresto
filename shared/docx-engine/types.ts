export const ENGINE_VERSION = "offpresto-docx-1.0.0";

export type FieldType =
  | "texto"
  | "nombre"
  | "rut"
  | "fecha"
  | "hora"
  | "monto"
  | "numero"
  | "direccion"
  | "parrafo"
  | "otro";

export const FIELD_TYPES: FieldType[] = [
  "texto", "nombre", "rut", "fecha", "hora", "monto", "numero", "direccion", "parrafo", "otro",
];

/** Lo que devuelve la IA (y lo que el usuario confirma/edita en la revisión). */
export interface FieldProposal {
  texto_literal: string;
  nombre_campo: string;
  tipo: FieldType;
  etiqueta?: string;
  descripcion?: string;
}

export interface Delimiters {
  start: string;
  end: string;
}

export type MarkWarningCode =
  | "no_encontrado"
  | "formato_mixto"
  | "cruza_tabulacion"
  | "solapado"
  | "nombre_invalido";

export interface MarkWarning {
  code: MarkWarningCode;
  field: string;
  message: string;
  location?: string;
}

export interface MarkResult {
  bytes: Uint8Array;
  delimiters: Delimiters;
  occurrences: Record<string, number>;
  /** Valor original de cada campo (solo en memoria, para la prueba de fidelidad; NO se persiste). */
  originalValues: Record<string, string>;
  warnings: MarkWarning[];
}

export type DiffKind = "archivo" | "estructura" | "texto" | "formato";

export interface DiffItem {
  kind: DiffKind;
  part: string;
  location: string;
  message: string;
  expected?: string;
  actual?: string;
}

export interface ValidationReport {
  identical: boolean;
  engineVersion: string;
  checkedParts: number;
  checkedParagraphs: number;
  checkedCharacters: number;
  diffs: DiffItem[];
  checkedAt: string;
}
