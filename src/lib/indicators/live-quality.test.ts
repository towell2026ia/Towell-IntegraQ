import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { automaticCodes, businessPeriod, qualityReadings, readingAt, type MetrologyCounts } from "./live-quality";

const now = new Date("2028-04-01T05:59:59Z");
const codes = [...automaticCodes];

it("uses the business quarter, a weighted total and only eligible definitions", () => {
  expect(businessPeriod(now)).toEqual({day:"2028-03-31",year:2028,quarter:"Q1"});
  expect(businessPeriod(new Date(+now + 1000))).toMatchObject({quarter:"Q2"});
  const data = {metrology:{calibrated:2,calibrations:2,verified:1,verifications:5},claims:0,standaloneActions:0};
  const result = qualityReadings(codes, data, now);
  expect(result["IND-003"]?.value).toBe(42.86);
  expect(result["IND-006"]?.value).toBe(0);
  expect(readingAt(result["IND-003"],2027,"Q1")).toBeUndefined();
  expect(qualityReadings(["IND-006"], data, now)["IND-003"]).toBeUndefined();
  expect(qualityReadings(codes, null, now)["IND-006"]?.value).toBeNull();
  expect(qualityReadings(codes, {...data, metrology: {calibrated:0,calibrations:0,verified:0,verifications:0}}, now)["IND-003"]?.value).toBeNull();
});

it("counts active equipment from the latest report and customer claims once per organization", async () => {
  const db = new PGlite();
  const org = randomUUID(), other = randomUUID();
  const report = (assetId:string, changes={}) => ({id:randomUUID(), assetId, result:"accepted",
    template:"F-CA-51", completedAt:"2028-03-01", createdAt:"2028-03-01T10:00:00Z", nextDueDate:"2028-04-01", ...changes});
  const workspace = {
    assets: ["standard","ok","expired","failed","pending","missing","retired","deleted","wrong"].map(id=>({
      id, activity:id==="standard"?"calibration":"verification", isReferenceStandard:id==="standard",
      schedulePending:id==="pending", nextDueDate:"2028-03-31",
      obsolescence:id==="retired"?{at:"2028-02-01"}:null, deletedAt:id==="deleted"?"2028-02-01":null,
    })),
    reports: [report("standard",{template:"CALIBRATION"}),report("ok"),report("ok",{result:"rejected",completedAt:"2028-04-01"}),
      report("expired",{nextDueDate:"2028-03-30"}),report("failed"),report("failed",{createdAt:"2028-03-01T11:00:00Z",result:"rejected"}),
      report("pending"), report("missing",{deletedAt:"2028-03-02"}), report("wrong",{template:"CALIBRATION"})],
  };
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table processes(id int primary key, organization_id uuid);
      create table form_definitions(id int primary key, process_id int, studio boolean, registration_number text);
      create table form_records(form_id int, status text, record_number text, values jsonb);
      create table organizations(id int primary key, kind text, owning_organization_id uuid);
      create table quality_cases(external_organization_id int,kind text,received_at date,status text,cancelled_at date);
      create table corrective_actions(id int primary key, organization_id uuid, external_organization_id int,
        source text default 'customer', quality_case_id int, deleted_at date, status text default 'open',
        folio text default 'TEST', created_at timestamptz default '2028-01-01 06:00Z');
      create table corrective_action_a3(corrective_action_id int, event_type text);
      insert into corrective_actions(id,organization_id,external_organization_id)
        select n,'${org}',1 from generate_series(1,13) n;
      insert into corrective_action_a3 select id,case when id=2 then 'Hallazgo de cliente'
        when id=3 then 'Auditoría de cliente' else 'Reclamo de cliente' end from corrective_actions;
      update corrective_actions set quality_case_id = 9 where id=4;
      update corrective_actions set status='draft' where id=5;
      update corrective_actions set deleted_at='2028-02-01' where id=6;
      update corrective_actions set folio=null where id=7;
      update corrective_actions set organization_id='${other}' where id=8;
      update corrective_actions set external_organization_id=2 where id=9;
      update corrective_actions set source='internal' where id=10;
      update corrective_actions set created_at='2028-01-01 05:59:59Z' where id=11;
      update corrective_actions set created_at='2028-04-01 06:00Z' where id=12;
      update corrective_actions set external_organization_id=3 where id=13;
      insert into processes values (1,'${org}'),(2,'${other}');
      insert into form_definitions select id,id,false,'SYS-METROLOGY-WORKSPACE' from processes;
      insert into organizations values(1,'customer','${org}'),(2,'customer','${other}'),(3,'supplier','${org}');
      insert into quality_cases values (1,'claim','2028-01-01','closed',null),(1,'claim','2028-03-31','open',null),
      (1,'claim','2027-12-31','open',null),(1,'claim','2028-04-01','open',null),
      (1,'claim','2028-01-14','open','2028-02-01'),(1,'finding','2028-01-10','open',null),
      (2,'claim','2028-01-01','open',null),(3,'claim','2028-01-01','open',null);
    `);
    await db.exec(readFileSync("supabase/migrations/20261230195550_live_quality_indicators.sql","utf8"));
    await db.query("insert into form_records select id,'active','METROLOGY-WORKSPACE',$1::jsonb from processes", [JSON.stringify(workspace)]);
    const get = async () => (await db.query<{v:{metrology:MetrologyCounts;claims:number;standaloneActions:number}}>(
      "select iq_live_quality_indicators($1, '2028-03-31') v", [org])).rows[0].v;
    expect(await get()).toEqual({metrology:{calibrated:1,calibrations:1,verified:1,verifications:6},claims:2,standaloneActions:1});
    const reading = qualityReadings(codes, await get(), now)["IND-006"];
    expect(reading).toMatchObject({value:3,claimCounts:{registered:2,standaloneActions:1}});
    // A later explicit link removes the fallback and keeps the claim's own date and cancellation.
    await db.exec("update corrective_actions set quality_case_id=1 where id=1");
    expect(qualityReadings(codes, await get(), now)["IND-006"]?.value).toBe(2);
    await db.exec("update quality_cases set cancelled_at='2028-03-31' where status='open'; update form_records set status='inactive' where form_id=1");
    expect(await get()).toEqual({metrology:null,claims:1,standaloneActions:0});
    await db.exec("set role authenticated");
    await expect(get()).rejects.toThrow(/permission denied/);
  } finally { await db.close(); }
}, 30000);
