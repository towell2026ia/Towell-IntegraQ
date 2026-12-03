begin;
do $rollback$
declare routine record;
begin
 for routine in select * from integraq_private.seg01_r2_definitions loop
  if md5(pg_get_functiondef(routine.signature)) is distinct from routine.installed_hash then
   raise exception 'Review subsequent changes to % before reverting R2',routine.signature;
  end if;
  execute routine.previous_definition;
 end loop;
end $rollback$;
drop trigger seg01_r2_profile_authority on public.profiles;
drop function integraq_private.protect_profile_authority();
drop policy seg01_r2_profile_directory on public.profiles;
drop policy seg01_r2_chart_directory on public.positions;
drop trigger seg01_r2_directory_write on public.organizations;
drop trigger seg01_r2_site_write on public.external_company_sites;
drop function integraq_private.protect_directory_write();
drop policy seg01_r2_sites on public.external_company_sites;
drop policy seg01_r2_directory on public.organizations;
drop function integraq_private.directory_visible(text);
drop function integraq_private.individual_denial(text);
do $catalog$
declare relation text;
begin
 foreach relation in array array['roles','role_permissions','permissions'] loop
  execute format('drop policy seg01_r2_definition_insert on public.%I',relation);
  execute format('drop policy seg01_r2_definition_update on public.%I',relation);
  execute format('drop policy seg01_r2_definition_delete on public.%I',relation);
 end loop;
end $catalog$;
drop function public.iq_account_permission_inheritance(uuid[],text[]);
drop function integraq_private.permission_available(uuid,text);
drop function integraq_private.permission_basis(uuid,text);
drop function integraq_private.module_action_for(uuid,text,public.module_permission_action);
drop function integraq_private.role_grant_for(uuid,text);
drop table integraq_private.seg01_r2_definitions;
commit;
