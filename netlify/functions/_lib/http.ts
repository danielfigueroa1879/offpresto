export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Envuelve un handler: errores controlados → JSON con su status; el resto → 500 sin filtrar detalles. */
export function handler(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Error interno. Intente nuevamente." }, 500);
    }
  };
}

export async function body<T>(req: Request, schema: { parse: (v: unknown) => T }): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, "Cuerpo JSON inválido");
  }
  try {
    return schema.parse(raw);
  } catch (e) {
    throw new HttpError(400, `Datos inválidos: ${(e as Error).message.slice(0, 300)}`);
  }
}

export function requireMethod(req: Request, method: string) {
  if (req.method !== method) throw new HttpError(405, "Método no permitido");
}
