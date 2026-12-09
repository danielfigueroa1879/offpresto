-- =====================================================================
-- OffPresto · Permisos explícitos (GRANT)
-- Los proyectos nuevos de Supabase ya no otorgan permisos automáticos a
-- anon/authenticated/service_role sobre las tablas creadas por SQL.
-- RLS sigue decidiendo QUÉ filas ve cada usuario; estos GRANT solo
-- habilitan las operaciones que las políticas de 0001 permiten.
-- Es idempotente: se puede ejecutar más de una vez.
-- =====================================================================

grant usage on schema public to anon, authenticated, service_role;

-- Backend (Netlify Functions con service_role): acceso completo.
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Catálogo de planes: visible también antes de iniciar sesión.
grant select on public.plans to anon, authenticated;

-- Usuario autenticado (las políticas RLS limitan a sus propias filas).
grant select on public.profiles            to authenticated;
grant select on public.payments            to authenticated;
grant select on public.subscriptions       to authenticated;
grant select on public.my_subscription     to authenticated;
grant select, insert, update, delete on public.offices to authenticated;
grant select, insert, update, delete on public.areas   to authenticated;
grant select, delete on public.templates           to authenticated;
grant select         on public.template_fields     to authenticated;
grant select, delete on public.generated_documents to authenticated;
grant select, insert on public.ai_jobs             to authenticated;
grant select         on public.audit_log           to authenticated; -- RLS: solo admin

-- Columnas editables (re-afirma lo definido en 0001).
grant update (full_name) on public.profiles to authenticated;
grant update (name, usage_notes, signer, updated_at) on public.templates to authenticated;
grant update (label, help, format, required, sort_order) on public.template_fields to authenticated;

-- Funciones usadas por políticas y vistas.
grant execute on function public.is_admin()                      to anon, authenticated;
grant execute on function public.subscription_expires_at(uuid)   to authenticated;
grant execute on function public.has_active_subscription(uuid)   to authenticated;

-- Tablas futuras: que el backend siempre tenga acceso.
alter default privileges in schema public grant all on tables    to service_role;
alter default privileges in schema public grant all on sequences to service_role;
