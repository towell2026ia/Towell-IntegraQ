"use client";
import { displayNotice } from "@/lib/operation-message";
import ui from "./a3-editor.module.css";

import {
  AlertTriangle,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  GitBranch,
  Lightbulb,
  ListChecks,
  LoaderCircle,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  Sparkles,
  Target,
  Trash2,
} from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { A3ProposalReview } from "./a3-proposal-review";
import { writeActiveDraft } from "@/lib/root2cause/draft-cache";
import { changeCause, classifyCauses, causeInUse, removeCause } from "@/lib/root2cause/cause-links";
import { appendBlankActionPlan, ishikawaCategories, isActionPlanReady, removeActionPlan, type RootCauseResponsible } from "@/lib/root2cause/action-plan";
import { applyStageSuggestion, stageSnapshot, type RootCauseProposal, type StageSuggestion } from "@/lib/root2cause/assistant";
import { processCatalog } from "@/lib/configuration-data";
import { canAccessProcess } from "@/lib/session-data";

import { useScopedDraft } from "@/components/workspace-continuity";
import { confirmLeaving } from "@/lib/workspace-continuity";
import { ClaimEditor } from "@/components/modules/customer-claims-panel";
import { claimsRequest, type ClaimsCatalog, type CustomerClaim } from "@/lib/customer-claims";
import { canPerformModuleAction } from "@/lib/module-permissions";
import { loadRootCauseCustomers, type RootCauseCustomer } from "@/lib/root-cause-customers";
import { RootCauseHttpError, readRootCauseJson, listRootCauseDrafts, loadRootCauseDraft, saveRootCauseDraft, type RootCauseStoredDraft } from "@/lib/root-cause-draft-storage";
import type { ActiveSession } from "@/lib/session-data";

import type {
  A3Analysis,
  AiRootCauseDraft,
  CorrectiveAction,
  CorrectiveActionSeverity,
  CorrectiveActionSource,
} from "@/lib/types";

export interface A3Submission {
  draftId: string;
  draftRevision: number;
  processId?: string;
  title: string;
  problem: string;
  source: CorrectiveActionSource;
  severity: CorrectiveActionSeverity;
  area: string;
  owner: string;
  ownerId?: string;
  dueDate: string;
  relatedParty?: string;
  relatedPartyId?: string;
  qualityCaseId?: string;
  externalClaimReference?: string;
  a3: A3Analysis;
  aiDraft?: AiRootCauseDraft;
}

interface A3Draft {
  evidenceId?: string;
  processId?: string;
  reviewedSteps?: number[];
  externalClaimReference: string;
  brainstormIds: string[];
  causeItems: NonNullable<A3Analysis["causeItems"]>;
  rootCauseCauseId?: string;
  origin: "customer" | "internal" | "system";
  eventType: string;
  relatedParty: string;
  relatedPartyId: string;
  qualityCaseId: string;
  title: string;
  problem: string;
  area: string;
  owner: string;
  ownerId?: string;
  dueDate: string;
  severity: CorrectiveActionSeverity;
  severityJustification: string;
  fiveW2H: A3Analysis["fiveW2H"];
  brainstorm: string[];
  ishikawa: A3Analysis["ishikawa"];
  nonDetectionCause: string;
  rootCause: string;
  nonDetectionWhys: string[];
  rootCauseWhys: string[];
  plans: A3Analysis["plans"];
}

type IshikawaKey = keyof A3Analysis["ishikawa"];

const draftStorageKey = "a3";

const stepLabels = [
  "Apertura",
  "Severidad",
  "5W2H",
  "Ideas",
  "Ishikawa 6M",
  "Causas",
  "5 Porqués",
  "Plan de acción",
];

const eventTypes = {
  customer: ["Reclamo de cliente", "Hallazgo de cliente", "Auditoría de cliente"],
  internal: ["No conformidad interna", "Desviación de proceso", "Incidente interno"],
  system: ["Hallazgo de auditoría", "Falla del sistema de gestión", "Riesgo del SGC"],
};

const severityOptions: { value: CorrectiveActionSeverity; label: string; description: string }[] = [
  { value: "critical", label: "Crítica", description: "Riesgo legal, seguridad, cliente clave o interrupción mayor." },
  { value: "high", label: "Alta", description: "Impacto importante, reincidencia o afectación al producto." },
  { value: "medium", label: "Media", description: "Desviación contenida con impacto controlable." },
  { value: "low", label: "Baja", description: "Ajuste menor sin impacto inmediato al cliente." },
];

const ishikawaLabels: Record<IshikawaKey, string> = {
  workforce: "Mano de obra",
  machinery: "Maquinaria",
  method: "Método",
  material: "Material",
  environment: "Medio ambiente",
  measurement: "Medición",
};

const emptyFiveW2H: A3Analysis["fiveW2H"] = {
  what: "",
  why: "",
  where: "",
  when: "",
  who: "",
  how: "",
  howMuch: "",
};

function createInitialDraft(claim?: CustomerClaim): A3Draft {
  return {
    evidenceId: crypto.randomUUID(),
    reviewedSteps: [],
    externalClaimReference: claim?.external_reference ?? "",
    brainstormIds: [],
    causeItems: [],
    origin: claim ? "customer" : "internal",
    eventType: claim ? eventTypes.customer[0] : eventTypes.internal[0],

    relatedParty: "",
    relatedPartyId: claim?.external_organization_id ?? "",
    qualityCaseId: claim?.id ?? "",
    title: claim?.title ?? "",
    problem: claim?.description ?? "",
    area: "",
    owner: "",
    dueDate: "",
    severity: "medium",
    severityJustification: "",
    fiveW2H: { ...emptyFiveW2H },
    brainstorm: [],
    ishikawa: { workforce: [], machinery: [], method: [], material: [], environment: [], measurement: [] },
    nonDetectionCause: "",
    rootCause: "",
    nonDetectionWhys: ["", "", "", "", ""],
    rootCauseWhys: ["", "", "", "", ""],
    plans: [{ id: crypto.randomUUID(), description: "", owner: "", dueDate: "", status: "pending" }],
  };
}

const StageHelp = createContext<React.ReactNode>(null);

