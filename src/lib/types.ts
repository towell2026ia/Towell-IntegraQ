import type { PlanProgress } from "./root2cause/plan-progress";
export type CorrectiveActionStatus =
  | "open"
  | "analysis"
  | "action_plan"
  | "implementation"
  | "effectiveness"
  | "closed";

export type CorrectiveActionSource =
  | "internal"
  | "audit"
  | "sgc"
  | "customer"
  | "supplier";

export type CorrectiveActionSeverity = "low" | "medium" | "high" | "critical";

export interface A3ActionPlanItem {
  cause?: string;
  causeId?: string;
  causeCategory?: "workforce" | "machinery" | "method" | "material" | "environment" | "measurement";
  ownerUserId?: string;
  sourceSuggestionKey?: string;
  expectedResult?: string;
  completionEvidence?: string;
  effectivenessMethod?: string;
  documentRefs?: string[];
  redboothTaskId?: string;
  redboothUrl?: string;
  id: string;
  description: string;
  owner: string;
  dueDate: string;
  status: "pending" | "in_progress" | "completed";
}

export interface A3Analysis {
  evidenceId?: string;
  descriptiveTitle?: string;
  brainstormIds?: string[];
  causeItems?: Array<{ id: string; text: string; category: "workforce" | "machinery" | "method" | "material" | "environment" | "measurement" | null; sourceIdeaId?: string }>;
  rootCauseCauseId?: string;
  eventType: string;
  severityJustification: string;
  fiveW2H: {
    what: string;
    why: string;
    where: string;
    when: string;
    who: string;
    how: string;
    howMuch: string;
  };
  brainstorm: string[];
  ishikawa: {
    workforce: string[];
    machinery: string[];
    method: string[];
    material: string[];
    environment: string[];
    measurement: string[];
  };
  nonDetectionCause: string;
  rootCause: string;
  nonDetectionWhys: string[];
  rootCauseWhys: string[];
  plans: A3ActionPlanItem[];
};

export interface AiRootCauseDraft {
  mode: "external" | "demo";
  summary: string;
  fiveWhys: string[];
  probableRootCause: string;
  suggestedActions: string[];
  warnings: string[];
  contextSources?: AiContextSources;
}

export interface AiDocumentReference {
  id: string;
  code: string;
  title: string;
  type: string;
  version?: string;
  excerpt?: string;
}

export interface AiContextSources {
  processId?: string;
  processName?: string;
  parentProcessName?: string;
  documentFamilies: string[];
  documents: AiDocumentReference[];
  a3Sections: string[];
}

export interface CorrectiveAction {
  id: string;
  updatedAt?: string;
  organizationId?: string;
  folio: string;
  title: string;
  problem: string;
  source: CorrectiveActionSource;
  severity: CorrectiveActionSeverity;
  area: string;
  owner: string;
  ownerId?: string;
  processId?: string;
  readAuthorizedFor?: string;
  participantUserIds?: string[];
  createdAt: string;
  dueDate: string;
  status: CorrectiveActionStatus;
  progress: number;
  redboothUrl?: string;
  planProgress?: PlanProgress;
  progressExpired?: boolean;
  progressUnavailable?: boolean;
  evidenceCount: number;
  rootCause?: string;
  aiDraft?: AiRootCauseDraft;
  relatedParty?: string;
  relatedPartyId?: string;
  qualityCaseId?: string;
  externalReference?: string;
  portalVisible?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  deletionReason?: string;
  a3?: A3Analysis;
}

export type MeasurementActivity = "calibration" | "verification";

export interface MeasurementAsset {
  obsolescence?: { at: string; by: string; reason: string };
  id: string;
  processId?: string;
  code: string;
  name: string;
  location: string;
  owner: string;
  activity: MeasurementActivity;
  frequencyMonths: number;
  lastCompletedAt: string;
  nextDueDate: string;
  evidenceCount: number;
  standard: string;
  isReferenceStandard?: boolean;
  referenceStandardId?: string;
  referenceStandardIds?: string[];
  externalProvider?: string;
  measurementCategory?: string;
  measurementType?: string;
  brand?: string;
  model?: string;
  serialNumber?: string;
  measurementRange?: string;
  resolution?: string;
  frequencyDays?: number;
  calibrationReport?: string;
  observations?: string;
  schedulePending?: boolean;
  sourceDocument?: string;
  sourceRow?: number;
  publicToken?: string;
}

export type DueStatus = "current" | "due_soon" | "overdue";

export interface AiRootCauseRequest {
  problem: string;
  context: string;
  source: CorrectiveActionSource;
  contextSources?: AiContextSources;
  analysis?: A3Analysis;
}
