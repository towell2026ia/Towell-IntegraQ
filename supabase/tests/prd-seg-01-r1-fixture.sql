-- Disposable CI database. Tables referenced by optional supplier contracts.
create table public.supplier_quality_profiles(organization_id uuid primary key,category text,active boolean,updated_by uuid);
alter table public.supplier_quality_profiles add column audit_required boolean,add column effectiveness numeric,add column current_quality_level numeric;
create table public.audits(id uuid primary key,external_organization_id uuid,scheduled_date date,audit_type text,status text);
create table public.supplier_quality_evaluations(id uuid primary key);
create table public.supplier_audit_events(id uuid primary key,organization_id uuid,supplier_id uuid);
create table public.supplier_assessments(id uuid primary key);
create table public.supplier_rncp_initial_photo_sets(report_id uuid primary key);
alter table public.audit_log enable row level security;
create policy fixture_log_read on public.audit_log for select to authenticated using(true);
create or replace function auth.uid() returns uuid language sql stable as $$
 select coalesce(nullif(current_setting('request.jwt.claim.sub',true),'')::uuid,
 (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid) $$;
insert into public.permissions(code,module,action,description,risk_level) values ('proveedores.editar','suppliers','update','Fixture','MEDIUM');
insert into public.user_permission_overrides(user_id,permission_id,allowed) select '10000000-0000-4000-8000-000000000007',id,true from public.permissions where code='proveedores.editar';
