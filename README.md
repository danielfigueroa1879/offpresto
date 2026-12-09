# OffPresto

Plataforma multiusuario para crear plantillas Word **idénticas al documento original** y generar documentos diarios en segundos, **sin IA**.

- Arquitectura, esquema, R2 y motor `.docx`: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md)
- Esquema SQL + RLS: [0001_init.sql](supabase/migrations/0001_init.sql) y luego [0002_grants.sql](supabase/migrations/0002_grants.sql) (ejecutar ambos en orden)

## Estructura

```
shared/docx-engine/   Motor .docx (navegador + Node): extraer, marcar, renderizar, validar, anonimizar
shared/formatters.ts  Formatos chilenos (RUT, montos en palabras, fechas, horas)
netlify/functions/    API (/api/*) + Background Function de IA
src/                  Frontend React (Vite)
supabase/migrations/  Esquema SQL con RLS
tests/                Pruebas del motor (vitest)
```

## Puesta en marcha

1. **Supabase**: cree el proyecto, ejecute `supabase/migrations/0001_init.sql` y después `0002_grants.sql` en el SQL Editor y active *Email* en Auth (con confirmación de correo). En *URL Configuration* agregue su dominio de Netlify. Luego de registrarse, conviértase en admin:
   `update public.profiles set role = 'admin' where email = 'su-correo';`
2. **Cloudflare R2**: cree el bucket privado `offpresto-private`, un token de API con *Object Read & Write* solo sobre ese bucket, la regla CORS y la regla de ciclo de vida descritas en la arquitectura (sección 3).
3. **Mercado Pago**: obtenga el *Access Token* y, en *Webhooks*, configure `https://SU-SITIO/api/payments/mercadopago/webhook` con el evento **Pagos**. Copie la clave secreta en `MP_WEBHOOK_SECRET`.
4. **Anthropic**: cree una API key en console.anthropic.com y guárdela como `ANTHROPIC_API_KEY`.
5. **Netlify**: conecte el repositorio de GitHub. Las variables de `.env.example` van en *Site configuration → Environment variables*. Build: `npm run test && npm run build` (ya está en `netlify.toml`).

### Desarrollo local

```powershell
npm install
```
```powershell
Copy-Item .env.example .env
```
```powershell
npx netlify dev
```

La app queda en http://localhost:8888, con las funciones en `/api/*`.

```powershell
npm test
```

Para probar el motor con un `.docx` real propio, defina `REAL_DOCX` con la ruta del archivo y ejecute `npm test` (ver `tests/real-docx.test.ts`; ajuste los literales).
