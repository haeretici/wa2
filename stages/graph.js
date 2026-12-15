// SVG schematic of the connected rooms of one stage. Nodes are rooms laid out
// by BFS depth (stages/layout.js layoutGraph); edges are doorways. Solid edges
// are spatially aligned doorways (the rooms snap together in the 3D view);
// dashed edges are logical links only.

import { roomShortName, roomMaxChance, formatChance } from "./data.js";

const NS = "http://www.w3.org/2000/svg";
const NODE_W = 104;
const NODE_H = 40;
const PAD = 18;

function svgEl(tag, attrs = {}, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

function edgePath(from, to) {
  const ax = from.x + PAD;
  const ay = from.y + PAD;
  const bx = to.x + PAD;
  const by = to.y + PAD;
  if (from.layer === to.layer) {
    const x = ax + NODE_W / 2;
    const down = by > ay;
    const y1 = ay + (down ? NODE_H : 0);
    const y2 = by + (down ? 0 : NODE_H);
    const bend = 26;
    return `M${x} ${y1} C${x + bend} ${y1} ${x + bend} ${y2} ${x} ${y2}`;
  }
  const forward = to.layer > from.layer;
  const x1 = ax + (forward ? NODE_W : 0);
  const x2 = bx + (forward ? 0 : NODE_W);
  const y1 = ay + NODE_H / 2;
  const y2 = by + NODE_H / 2;
  const mid = (x1 + x2) / 2;
  return `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`;
}

export function createGraph(container, { onSelect }) {
  let svg = null;
  let dims = { w: 0, h: 0 };
  let zoom = 1;
  const nodeEls = new Map();
  const edgeEls = [];

  function applyZoom() {
    if (!svg) return;
    svg.setAttribute("width", Math.round(dims.w * zoom));
    svg.setAttribute("height", Math.round(dims.h * zoom));
  }

  function render(stage, layout, graph) {
    container.innerHTML = "";
    nodeEls.clear();
    edgeEls.length = 0;
    dims = {
      w: graph.width + NODE_W + PAD * 2 - 24,
      h: graph.height + NODE_H + PAD * 2,
    };
    svg = svgEl("svg", {
      class: "graph-svg",
      viewBox: `0 0 ${dims.w} ${dims.h}`,
      role: "img",
      "aria-label": `Connected rooms of ${stage.name}`,
    });
    const defs = svgEl("defs");
    for (const [id, cls] of [
      ["arrow", "arrow-head"],
      ["arrowPit", "arrow-head pit"],
    ]) {
      const marker = svgEl("marker", {
        id,
        viewBox: "0 0 8 8",
        refX: 7,
        refY: 4,
        markerWidth: 7,
        markerHeight: 7,
        orient: "auto-start-reverse",
      });
      marker.appendChild(svgEl("path", { d: "M0 0 L8 4 L0 8 z", class: cls }));
      defs.appendChild(marker);
    }
    svg.appendChild(defs);

    const edgeLayer = svgEl("g", { class: "edges" });
    const nodeLayer = svgEl("g", { class: "nodes" });
    svg.append(edgeLayer, nodeLayer);

    for (const link of layout.links) {
      const a = graph.nodes.get(link.a);
      const b = graph.nodes.get(link.b);
      if (!a || !b) continue;
      const pit = link.modes.includes("pitfall");
      // Arrow points at the destination; two-way doorways carry no arrow.
      const reversed = link.dir === "ba";
      const from = reversed ? b : a;
      const to = reversed ? a : b;
      const path = svgEl("path", {
        d: edgePath(from, to),
        class:
          "edge" +
          (link.aligned ? " aligned" : " loose") +
          (pit ? " pit" : ""),
      });
      if (link.dir !== "both") {
        path.setAttribute("marker-end", pit ? "url(#arrowPit)" : "url(#arrow)");
      }
      const title = svgEl(
        "title",
        {},
        `${link.a.replace("stage_", "#")} ${
          link.dir === "both" ? "↔" : link.dir === "ab" ? "→" : "←"
        } ${link.b.replace("stage_", "#")} · ${link.modes.join(", ")}${
          link.aligned ? "" : " · not spatially aligned"
        }`
      );
      path.appendChild(title);
      edgeLayer.appendChild(path);
      edgeEls.push({ el: path, a: link.a, b: link.b });
    }

    for (const room of stage.rooms) {
      const n = graph.nodes.get(room.id);
      if (!n) continue;
      const g = svgEl("g", {
        class: "node" + (room.hasRandomEncounters ? " enc" : ""),
        transform: `translate(${n.x + PAD} ${n.y + PAD})`,
        tabindex: 0,
        role: "button",
        "data-room": room.id,
      });
      g.appendChild(svgEl("rect", { width: NODE_W, height: NODE_H, rx: 6 }));
      g.appendChild(svgEl("text", { x: 8, y: 16, class: "node-id" }, roomShortName(room)));
      const badges = [];
      if (room.items.length) badges.push({ cls: "b-item", text: `◆${room.items.length}` });
      if (room.hasRandomEncounters) {
        badges.push({ cls: "b-enc", text: `⚔${formatChance(roomMaxChance(room))}` });
      }
      if (layout.worldExits.has(room.id)) badges.push({ cls: "b-wm", text: "WM" });
      let bx = 8;
      for (const b of badges) {
        g.appendChild(svgEl("text", { x: bx, y: 32, class: `node-badge ${b.cls}` }, b.text));
        bx += b.text.length * 6.4 + 8;
      }
      g.appendChild(
        svgEl(
          "title",
          {},
          `Room ${roomShortName(room)} (${room.id})\n` +
            `${room.items.length} item(s) · ` +
            (room.hasRandomEncounters
              ? `random encounters ${formatChance(roomMaxChance(room))}`
              : "no random encounters")
        )
      );
      g.addEventListener("click", () => onSelect(room.id));
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(room.id);
        }
      });
      nodeLayer.appendChild(g);
      nodeEls.set(room.id, g);
    }

    container.appendChild(svg);
    fit();
  }

  // highlight: Set of room ids or null. Everything outside it is dimmed.
  function update({ selectedId, highlight }) {
    for (const [id, el] of nodeEls) {
      el.classList.toggle("selected", id === selectedId);
      el.classList.toggle("hl", Boolean(highlight && highlight.has(id)));
      el.classList.toggle("dim", Boolean(highlight && !highlight.has(id)));
    }
    for (const e of edgeEls) {
      e.el.classList.toggle(
        "touch-selected",
        Boolean(selectedId && (e.a === selectedId || e.b === selectedId))
      );
      e.el.classList.toggle(
        "dim",
        Boolean(highlight && !(highlight.has(e.a) && highlight.has(e.b)))
      );
    }
  }

  function scrollToRoom(id) {
    const el = nodeEls.get(id);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const box = container.getBoundingClientRect();
    container.scrollLeft += rect.left - box.left - box.width / 2 + rect.width / 2;
    container.scrollTop += rect.top - box.top - box.height / 2 + rect.height / 2;
  }

  function setZoom(next) {
    zoom = Math.min(2.5, Math.max(0.3, next));
    applyZoom();
  }

  function fit() {
    if (!svg) return;
    const w = container.clientWidth || dims.w;
    const h = container.clientHeight || dims.h;
    setZoom(Math.min(1.25, Math.max(0.55, Math.min(w / dims.w, h / dims.h))));
    container.scrollLeft = 0;
    container.scrollTop = 0;
  }

  return {
    render,
    update,
    scrollToRoom,
    fit,
    zoomBy: (factor) => setZoom(zoom * factor),
  };
}
