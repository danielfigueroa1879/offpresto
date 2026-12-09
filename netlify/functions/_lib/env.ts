export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Falta la variable de entorno ${name}`);
  return v;
}

export const SITE_URL = () => process.env.PUBLIC_SITE_URL ?? process.env.URL ?? "http://localhost:8888";
