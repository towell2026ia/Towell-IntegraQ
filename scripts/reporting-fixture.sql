-- Only synthetic structures used by reporting tests. No network or storage.
create role anon;
create role authenticated;
create role service_role;
create schema extensions;
create extension pgcrypto with schema extensions;
create schema auth;
create schema integraq_private;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create function integraq_private.account_session_allowed() returns boolean language sql as $$select current_setting('test.revoked',true) is distinct from 'true'$$;
-- Minimal R2 dispatch for the projection suite. SEG-01 also installs the
-- same migration block over the complete R2 functions and tests real roles.
create function public.has_permission(requested_permission text, requested_organization_id uuid default null,
  requested_area_id uuid default null, requested_process_id text default null, record_owner_id uuid default null,
  is_assigned boolean default false, requested_company_id uuid default null)
returns boolean language sql stable security definer set search_path='' as $fixture$
 select case when requested_organization_id is not null then current_setting('test.denied',true) is distinct from 'true' else false end
$fixture$;
create function public.iq_quality_session_permissions() returns jsonb
language sql stable security definer set search_path='' as $fixture$
 select coalesce(jsonb_object_agg(code,true),'{}'::jsonb) from (select 'usuarios.ver' code) k
$fixture$;
create table organizations (
  id uuid primary key default gen_random_uuid(), code text, name text, kind text, active boolean, created_at timestamptz, updated_at timestamptz, category text, metadata jsonb, owning_organization_id uuid, deleted_at timestamptz
);
create table processes (
  id text primary key, name text, level text, parent_id text, active boolean, created_at timestamptz, updated_at timestamptz, scope text, validation_status text, organization_id uuid, area_id uuid, code text, description text, include_in_audit_program boolean
);
create table positions (
  id text primary key, organization_id uuid, name text, level smallint, parent_id text, active boolean, created_at timestamptz, updated_at timestamptz
);
create table profiles (
  id uuid primary key default gen_random_uuid(), organization_id uuid, department text, company text, site text, user_type text, status text, created_at timestamptz, updated_at timestamptz, area_id uuid, workspace_mode text, external_site_id uuid, access_blocked boolean
);
create table indicator_definitions (
  id uuid primary key default gen_random_uuid(), code text, process_id text, direction_objective text, direction_metric text, quality_objective text, name text, metric_label text, description text, periodicity text, active boolean, created_by uuid, created_at timestamptz, updated_at timestamptz, organization_id uuid, area_id uuid, workspace_mode text
);
create table indicator_periods (
  id uuid primary key default gen_random_uuid(), indicator_id uuid, year integer, quarter text, scheduled_date date, created_by uuid, created_at timestamptz, updated_at timestamptz
);
create table indicator_results (
  id uuid primary key default gen_random_uuid(), period_id uuid, value numeric, evaluation_status text, submitted_at timestamptz, updated_at timestamptz
);
create table audits (
  id uuid primary key default gen_random_uuid(), code text, title text, audit_type text, process_id text, external_organization_id uuid, scope text, scheduled_date date, completed_at timestamptz, status text, score numeric, created_by uuid, created_at timestamptz, updated_at timestamptz, organization_id uuid, area_id uuid, deleted_at timestamptz, description text, start_date date, end_date date, window_start date, window_end date, external_site_id uuid
);
create table areas (
  id uuid primary key default gen_random_uuid(), organization_id uuid, code text, name text, description text, status text, created_at timestamptz, updated_at timestamptz
);
create table indicator_definition_processes (
  indicator_id uuid, process_id text, created_at timestamptz
);
create table external_company_sites (
  id uuid primary key default gen_random_uuid(), company_id uuid, code text, name text, active boolean, created_at timestamptz, updated_at timestamptz
);
create table audit_program_year_details (
  organization_id uuid, year integer, risks jsonb, resources text, revision integer, updated_at timestamptz
);
create table form_records (
  id uuid primary key default gen_random_uuid(), form_id uuid, record_number text, status text, values jsonb, created_by uuid, submitted_at timestamptz, created_at timestamptz, updated_at timestamptz
);
create table quality_cases (
  id uuid primary key default gen_random_uuid(), folio text, kind text, external_organization_id uuid, process_id text, title text, description text, received_at date, status text, created_by uuid, created_at timestamptz, updated_at timestamptz, external_site_id uuid, cancelled_at timestamptz
);
create table corrective_actions (
  id uuid primary key default gen_random_uuid(), folio text, title text, source text, severity text, process_id text, external_organization_id uuid, due_date date, status text, created_by uuid, created_at timestamptz, closed_at timestamptz, updated_at timestamptz, organization_id uuid, area_id uuid, deleted_at timestamptz, external_site_id uuid
);
create table corrective_action_plans (
  id uuid primary key default gen_random_uuid(), corrective_action_id uuid, description text, due_date date, status text, completed_at timestamptz, created_at timestamptz, updated_at timestamptz, cause_category text, effectiveness_result text
);
create table supplier_quality_profiles (
  organization_id uuid, category text, audit_required boolean, effectiveness numeric, current_quality_level numeric, active boolean, updated_at timestamptz
);
create table supplier_quality_evaluations (
  id uuid primary key default gen_random_uuid(), supplier_id uuid, period_start date, period_end date, purchases_total numeric, non_quality_total numeric, effectiveness numeric, quality_level numeric, created_by uuid, created_at timestamptz, site_id uuid
);
create table supplier_rncp_reports (
  id uuid primary key default gen_random_uuid(), folio text, supplier_id uuid, report_date date, finding_type text, rejected_quantity numeric, description text, response_due_date date, status text, created_by uuid, created_at timestamptz, closed_at timestamptz, updated_at timestamptz, site_id uuid, submitted_at timestamptz, deleted_at timestamptz, organization_id uuid, classification text
);
create table audit_processes (
  audit_id uuid, process_id text, created_at timestamptz
);
create table supplier_assessments (
  id uuid primary key default gen_random_uuid(), supplier_id uuid, site_id uuid, assessment_type text, assessment_date date, score numeric, classification text, created_by uuid, created_at timestamptz, updated_at timestamptz, audit_event_id uuid
);
create table supplier_audit_events (
  id uuid primary key default gen_random_uuid(), organization_id uuid, supplier_id uuid, calendar_year integer, calendar_month integer, date_precision text, planned_date date, actual_date date, state text, audit_method text, revision integer, created_by uuid, created_at timestamptz, updated_at timestamptz, withdrawn_at timestamptz
);
create table iq_module_intake (
  id uuid primary key default gen_random_uuid(), organization_id uuid, module text, payload jsonb, code text, revision integer, deleted_at timestamptz, registered_at timestamptz, updated_at timestamptz
);
create table controlled_documents (
  id uuid primary key default gen_random_uuid(), process_id text, code text, title text, description text, active boolean, created_by uuid, created_at timestamptz, updated_at timestamptz, organization_id uuid, area_id uuid, deleted_at timestamptz
);
create table controlled_document_versions (
  id uuid primary key default gen_random_uuid(), document_id uuid, revision integer, status text, submitted_at timestamptz, authorized_at timestamptz, created_at timestamptz, updated_at timestamptz, version_number integer
);
create table document_processes (
  document_id uuid, process_id text, created_at timestamptz
);
create table form_definitions (
  id uuid primary key default gen_random_uuid(), registration_number text, name text, process_id text, version integer, status text, created_by uuid, created_at timestamptz, updated_at timestamptz, studio boolean
);
create table indicator_evaluation_rules (
  indicator_id uuid, rule_type text, target_min numeric, target_max numeric, target_value numeric, marginal_tolerance_percent numeric, unit text, compliant_rule text, marginal_rule text, noncompliant_rule text, updated_at timestamptz
);
create table permissions (
  id uuid primary key default gen_random_uuid(), code text, module text, action text, description text, risk_level text, status text default 'active', created_at timestamptz
);
create table root2cause_redbooth_reservations (
  correlation text, fingerprint text, state text, task jsonb, updated_at timestamptz
);
create table user_permission_overrides (
  user_id uuid, permission_id uuid, allowed boolean, created_at timestamptz, updated_at timestamptz
);
-- Even a principal with an otherwise permissive override table cannot grant this permission.
alter table user_permission_overrides enable row level security;
grant select,insert,update,delete on user_permission_overrides to authenticated;
create policy existing_admin on user_permission_overrides to authenticated using(true) with check(true);