async function payloadHash(payload: unknown) {
  const canonical = JSON.stringify(payload, (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

type WorkbenchProps = { focusIssue?:import("@/lib/root2cause/link-requirements").A3Issue; editing?: CorrectiveAction; onCancel: () => void; onComplete: (submission: A3Submission) => Promise<void>; session: ActiveSession; initialClaim?: CustomerClaim; onCustomerCatalog?: () => void };
export function A3AnalysisWorkbench(props: WorkbenchProps) {
  const claim = props.initialClaim;
  const linkedId = claim?.selectedDraftId ?? claim?.linkedDraftIds?.[0];
  const [stored, setStored] = useState<RootCauseStoredDraft>();
  const [error,setError] = useState("");
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    if (!linkedId) return;
    let active = true;
    void loadRootCauseDraft(linkedId).then(({draft}) => {
      if (draft.id !== linkedId || draft.payload.draft.qualityCaseId !== claim?.id ||
          draft.payload.draft.relatedPartyId !== claim?.external_organization_id) throw new Error("El vínculo del reclamo cambió.");
      if (active) {setStored(draft);setError("");}
    }).catch(e=>{if(active)setError(e.message);});
    return () => {active=false;};
  },[linkedId,claim?.id,claim?.external_organization_id,retry]);
  if (linkedId && stored?.id !== linkedId) return <section><p role={error?"alert":"status"}>{error || "Recuperando el borrador vinculado…"}</p>
    {error && <button type="button" onClick={()=>setRetry(value=>value+1)}>Reintentar</button>}<button type="button" onClick={props.onCancel}>Volver</button></section>;
  return <DraftEditor key={props.editing?.id ?? linkedId ?? claim?.id ?? "new"} {...props} stored={linkedId ? stored : undefined}/>;
}

function DraftEditor({focusIssue,onCancel,onComplete,session,initialClaim,onCustomerCatalog,stored,editing}: WorkbenchProps & {stored?:RootCauseStoredDraft}) {
  const storageKey = editing ? `${draftStorageKey}.edit.${editing.id}` : initialClaim ? `${draftStorageKey}.claim.${initialClaim.id}` : draftStorageKey;
  type CachedDraft = { revision?: number; confirmedHash?: string; step: number; draft: A3Draft; aiDraft?: AiRootCauseDraft; newIdea?: string; causeInputs?: Record<IshikawaKey,string> };
  const currentCache = useScopedDraft<CachedDraft>(storageKey);
  const otherCaches = useScopedDraft<Record<string, CachedDraft>>(storageKey + ".pending");
  const persistence = useMemo(() => ({
    ...currentCache,
    write(value: CachedDraft) {
      return writeActiveDraft(value, currentCache, otherCaches);
    },
    discard(id?: string) {
      if (!id) return;
      if (currentCache.read()?.draft.evidenceId === id) currentCache.clear();
      const others = otherCaches.read();
      if (others && id in others) {
        delete others[id];
        otherCaches.write(others);
      }
    },
  }), [currentCache, otherCaches]);
  useEffect(()=>{
    if(!focusIssue)return;
    const frame=requestAnimationFrame(()=>{
      const selector=CSS.escape(focusIssue.field);
      const root=document.querySelector("."+ui.editor+" .a3-stage-content");
      const marker=root?.querySelector('[data-ai-field="'+selector+'"]');
      const input=root?.querySelector<HTMLElement>('[data-a3-field="'+selector+'"]') ??
        marker?.parentElement?.querySelector<HTMLElement>("input,textarea") ?? root?.querySelector<HTMLElement>("input,textarea,select,button");
      input?.focus();input?.scrollIntoView({block:"center"});
    });
    return ()=>cancelAnimationFrame(frame);
  },[focusIssue]);
  const [availableLocal, setAvailableLocal] = useState<CachedDraft[]>([]);
  const [claimEditorCatalog,setClaimEditorCatalog]=useState<ClaimsCatalog|null>(null);
  const [step, setStep] = useState(focusIssue?.stage ?? stored?.currentStep ?? 0);
  const [initialDraft,setInitialDraft] = useState(() => editing ? normalizeDraft({
    ...editing.a3, evidenceId:editing.a3?.evidenceId ?? editing.id, title:editing.a3?.descriptiveTitle ?? editing.title,
    problem:editing.problem, severity:editing.severity, area:editing.area, owner:editing.owner,ownerId:editing.ownerId, dueDate:editing.dueDate,
    origin:editing.source==="customer"?"customer":editing.source==="internal"?"internal":"system",
    processId:editing.processId, externalClaimReference:editing.externalReference, relatedParty:editing.relatedParty??"",
    relatedPartyId:editing.relatedPartyId,qualityCaseId:editing.qualityCaseId
  }) : stored ? normalizeDraft(stored.payload.draft as Partial<A3Draft>) : createInitialDraft(initialClaim));
  const [draft, setDraft] = useState<A3Draft>(initialDraft);
  const [draftId, setDraftId] = useState(stored?.id);
  const [draftRevision, setDraftRevision] = useState(stored?.revision ?? 0);
  const confirmedHash = useRef<string | undefined>(undefined);
  const [drafts, setDrafts] = useState<Omit<RootCauseStoredDraft, "payload">[]>([]);
  const [draftListError, setDraftListError] = useState("");
  const [syncError, setSyncError] = useState(false);
  const [cacheError, setCacheError] = useState("");
  const operation = useRef(false);
  const [finalizing, setFinalizing] = useState(false);
  const [opening,setOpening] = useState(false);

  const [loaded, setLoaded] = useState(false);
  const [newIdea, setNewIdea] = useState(stored?.payload.newIdea ?? "");
  const [causeInputs, setCauseInputs] = useState<Record<IshikawaKey, string>>(stored?.payload.causeInputs as Record<IshikawaKey,string> ?? { workforce: "", machinery: "", method: "", material: "", environment: "", measurement: "" });
  const [aiDraft, setAiDraft] = useState<AiRootCauseDraft | undefined>(editing?.aiDraft ?? stored?.payload.aiDraft as AiRootCauseDraft | undefined);
  const [field,setField]=useState<{name:string;label:string;step:number}>();
  const [instruction,setInstruction]=useState("");
  const [aiNotice,setAiNotice]=useState("");
  const [isAiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [reviews,setReviews] = useState<AiReview[]>([]);
  const latestDraft = useRef(draft);
  useEffect(() => { latestDraft.current = draft; },[draft]);
  const aiController = useRef<AbortController | null>(null);
  useEffect(() => () => aiController.current?.abort(), []);
  const snapshot = JSON.stringify({step, draft, aiDraft, newIdea, causeInputs});
  const [confirmedSnapshot, setConfirmedSnapshot] = useState(stored || editing ? snapshot : "");
  const draftSaved = session.workspaceMode !== "demo" && confirmedSnapshot === snapshot;
  const aiDisabled = isAiLoading || !draft.processId || draft.problem.trim().length < 15;
  const [customers, setCustomers] = useState<RootCauseCustomer[]>([]);
  const [customerError, setCustomerError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [isSaving, setSaving] = useState(false);
  const [responsibleCatalog, setResponsibleCatalog] = useState<{ processId: string; status: "loading" | "loaded"; users: RootCauseResponsible[]; error: string }>({ processId: "", status: "loading", users: [], error: "" });
  const responsibleProcessId = draft.processId ?? "";
  const catalogMatchesProcess = responsibleCatalog.processId === responsibleProcessId;
  const responsibleUsers = useMemo(() => catalogMatchesProcess ? responsibleCatalog.users : [], [catalogMatchesProcess, responsibleCatalog.users]);
  const responsibleUsersError = catalogMatchesProcess ? responsibleCatalog.error : "";
  const loadingResponsibleUsers = !catalogMatchesProcess || responsibleCatalog.status === "loading";

  useEffect(() => {
    if (session.workspaceMode === "demo") return;
    let active = true;
    void loadRootCauseCustomers()
      .then(result => { if (active) { setCustomers(result.customers); setCustomerError(""); } })
      .catch(cause => { if (active) setCustomerError(cause instanceof Error ? cause.message : "No se pudieron consultar los clientes."); });
    return () => { active = false; };
  }, [session.workspaceMode]);

  useEffect(() => {
    if (session.workspaceMode === "demo") return;
    let active = true;
    const query = draft.processId ? `?processId=${encodeURIComponent(draft.processId)}` : "";
    void fetch(`/api/root2cause/responsible-users${query}`, { cache: "no-store" })
      .then(async response => {
        const payload = await response.json() as { users?: RootCauseResponsible[]; error?: string };
        if (!response.ok) throw new Error(payload.error ?? "No se pudo consultar el catálogo de responsables.");
        if (active) setResponsibleCatalog({ processId: draft.processId ?? "", status: "loaded", users: Array.isArray(payload.users) ? payload.users : [], error: "" });
      })
      .catch(error => { if (active) setResponsibleCatalog({ processId: draft.processId ?? "", status: "loaded", users: [], error: error instanceof Error ? error.message : "No se pudo consultar el catálogo de responsables." }); });
    return () => { active = false; };
  }, [session.workspaceMode, draft.processId]);

  const refreshSavedDrafts = async () => {
    if (session.workspaceMode === "demo") return;
    try { setDrafts(await listRootCauseDrafts()); setDraftListError(""); }
    catch (error) { setDraftListError(error instanceof Error ? error.message : "No se pudieron consultar los borradores guardados."); }
  };

  useEffect(() => {
    if (session.workspaceMode === "demo") return;
    let active = true;
    if (editing) return;
    void listRootCauseDrafts().then(result => { if (active) { setDrafts(result); setDraftListError(""); } })
      .catch(error => { if (active) setDraftListError(error instanceof Error ? error.message : "No se pudieron consultar los borradores guardados."); });
    return () => { active = false; };
  }, [session.workspaceMode, editing]);

  const resumeSavedDraft = async (id: string) => {
    if (operation.current) return;
    if (id === draft.evidenceId && !draftSaved && !window.confirm("¿Reemplazar los cambios de este editor por la revisión guardada en el servidor?")) return;
    operation.current = true;
    setSaving(true); setSaveError(""); setSyncError(false);
    setOpening(true);
    try {
      const result = await loadRootCauseDraft(id);
      const saved = result.draft;
      setLoaded(false);
      setReviews([]);
      confirmedHash.current = undefined;
      setDraftId(saved.id); setDraftRevision(saved.revision);
      const restored = normalizeDraft(saved.payload.draft as unknown as A3Draft);
      const inputs = saved.payload.causeInputs ?? { workforce: "", machinery: "", method: "", material: "", environment: "", measurement: "" };
      setConfirmedSnapshot(JSON.stringify({step:saved.currentStep,draft:restored,aiDraft:saved.payload.aiDraft,newIdea:saved.payload.newIdea ?? "",causeInputs:inputs}));
      setDraft(restored);
      setStep(Math.min(Math.max(saved.currentStep, 0), stepLabels.length - 1));
      setAiDraft(saved.payload.aiDraft as AiRootCauseDraft | undefined);
      setNewIdea(saved.payload.newIdea ?? ""); setCauseInputs(saved.payload.causeInputs ?? { workforce: "", machinery: "", method: "", material: "", environment: "", measurement: "" });
      setLoaded(true);
    } catch (error) { setSaveError(error instanceof Error ? error.message : "No se pudo reabrir el borrador."); }
    finally { operation.current = false; setOpening(false); setSaving(false); }
  };

  const [draftToDelete,setDraftToDelete]=useState<Omit<RootCauseStoredDraft,"payload">>();
  async function deleteDraft(item:Omit<RootCauseStoredDraft,"payload">) {
    if(session.userType !== "Administrador" || operation.current)return;
    operation.current=true;setSaving(true);setSaveError("");
    try {
      await readRootCauseJson(await fetch("/api/root2cause/drafts",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:item.id,revision:item.revision})}));
      setDraftToDelete(undefined);
      persistence.discard(item.id);
      setAvailableLocal(rows=>rows.filter(row=>row.draft.evidenceId!==item.id));
      if(draft.evidenceId===item.id){
        const empty=createInitialDraft(initialClaim);
        setInitialDraft(empty);setDraft(empty);setDraftId(undefined);setDraftRevision(0);setStep(0);setReviews([]);setAiDraft(undefined);
        setSyncError(false);setCacheError("");persistence.dirty(false);
        setNewIdea("");setCauseInputs({workforce:"",machinery:"",method:"",material:"",environment:"",measurement:""});confirmedHash.current=undefined;setConfirmedSnapshot("");
      }
      await refreshSavedDrafts();
    } catch(error){setSaveError(error instanceof Error?error.message:"No se pudo eliminar el borrador.");}
    finally{operation.current=false;setSaving(false);}
  }

  const persistDraft = async (targetStep = step, forFinalization = false) => {
    const id = draftId ?? draft.evidenceId ?? crypto.randomUUID();
    const savedDraft = { ...draft, evidenceId: id };
    if (session.workspaceMode === "demo") {
      persistence.write({ step: targetStep, draft: savedDraft, ...(aiDraft ? { aiDraft } : {}), newIdea, causeInputs });
      persistence.dirty(true); setDraftId(id);
      return { id, revision: 0 };
    }
    const payload = { step: targetStep, draft: savedDraft as unknown as Record<string, unknown>, ...(aiDraft ? { aiDraft } : {}), newIdea, causeInputs };
    const hash = await payloadHash(payload);
    if (forFinalization && draftRevision > 0 && confirmedHash.current === hash) {
      return { id, revision: draftRevision };
    }
    const result = await saveRootCauseDraft({ id, revision: draftRevision, currentStep: targetStep, payload });
    confirmedHash.current = hash;
    setDraftId(result.id); setDraftRevision(result.revision); setConfirmedSnapshot(snapshot);
    persistence.dirty(true); void refreshSavedDrafts();
    return { id: result.id, revision: result.revision };
  };

  const navigateToStep = (targetStep: number) => {
    if (!finalizing && targetStep >= 0 && targetStep < stepLabels.length) {setField(undefined);setInstruction(""); setStep(targetStep);}
  };

  const saveChanges = async () => {
    if (operation.current) return;
    operation.current = true;
    setSaving(true); setSaveError(""); setSyncError(false);
    try { await persistDraft(); }
    catch (error) { setSyncError(true); setSaveError(error instanceof Error ? error.message : "No se confirmó el guardado."); }
    finally { operation.current = false; setSaving(false); }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const saved = currentCache.read();
      const entries = Object.values(otherCaches.read() ?? {});
      setAvailableLocal(saved ? [saved, ...entries.filter(entry => entry.draft.evidenceId !== saved.draft.evidenceId)] : entries);
      setLoaded(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [currentCache, otherCaches]);

  const resumeLocal = async (entry: CachedDraft) => {
    if (operation.current) return;
    const id = entry.draft.evidenceId;
    const latest = currentCache.read();
    const saved = latest?.draft.evidenceId === id ? latest : id ? otherCaches.read()?.[id] : null;
    if (!saved) { setSaveError("El borrador local ya no está disponible. Consulta los borradores guardados."); return; }
    const restored = normalizeDraft(saved.draft);
    setDraft(restored);
    setDraftId(saved.draft.evidenceId);
    setDraftRevision(saved.revision ?? 0);
    confirmedHash.current = undefined;
    setConfirmedSnapshot("");
    setNewIdea(saved.newIdea ?? "");
    setCauseInputs(saved.causeInputs ?? {workforce:"", machinery:"", method:"", material:"", environment:"", measurement:""});
    setStep(Math.max(0, Math.min(stepLabels.length - 1, saved.step)));
    setAiDraft(saved.aiDraft);
    setReviews([]);
    setSaveError("");
    if (!id || session.workspaceMode === "demo") return;
    operation.current = true; setOpening(true); setSaving(true);
    try {
      const {draft:remote} = await loadRootCauseDraft(id);
      const remoteHash = await payloadHash(remote.payload);
      const localHash = await payloadHash({step:saved.step,draft:saved.draft,aiDraft:saved.aiDraft,newIdea:saved.newIdea,causeInputs:saved.causeInputs});
      if (localHash === remoteHash) {
        confirmedHash.current = remoteHash;
        setDraftRevision(remote.revision);
        setConfirmedSnapshot(JSON.stringify({step:saved.step,draft:restored,aiDraft:saved.aiDraft,newIdea:saved.newIdea ?? "",causeInputs:saved.causeInputs ?? {workforce:"",machinery:"",method:"",material:"",environment:"",measurement:""}}));
      } else if (saved.confirmedHash === remoteHash || remote.revision === saved.revision) {
        setDraftRevision(remote.revision);
      } else {
        setSyncError(true); setSaveError("Hay una revisión distinta en el servidor. Revisa los cambios locales antes de abrir la revisión del servidor.");
      }
    } catch (error) {
      if (saved.revision || !(error instanceof RootCauseHttpError && error.status === 404)) {
        setSaveError(error instanceof Error ? error.message : "No se pudo comprobar la revisión del servidor.");
      }
    } finally {operation.current=false;setOpening(false);setSaving(false);}
  };

  useEffect(() => {
    if (editing) {persistence.dirty(draft !== initialDraft);return;}
    if (loaded) {
      const hasText = step !== (stored?.currentStep ?? 0) || draft !== initialDraft || Boolean(draftRevision || saveError || aiDraft || newIdea) || Object.values(causeInputs).some(Boolean);
      if (hasText && !(stored && draft === initialDraft && draftSaved)) {
        const stored = persistence.write({step,draft,revision:draftRevision,confirmedHash:confirmedHash.current,aiDraft,newIdea,causeInputs});
        persistence.dirty(!draftSaved);
        setCacheError(stored ? "" : "El navegador no pudo conservar los cambios. Mantén abierto el editor.");
      }
    }
  }, [aiDraft, draft, draftRevision, loaded, step, storageKey, newIdea, causeInputs, initialDraft,persistence,draftSaved,stored,saveError,editing]);


  useEffect(()=>()=>persistence.dirty(false),[persistence]);
  const responsibleIds = useMemo(() => new Set(responsibleUsers.map(user => user.id)), [responsibleUsers]);
  const completedSteps = useMemo(() => stepLabels.map((_, index) => isStepComplete(index, draft, responsibleIds)), [draft, responsibleIds]);
  const canContinue = completedSteps[step];

  const setOrigin = (origin: A3Draft["origin"]) => {
    setDraft((current) => ({ ...current, origin, eventType: eventTypes[origin][0],
      relatedParty: origin === "customer" ? current.relatedParty : "",
      relatedPartyId: origin === "customer" ? current.relatedPartyId : "",
      qualityCaseId: origin === "customer" ? current.qualityCaseId : "",
    }));
  };

  const addIdea = () => {
    const idea = newIdea.trim();
    if (!idea) return;
    const id = crypto.randomUUID();
    setDraft((current) => ({ ...current, brainstorm: [...current.brainstorm, idea], brainstormIds: [...current.brainstormIds, id], causeItems: [...current.causeItems, { id: crypto.randomUUID(), text: idea, category: null, sourceIdeaId: id }] }));
    setNewIdea("");
  };

  const addCause = (key: IshikawaKey) => {
    const cause = causeInputs[key].trim();
    if (!cause) return;
    setDraft((current) => ({ ...current, causeItems: [...current.causeItems, { id: crypto.randomUUID(), text: cause, category: key }], ishikawa: { ...current.ishikawa, [key]: [...current.ishikawa[key], cause] } }));
    setCauseInputs((current) => ({ ...current, [key]: "" }));
  };

  const updateCause = (id: string, changes: Partial<NonNullable<A3Analysis["causeItems"]>[number]>) => {
    setDraft(current => changeCause(current, id, changes));
  };

  const updatePlan = (id: string, changes: Partial<A3Analysis["plans"][number]>) => {
    setDraft((current) => ({ ...current, plans: current.plans.map((plan) => plan.id === id ? { ...plan, ...changes } : plan) }));
  };

  const resetDraft = () => {
    if (session.userType !== "Administrador" || !window.confirm("Reiniciar vaciará el análisis no aprobado. Se conservarán los vínculos de evidencias del expediente.")) return;
    persistence.discard(draft.evidenceId);
    setReviews([]);
    setDraft(current => ({...createInitialDraft(initialClaim),evidenceId:current.evidenceId,plans:current.plans,processId:current.processId}));

    setAiDraft(undefined);
    setAiError("");
    setStep(0);
  };

  const requestAiSuggestions = async (mode:"full"|"step"="step", target?:string) => {
    if (aiController.current || operation.current) return;
    if (target && !instruction.trim() || mode==="step" && draft.reviewedSteps?.includes(step)) return;
    const started=performance.now();
    setAiNotice("");
    const controller = new AbortController();
    aiController.current = controller;
    setAiLoading(true); setAiError("");
    try {
      const response = await fetch("/api/ai/root-cause/assist",{method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json"},body:JSON.stringify({
        mode,step,target,instruction:target?instruction.trim():undefined,revision:draftRevision,processId:draft.processId,area:draft.area,problem:draft.problem,
        claimReference:draft.externalClaimReference,analysis:toA3Analysis(draft),origin:draft.origin,
        ...(draft.origin==="customer"&&draft.relatedPartyId?{relatedPartyId:draft.relatedPartyId}:{})
      })});
      const payload = await readRootCauseJson<RootCauseProposal & {value?:string;timings?:Record<string,number>}>(response);
      if (controller.signal.aborted) {setAiError("Espera cancelada.");return;}
      if (latestDraft.current !== draft || operation.current) throw new Error("El borrador cambió durante la consulta. Vuelve a solicitar la edición.");
      const application=performance.now();
      let next = draft;
      const changes:AiReview[] = [];
      const record = (updated:A3Draft,stage:number,refs:string[],field=target) => {
        const keys = (Object.keys(updated) as (keyof A3Draft)[]).filter(key=>JSON.stringify(updated[key])!==JSON.stringify(next[key]));
        if (keys.length) changes.push({id:crypto.randomUUID(),stage,target:field,keys,before:next,after:updated,accepted:false,references:payload.documents.filter(d=>refs.includes(d.id)).map(d=>d.title)});
        next = updated;
      };
      if (target) {
        if (!payload.value) throw new Error("La edición llegó vacía.");
        record(editField(next,target,payload.value),step,payload.documents.map(d=>d.id));
      } else {
        for (const suggestion of payload.stages) {
          if (draft.reviewedSteps?.includes(suggestion.step)) continue;
          record(applySuggestion(next,suggestion,mode==="full"),suggestion.step,suggestion.references);
        }
      }
      if(changes.length){
        setDraft(next);
        setReviews(existing=>[...existing,...changes]);
        setInstruction("");
      }
      const timings={...payload.timings,apply:Math.round(performance.now()-application),total:Math.round(performance.now()-started)};
      console.info("Root2Cause IA · ms",JSON.stringify(timings));
      performance.measure("Root2Cause IA",{start:started,end:performance.now(),detail:timings});
      setAiNotice((changes.length ? "Cambios para revisar en "+changes.map(c=>stepLabels[c.stage]).join(", ")+".":"Sin cambios fundamentados pendientes.")+" "+(timings.total/1000).toFixed(2)+" s");
    } catch(error) { setAiError(controller.signal.aborted ? "Espera cancelada." : error instanceof Error ? error.message : "No fue posible consultar la IA."); }
    finally { aiController.current=null; setAiLoading(false); }
  };
  const undo = (change:AiReview) => {
    try {
      const values = change.keys.map(key => [key,revertAiValue(change.before[key],change.after[key],draft[key])]);
      const restored = {...draft,...Object.fromEntries(values)} as A3Draft;
      const removed = draft.causeItems.filter(item => !restored.causeItems.some(c=>c.id===item.id));
      if(removed.some(item=>causeInUse(restored,item.id))) throw new Error();
      setDraft(restored);
    } catch {
      setAiError("Hay ediciones posteriores en estos campos. Se conservaron. Puedes revisarlos manualmente."); return;
    }
    setReviews(rows=>rows.filter(row=>row.id!==change.id));
  };

  const completeAnalysis = async () => {
    if (operation.current) return;
    const existingMissing = editing ? getMissingFinalRequirements(initialDraft,responsibleIds) : [];
    const missing = getMissingFinalRequirements(draft, responsibleIds).filter(item=>!existingMissing.includes(item));
    if (missing.length) { setSaveError(`No se puede finalizar. Faltan: ${missing.join("; ")}.`); return; }
    const source = editing?.source ?? getCorrectiveSource(draft.origin);
    operation.current = true; setFinalizing(true);
    setSaving(true); setSaveError(""); setSyncError(false);
    try {
      const persisted = editing ? {id:editing.id,revision:0} : await persistDraft(step, true);
      await onComplete({
      draftId: persisted.id,
      draftRevision: persisted.revision,
      processId: draft.processId,
      title: draft.title.trim(),
      problem: draft.problem.trim(),
      source,
      severity: draft.severity,
      area: draft.area.trim(),
      owner: draft.owner.trim(),ownerId:draft.ownerId,
      dueDate: draft.dueDate,
      relatedParty: draft.relatedParty || undefined,
      relatedPartyId: draft.relatedPartyId || undefined,
      qualityCaseId: draft.qualityCaseId || undefined,
      externalClaimReference: draft.externalClaimReference.trim() || undefined,
      a3: toA3Analysis(draft),
      aiDraft,
      });
      persistence.discard(draft.evidenceId);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "No fue posible guardar el análisis.");
    } finally { operation.current = false; setFinalizing(false); setSaving(false); }

  };

  function reviewControls() {
    return reviews.filter(change=>change.stage===step).slice(-1).map(change=><A3ProposalReview key={change.id} accepted={change.accepted} references={change.references}
      onAccept={()=>setReviews(rows=>rows.map(row=>row.id===change.id?{...row,accepted:true}:row))} onRevert={()=>undo(change)}/>);
  }

  return (
    <section className={ui.editor+" a3-workbench"}>
      <header className="a3-workbench-header">
        <div><p className="module-kicker">Metodología A3</p><h3>{editing ? "Editar " + editing.folio : draftId ? "Continuar análisis de acción correctiva" : "Nuevo análisis de acción correctiva"}</h3><p>{editing ? draft.title : draftSaved ? "Borrador persistido en el expediente Root2Cause." : "Guarda el borrador para continuar desde otro inicio de sesión autorizado al proceso."}</p></div>

        <div className="a3-header-actions">
          <button className="button button-ai" type="button" disabled={aiDisabled || finalizing || opening} onClick={()=>void requestAiSuggestions("full")}><Sparkles size={16}/> Llenar A3 con IA</button>
          {!editing && session.userType==="Administrador" && <button className="icon-button" type="button" title="Reiniciar borrador" aria-label="Reiniciar borrador" disabled={isSaving} onClick={resetDraft}><RotateCcw size={17} /></button>}
        </div>
      </header>

      {!editing && availableLocal.some(entry => !initialClaim || entry.draft.qualityCaseId === initialClaim.id && (!stored || entry.draft.evidenceId === stored.id)) && <section className="a3-stage-hint" aria-label="Continuar en este dispositivo">
        <strong>Borradores de este dispositivo</strong>
        {availableLocal.filter(entry => !initialClaim || entry.draft.qualityCaseId === initialClaim.id && (!stored || entry.draft.evidenceId === stored.id)).map(entry => <button key={entry.draft.evidenceId} type="button" className="button button-secondary" disabled={isSaving} onClick={() => resumeLocal(entry)}>
          Continuar {entry.draft.title || "análisis sin título"} · etapa {entry.step + 1}
        </button>)}
      </section>}
      {!editing && !initialClaim && session.workspaceMode !== "demo" ? <section className="a3-stage-hint" aria-label="Borradores guardados">
        <strong>Continuar un borrador guardado</strong>
        {draftListError ? <p role="alert">{draftListError}</p> : drafts.length ? <div>{drafts.map(item => <div key={item.id}>
          <button className="button button-secondary" type="button"  disabled={isSaving} onClick={() => void resumeSavedDraft(item.id)}>{item.title || "Análisis sin título"} · Borrador · {item.id}</button>
          {session.userType==="Administrador" && <button className="button button-ghost" type="button" disabled={isSaving} onClick={()=>setDraftToDelete(item)}>Eliminar borrador</button>}
        </div>)}</div> : <p>No hay borradores guardados disponibles para tus permisos de proceso.</p>}
      </section> : null}

      {session.userType==="Administrador" && draftToDelete && <div className="corrective-delete-backdrop"><section role="dialog" aria-modal="true" aria-label="Confirmar eliminación del borrador">
        <h3>Eliminar borrador</h3><p>{draftToDelete.title || "Análisis sin título"}</p><p>{draftToDelete.id}</p>
        {saveError && <p role="alert">{displayNotice(saveError, "No se pudo confirmar la operación del borrador.")}</p>}
        <div><button type="button" className="button button-secondary" autoFocus disabled={isSaving} onClick={()=>setDraftToDelete(undefined)}>Cancelar</button>
        <button type="button" className="button button-primary" disabled={isSaving} onClick={()=>void deleteDraft(draftToDelete)}>Confirmar eliminación</button></div>
      </section></div>}
      <nav className="a3-stepper" aria-label="Etapas del análisis A3">
        {stepLabels.map((label, index) => (
          <button className={`${index === step ? "active" : ""} ${completedSteps[index] ? "complete" : ""}`} key={label} type="button" disabled={finalizing || opening} onClick={() => navigateToStep(index)}>
            <span>{completedSteps[index] && index !== step ? <Check size={12} /> : index + 1}</span><small>{label}</small>
          </button>
        ))}
      </nav>

      <fieldset className="a3-stage" style={{border:0,margin:0,minWidth:0}} disabled={finalizing || opening} onFocusCapture={e=>{
          const control=e.target;
          if(!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) || control.closest("details"))return;
          const marker=control.parentElement?.querySelector<HTMLElement>("[data-ai-field]");
          const name=marker?.dataset.aiField;
          if(!name){setField(undefined);return;}
          if(field?.name!==name)setInstruction("");
          setField({name,step,label:control.getAttribute("aria-label") || control.closest("label")?.querySelector("span")?.textContent || "Campo seleccionado"});
        }}>
        <StageHelp.Provider value={<button className="button button-secondary" type="button" disabled={aiDisabled || opening || draft.reviewedSteps?.includes(step)} onClick={()=>void requestAiSuggestions("step")}><Sparkles size={14}/> Ayuda IA</button>}>
        <div className={ui.assistance}>
          {isAiLoading ? <span role="status"><LoaderCircle size={15} className="spin"/> Consultando IA… <button className="button button-secondary" type="button" onClick={()=>aiController.current?.abort()}>Cancelar espera</button></span> :
           aiError ? <span role="alert"><ShieldAlert size={16}/> {displayNotice(aiError, "No fue posible consultar la IA.")}</span> : aiNotice && <span role="status">{aiNotice}</span>}
          {reviewControls()}
          {field && field.step===step && !draft.reviewedSteps?.includes(step) && <details key={field.name}>
            <summary>Edición puntual con IA · {field.label}</summary>
            <label>Instrucción para este campo<input maxLength={1000} value={instruction} onChange={e=>setInstruction(e.target.value)} /></label>
            <button className="button button-secondary" type="button" disabled={aiDisabled || !instruction.trim()} onClick={()=>void requestAiSuggestions("step",field.name)}>Aplicar al campo</button>
          </details>}
        </div>
        {step === 0 ? <><OpeningStage responsibleUsers={responsibleUsers} registered={Boolean(editing)} draft={draft} setDraft={setDraft} setOrigin={setOrigin} customers={customers} customerError={customerError} session={session} />{!editing&&draft.origin==="customer"&&draft.relatedPartyId&&canPerformModuleAction(session,"customers","create")?<button className="button button-secondary" type="button" onClick={()=>{void claimsRequest<ClaimsCatalog>().then(setClaimEditorCatalog).catch(e=>setCustomerError((e as Error).message));}}>Registrar reclamo sin perder el avance del A3</button>:null}</> : null}
        {claimEditorCatalog?<ClaimEditor onCustomerCatalog={onCustomerCatalog} catalog={claimEditorCatalog} customerId={draft.relatedPartyId} title={draft.title} description={draft.problem} administrator={session.userType==="Administrador"} onClose={()=>setClaimEditorCatalog(null)} onSaved={async claim=>{const result=await loadRootCauseCustomers();setCustomers(result.customers);setDraft(current=>({...current,relatedPartyId:claim.external_organization_id,relatedParty:result.customers.find(c=>c.id===claim.external_organization_id)?.name??"",qualityCaseId:claim.id}));setClaimEditorCatalog(null);}}/>:null}

        {step === 1 ? <SeverityStage draft={draft} setDraft={setDraft} /> : null}
        {step === 2 ? <FiveW2HStage value={draft.fiveW2H} onChange={(fiveW2H) => setDraft((current) => ({ ...current, fiveW2H }))} /> : null}
        {step === 3 ? <BrainstormStage ideas={draft.brainstorm} ids={draft.brainstormIds} onEdit={(index, text) => setDraft(current => {
          const linked = current.causeItems.find(item => item.sourceIdeaId === current.brainstormIds[index]);
          return linked ? changeCause(current, linked.id, { text }) : { ...current, brainstorm: current.brainstorm.map((idea, i) => i === index ? text : idea) };
        })} newIdea={newIdea} setNewIdea={setNewIdea} addIdea={addIdea} /> : null}
        {step === 4 ? <IshikawaStage canDelete={session.userType==="Administrador"} value={draft.ishikawa} items={draft.causeItems} inputs={causeInputs} setInputs={setCauseInputs} addCause={addCause} updateCause={updateCause} linked={id => causeInUse(draft, id)} retire={id => setDraft(current => removeCause(current, id))} /> : null}
        {step === 5 ? <CausesStage draft={draft} setDraft={setDraft} /> : null}
        {step === 6 ? <WhysStage draft={draft} setDraft={setDraft} /> : null}
        {step === 7 ? <PlansStage canDelete={session.userType==="Administrador"} persisted={editing?.a3?.plans} draft={draft} setDraft={setDraft} updatePlan={updatePlan} responsibleUsers={responsibleUsers} loadingResponsibleUsers={loadingResponsibleUsers} responsibleUsersError={responsibleUsersError} /> : null}
        </StageHelp.Provider>
      </fieldset>

      <footer className="a3-footer">
        <button className="button button-ghost" type="button" disabled={isSaving} onClick={()=>{if(confirmLeaving())onCancel();}}>Salir al listado</button>
        <span role="status">{editing ? (draft === initialDraft ? "" : "Cambios pendientes de guardar") : syncError ? (cacheError ? "Error de sincronización; cambios en el editor" : "Error de sincronización; cambios conservados en este dispositivo") : draftSaved ? "Guardado confirmado · revisión " + draftRevision : "Cambios pendientes de guardar"}</span>
        <div>
          <button className="button button-secondary" type="button" disabled={isSaving} onClick={()=>void (editing ? completeAnalysis() : saveChanges())}><Save size={15}/> {isSaving ? "Guardando…" : editing ? "Guardar cambios" : "Guardar borrador"}</button>
          <button className="button button-secondary" type="button" disabled={step === 0 || finalizing || opening} onClick={() => navigateToStep(step - 1)}><ChevronLeft size={16} /> Anterior</button>
          {step < stepLabels.length - 1 ? <button className="button button-primary" type="button" disabled={finalizing || opening} onClick={() => navigateToStep(step + 1)}>Siguiente <ChevronRight size={16} /></button> : editing ? null : <button className="button button-primary" type="button" disabled={!canContinue || isSaving} onClick={() => void completeAnalysis()}><ClipboardCheck size={16} /> {isSaving ? "Guardando…" : "Crear acción A3"}</button>}

        </div>
      </footer>
      {!editing && getMissingFinalRequirements(draft, responsibleIds).length ? <details className="a3-stage-hint"><summary>Faltan estos datos para finalizar ({getMissingFinalRequirements(draft, responsibleIds).length})</summary><ul>{getMissingFinalRequirements(draft, responsibleIds).map(item => <li key={item}>{item}</li>)}</ul></details> : null}
      {cacheError && <p role="alert">{cacheError}</p>}
      {saveError ? <p role="alert">{displayNotice(saveError, "No se pudo confirmar la operación del borrador.")} {cacheError ? "" : "Los cambios permanecen en el editor."} {(draftId || syncError) && draft.evidenceId && <button type="button" disabled={isSaving} onClick={()=>void resumeSavedDraft(draft.evidenceId!)}>Abrir revisión guardada</button>}</p> : null}
    </section>
  );
}

