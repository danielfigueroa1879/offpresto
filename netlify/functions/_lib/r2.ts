/**
 * Cloudflare R2 (API compatible S3). Bucket PRIVADO.
 * El navegador sube/descarga directo a R2 con URLs firmadas de corta vida;
 * las claves (rutas) SIEMPRE las arma el servidor con el prefijo users/{uid}/.
 */
import {
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "./env";
import { HttpError } from "./http";

let client: S3Client | null = null;

/** Acepta el Account ID solo o la URL completa del endpoint (error frecuente al configurarlo). */
export function accountId(raw = env("R2_ACCOUNT_ID")): string {
  const m = raw.trim().match(/[0-9a-f]{32}/i);
  if (!m) throw new Error("R2_ACCOUNT_ID inválido: debe ser el código de 32 caracteres de su cuenta de Cloudflare");
  return m[0].toLowerCase();
}

export function r2(): S3Client {
  client ??= new S3Client({
    region: "auto",
    endpoint: `https://${accountId()}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: env("R2_ACCESS_KEY_ID"), secretAccessKey: env("R2_SECRET_ACCESS_KEY") },
    // El SDK (>=3.729) agrega por defecto un checksum CRC32 a las URLs firmadas,
    // calculado sobre un cuerpo vacío: R2 rechaza la subida real del navegador.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return client;
}

const bucket = () => env("R2_BUCKET");

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const keys = {
  // Prefijo propio "drafts/" para que la regla de ciclo de vida de R2 los borre a los 7 días.
  draft: (uid: string, draftId: string, file: "original.docx" | "marked.docx" | "source.pdf") =>
    `drafts/${uid}/${draftId}/${file}`,
  templateOriginal: (uid: string, templateId: string) => `users/${uid}/templates/${templateId}/original.docx`,
  templateMarked: (uid: string, templateId: string) => `users/${uid}/templates/${templateId}/template.docx`,
  receipt: (uid: string, id: string, ext: string) => `users/${uid}/receipts/${id}.${ext}`,
  generated: (uid: string, docId: string, d = new Date()) =>
    `users/${uid}/generated/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${docId}.docx`,
};

/** Impide que un usuario toque claves de otro. */
export function assertOwnKey(uid: string, key: string) {
  const own = key.startsWith(`users/${uid}/`) || key.startsWith(`drafts/${uid}/`);
  if (!own || key.includes("..")) throw new HttpError(403, "Archivo no autorizado");
}

export async function presignPut(key: string, contentType: string, contentLength: number, expiresIn = 300) {
  // ContentLength firmado: R2 rechaza la subida si el tamaño no coincide.
  const cmd = new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType, ContentLength: contentLength });
  return getSignedUrl(r2(), cmd, { expiresIn, signableHeaders: new Set(["content-type", "content-length"]) });
}

export async function presignGet(key: string, downloadName?: string, expiresIn = 120) {
  const cmd = new GetObjectCommand({
    Bucket: bucket(), Key: key,
    ResponseContentDisposition: downloadName
      ? `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`
      : undefined,
  });
  return getSignedUrl(r2(), cmd, { expiresIn });
}

export async function getBytes(key: string): Promise<Uint8Array> {
  const out = await r2().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  if (!out.Body) throw new HttpError(404, "Archivo no encontrado");
  return out.Body.transformToByteArray();
}

export async function putBytes(key: string, bytes: Uint8Array, contentType = DOCX_MIME) {
  await r2().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: bytes, ContentType: contentType }));
}

export async function exists(key: string): Promise<boolean> {
  try {
    await r2().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return true;
  } catch {
    return false;
  }
}

export async function remove(key: string) {
  await r2().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}
