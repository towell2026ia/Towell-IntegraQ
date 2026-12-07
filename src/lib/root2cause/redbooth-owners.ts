import "server-only";
import {createAdminClient} from "@/lib/supabase/admin";
import {ROOT2CAUSE_REDBOOTH_TARGET as target} from "./redbooth-target";
import {ConnectionError} from "./redbooth-mcp-auth";
import type {RedboothMember} from "./redbooth";

type Owner={id:string;name:string};
type Mapping={key:string;owner:string;choices:{id:number;name:string}[]};
export class MissingOwners extends ConnectionError {
  constructor(readonly pending:Mapping[]){super("Confirma los responsables pendientes.",422);}
}
export function uniqueEmail(email:string|undefined, members:RedboothMember[]){
  if(!email?.trim())return;
  const matches=members.filter(m=>m.email?.trim().toLowerCase()===email.trim().toLowerCase());
  return matches.length===1?matches[0]:undefined;
}
export async function mapProjectOwners(org:string,actor:string,owners:Owner[],members:RedboothMember[],choices:Record<string,number>){
  const db=createAdminClient();
  const people=[...new Map(owners.map(p=>[p.id,p])).values()];
  const ids=people.map(p=>p.id);
  const table="root2cause_redbooth_owners";
  const [profiles,links]=await Promise.all([
    db.from("profiles").select("id,full_name").eq("organization_id",org).eq("status","active")
      .eq("workspace_mode","production").in("user_type",["internal","administrator"]).in("id",ids),
    db.from(table).select("profile_id,member_id").eq("organization_id",org).eq("project_id",target.projectId).in("profile_id",ids)
  ]);
  if(profiles.error || links.error)throw new ConnectionError("No se pudieron verificar los responsables.",503);
  if(profiles.data.length!==ids.length)throw new ConnectionError("Un responsable ya no está activo en esta organización. Revisa el catálogo.",422);
  const pending:Mapping[]=[];
  const resolved=new Map<string,RedboothMember>();
  const changed:{profile_id:string;member_id:number}[]=[];
  await Promise.all(people.map(async person=>{
    const existing=links.data.find(l=>l.profile_id===person.id);
    const known=members.find(m=>m.id===Number(existing?.member_id));
    if(known){resolved.set(person.id,known);return;}
    const account=await db.auth.admin.getUserById(person.id);
    const user=account.data?.user;
    if(account.error || !user || user.id!==person.id)throw new ConnectionError("No se pudo comprobar la identidad del responsable.",422);
    const member=uniqueEmail(user.email_confirmed_at?user.email:undefined,members)??members.find(m=>m.id===choices[person.id]);
    if(!member){
      pending.push({key:person.id,owner:profiles.data.find(p=>p.id===person.id)?.full_name||person.name,choices:members.map(({id,name})=>({id,name}))});
      return;
    }
    changed.push({profile_id:person.id,member_id:member.id});
    resolved.set(person.id,member);
  }));
  if(pending.length)throw new MissingOwners(pending);
  if(changed.length){
    const saved=await db.from(table).upsert(changed.map(row=>({...row,organization_id:org,project_id:target.projectId,
      confirmed_by:actor,confirmed_at:new Date().toISOString()})),{onConflict:"organization_id,project_id,profile_id"});
    if(saved.error)throw new ConnectionError("No se guardaron las correspondencias. No se crearon tareas.",503);
  }
  return resolved;
}
