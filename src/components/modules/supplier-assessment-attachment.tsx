"use client";

import { useCallback, useMemo, useState } from "react";
import { getSupplierAssessmentFileUrl, getSupplierAssessmentOriginal, type SupplierAssessment } from "@/lib/supplier-assessment-data";
import { Modal } from "./rncp-matrix-dashboard";
import { DocumentPreviewViewer, triggerDownload } from "./document-preview-viewer";

type Attachment = Pick<SupplierAssessment, "id" | "sourceFile">;

export function useAssessmentAttachment(setError: (error: string) => void) {
  const [viewing, setViewing] = useState<Attachment | null>(null);

  function openFile(assessment: Attachment) {
    setError("");
    setViewing(assessment);
  }

  async function downloadFile(assessment: Attachment) {
    const file = assessment.sourceFile;
    if (!file) return;
    setError("");
    try {
      const original = await getSupplierAssessmentOriginal(assessment.id, file.sizeBytes);
      triggerDownload(original, file.name);
    } catch {
      setError("No fue posible descargar el informe. Comprueba tu acceso y la disponibilidad del archivo.");
    }
  }

  const viewer = viewing?.sourceFile
    ? <AssessmentAttachment key={viewing.id} assessmentId={viewing.id} file={viewing.sourceFile} onClose={() => setViewing(null)} />
    : null;
  return { openFile, downloadFile, viewer };
}

function AssessmentAttachment({ assessmentId, file, onClose }: {
  assessmentId: string;
  file: NonNullable<SupplierAssessment["sourceFile"]>;
  onClose: () => void;
}) {
  const sourceUrl = useCallback(async () => {
    const { signedUrl } = await getSupplierAssessmentFileUrl(assessmentId);
    return signedUrl;
  }, [assessmentId]);
  const version = useMemo(() => ({
    id: file.id, fileName: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes,
    revision: 0, status: "current" as const, validator: "", uploadedBy: "", modifiedAt: "", changeReason: "",
  }), [file]);
  const ready = useCallback(() => undefined, []);
  return <Modal title={file.name} onClose={onClose} wide>
    <DocumentPreviewViewer code={file.name} version={version} sourceUrl={sourceUrl} onReadyChange={ready} allowCsv />
  </Modal>;
}
