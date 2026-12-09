-- =====================================================================
-- OffPresto · Esquema inicial (Supabase / PostgreSQL)
-- Principios:
--   * RLS estricto: cada usuario ve SOLO sus filas (user_id = auth.uid()).
--   * Las escrituras sensibles (pagos, suscripciones, plantillas validadas,
--     historial) las hace el backend (Netlify Functions con service_role),
--     nunca el navegador. El cliente solo tiene SELECT sobre ellas.
--   * Minimización de datos (Ley 19.628 / Ley 21.719): no se guardan los
--     valores reales del documento original usados en la prueba de fidelidad.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.user_role       as enum ('user', 'admin');
create type public.account_status  as enum ('pendiente', 'activa', 'suspendida');
create type public.payment_method  as enum ('mercadopago', 'transferencia', 'efectivo');
create type public.payment_status  as enum ('pendiente', 'en_revision', 'aprobado', 'rechazado', 'cancelado');
create type public.template_source as enum ('docx', 'pdf', 'ia');
create type public.ai_job_kind     as enum ('analizar_docx', 'borrador_ia', 'transcribir_pdf');
create type public.ai_job_status   as enum ('pendiente', 'procesando', 'listo', 'error');

-- ---------------------------------------------------------------------
-- Perfiles (1:1 con auth.users)
-- ---------------------------------------------------------------------
create table public.profiles (
  id             uuid primary key references auth.users(id) on delete cascade,
  email          text not null,
  full_name      text,
  role           public.user_role      not null default 'user',
  account_status public.account_status not null default 'pendiente',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- ---------------------------------------------------------------------
-- Planes (preparado para planes futuros y pago en efectivo)
-- ---------------------------------------------------------------------
create table public.plans (
  id              text primary key,             -- 'BASE', 'ANUAL', ...
  name            text not null,
  description     text,
  price_clp       integer not null check (price_clp >= 0),
  duration_months integer not null check (duration_months > 0),
  allowed_methods public.payment_method[] not null default array['mercadopago','transferencia']::public.payment_method[],
  active          boolean not null default true,
  sort_order      integer not null default 0,
  created_at      timestamptz not null default now()
);

insert into public.plans (id, name, description, price_clp, duration_months)
values ('BASE', 'Plan BASE', '3 meses de acceso completo a OffPresto', 3000, 3);

-- ---------------------------------------------------------------------
-- Pagos
-- ---------------------------------------------------------------------
create table public.payments (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles(id) on delete cascade,
  plan_id          text not null references public.plans(id),
  method           public.payment_method not null,
  amount_clp       integer not null,
  status           public.payment_status not null default 'pendiente',
  mp_preference_id text,
  mp_payment_id    text unique,
  receipt_key      text,                       -- R2: users/{uid}/receipts/...
  rejection_reason text,
  reviewed_by      uuid references public.profiles(id),
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index payments_user_idx   on public.payments(user_id, created_at desc);
create index payments_status_idx on public.payments(status) where status = 'en_revision';

-- ---------------------------------------------------------------------
-- Suscripciones (cada pago aprobado crea un período)
-- ---------------------------------------------------------------------
create table public.subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  plan_id    text not null references public.plans(id),
  payment_id uuid unique references public.payments(id),
  starts_at  timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (expires_at > starts_at)
);
create index subscriptions_user_idx on public.subscriptions(user_id, expires_at desc);

-- Estado efectivo (la vigencia se calcula, no depende de un cron).
create or replace function public.subscription_expires_at(p_user uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  -- Solo el propio usuario, un admin, o el backend (service_role: auth.uid() nulo).
  select max(expires_at) from public.subscriptions
  where user_id = p_user and starts_at <= now()
    and (p_user = auth.uid() or auth.uid() is null or public.is_admin());
$$;
revoke execute on function public.subscription_expires_at(uuid) from public, anon;
grant  execute on function public.subscription_expires_at(uuid) to authenticated, service_role;

create or replace function public.has_active_subscription(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.subscription_expires_at(p_user) > now(), false)
     and exists (select 1 from public.profiles where id = p_user and account_status <> 'suspendida');
$$;

-- Vista para que el usuario lea su propio estado.
create or replace view public.my_subscription
with (security_invoker = true) as
select
  p.id as user_id,
  p.account_status,
  public.subscription_expires_at(p.id) as expires_at,
  case
    when p.account_status = 'suspendida' then 'suspendida'
    when public.subscription_expires_at(p.id) is null then 'pendiente'
    when public.subscription_expires_at(p.id) > now() then 'activa'
    else 'vencida'
  end as effective_status
from public.profiles p
where p.id = auth.uid();

-- Activación atómica e idempotente (Mercado Pago webhook o aprobación admin).
-- Si el usuario renueva antes de vencer, el nuevo período se encadena.
create or replace function public.activate_payment(p_payment_id uuid, p_reviewer uuid default null)
returns public.subscriptions
language plpgsql security definer set search_path = public as $$
declare
  v_pay  public.payments;
  v_plan public.plans;
  v_sub  public.subscriptions;
  v_from timestamptz;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Pago % no existe', p_payment_id; end if;

  select * into v_sub from public.subscriptions where payment_id = p_payment_id;
  if found then return v_sub; end if;  -- idempotente

  if v_pay.status not in ('pendiente', 'en_revision', 'aprobado') then
    raise exception 'Pago % en estado % no se puede activar', p_payment_id, v_pay.status;
  end if;

  select * into v_plan from public.plans where id = v_pay.plan_id;
  v_from := greatest(now(), coalesce(public.subscription_expires_at(v_pay.user_id), now()));

  insert into public.subscriptions (user_id, plan_id, payment_id, starts_at, expires_at)
  values (v_pay.user_id, v_pay.plan_id, v_pay.id, v_from,
          v_from + make_interval(months => v_plan.duration_months))
  returning * into v_sub;

  update public.payments
     set status = 'aprobado', reviewed_by = p_reviewer, reviewed_at = now(), updated_at = now()
   where id = p_payment_id;

  update public.profiles set account_status = 'activa', updated_at = now()
   where id = v_pay.user_id and account_status = 'pendiente';

  insert into public.audit_log (actor_id, action, target_user, meta)
  values (p_reviewer, 'activar_suscripcion', v_pay.user_id,
          jsonb_build_object('payment_id', p_payment_id, 'expires_at', v_sub.expires_at));
  return v_sub;
end $$;

-- ---------------------------------------------------------------------
-- Oficina, áreas, plantillas
-- ---------------------------------------------------------------------
create table public.offices (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null unique references public.profiles(id) on delete cascade,
  name        text not null,
  institution text,
  position    text,          -- cargo
  fixed_data  jsonb not null default '{}'::jsonb,  -- datos fijos reutilizables {campo: valor}
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.areas (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  office_id   uuid not null references public.offices(id) on delete cascade,
  name        text not null,
  description text,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  unique (user_id, name)
);

create table public.templates (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references public.profiles(id) on delete cascade,
  area_id                uuid not null references public.areas(id) on delete cascade,
  name                   text not null,
  doc_type               text,         -- oficio, resolución, poder, denuncia...
  usage_notes            text,
  signer                 text,         -- quién firma
  source                 public.template_source not null,
  original_key           text not null,  -- R2: .docx original intacto (BASE)
  template_key           text not null,  -- R2: .docx con {campos}
  delimiters             jsonb not null default '{"start":"{","end":"}"}'::jsonb,
  requires_format_review boolean not null default false,
  validation_report      jsonb not null,  -- resultado de la prueba obligatoria (sin datos reales)
  engine_version         text not null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index templates_area_idx on public.templates(area_id);

create table public.template_fields (
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.templates(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  name        text not null check (name ~ '^[a-z][a-z0-9_]{0,62}$'),
  label       text not null,
  type        text not null default 'texto',   -- texto|nombre|rut|fecha|hora|monto|numero|direccion|parrafo|otro
  format      text,                            -- p.ej. 'monto_palabras', 'fecha_larga', 'rut_puntos'
  help        text,
  required    boolean not null default true,
  occurrences integer not null default 1,
  sort_order  integer not null default 0,
  unique (template_id, name)
);

-- ---------------------------------------------------------------------
-- Historial de documentos generados
-- ---------------------------------------------------------------------
create table public.generated_documents (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  template_id uuid references public.templates(id) on delete set null,
  area_id     uuid references public.areas(id) on delete set null,
  title       text not null,
  file_key    text not null,  -- R2: users/{uid}/generated/...
  data        jsonb not null, -- valores ingresados (datos personales: solo visibles por su dueño)
  created_at  timestamptz not null default now()
);
create index generated_user_idx on public.generated_documents(user_id, created_at desc);

-- ---------------------------------------------------------------------
-- Trabajos de IA (se ejecutan en Netlify Background Functions)
-- ---------------------------------------------------------------------
create table public.ai_jobs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  kind       public.ai_job_kind not null,
  status     public.ai_job_status not null default 'pendiente',
  input      jsonb not null default '{}'::jsonb,  -- texto ya anonimizado si el usuario lo pidió
  result     jsonb,
  error      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Auditoría (acciones de administración y eventos de pago)
-- ---------------------------------------------------------------------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid references public.profiles(id),
  action      text not null,
  target_user uuid references public.profiles(id) on delete set null,
  meta        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

-- =====================================================================
-- ROW LEVEL SECURITY
-- =====================================================================
alter table public.profiles            enable row level security;
alter table public.plans               enable row level security;
alter table public.payments            enable row level security;
alter table public.subscriptions       enable row level security;
alter table public.offices             enable row level security;
alter table public.areas               enable row level security;
alter table public.templates           enable row level security;
alter table public.template_fields     enable row level security;
alter table public.generated_documents enable row level security;
alter table public.ai_jobs             enable row level security;
alter table public.audit_log           enable row level security;

-- profiles: el usuario lee y edita SOLO su nombre; el admin lee todos.
create policy profiles_select on public.profiles for select
  using (id = auth.uid() or public.is_admin());
create policy profiles_update_self on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());
revoke update on public.profiles from authenticated;
grant  update (full_name) on public.profiles to authenticated;

-- plans: catálogo público (solo planes activos).
create policy plans_select on public.plans for select using (active or public.is_admin());

-- payments / subscriptions: solo lectura propia; escrituras por backend.
create policy payments_select on public.payments for select
  using (user_id = auth.uid() or public.is_admin());
create policy subscriptions_select on public.subscriptions for select
  using (user_id = auth.uid() or public.is_admin());

-- offices / areas: CRUD propio (incluso con suscripción vencida se conservan).
create policy offices_all on public.offices for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy areas_all on public.areas for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid()
              and exists (select 1 from public.offices o where o.id = office_id and o.user_id = auth.uid()));

-- templates: lectura, renombrar y borrar propio. INSERT solo por backend
-- (porque exige la prueba de fidelidad aprobada en el servidor).
create policy templates_select on public.templates for select using (user_id = auth.uid());
create policy templates_delete on public.templates for delete using (user_id = auth.uid());
create policy templates_update on public.templates for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke insert, update on public.templates from authenticated;
grant  update (name, usage_notes, signer, updated_at) on public.templates to authenticated;

create policy fields_select on public.template_fields for select using (user_id = auth.uid());
create policy fields_update on public.template_fields for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke insert, update, delete on public.template_fields from authenticated;
-- Solo etiquetas/ayudas/orden; el "name" está incrustado en el .docx y no se cambia aquí.
grant  update (label, help, format, required, sort_order) on public.template_fields to authenticated;

-- historial: lectura y borrado propio; inserción por backend.
create policy generated_select on public.generated_documents for select using (user_id = auth.uid());
create policy generated_delete on public.generated_documents for delete using (user_id = auth.uid());
revoke insert, update on public.generated_documents from authenticated;

-- ai_jobs: el usuario crea su trabajo y lo consulta; el resultado lo escribe el backend.
create policy ai_jobs_select on public.ai_jobs for select using (user_id = auth.uid());
create policy ai_jobs_insert on public.ai_jobs for insert
  with check (user_id = auth.uid() and status = 'pendiente' and result is null);
revoke update, delete on public.ai_jobs from authenticated;

-- audit_log: solo admin lee.
create policy audit_select on public.audit_log for select using (public.is_admin());

-- Funciones privilegiadas: solo service_role.
revoke execute on function public.activate_payment(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.has_active_subscription(uuid) from public, anon;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant  execute on function public.has_active_subscription(uuid) to authenticated, service_role;

-- updated_at automático
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
create trigger t_profiles  before update on public.profiles  for each row execute function public.touch_updated_at();
create trigger t_payments  before update on public.payments  for each row execute function public.touch_updated_at();
create trigger t_offices   before update on public.offices   for each row execute function public.touch_updated_at();
create trigger t_templates before update on public.templates for each row execute function public.touch_updated_at();
create trigger t_ai_jobs   before update on public.ai_jobs   for each row execute function public.touch_updated_at();

-- Para convertir una cuenta en administradora (ejecutar a mano, una vez):
--   update public.profiles set role = 'admin' where email = 'tu-correo@ejemplo.cl';
