// Patches page UI: language radio + optional patch checkboxes, drag/drop or
// file picker input, combined manifest patching, and automatic downloads.

import {
  parsePatchManifest,
  combinePatchManifests,
  patchDiscImage,
  makeCueText,
} from "./patch-core.js";

const PATCHES = {
  "translation-pt-v1": {
    id: "translation-pt-v1",
    label: "Portuguese translation pt/1.8",
    tag: "pt-1.8",
    volume: "WILDARMS2",
    file: "translation-pt-v1/patches.txt",
  },
  "translation-en-v2.1": {
    id: "translation-en-v2.1",
    label: "English text corrections en/2.1.1",
    tag: "en-2.1.1",
    volume: "WILDARMS2",
    file: "translation-en-v2.1/patches.txt",
  },
  "up-hp-retro": {
    id: "up-hp-retro",
    label: "Up HP retrospective",
    tag: "up-hp/2.0",
    volume: "WILDARMS2",
    file: "up-hp-retro/patches.txt",
  },
  // PS Skill Reset is disabled while under review. Uncomment these entries and
  // the matching label in index.html to re-enable it.
  /*
  "ps-skill-reset": {
    id: "ps-skill-reset",
    label: "PS Skill Reset",
    tag: "ps-skill-reset/1.2",
    volume: "WILDARMS2",
    file: "ps-skill-reset/patches.txt",
  },
  "ps-skill-reset-pt": {
    id: "ps-skill-reset-pt",
    label: "PS Skill Reset (PT-BR)",
    tag: "ps-skill-reset-pt/1.2",
    volume: "WILDARMS2",
    file: "ps-skill-reset-pt/patches.txt",
  },
  */
};

const els = {
  dropZone: document.getElementById("patchDropZone"),
  fileInput: document.getElementById("patchFileInput"),
  status: document.getElementById("patchStatus"),
  statusText: document.getElementById("patchStatusText"),
  progressText: document.getElementById("patchProgressText"),
  progressBar: document.getElementById("patchProgressBar"),
  error: document.getElementById("patchError"),
  results: document.getElementById("patchResults"),
  resultsEmpty: document.getElementById("patchResultsEmpty"),
};

const manifestCache = new Map();
const activeUrls = new Set();
let busy = false;

function isPortugueseSelected() {
  const language = document.querySelector('input[name="patch"]:checked');
  return Boolean(language && language.value === "translation-pt-v1");
}

function selectedPatches() {
  const patches = [];
  const language = document.querySelector('input[name="patch"]:checked');
  if (language && language.value !== "none") {
    const patch = PATCHES[language.value];
    if (patch) patches.push(patch);
  }
  const addons = new Set();
  document.querySelectorAll('input[name="addon"]:checked').forEach((input) => {
    addons.add(input.value);
  });
  // PS Skill Reset is always paired with Up HP retrospective so ranks bought
  // after a reset immediately recalculate max HP, even at level 99.
  if (addons.has("up-hp-retro") || addons.has("ps-skill-reset")) {
    patches.push(PATCHES["up-hp-retro"]);
  }
  if (addons.has("ps-skill-reset")) {
    patches.push(
      isPortugueseSelected()
        ? PATCHES["ps-skill-reset-pt"]
        : PATCHES["ps-skill-reset"]
    );
  }
  return patches;
}

function syncPsSkillResetLabel() {
  const tag = document.getElementById("psSkillResetTag");
  if (!tag) return;
  const patch = isPortugueseSelected()
    ? PATCHES["ps-skill-reset-pt"]
    : PATCHES["ps-skill-reset"];
  tag.textContent = patch.tag;
}

function syncPsSkillResetAvailability() {
  const upHp = document.querySelector(
    'input[name="addon"][value="up-hp-retro"]'
  );
  const psReset = document.querySelector(
    'input[name="addon"][value="ps-skill-reset"]'
  );
  if (!upHp || !psReset) return;
  if (!upHp.checked) psReset.checked = false;
  psReset.disabled = busy || !upHp.checked;
  const option = psReset.closest(".patch-option");
  if (option) option.classList.toggle("is-disabled", !upHp.checked);
}

function patchSummary(patches) {
  return patches.map((patch) => patch.label).join(" + ");
}