// Revert only the values introduced by one edit. Later manual edits to adjacent fields survive.
export function revertAiValue(before:unknown,after:unknown,current:unknown):unknown {
  const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
  if(equal(before,after))return current;
  if(equal(after,current))return before;
  if(Array.isArray(before)&&Array.isArray(after)&&Array.isArray(current)){
    if(before.length===after.length && after.length===current.length) return current.map((v,i)=>revertAiValue(before[i],after[i],v));
    if(before.length<=after.length && before.every((v,i)=>equal(v,after[i])) && after.every((v,i)=>equal(v,current[i]))) {
      return [...current.slice(0,before.length),...current.slice(after.length)];
    }
  } else if(before && after && current && [before,after,current].every(v=>typeof v==="object")){
    const b=before as Record<string,unknown>,a=after as Record<string,unknown>,c=current as Record<string,unknown>;
    return {...c,...Object.fromEntries([...new Set([...Object.keys(a),...Object.keys(b)])].map(k=>[k,revertAiValue(b[k],a[k],c[k])]))};
  }
  throw new Error("Hay cambios posteriores en el mismo campo.");
}
type AiReview = {id:string;stage:number;target?:string;keys:(keyof A3Draft)[];before:A3Draft;after:A3Draft;accepted:boolean;references:string[]};
function FieldAi({name}:{name:string}) { return <span hidden data-ai-field={name}/>; }

