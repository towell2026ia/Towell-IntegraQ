-- Protected, read-only bridge to IntegraQ's existing official live quality calculation.
-- The existing Reporting V1 gateway validates the credential and charges the existing quota.
CREATE OR REPLACE FUNCTION public.iq_reporting_linked_quality(
  gateway_secret text, client uuid, proof text, day text, failure integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO ''
SET "TimeZone" TO 'UTC'
AS $function$
DECLARE
  auth_page jsonb;
  credential iq_reporting.clients;
  sc jsonb;
  selected_day date;
  today_mx date := (clock_timestamp() AT TIME ZONE 'America/Mexico_City')::date;
  live_values jsonb;
  cal_id uuid;
  claim_id uuid;
  cal_value numeric;
  claim_value numeric;
  total_assets numeric;
  rc int;
BEGIN
  -- The same gateway verification, revocation, scope, quotas and audit activity apply.
  auth_page := public.iq_reporting_page(gateway_secret, client, proof, 'indicators',
    jsonb_build_object('limit',1), failure);
  rc := (auth_page->>'status')::int;
  IF rc IS DISTINCT FROM 200 THEN RETURN jsonb_build_object('status',coalesce(rc,503)); END IF;
  SELECT * INTO credential FROM iq_reporting.clients k
    WHERE k.id=client AND encode(k.fingerprint,'hex')=proof
      AND k.revoked_at IS NULL AND k.expires_at>clock_timestamp();
  IF credential.id IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
  sc := credential.scope;
  -- Whole-organization aggregates must never bypass narrower existing API scopes.
  IF NOT (coalesce((sc->>'internal')::boolean,false)
      AND coalesce((sc->>'allProcesses')::boolean,false)
      AND coalesce((sc->>'allDepartments')::boolean,false)
      AND coalesce((sc->>'companyWide')::boolean,false)
      AND coalesce(sc->'modules' ?& ARRAY['indicators','indicator-results','customer-claims','corrective-actions','metrology-assets','calibrations'],false))
    OR EXISTS(SELECT 1 FROM public.organizations o
      WHERE o.owning_organization_id=credential.org AND o.kind='customer'
        AND NOT coalesce(sc->'companies' ? o.id::text,false))
    OR EXISTS(SELECT 1 FROM iq_reporting.locations l JOIN iq_reporting.parties p ON p.id=l.company_id
      WHERE p.org=credential.org AND NOT coalesce(sc->'sites' ? l.id::text,false))
  THEN RETURN jsonb_build_object('status',403); END IF;
  IF day IS NULL OR day !~ '^\d{4}-\d{2}-\d{2}$' OR NOT pg_input_is_valid(day,'date')
    THEN RETURN jsonb_build_object('status',400); END IF;
  selected_day := day::date;
  -- Only current values and the preceding day's closing window are supported.
  -- The official metrology RPC does not reconstruct historical asset inventory.
  IF selected_day>today_mx OR selected_day<today_mx-1
    THEN RETURN jsonb_build_object('status',400); END IF;
  SELECT d.id INTO cal_id FROM public.indicator_definitions d
   WHERE d.organization_id=credential.org AND d.workspace_mode='production' AND d.active
     AND d.name='Cumplimiento al programa de calibraciones';
  SELECT d.id INTO claim_id FROM public.indicator_definitions d
   WHERE d.organization_id=credential.org AND d.workspace_mode='production' AND d.active
     AND d.name='Reclamaciones de clientes';
  IF cal_id IS NULL OR claim_id IS NULL OR
    (SELECT count(*) FROM public.indicator_definitions d
     WHERE d.organization_id=credential.org AND d.workspace_mode='production' AND d.active
       AND d.name IN ('Cumplimiento al programa de calibraciones','Reclamaciones de clientes'))<>2
    THEN RETURN jsonb_build_object('status',404); END IF;
  live_values := public.iq_live_quality_indicators(credential.org,selected_day);
  IF jsonb_typeof(live_values->'metrology')='object' THEN
    total_assets := (live_values#>>'{metrology,calibrations}')::numeric + (live_values#>>'{metrology,verifications}')::numeric;
    IF total_assets>0 THEN cal_value:=((live_values#>>'{metrology,calibrated}')::numeric+(live_values#>>'{metrology,verified}')::numeric)*100/total_assets; END IF;
  END IF;
  claim_value := (live_values->>'claims')::numeric+(live_values->>'standaloneActions')::numeric;
  RETURN jsonb_build_object('status',200,'cut',selected_day,'verifiedAt',clock_timestamp(),
    'metrology',live_values->'metrology','claims',live_values->'claims','standaloneActions',live_values->'standaloneActions',
    'calibrationIndicatorId',cal_id,'claimsIndicatorId',claim_id,
    'calibrationValue',cal_value,'claimsValue',claim_value,
    'calibrationStatus',CASE WHEN cal_value IS NOT NULL THEN public.evaluate_indicator_value(cal_id,cal_value)::text END,
    'claimsStatus',CASE WHEN claim_value IS NOT NULL THEN public.evaluate_indicator_value(claim_id,claim_value)::text END);
EXCEPTION
  WHEN insufficient_privilege THEN RAISE;
  WHEN OTHERS THEN RETURN jsonb_build_object('status',503);
END
$function$;
REVOKE ALL ON FUNCTION public.iq_reporting_linked_quality(text,uuid,text,text,integer) FROM PUBLIC, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.iq_reporting_linked_quality(text,uuid,text,text,integer) TO anon;
COMMENT ON FUNCTION public.iq_reporting_linked_quality(text,uuid,text,text,integer) IS 'Reporting V1 read-only aggregate for the two official linked quality indicators; validates the existing gateway and whole-organization credential scope before reading.';
