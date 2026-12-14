// Shared Wild Arms 2 disc-upload modal: drop/click selection, progress bar,
// busy state, and error box. The app supplies the parser/storage task; this
// module only owns the dialog interactions.

export function createImportModal(els, { onFile }) {
  let busy = false;

  function setProgress(message, ratio = 0) {
    els.status.classList.remove("hidden");
    els.statusText.textContent = message;
    const pct = Math.round(Math.min(1, Math.max(0, ratio || 0)) * 100);
    els.progressText.textContent = `${pct}%`;
    els.progressBar.style.width = `${pct}%`;
  }

  function clearError() {
    els.error.textContent = "";
    els.error.classList.add("hidden");
  }

  function setError(message) {
    els.error.textContent = message;
    els.error.classList.remove("hidden");
  }

  function show() {
    clearError();
    els.status.classList.add("hidden");
    els.progressBar.style.width = "0";
    els.modal.classList.remove("hidden");
    setTimeout(() => els.dropZone.focus(), 0);
  }

  function hide() {
    els.modal.classList.add("hidden");
  }

  function setBusy(on) {
    busy = on;
    els.dropZone.classList.toggle("busy", on);
    els.fileInput.disabled = on;
  }

  async function run(task) {
    if (busy) return false;
    setBusy(true);
    clearError();
    try {
      await task();
      return true;
    } catch (err) {
      console.error(err);
      setError(err && err.message ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
      els.fileInput.value = "";
    }
  }

  async function submit(file) {
    if (!file) return false;
    return run(() => onFile(file));
  }

  const zone = els.dropZone;
  const isFileDrag = (event) =>
    Array.from(event.dataTransfer?.types || []).includes("Files");
  const clearDrag = () => zone.classList.remove("dragover");

  zone.addEventListener("click", () => {
    if (!busy) els.fileInput.click();
  });
  zone.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (busy) return;
    event.preventDefault();
    els.fileInput.click();
  });
  zone.addEventListener("dragenter", (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    zone.classList.add("dragover");
  });
  zone.addEventListener("dragover", (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    zone.classList.add("dragover");
    event.dataTransfer.dropEffect = "copy";
  });
  zone.addEventListener("dragleave", (event) => {
    const related = event.relatedTarget;
    if (related && zone.contains(related)) return;
    clearDrag();
  });
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    clearDrag();
    const files = Array.from(event.dataTransfer?.files || []).filter(
      (file) => file.size > 0
    );
    if (files.length) submit(files[0]);
  });
  els.fileInput.addEventListener("change", () => {
    const file = els.fileInput.files?.[0];
    if (file) submit(file);
  });
  els.modal.addEventListener("dragover", (event) => {
    if (isFileDrag(event)) event.preventDefault();
  });
  els.modal.addEventListener("drop", (event) => {
    if (event.target === zone || zone.contains(event.target)) return;
    event.preventDefault();
  });
  document.addEventListener("dragend", clearDrag);
  window.addEventListener("blur", clearDrag);

  return {
    show,
    hide,
    setProgress,
    setError,
    clearError,
    setBusy,
    run,
    isBusy: () => busy,
  };
}