export function editField(draft:A3Draft,key:string,value:string):A3Draft {
  if (["title","problem","severityJustification","nonDetectionCause"].includes(key)) return {...draft,[key]:value};
  if (key==="rootCause") return draft.rootCauseCauseId && draft.causeItems.some(item=>item.id===draft.rootCauseCauseId)
    ? changeCause(draft,draft.rootCauseCauseId,{text:value}) : {...draft,rootCause:value,rootCauseCauseId:draft.rootCauseCauseId??crypto.randomUUID()};
  const [field,id,property] = key.split(".");
  if (field==="fiveW2H" && Object.hasOwn(draft.fiveW2H,id)) return {...draft,fiveW2H:{...draft.fiveW2H,[id]:value}};
  if (field==="nonDetectionWhys" || field==="rootCauseWhys") return {...draft,[field]:draft[field].map((v,i)=>String(i)===id?value:v)};
  if (field==="causeItems") return changeCause(draft,id,{text:value});
  if (field==="brainstorm") {
    const linked=draft.causeItems.find(c=>c.sourceIdeaId===id);
    return linked ? changeCause(draft,linked.id,{text:value}) : {...draft,brainstorm:draft.brainstorm.map((v,i)=>draft.brainstormIds[i]===id?value:v)};
  }
  if (field==="plans" && ["description","expectedResult","completionEvidence","effectivenessMethod"].includes(property)) return {...draft,plans:draft.plans.map(plan=>plan.id===id && plan.status!=="completed"?{...plan,[property]:value}:plan)};
  throw new Error("El recuadro solicitado ya no existe.");
}
function applySuggestion(current:A3Draft,suggestion:StageSuggestion,fillOnly=false):A3Draft {
  const analysis=toA3Analysis(current);
  const next=applyStageSuggestion(analysis,suggestion,stageSnapshot(analysis,suggestion.step),false,fillOnly);
  if (suggestion.step===0 && !eventTypes[current.origin].includes(next.eventType)) next.eventType=current.eventType;
      const {descriptiveTitle,...fields}=next;
      let updated: A3Draft = {...current,...fields,title:suggestion.step===0 && descriptiveTitle?descriptiveTitle:current.title,brainstormIds:current.brainstormIds,causeItems:current.causeItems};
      if(suggestion.step===3){
        const additions = [...new Set(next.brainstorm)].filter(text => !current.brainstorm.includes(text));
        const ideas = additions.map(text => ({ text, id: crypto.randomUUID(), sourceIdeaId: crypto.randomUUID(), category: null }));
        updated = { ...updated, brainstorm: [...current.brainstorm, ...additions], brainstormIds: [...current.brainstormIds, ...ideas.map(idea => idea.sourceIdeaId)], causeItems: [...current.causeItems, ...ideas] };
      }
      if(suggestion.step===4){
        for (const category of ishikawaCategories) {
          for (const text of next.ishikawa[category]) {
            const matches = updated.causeItems.filter(item => item.text === text);
            if (matches.some(item => !!item.category)) continue;
            if (matches.length > 1 || ishikawaCategories.some(other => other !== category && next.ishikawa[other].includes(text))) {
              throw new Error("La propuesta contiene una causa ambigua. Revisa su clasificación antes de incorporarla.");
            }
            if (matches.length) updated = changeCause(updated, matches[0].id, {category});
            else updated = {...updated, causeItems:[...updated.causeItems,{id:crypto.randomUUID(),text,category}]};
          }
        }
        updated.ishikawa = classifyCauses(updated.causeItems);
      }
      if(suggestion.step===5 && updated.rootCause !== current.rootCause) {
        const match = current.causeItems.find(item => item.text === updated.rootCause);
        if (current.rootCauseCauseId && current.causeItems.some(item=>item.id===current.rootCauseCauseId) && !match) {
          updated = changeCause(updated,current.rootCauseCauseId,{text:updated.rootCause});
        } else updated.rootCauseCauseId = match?.id ?? current.rootCauseCauseId ?? crypto.randomUUID();
      }
      return updated;
}

