# OffPresto: arquitectura técnica

Stack: **GitHub → Netlify** (frontend React + Netlify Functions) · **Supabase** (Auth + PostgreSQL con RLS) · **Cloudflare R2** (archivos privados) · **Claude** (solo al crear plantillas) · **Mercado Pago** (pagos).

## 1. Vista general

```
 Navegador (React + motor .docx en TS)
   │  Auth (JWT)          │ lecturas/CRUD propios (RLS)      │ PUT/GET directos con URL firmada
   ▼                      ▼                                  ▼
 Supabase Auth ◄──── Supabase Postgres (RLS) ◄──────── Cloudflare R2 (bucket privado)
                          ▲                                  ▲
                          │ service_role                     │ S3 API
                 Netlify Functions (/api/*) ─────────────────┘
                   ├─ r2-presign            URLs firmadas (subida directa)
                   ├─ ai-job-background     IA (hasta 15 min, asíncrona)
                   ├─ templates-save        re-valida fidelidad y guarda
                   ├─ generate-document     uso diario SIN IA
                   ├─ files-download        URL firmada de descarga
                   ├─ payments-*            Mercado Pago / transferencia
                   └─ admin                 panel de administración
```

### Decisiones clave frente a los límites de Netlify

| Límite | Solución |
|---|---|
| Payload de funciones (~6 MB) | Los binarios **nunca** pasan por las funciones desde el navegador: se suben directo a R2 con *presigned PUT* (tamaño y tipo firmados). |
| Tiempo síncrono (10 s por defecto, máx. 26 s) | La IA corre en una **Background Function** (`*-background`, hasta 15 min). El cliente crea la fila `ai_jobs` y consulta su estado. |
| Memoria / CPU | El marcado y la vista previa corren **en el navegador** (mismo código TS). El servidor solo re-ejecuta la validación final (milisegundos) y la generación diaria (sin IA, menos de 1 s). |
| Tamaño del bundle | `@aws-sdk/*` como `external_node_modules`; el motor .docx es un *chunk* aparte que solo se carga en el asistente. |

## 2. Base de datos (Supabase)

Esquema completo: [`supabase/migrations/0001_init.sql`](../supabase/migrations/0001_init.sql).

| Tabla | Propósito | Cliente (RLS) | Backend |
|---|---|---|---|
| `profiles` | 1:1 con `auth.users`, rol y estado (`pendiente/activa/suspendida`) | lee el suyo; solo puede editar `full_name` | todo |
| `plans` | catálogo (BASE: 3 meses, $3.000). Preparado para más planes y `efectivo` | lee activos | todo |
| `payments` | MP / transferencia / efectivo, comprobante en R2 | lee los suyos | crea y actualiza |
| `subscriptions` | períodos; la vigencia se **calcula** (`expires_at > now()`), sin cron | lee las suyas | `activate_payment()` |
| `offices` · `areas` | oficina y áreas ampliables | CRUD propio (también con la suscripción vencida) | — |
| `templates` · `template_fields` | plantilla validada y sus campos | lee, renombra, borra; **no puede insertar** | inserta tras la prueba |
| `generated_documents` | historial | lee y borra | inserta |
| `ai_jobs` | trabajos de IA | crea (`pendiente`) y lee | procesa |
| `audit_log` | acciones administrativas y de pago | solo admin lee | inserta |

Puntos de seguridad:
- `activate_payment(payment_id, reviewer)`: transaccional, **idempotente** (el webhook puede llegar 2 veces) y encadena renovaciones.
- La vista `my_subscription` entrega `effective_status`: `pendiente | activa | vencida | suspendida`.
- Las escrituras que dependen de reglas de negocio (pagos, plantillas, historial) están **revocadas** para `authenticated`; solo el backend con `service_role` puede hacerlas.
- Los valores reales usados en la prueba de fidelidad **no se guardan** (minimización, Ley 21.719).

## 3. Cloudflare R2

Un bucket privado (`offpresto-private`), sin acceso público:

```
drafts/{uid}/{draftId}/original.docx           ← subida directa (temporal)
drafts/{uid}/{draftId}/marked.docx             ← subida directa (temporal)
drafts/{uid}/{draftId}/source.pdf              ← subida directa (temporal)
users/{uid}/templates/{templateId}/original.docx   ← BASE intacta
users/{uid}/templates/{templateId}/template.docx   ← con {campos}
users/{uid}/receipts/{uuid}.pdf|jpg|png
users/{uid}/generated/{yyyy}/{mm}/{docId}.docx
```

Flujo de *presigned URLs*:
1. El cliente pide `POST /api/r2/presign {kind, content_type, size}`.
2. La función valida sesión, suscripción, tipo y tamaño, y **arma la clave** con `users/{uid}/` o `drafts/{uid}/` (el cliente nunca elige la ruta).
3. Devuelve una URL `PUT` de 5 min con `Content-Type` y `Content-Length` firmados.
4. Las descargas usan `GET` firmados de 2 min (`/api/files/download`), siempre después de verificar el dueño en la BD.

Configuración en Cloudflare:
- **CORS** del bucket: `AllowedOrigins: [https://su-sitio.netlify.app, http://localhost:8888]`, `AllowedMethods: [PUT, GET]`, `AllowedHeaders: [content-type]`.
- **Lifecycle rule**: borrar el prefijo `drafts/` a los 7 días.
- Token de API con permiso *Object Read & Write* solo sobre ese bucket.

## 4. Motor `.docx` con fidelidad estricta (`shared/docx-engine`)

El mismo código TypeScript corre en el navegador y en Node (`pizzip` + `@xmldom/xmldom` + `docxtemplater`).

