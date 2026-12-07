export const correctiveActionColumns = "id,organization_id,folio,title,problem,source,severity,process_id,area,owner_id,owner_name,due_date,status,progress,root_cause,portal_visible,updated_at,created_at,quality_case_id,external_organization_id,deleted_at,deleted_by,deletion_reason,corrective_action_a3(event_type,severity_justification,five_w_two_h,brainstorm,ishikawa,non_detection_cause,non_detection_whys,root_cause,root_cause_whys,ai_draft),corrective_action_plans(id,description,owner_name,due_date,status,evidence_file_id)";
export const correctiveActionFlowColumns = "id,organization_id,folio,title,problem,source,severity,process_id,area,owner_id,owner_name,due_date,status,progress,root_cause,portal_visible,updated_at,created_at,quality_case_id,external_organization_id,external_reference,deleted_at,deleted_by,deletion_reason,corrective_action_a3(event_type,severity_justification,five_w_two_h,brainstorm,ishikawa,non_detection_cause,non_detection_whys,root_cause,root_cause_whys,ai_draft,workflow_metadata),corrective_action_plans(id,description,owner_name,due_date,status,evidence_file_id,cause_text,cause_reference_id,expected_result,completion_evidence,effectiveness_method)";

type PlanColumns = typeof correctiveActionFlowColumns extends `${infer Head}cause_text,cause_reference_id${infer Tail}`
  ? `${Head}owner_id,cause_category,cause_text,cause_reference_id${Tail}` : never;
export const correctiveActionPlanColumns = correctiveActionFlowColumns.replace("cause_text,cause_reference_id", "owner_id,cause_category,cause_text,cause_reference_id") as PlanColumns;

export function orderedA3Plans<T extends {id?:unknown}>(plans:T[],order:unknown):T[] {
  if(!Array.isArray(order))return plans;
  const rank=new Map(order.map((id,index)=>[id,index]));
  return [...plans].sort((a,b)=>(rank.get(a.id)??order.length)-(rank.get(b.id)??order.length));
}