function OpeningStage({ responsibleUsers,registered, draft, setDraft, setOrigin, customers, customerError, session }: { responsibleUsers:RootCauseResponsible[];registered?:boolean; draft: A3Draft; setDraft: React.Dispatch<React.SetStateAction<A3Draft>>; setOrigin: (origin: A3Draft["origin"]) => void; customers: RootCauseCustomer[]; customerError: string; session: ActiveSession }) {
  const [customerSearch, setCustomerSearch] = useState("");
  const [showCustomerOptions, setShowCustomerOptions] = useState(false);
  const selectedCustomer = customers.find(customer => customer.id === draft.relatedPartyId);
  const matchingCustomers = customers.filter(customer => `${customer.code} ${customer.name}`.toLocaleLowerCase("es")
    .includes(customerSearch.trim().toLocaleLowerCase("es"))).slice(0, 12);

  return <StageHeading icon={<ClipboardCheck size={20} />} title="1. Apertura del caso" description="Define el origen, el problema y la responsabilidad del análisis.">
    <div className="a3-origin-switch" aria-label="Origen de la acción">
      <button className={draft.origin === "customer" ? "active" : ""} type="button" disabled={registered} onClick={() => setOrigin("customer")}>Externa / cliente</button>
      <button className={draft.origin === "internal" ? "active" : ""} type="button" disabled={registered} onClick={() => setOrigin("internal")}>Interna</button>
      <button className={draft.origin === "system" ? "active" : ""} type="button" disabled={registered} onClick={() => setOrigin("system")}>SGC</button>
    </div>
    {draft.origin === "customer" ? <div className="a3-portal-note"><ExternalLink size={16} /><span><strong>Cliente identificado</strong><small>La selección no publica el análisis. Un administrador debe autorizarlo expresamente.</small></span></div> : null}
    <div className="a3-form-grid">
      <label><span>Tipo de evento</span><select value={draft.eventType} onChange={(event) => setDraft((current) => ({ ...current, eventType: event.target.value }))}>{eventTypes[draft.origin].map((item) => <option key={item}>{item}</option>)}</select></label>
      {draft.origin === "customer" ? <label className="a3-customer-picker"><span>Cliente relacionado</span><input disabled={registered} type="search" role="combobox" aria-autocomplete="list" aria-expanded={showCustomerOptions} aria-controls="a3-customer-options" value={selectedCustomer?.name ?? customerSearch} onFocus={() => setShowCustomerOptions(true)} onChange={event => { setCustomerSearch(event.target.value); setShowCustomerOptions(true); setDraft(current => ({ ...current, relatedPartyId: "", relatedParty: "", qualityCaseId: "" })); }} placeholder="Buscar por nombre o abreviatura" />
        {showCustomerOptions ? <div id="a3-customer-options" className="a3-customer-options" role="listbox">{matchingCustomers.map(customer => <button key={customer.id} type="button" role="option" aria-selected={customer.id === draft.relatedPartyId} onClick={() => { setDraft(current => ({ ...current, relatedPartyId: customer.id, relatedParty: customer.name, qualityCaseId: "" })); setCustomerSearch(customer.name); setShowCustomerOptions(false); }}><strong>{customer.code}</strong><span>{customer.name}</span></button>)}{!matchingCustomers.length ? <p>No hay clientes que coincidan con la búsqueda.</p> : null}</div> : null}
      </label> : <label><span>Área o proceso</span><input data-a3-field="area" value={draft.area} onChange={(event) => setDraft((current) => ({ ...current, area: event.target.value }))} placeholder="Ej. Tintorería" /></label>}
      {draft.origin === "customer" && customerError ? <p role="alert">{customerError}</p> : null}
      {draft.origin === "customer" && !customerError && customers.length === 0 ? <p>No hay clientes reales activos en el catálogo. Registra el cliente antes de crear un análisis externo.</p> : null}
      {draft.origin === "customer" && draft.relatedPartyId ? <label><span>Número de reclamación del cliente (opcional)</span><input value={draft.externalClaimReference} onChange={event => setDraft(current => ({ ...current, externalClaimReference: event.target.value }))} maxLength={120} placeholder="Referencia proporcionada por el cliente" /></label> : null}
      {draft.origin === "customer" ? <label><span>Área o proceso</span><input value={draft.area} onChange={(event) => setDraft((current) => ({ ...current, area: event.target.value }))} placeholder="Ej. Tejido" /></label> : null}
      <label><span>Responsable del análisis</span><select data-a3-field="owner" value={draft.ownerId??""} onChange={event=>{
        const selected=responsibleUsers.find(u=>u.id===event.target.value);
        if(selected)setDraft(current=>({...current,owner:selected.fullName,ownerId:selected.id}));
      }}><option value="">{draft.owner && !draft.ownerId?draft.owner+" · confirmar en catálogo":"Seleccionar responsable"}</option>
        {draft.ownerId && !responsibleUsers.some(u=>u.id===draft.ownerId) && <option disabled value={draft.ownerId}>{draft.owner}</option>}
        {responsibleUsers.map(u=><option key={u.id} value={u.id}>{u.fullName}</option>)}</select></label>
      <label className="wide"><span>Título</span><input value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} placeholder="Resumen breve del problema" /><FieldAi name="title"/></label>
      <label className="wide"><span>Descripción del problema</span><textarea rows={4} value={draft.problem} onChange={(event) => setDraft((current) => ({ ...current, problem: event.target.value }))} placeholder="Qué ocurrió, dónde, cuándo y con qué evidencia" /><FieldAi name="problem"/></label>
      <div className="wide"><label><span>Proceso autorizado para consulta documental</span><select data-a3-field="processId" disabled={registered} value={draft.processId??""} onChange={e=>setDraft(d=>({...d,processId:e.target.value}))}><option value="">Seleccionar proceso</option>{processCatalog.filter(p=>canAccessProcess(session,p.id)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
      <label><span>Fecha compromiso</span><input data-a3-field="dueDate" type="date" value={draft.dueDate} onChange={(event) => setDraft((current) => ({ ...current, dueDate: event.target.value }))} /></label>
    </div>
  </StageHeading>;
}

function SeverityStage({ draft, setDraft }: { draft: A3Draft; setDraft: React.Dispatch<React.SetStateAction<A3Draft>> }) {
  return <StageHeading icon={<AlertTriangle size={20} />} title="2. Evaluación de severidad" description="Clasifica el impacto y documenta el criterio utilizado.">
    <div className="a3-severity-grid">{severityOptions.map((option) => <button className={draft.severity === option.value ? `active severity-${option.value}` : ""} key={option.value} type="button" onClick={() => setDraft((current) => ({ ...current, severity: option.value }))}><strong>{option.label}</strong><span>{option.description}</span></button>)}</div>
    <label className="a3-single-field"><span>Justificación de severidad</span><textarea rows={5} value={draft.severityJustification} onChange={(event) => setDraft((current) => ({ ...current, severityJustification: event.target.value }))} /><FieldAi name="severityJustification"/></label>
  </StageHeading>;
}

function FiveW2HStage({ value, onChange }: { value: A3Analysis["fiveW2H"]; onChange: (value: A3Analysis["fiveW2H"]) => void }) {
  const fields: { key: keyof A3Analysis["fiveW2H"]; label: string; prompt: string }[] = [
    { key: "what", label: "¿Qué?", prompt: "Problema o desviación específica" }, { key: "why", label: "¿Por qué importa?", prompt: "Impacto y razón para actuar" },
    { key: "where", label: "¿Dónde?", prompt: "Proceso, equipo o punto de detección" }, { key: "when", label: "¿Cuándo?", prompt: "Fecha, turno o condición" },
    { key: "who", label: "¿Quién?", prompt: "Personas o roles involucrados" }, { key: "how", label: "¿Cómo?", prompt: "Forma en que ocurrió o se detectó" },
    { key: "howMuch", label: "¿Cuánto?", prompt: "Cantidad, frecuencia, costo o alcance" },
  ];
  return <StageHeading icon={<Target size={20} />} title="3. Definición 5W2H" description="Acota el problema con información verificable antes de buscar causas."><div className="a3-question-grid">{fields.map((field) => <label key={field.key}><span>{field.label}</span><textarea rows={3} value={value[field.key]} onChange={(event) => onChange({ ...value, [field.key]: event.target.value })} placeholder={field.prompt} /><FieldAi name={"fiveW2H."+field.key}/></label>)}</div></StageHeading>;
}

function BrainstormStage({ ideas, ids, onEdit, newIdea, setNewIdea, addIdea }: { ideas: string[]; ids: string[]; onEdit: (index: number, text: string) => void; newIdea: string; setNewIdea: (value: string) => void; addIdea: () => void }) {
  return <StageHeading icon={<Lightbulb size={20} />} title="4. Lluvia de ideas" description="Registra causas potenciales sin evaluarlas todavía; cada idea se transfiere al Ishikawa como candidata."><div className="a3-inline-entry"><input data-a3-field="ideas" value={newIdea} onChange={(event) => setNewIdea(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addIdea(); } }} placeholder="Agregar una causa posible" /><button className="button button-secondary" type="button" onClick={addIdea}><Plus size={15} /> Agregar</button></div><div className="a3-idea-list">{ideas.map((idea, index) => <div key={ids[index] ?? `${idea}-${index}`}><span>{index + 1}</span><textarea rows={2} aria-label={`Idea ${index + 1}`} value={idea} onChange={event => onEdit(index, event.target.value)} /><FieldAi name={"brainstorm."+ids[index]}/></div>)}</div><p className="a3-stage-hint">Se requieren al menos tres ideas. Las ideas se conservan y pueden editarse sin perder su vínculo con Ishikawa.</p></StageHeading>;
}

