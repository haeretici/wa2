// Browser viewer for the English en/v3 correction reference CSV.
// Loads translation-en-v3/corrections.csv and groups rows by category.

const CSV_URL = "translation-en-v3/corrections.csv";
const SECTIONS_ID = "notesSections";
const SEARCH_ID = "notesSearch";
const SECTION_ID = "notesSection";
const STATUS_ID = "notesStatus";
const ERROR_ID = "notesError";

export function parseCsv(text) {
  const source = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char === "\r") {
      if (source[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (inQuotes) throw new Error("CSV has an unterminated quoted field.");
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  if (!rows.length) return [];
  const header = rows.shift().map((name) => name.trim());
  return rows
    .filter((cells) => cells.some((cell) => cell.length > 0))
    .map((cells) => {
      const record = {};
      header.forEach((name, index) => {
        record[name] = cells[index] ?? "";
      });
      return record;
    });
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildTable(records) {
  const wrap = element("div", "notes-table-wrap");
  const table = element("table", "notes-table");
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const label of ["Entry / notes", "Japanese reference", "English initial (en/v1)", "English final (en/v3)"]) {
    headRow.appendChild(element("th", "", label));
  }
  head.appendChild(headRow);
  table.appendChild(head);

  const body = document.createElement("tbody");
  for (const record of records) {
    const row = document.createElement("tr");

    const entryCell = document.createElement("td");
    entryCell.appendChild(element("span", "notes-entry-id mono", record.id));
    const meta = element("div", "notes-entry-meta");
    const status = record.disposition || "changed";
    const badge = element(
      "span",
      `notes-badge is-${status}`,
      status
    );
    meta.appendChild(badge);
    if (record.document) meta.appendChild(element("span", "notes-badge", record.document));
    if (record.image) meta.appendChild(element("span", "notes-badge", `image ${record.image}`));
    entryCell.appendChild(meta);
    if (record.notes) entryCell.appendChild(element("p", "notes-entry-note", record.notes));
    row.appendChild(entryCell);

    const jpCell = document.createElement("td");
    jpCell.appendChild(
      element("pre", "notes-text is-jp", record.japanese || "— (no JP reference)")
    );
    row.appendChild(jpCell);

    const initialCell = document.createElement("td");
    initialCell.appendChild(element("pre", "notes-text", record.english_initial || "—"));
    row.appendChild(initialCell);

    const finalCell = document.createElement("td");
    finalCell.appendChild(element("pre", "notes-text", record.english_final || "—"));
    row.appendChild(finalCell);

    body.appendChild(row);
  }
  table.appendChild(body);
  wrap.appendChild(table);
  return wrap;
}

function renderNotes(records, sectionsRoot, statusNode, searchValue, sectionValue) {
  const query = searchValue.trim().toLowerCase();
  const filtered = records.filter((record) => {
    if (sectionValue && record.section !== sectionValue) return false;
    if (!query) return true;
    return [
      record.section,
      record.id,
      record.document,
      record.image,
      record.disposition,
      record.japanese,
      record.english_initial,
      record.english_final,
      record.notes,
    ].some((value) => String(value || "").toLowerCase().includes(query));
  });

  const grouped = new Map();
  for (const record of filtered) {
    const key = record.section || "Uncategorized";
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(record);
  }

  sectionsRoot.replaceChildren();
  for (const [section, rows] of grouped.entries()) {
    const panel = element("section", "panel notes-section");
    const heading = document.createElement("h2");
    heading.appendChild(element("span", "", section));
    heading.appendChild(
      element("span", "notes-section-count", `${rows.length} correction${rows.length === 1 ? "" : "s"}`)
    );
    panel.appendChild(heading);
    panel.appendChild(buildTable(rows));
    sectionsRoot.appendChild(panel);
  }
  if (!filtered.length) {
    sectionsRoot.appendChild(
      element("p", "notes-status", "No corrections match the current filters.")
    );
  }
  statusNode.textContent = `Showing ${filtered.length} of ${records.length} corrections`;
}

async function initNotes() {
  const sectionsRoot = document.getElementById(SECTIONS_ID);
  const statusNode = document.getElementById(STATUS_ID);
  const errorNode = document.getElementById(ERROR_ID);
  const searchInput = document.getElementById(SEARCH_ID);
  const sectionSelect = document.getElementById(SECTION_ID);
  if (!sectionsRoot || !statusNode) return;

  let records;
  try {
    const response = await fetch(CSV_URL);
    if (!response.ok) {
      throw new Error(`Could not load ${CSV_URL}: HTTP ${response.status}`);
    }
    records = parseCsv(await response.text());
  } catch (error) {
    statusNode.textContent = "Could not load corrections CSV.";
    if (errorNode) {
      errorNode.textContent =
        (error && error.message ? error.message : String(error)) +
        " — open translation-en-v3/corrections.csv directly instead.";
      errorNode.classList.remove("hidden");
    }
    return;
  }

  const counts = new Map();
  for (const record of records) {
    const section = record.section || "Uncategorized";
    counts.set(section, (counts.get(section) || 0) + 1);
  }
  for (const [section, count] of counts.entries()) {
    const option = document.createElement("option");
    option.value = section;
    option.textContent = `${section} (${count})`;
    sectionSelect.appendChild(option);
  }

  const rerender = () =>
    renderNotes(
      records,
      sectionsRoot,
      statusNode,
      searchInput ? searchInput.value : "",
      sectionSelect ? sectionSelect.value : ""
    );
  if (searchInput) searchInput.addEventListener("input", rerender);
  if (sectionSelect) sectionSelect.addEventListener("change", rerender);
  rerender();
}

if (typeof document !== "undefined") {
  initNotes();
}