### 4.1 Extracción (`extract.ts`, `paragraphs.ts`)
1. Recorre `word/document.xml`, `header*.xml`, `footer*.xml`, `footnotes.xml`, `endnotes.xml`.
2. Por cada `<w:p>` (incluye celdas de tabla y cuadros de texto) construye un **mapa de texto**: texto continuo + segmentos `{nodo <w:t>, run, inicio, fin}`. Tabulaciones y saltos (`w:tab`, `w:br`) son segmentos especiales no editables. Se ignoran `w:delText`, `w:instrText` y las propiedades.
3. Envía a la IA solo el texto numerado (`[n] …`), opcionalmente **seudonimizado en el navegador** (`anonymize.ts`).

### 4.2 IA: solo señala, no reescribe (`netlify/functions/_lib/ai.ts`)
- Modelo `claude-opus-5-5`, salida estructurada (JSON Schema vía Zod): `{campos: [{texto_literal, nombre_campo, tipo, etiqueta, descripcion}]}`.
- Defensa: se descarta todo `texto_literal` que no exista **literalmente** en el texto enviado.
- Los seudónimos se traducen de vuelta a los datos reales **en el navegador**.

### 4.3 Marcado de `{campo}` en el MISMO `.docx` (`mark.ts`)
1. Delimitadores: `{ }` salvo que el documento ya tenga llaves; entonces `[[ ]]`, `« »` o `⟦ ⟧`.
2. Para cada literal (de mayor a menor longitud) se buscan todas sus apariciones con límites de palabra y sin solaparse.
3. Cada coincidencia se aplica **de derecha a izquierda**:
   - el primer `<w:t>` tocado recibe `{campo}` en la posición exacta, así el marcador **hereda su `<w:rPr>`**;
   - a los `<w:t>` siguientes (runs que Word dividió) se les quita solo la porción cubierta: quedan **unificados en el primero**;
   - no se crean ni se eliminan runs, párrafos, propiedades, relaciones ni imágenes.
4. Si la coincidencia cruza runs con distinto formato, se emite la advertencia `formato_mixto` (la prueba lo rechazará).
5. Solo se reserializan las partes XML modificadas; las demás quedan byte a byte iguales.

### 4.4 Prueba de fidelidad obligatoria (`validate.ts`)
Genera el documento con la plantilla e inyecta los valores originales (`strict`: si falta uno, falla). Luego compara con el original en cuatro niveles:
1. **Paquete**: mismo conjunto de archivos; binarios (imágenes, logos, timbres, fuentes) idénticos byte a byte.
2. **Partes no textuales** (estilos, numeración, tema, configuración, relaciones): igualdad canónica.
3. **Esqueleto** de cada parte de contenido, sin el texto de `<w:t>`: detecta cambios de párrafo, sangría, interlineado, alineación, tablas, `w:sectPr` (márgenes, carta u oficio), saltos y posición de dibujos.
4. **Carácter a carácter con formato**: cada carácter igual y dentro de un run con el mismo `<w:rPr>` (fuente, tamaño, negrita, cursiva, subrayado, color).

Si hay diferencias, se reportan con tipo, ubicación ("Pie de página 1, párrafo 2"), valor original y valor de la prueba. **No se guarda.**
Se ejecuta dos veces: en el navegador (respuesta inmediata) y en `templates-save` (decisión final; no se confía en el cliente).

Como misma entrada produce misma salida, si los cuatro niveles coinciden, Word y LibreOffice dibujan ambos archivos igual. Esto cumple el criterio de aceptación "idénticos lado a lado".

### 4.5 Uso diario (`render.ts`)
`docxtemplater` reemplaza `{campo}` dentro del mismo `<w:t>`, con `linebreaks: true` (los saltos del relato pasan a `<w:br/>` en el mismo run). Los formatos chilenos (`shared/formatters.ts`) mantienen el estilo del original: `$15.000.000.- (quince millones de pesos)`, `12.345.678-9`, `9 de diciembre de 2026`, `14:30 hrs.`. El formato se detecta automáticamente a partir del texto original de cada campo.

## 5. Flujos

**Flujo 1.** Registro → `profiles.account_status = pendiente` → `/plan` → Mercado Pago (preferencia → webhook firmado → consulta del pago a la API de MP → `activate_payment`) **o** transferencia (comprobante a R2 → `en_revision` → el admin aprueba con `activate_payment` o rechaza con motivo y el usuario vuelve a elegir medio de pago) → oficina → áreas → plantillas → uso diario → historial. Con la suscripción vencida: lectura y edición de oficina, áreas y plantillas, pero `generate-document`, `r2-presign` (borradores) y la IA responden **402**.

**Flujo 2.** Preguntas → Word (recomendado) / PDF (aviso, alternativa "requiere revisión de formato") / sin documento (borrador IA) → ¿ocultar datos? → IA en segundo plano → revisión campo por campo con vista previa en vivo (ocurrencias, advertencias, texto resaltado) → prueba local → subida → prueba en servidor → guardado → "¿Tiene más modelos?".

## 6. Normativa chilena (Ley 19.628 / Ley 21.719)
- Aislamiento por usuario: RLS en todas las tablas y prefijos `users/{uid}/` y `drafts/{uid}/` validados en el servidor para R2.
- Seudonimización opcional **en el navegador** antes de enviar texto a la IA; el texto enviado se borra de `ai_jobs` al terminar.
- Minimización: no se guardan los valores originales de la prueba. Los borradores en R2 expiran a los 7 días.
- Trazabilidad: `audit_log` para aprobaciones, rechazos, extensiones y suspensiones.
- Pendiente, a cargo del responsable: texto legal definitivo de la política de privacidad, registro de actividades de tratamiento, procedimiento ARCO+P y acuerdo de tratamiento de datos con los proveedores (Supabase, Cloudflare, Anthropic, Netlify). Elegir regiones de datos al crear los servicios.