function setProgress(message, ratio = 0) {
  els.status.classList.remove("hidden");
  els.statusText.textContent = message;
  const pct = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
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

function setBusy(on) {
  busy = on;
  els.dropZone.classList.toggle("busy", on);
  els.fileInput.disabled = on;
  document
    .querySelectorAll('input[name="patch"], input[name="addon"]')
    .forEach((input) => {
      input.disabled = on;
    });
  syncPsSkillResetAvailability();
}

function loadManifest(patch) {
  if (manifestCache.has(patch.id)) return manifestCache.get(patch.id);
  const promise = (async () => {
    const url = new URL(patch.file, import.meta.url).href;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Could not load ${patch.file}: HTTP ${response.status}`);
    }
    return parsePatchManifest(await response.text());
  })();
  manifestCache.set(patch.id, promise);
  promise.catch(() => manifestCache.delete(patch.id));
  return promise;
}

function outputName(originalName, patches) {
  const dot = originalName.lastIndexOf(".");
  const base = dot > 0 ? originalName.slice(0, dot) : originalName;
  const ext = dot > 0 ? originalName.slice(dot).toLowerCase() : ".bin";
  const tag = patches.map((patch) => patch.tag).join("+");
  return `${base} [${tag}]${ext}`;
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function triggerDownload(url, name) {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function makeBlobUrl(blob) {
  const url = URL.createObjectURL(blob);
  activeUrls.add(url);
  return url;
}

function addResult({ file, patches, output, result }) {
  els.resultsEmpty.classList.add("hidden");
  const blobUrl = makeBlobUrl(result.blob);

  const row = document.createElement("div");
  row.className = "patch-result";

  const info = document.createElement("div");
  info.className = "result-info";
  const name = document.createElement("div");
  name.className = "result-name";
  name.textContent = output;
  const meta = document.createElement("div");
  meta.className = "result-meta";
  const ecc = result.raw
    ? `EDC/ECC rebuilt for ${result.touched} sectors`
    : "no sector EDC/ECC needed";
  meta.textContent =
    `${file.name} → ${output} · ${patchSummary(patches)} · ` +
    `${result.edits.toLocaleString("en-US")} edits verified · ` +
    `${result.layout} · ${ecc} · ${formatBytes(result.blob.size)}`;
  const status = document.createElement("div");
  status.className = "result-meta result-ok";
  status.textContent = "Patch applied successfully. Download started.";
  info.append(name, meta, status);

  const actions = document.createElement("div");
  actions.className = "result-actions";

  const mainLink = document.createElement("a");
  mainLink.className = "action-btn";
  mainLink.href = blobUrl;
  mainLink.download = output;
  mainLink.textContent = `Download ${output.slice(output.lastIndexOf("."))}`;
  actions.appendChild(mainLink);

  if (result.raw) {
    const cueName = output.replace(/\.[^.]+$/, ".cue");
    const cueUrl = makeBlobUrl(
      new Blob([makeCueText(output)], { type: "application/x-cue" })
    );
    const cueLink = document.createElement("a");
    cueLink.className = "action-btn";
    cueLink.href = cueUrl;
    cueLink.download = cueName;
    cueLink.textContent = "Download .cue";
    actions.appendChild(cueLink);
  }

  row.append(info, actions);
  els.results.appendChild(row);
  triggerDownload(blobUrl, output);
}

async function patchOneFile(file, patches, manifest) {
  setProgress(`Patching ${file.name}…`, 0.01);
  const result = await patchDiscImage({
    file,
    manifest,
    expectedVolume: patches[0].volume,
    onProgress: (message, ratio) => {
      setProgress(`${file.name}: ${message}`, ratio);
    },
  });
  addResult({
    file,
    patches,
    output: outputName(file.name, patches),
    result,
  });
}

async function processFiles(fileList) {
  if (busy) return;
  const files = Array.from(fileList || []).filter((file) => file && file.size > 0);
  const images = files.filter((file) => !/\.cue$/i.test(file.name));
  if (!images.length) {
    clearError();
    setError(
      files.some((file) => /\.cue$/i.test(file.name))
        ? "Drop the .bin or .iso disc image, not just the .cue sheet. The image is patched; the .cue is not changed."
        : "No disc image selected."
    );
    return;
  }

  const patches = selectedPatches();
  if (!patches.length) {
    clearError();
    setError("Select at least one patch: a language patch or an optional patch.");
    return;
  }

  setBusy(true);
  clearError();
  let successes = 0;
  let lastError = "";

  try {
    setProgress(`Loading ${patchSummary(patches)}…`, 0.01);
    const manifests = await Promise.all(patches.map(loadManifest));
    const manifest =
      manifests.length === 1
        ? manifests[0]
        : combinePatchManifests(manifests);
    for (let i = 0; i < images.length; i++) {
      const file = images[i];
      try {
        await patchOneFile(file, patches, manifest);
        successes++;
      } catch (err) {
        console.error(err);
        lastError = `${file.name}: ${err && err.message ? err.message : String(err)}`;
        setError(lastError);
      }
      if (i < images.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }
    if (successes > 0 || !lastError) {
      setProgress(
        successes === 1
          ? "Patched image ready. Download started."
          : `${successes} patched images ready. Downloads started.`,
        1
      );
    }
  } catch (err) {
    console.error(err);
    lastError = err && err.message ? err.message : String(err);
    setError(lastError);
  } finally {
    setBusy(false);
    els.fileInput.value = "";
  }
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
  if (files.length) void processFiles(files);
});
els.fileInput.addEventListener("change", () => {
  const files = Array.from(els.fileInput.files || []).filter(
    (file) => file.size > 0
  );
  if (files.length) void processFiles(files);
});
document.querySelectorAll('input[name="patch"]').forEach((input) => {
  input.addEventListener("change", syncPsSkillResetLabel);
});
document
  .querySelector('input[name="addon"][value="up-hp-retro"]')
  ?.addEventListener("change", syncPsSkillResetAvailability);
syncPsSkillResetLabel();
syncPsSkillResetAvailability();
document.addEventListener("dragover", (event) => {
  if (isFileDrag(event)) event.preventDefault();
});
document.addEventListener("drop", (event) => {
  if (event.target === zone || zone.contains(event.target)) return;
  event.preventDefault();
});
document.addEventListener("dragend", clearDrag);
window.addEventListener("blur", clearDrag);
window.addEventListener("beforeunload", () => {
  for (const url of activeUrls) URL.revokeObjectURL(url);
  activeUrls.clear();
});
