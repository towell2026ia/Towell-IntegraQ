"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { DocumentPreviewViewer } from "./document-preview-viewer";

type PreviewFile = { name: string; url: string };
const ready = () => {};

export function useFilePreview() {
  const [file, show] = useState<PreviewFile | null>(null);
  return { show, dialog: file && <FileDialog key={file.url} file={file} close={() => show(null)} /> };
}

function FileDialog({ file, close }: { file: PreviewFile; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const source = useCallback(async () => file.url, [file.url]);
  const version = useMemo(
    () => ({
      id: file.name,
      fileName: file.name,
      revision: 1,
      status: "current" as const,
      uploadedBy: "",
      validator: "",
      modifiedAt: "",
      changeReason: "",
    }),
    [file.name],
  );
  return (
    <dialog ref={ref} className="modal document-preview-modal" aria-label={file.name} onClose={close}>
      <header className="modal-header">
        <h3>{file.name}</h3>
        <button
          type="button"
          data-window-dismiss="icon"
          aria-label="Cerrar"
          className="icon-button"
          onClick={() => ref.current?.close()}
        >
          <X size={18} />
        </button>
      </header>
      <DocumentPreviewViewer code={file.name} version={version} sourceUrl={source} onReadyChange={ready} />
      <footer className="modal-footer">
        <a className="button button-secondary" href={file.url} target="_blank" rel="noopener noreferrer">
          Abrir original
        </a>
      </footer>
    </dialog>
  );
}