function IshikawaStage({ canDelete, value, items, inputs, setInputs, addCause, updateCause, linked, retire }: { canDelete:boolean; value: A3Analysis["ishikawa"]; items: NonNullable<A3Analysis["causeItems"]>; inputs: Record<IshikawaKey, string>; setInputs: React.Dispatch<React.SetStateAction<Record<IshikawaKey, string>>>; addCause: (key: IshikawaKey) => void; linked: (id: string) => boolean; retire: (id: string) => void; updateCause: (id: string, changes: Partial<NonNullable<A3Analysis["causeItems"]>[number]>) => void }) {
  const removeButton = (id: string) => canDelete && <button type="button" disabled={linked(id)} title={linked(id) ? "La causa está vinculada a una conclusión o un plan" : "Retirar del Ishikawa"} onClick={() => retire(id)}>Retirar causa</button>;
  return <StageHeading icon={<GitBranch size={20} />} title="5. Ishikawa 6M" description="Las ideas anteriores aparecen como causas candidatas. Asígnalas, edítalas o cambia su categoría sin perder su relación."><div className="ishikawa-grid">{(Object.keys(ishikawaLabels) as IshikawaKey[]).map((key) => <section key={key}><h5>{ishikawaLabels[key]} <span>{value[key].length}</span></h5><div><input data-a3-field={key==="workforce"?"causes":undefined} value={inputs[key]} onChange={(event) => setInputs((current) => ({ ...current, [key]: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addCause(key); } }} placeholder="Agregar causa" /><button type="button" title={`Agregar a ${ishikawaLabels[key]}`} aria-label={`Agregar a ${ishikawaLabels[key]}`} onClick={() => addCause(key)}><Plus size={14} /></button></div><ul>{items.filter(item => item.category === key).map(item => <li key={item.id}><textarea rows={3} aria-label={`Causa en ${ishikawaLabels[key]}`} value={item.text} onChange={event => updateCause(item.id, { text: event.target.value })} /><select aria-label="Reclasificar causa" value={item.category ?? ""} onChange={event => updateCause(item.id, { category: (event.target.value || null) as IshikawaKey | null })}><option value="">Sin clasificar</option>{(Object.keys(ishikawaLabels) as IshikawaKey[]).map(category => <option key={category} value={category}>{ishikawaLabels[category]}</option>)}</select><FieldAi name={"causeItems."+item.id}/>{removeButton(item.id)}</li>)}</ul></section>)}</div><section className="a3-cause-candidates"><h5>Causas candidatas sin clasificar</h5>{items.filter(item => !item.category).map(item => <div key={item.id}><textarea rows={2} aria-label="Causa candidata" value={item.text} onChange={event => updateCause(item.id, { text: event.target.value })} /><select aria-label="Clasificación 6M" value="" onChange={event => updateCause(item.id, { category: (event.target.value || null) as IshikawaKey | null })}><option value="">Seleccionar 6M</option>{(Object.keys(ishikawaLabels) as IshikawaKey[]).map(category => <option key={category} value={category}>{ishikawaLabels[category]}</option>)}</select><FieldAi name={"causeItems."+item.id}/>{removeButton(item.id)}</div>)}</section></StageHeading>;
}

function CausesStage({ draft, setDraft }: { draft: A3Draft; setDraft: React.Dispatch<React.SetStateAction<A3Draft>> }) {
  return <StageHeading icon={<Brain size={20} />} title="6. Causa de no detección y causa raíz" description="Separa por qué ocurrió el problema de por qué el sistema no lo detectó. Puedes partir de una causa candidata del Ishikawa."><div className="a3-causes-grid"><label><span>Causa de no detección</span><textarea rows={7} value={draft.nonDetectionCause} onChange={(event) => setDraft((current) => ({ ...current, nonDetectionCause: event.target.value }))} placeholder="¿Qué control faltó o falló?" /><FieldAi name="nonDetectionCause"/></label><label><span>Causa raíz de ocurrencia</span><select value={draft.rootCauseCauseId ?? ""} onChange={event => { const candidate=draft.causeItems.find(item=>item.id===event.target.value);setDraft(current=>({...current,rootCauseCauseId:candidate?.id,rootCause:candidate?.text??current.rootCause})); }}><option value="">Escribir una conclusión propia</option>{draft.causeItems.map(item=><option key={item.id} value={item.id}>{item.text}</option>)}</select><textarea rows={7} value={draft.rootCause} onChange={(event) => setDraft((current) => ({ ...current, rootCause: event.target.value, rootCauseCauseId: current.causeItems.some(item=>item.id===current.rootCauseCauseId) ? crypto.randomUUID() : current.rootCauseCauseId ?? (event.target.value.trim() ? crypto.randomUUID() : undefined) }))} placeholder="¿Qué condición sistémica originó el problema?" /><FieldAi name="rootCause"/></label></div></StageHeading>;
}

function WhysStage({ draft, setDraft }: { draft: A3Draft; setDraft: React.Dispatch<React.SetStateAction<A3Draft>> }) {
  return <StageHeading icon={<ListChecks size={20} />} title="7. Cinco Porqués" description="Profundiza por separado en la no detección y en la causa de ocurrencia."><div className="a3-whys-grid"><WhysEditor title="No detección" source={draft.nonDetectionCause} values={draft.nonDetectionWhys} onChange={(values) => setDraft((current) => ({ ...current, nonDetectionWhys: values }))} /><WhysEditor title="Causa raíz" source={draft.rootCause} values={draft.rootCauseWhys} onChange={(values) => setDraft((current) => ({ ...current, rootCauseWhys: values }))} /></div><p className="a3-stage-hint">Completa al menos tres respuestas en cada cadena.</p></StageHeading>;
}

function WhysEditor({ title, source, values, onChange }: { title: string; source: string; values: string[]; onChange: (values: string[]) => void }) {
  return <section><header><strong>{title}</strong><small>{source}</small></header>{values.map((value, index) => <label key={index}><span>¿Por qué {index + 1}?</span><textarea rows={2} value={value} onChange={(event) => onChange(values.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} /><FieldAi name={(title==="No detección"?"nonDetectionWhys.":"rootCauseWhys.")+index}/></label>)}</section>;
}

export function PlansStage({ canDelete = false, persisted, draft, setDraft, updatePlan, responsibleUsers, loadingResponsibleUsers, responsibleUsersError }: { canDelete?:boolean; persisted?:A3Analysis["plans"]; draft: A3Draft; setDraft: React.Dispatch<React.SetStateAction<A3Draft>>; updatePlan: (id: string, changes: Partial<A3Analysis["plans"][number]>) => void; responsibleUsers: RootCauseResponsible[]; loadingResponsibleUsers: boolean; responsibleUsersError: string }) {
  const causes = draft.causeItems.filter(item => Boolean(item.category));
  const responsibleIds = new Set(responsibleUsers.map(user => user.id));
  return <StageHeading icon={<ClipboardCheck size={20} />} title="8. Plan de acción" description="Asigna cada acción a una M del Ishikawa y a una persona del catálogo interno." headingAction={<button className="button button-secondary" type="button" onClick={() => setDraft(current => ({ ...current, plans: appendBlankActionPlan(current.plans, crypto.randomUUID()) }))}><Plus size={15} /> Agregar acción</button>}><div className="a3-analysis-summary"><div><small>Clasificación</small><strong>{draft.origin === "customer" ? "Externa" : draft.origin === "system" ? "SGC" : "Interna"}</strong></div><div><small>Causa raíz</small><strong>{draft.rootCause}</strong></div><div><small>Causas 6M</small><strong>{causes.length}</strong></div></div><div className="a3-plan-list">{draft.plans.map((plan, index) => <section key={plan.id}><header><strong>Acción {index + 1}</strong>{canDelete && draft.plans.length > 1 && !persisted?.some(p=>p.id===plan.id) ? <button type="button" title="Eliminar acción" aria-label="Eliminar acción" onClick={() => setDraft(current => ({ ...current, plans: removeActionPlan(current.plans, plan.id) }))}><Trash2 size={14} /></button> : null}</header><div><label className="wide"><span>Acción correctiva</span><textarea rows={3} value={plan.description} onChange={event => updatePlan(plan.id, { description: event.target.value })} /><FieldAi name={"plans."+plan.id+".description"}/></label>{(["expectedResult","completionEvidence","effectivenessMethod"] as const).map((field,i)=><label key={field}><span>{["Resultado esperado","Evidencia requerida","Método de efectividad"][i]}</span><textarea value={plan[field]??""} onChange={e=>updatePlan(plan.id,{[field]:e.target.value})}/><FieldAi name={"plans."+plan.id+"."+field}/></label>)}<label><span>M del Ishikawa</span><select data-a3-field={"plans."+plan.id+".causeCategory"} value={plan.causeCategory ?? ""} onChange={event => { const category = event.target.value as IshikawaKey | ""; const linkedCause = causes.find(item => item.id === plan.causeId); updatePlan(plan.id, { causeCategory: category || undefined, ...(linkedCause && linkedCause.category !== category ? { causeId: undefined, cause: undefined } : {}) }); }}><option value="">Seleccionar M</option>{ishikawaCategories.map(category => <option key={category} value={category}>{ishikawaLabels[category]}</option>)}</select></label><label><span>Causa relacionada</span><select data-a3-field={"plans."+plan.id+".causeId"} value={plan.causeId??""} onChange={event=>{const cause=causes.find(c=>c.id===event.target.value);updatePlan(plan.id,{causeId:cause?.id,cause:cause?.text,causeCategory:cause?.category??plan.causeCategory});}}>
    <option value="">{plan.cause??"Elegir causa"}</option>{causes.filter(c=>!plan.causeCategory||c.category===plan.causeCategory).map(c=><option key={c.id} value={c.id}>{c.text}</option>)}</select></label><label><span>Responsable del catálogo interno</span><select data-a3-field={"plans."+plan.id+".ownerUserId"} value={plan.ownerUserId ?? ""} disabled={loadingResponsibleUsers} onChange={event => { const selected = responsibleUsers.find(user => user.id === event.target.value); updatePlan(plan.id, { ownerUserId: selected?.id, owner: selected?.fullName ?? "" }); }}><option value="">{loadingResponsibleUsers ? "Consultando usuarios…" : "Seleccionar responsable"}</option>{plan.ownerUserId && !responsibleIds.has(plan.ownerUserId) ? <option value={plan.ownerUserId} disabled>{plan.owner || "Responsable guardado no disponible"}</option> : null}{responsibleUsers.map(user => <option key={user.id} value={user.id}>{user.fullName}</option>)}</select>{plan.owner && !plan.ownerUserId ? <small>Responsable guardado: {plan.owner}. Selecciona una cuenta del catálogo para validar la asignación.</small> : null}</label><label><span>Fecha compromiso</span><input data-a3-field={"plans."+plan.id+".dueDate"} type="date" value={plan.dueDate} onChange={event => updatePlan(plan.id, { dueDate: event.target.value })} /></label></div></section>)}</div>{responsibleUsersError ? <p role="alert">{responsibleUsersError}</p> : null}{!loadingResponsibleUsers && !responsibleUsers.length && !responsibleUsersError ? <p className="a3-stage-hint">No hay usuarios internos autorizados disponibles en el catálogo de esta organización.</p> : null}</StageHeading>;
}

function StageHeading({ icon, title, description, children, headingAction }: { icon: React.ReactNode; title: string; description: string; children: React.ReactNode; headingAction?: React.ReactNode }) {
  const help = useContext(StageHelp);
  return <section className="a3-stage-content"><header><span>{icon}</span><div><h4>{title}</h4><p>{description}</p></div>{help}{headingAction}</header>{children}</section>;
}

function isStepComplete(step: number, draft: A3Draft, responsibleIds: ReadonlySet<string> = new Set()) {
  switch (step) {
    case 0: return Boolean(draft.title.trim() && draft.problem.trim().length >= 15 && (draft.area.trim() || draft.processId) && draft.owner.trim() && (draft.ownerId ? responsibleIds.has(draft.ownerId) : Boolean(draft.owner)) && draft.dueDate && (draft.origin !== "customer" || draft.relatedPartyId) && (draft.origin !== "system" || draft.processId));
    case 1: return Boolean(draft.severity && draft.severityJustification.trim());
    case 2: return Object.values(draft.fiveW2H).every((value) => value.trim());
    case 3: return draft.brainstorm.length >= 3;
    case 4: return draft.causeItems.filter(item => item.category).length >= 3;
    case 5: return Boolean(draft.nonDetectionCause.trim() && draft.rootCause.trim());
    case 6: return draft.nonDetectionWhys.filter((value) => value.trim()).length >= 3 && draft.rootCauseWhys.filter((value) => value.trim()).length >= 3;
    case 7: return draft.plans.length > 0 && draft.plans.every((plan) => isActionPlanReady(plan, responsibleIds) &&
      plan.expectedResult?.trim() && plan.effectivenessMethod?.trim() && plan.completionEvidence?.trim() &&
      draft.causeItems.some(c=>c.id===plan.causeId && c.category===plan.causeCategory && c.text.trim()===plan.cause?.trim()));
    default: return false;
  }
}

function getCorrectiveSource(origin: A3Draft["origin"]): CorrectiveActionSource {
  return origin === "customer" ? "customer" : origin === "system" ? "sgc" : "internal";
}

function toA3Analysis(draft: A3Draft): A3Analysis {
  return {
    evidenceId: draft.evidenceId,
    descriptiveTitle: draft.title.trim() || undefined,
    brainstormIds: draft.brainstormIds,
    causeItems: draft.causeItems,
    rootCauseCauseId: draft.rootCauseCauseId,
    eventType: draft.eventType,
    severityJustification: draft.severityJustification,
    fiveW2H: draft.fiveW2H,
    brainstorm: draft.brainstorm,
    ishikawa: draft.ishikawa,
    nonDetectionCause: draft.nonDetectionCause,
    rootCause: draft.rootCause,
    nonDetectionWhys: draft.nonDetectionWhys,
    rootCauseWhys: draft.rootCauseWhys,
    plans: draft.plans,
  };
}

function normalizeDraft(saved: Partial<A3Draft>): A3Draft {
  const defaults = createInitialDraft();
  const base = { ...defaults, ...saved, fiveW2H:{...defaults.fiveW2H,...saved.fiveW2H}, ishikawa:{...defaults.ishikawa,...saved.ishikawa}, evidenceId: saved.evidenceId ?? crypto.randomUUID() };
  const brainstormIds = Array.isArray(saved.brainstormIds) && saved.brainstormIds.length === base.brainstorm.length
    ? saved.brainstormIds : base.brainstorm.map(() => crypto.randomUUID());
  const causeItems = Array.isArray(saved.causeItems) ? saved.causeItems : [
    ...base.brainstorm.map((text, index) => ({ id: crypto.randomUUID(), text, category: null as null, sourceIdeaId: brainstormIds[index] })),
    ...(Object.keys(ishikawaLabels) as IshikawaKey[]).flatMap(category => base.ishikawa[category].map(text => ({ id: crypto.randomUUID(), text, category }))),
  ];
  const ishikawa = Object.fromEntries((Object.keys(ishikawaLabels) as IshikawaKey[]).map(category => [category, causeItems.filter(item => item.category === category).map(item => item.text)])) as A3Analysis["ishikawa"];
  return { ...base, brainstormIds, causeItems, ishikawa, externalClaimReference: saved.externalClaimReference ?? "", processId: saved.processId ?? "", relatedPartyId: saved.relatedPartyId ?? "", qualityCaseId: saved.qualityCaseId ?? "" };
}

function getMissingFinalRequirements(draft: A3Draft, responsibleIds: ReadonlySet<string> = new Set()): string[] {
  const missing: string[] = [];
  if (!draft.title.trim()) missing.push("Título del análisis");
  if (draft.problem.trim().length < 15) missing.push("Descripción del problema (mínimo 15 caracteres)");
  if (!draft.area.trim() && !draft.processId) missing.push("Proceso o área");
  if (draft.origin === "system" && !draft.processId) missing.push("Proceso del SGC");
  if (draft.origin === "customer" && !draft.relatedPartyId) missing.push("Cliente externo del catálogo");
  if (!draft.ownerId || !responsibleIds.has(draft.ownerId) || !draft.owner.trim()) missing.push("Responsable del análisis");
  if (!draft.dueDate) missing.push("Fecha compromiso del análisis");
  if (!draft.severityJustification.trim()) missing.push("Justificación de severidad");
  if (Object.entries(draft.fiveW2H).some(([, value]) => !value.trim())) missing.push("Completar todos los campos 5W2H");
  if (draft.brainstorm.filter(item => item.trim()).length < 3) missing.push("Al menos tres ideas de lluvia de ideas");
  if (draft.causeItems.filter(item => item.category && item.text.trim()).length < 3) missing.push("Al menos tres causas clasificadas en Ishikawa 6M");
  if (!draft.nonDetectionCause.trim()) missing.push("Causa de no detección");
  if (!draft.rootCause.trim()) missing.push("Causa raíz de ocurrencia");
  if (draft.nonDetectionWhys.filter(item => item.trim()).length < 3) missing.push("Al menos tres respuestas en los Porqués de no detección");
  if (draft.rootCauseWhys.filter(item => item.trim()).length < 3) missing.push("Al menos tres respuestas en los Porqués de causa raíz");
  if (!draft.plans.length) missing.push("Al menos una acción correctiva");
  draft.plans.forEach((plan, index) => {
    const prefix = `Acción ${index + 1}`;
    if (!plan.description.trim()) missing.push(`${prefix}: descripción`);
    if (!plan.causeCategory) missing.push(`${prefix}: categoría M del Ishikawa`);
    if (!plan.ownerUserId || !responsibleIds.has(plan.ownerUserId)) missing.push(`${prefix}: responsable del catálogo interno`);
    if (!plan.causeId || !plan.cause?.trim() || !draft.causeItems.some(c=>c.id===plan.causeId && c.category===plan.causeCategory && c.text.trim()===plan.cause?.trim())) missing.push(prefix+" · causa relacionada");
    if (!plan.expectedResult?.trim()) missing.push(prefix+" · resultado esperado");
    if (!plan.completionEvidence?.trim()) missing.push(prefix+" · evidencia requerida");
    if (!plan.effectivenessMethod?.trim()) missing.push(prefix+" · método de efectividad");
    if (!plan.dueDate) missing.push(`${prefix}: fecha compromiso`);
  });
  return missing;
}
