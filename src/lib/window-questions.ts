// Application questions use a real top-layer dialog, including over another open dialog.
type Question = "confirm" | "prompt" | "alert";
function ask(kind: Question, message: string, initial = ""): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "modal modal-compact iq-question";
    dialog.setAttribute("aria-label", message);
    const form = document.createElement("form");
    const label = document.createElement("label");
    label.className = "field";
    label.textContent = message;
    const input = document.createElement("input");
    if (kind === "prompt") {
      input.value = initial;
      label.append(input);
    }
    const footer = document.createElement("footer");
    footer.className = "modal-footer";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "button button-secondary";
    cancel.textContent = "Cancelar";
    cancel.addEventListener("click", () => dialog.close());
    const accept = document.createElement("button");
    accept.type = "submit";
    accept.className = "button button-primary";
    accept.textContent = "Aceptar";
    const dismiss = kind === "alert" ? accept : cancel;
    dismiss.dataset.windowDismiss = "action";
    if (kind !== "alert") footer.append(cancel);
    footer.append(accept);
    form.append(label, footer);
    dialog.append(form);
    let answer: string | null = null;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      answer = kind === "prompt" ? input.value : "ok";
      dialog.close();
    });
    dialog.addEventListener(
      "close",
      () => {
        dialog.remove();
        resolve(answer);
      },
      { once: true },
    );
    document.body.append(dialog);
    dialog.showModal();
    (kind === "prompt" ? input : dismiss).focus();
    if (kind === "prompt") input.select();
  });
}
export async function confirmAction(message: string) {
  return (await ask("confirm", message)) !== null;
}
export function promptForValue(message: string, initial?: string) {
  return ask("prompt", message, initial);
}
export async function showNotice(message: string) {
  await ask("alert", message);
}
