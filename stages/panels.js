// DOM panels of the Stages page: stage list (left) and stage/room info (right).
// Rendering is stateless apart from the active tab: the viewer passes a context
// object on every change.

import {
  ITEM_KIND_LABELS,
  formatChance,
  itemColorCss,
  itemDisplayName,
  roomMaxChance,
  roomShortName,
} from "./data.js";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "monsters", label: "Monsters" },
  { id: "encounters", label: "Encounters" },
  { id: "items", label: "Items" },
  { id: "rooms", label: "Rooms" },
];

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function sameHighlight(a, b) {
  return Boolean(a && b && a.kind === b.kind && a.key === b.key);
}

export function createPanels(els, handlers) {
  let tab = "overview";

  function roomChip(ctx, id) {
    const room = ctx.stage.byId.get(id);
    return h("button", {
      type: "button",
      class: "chip room-chip" + (ctx.selectedId === id ? " active" : ""),
      text: room ? roomShortName(room) : id,
      title: id,
      onclick: () => handlers.onRoom(id),
    });
  }

  function roomChips(ctx, ids) {
    return h("div", { class: "chip-row" }, ids.map((id) => roomChip(ctx, id)));
  }

  function albumLink(ctx, name) {
    const id = ctx.monsterIndex[name];
    if (id == null) return h("span", { class: "monster-name", text: name });
    return h("a", {
      class: "monster-name album-link",
      href: `../album/#monster=${id}`,
      target: "_blank",
      rel: "noopener",
      title: `Open ${name} in the Monster Album`,
      text: name,
    });
  }

  function formationNode(ctx, f) {
    if (!f.monsters.length) return h("span", { class: "dim-text", text: f.formation });
    const parts = [];
    f.monsters.forEach((m, i) => {
      if (i) parts.push(h("span", { class: "plus", text: " + " }));
      parts.push(albumLink(ctx, m.name), h("span", { class: "count", text: ` ×${m.count}` }));
    });
    return h("span", { class: "formation" }, parts);
  }

  function formationRows(ctx, formations) {
    return formations.map((f) =>
      h(
        "div",
        { class: "formation-row" + (f.group === 0 ? " none" : "") },
        formationNode(ctx, f),
        h("span", {
          class: "mono share",
          text: formatChance(f.share),
          title: `${f.share.toFixed(2)}% of encounter rolls · group ${f.group}${
            f.level ? ` · level ${Number(f.level.toFixed(1))}` : ""
          }`,
        })
      )
    );
  }

  // ----- left: stage list -----

  function renderStageList({ stages, query, filter, currentName, matcher }) {
    els.stageList.innerHTML = "";
    const frag = document.createDocumentFragment();
    let shown = 0;
    for (const entry of stages) {
      const hit = matcher(entry, query, filter);
      if (!hit) continue;
      shown++;
      const s = entry.stage;
      const meta = [`${s.rooms.length} rooms`];
      if (s.items.length) meta.push(`◆${s.items.length}`);
      if (s.monsters.length) meta.push(`${s.monsters.length} monsters`);
      frag.appendChild(
        h(
          "button",
          {
            type: "button",
            class: "stage-item" + (s.name === currentName ? " active" : ""),
            "data-stage": s.name,
            onclick: () => handlers.onStage(s.name),
          },
          h("span", { class: "stage-name", text: s.name }),
          h("span", { class: "stage-meta mono", text: meta.join(" · ") }),
          hit.hint ? h("span", { class: "stage-hint", text: hit.hint }) : null
        )
      );
    }
    if (!shown) {
      frag.appendChild(h("div", { class: "empty-state", text: "No stage matches." }));
    }
    els.stageList.appendChild(frag);
    els.stageCount.textContent = `${shown} of ${stages.length} stages`;
    const active = els.stageList.querySelector(".stage-item.active");
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  // ----- right: stage header, room card, tabs -----

  function statCell(label, value, title) {
    return h(
      "div",
      { class: "stat-cell", title },
      h("div", { class: "stat-value mono", text: value }),
      h("div", { class: "stat-label", text: label })
    );
  }

  function renderSummary(ctx) {
    const s = ctx.stage;
    els.stageSummary.innerHTML = "";
    els.stageSummary.append(
      h("h2", { class: "stage-title", text: s.name }),
      h(
        "div",
        { class: "stat-grid" },
        statCell("Rooms", s.rooms.length),
        statCell("Items", s.items.length, "Chests, crates, and ARM chests"),
        statCell(
          "Fight rooms",
          s.roomsWithEncounters,
          "Rooms with random encounters"
        ),
        statCell("Monsters", s.monsters.length, "Distinct random-encounter monsters")
      )
    );
  }

  function linkRow(ctx, room, other, link) {
    const arrow = link.dir === "both" ? "↔" : (link.dir === "ab") === (link.a === room.id) ? "→" : "←";
    return h(
      "div",
      { class: "link-row" },
      h("span", { class: "link-arrow mono", text: arrow }),
      roomChip(ctx, other),
      h("span", { class: "link-mode mono", text: link.modes.join(", ") }),
      link.aligned ? null : h("span", { class: "tag loose", text: "unaligned", title: "No reliable door coordinates; placed by the layout shelf rules" })
    );
  }

  function renderRoomCard(ctx) {
    els.roomCard.innerHTML = "";
    const room = ctx.selectedId ? ctx.stage.byId.get(ctx.selectedId) : null;
    els.roomCard.classList.toggle("hidden", !room);
    if (!room) return;

    const head = h(
      "div",
      { class: "room-card-head" },
      h(
        "div",
        {},
        h("div", { class: "room-card-title", text: `Room ${roomShortName(room)}` }),
        h("div", {
          class: "room-card-sub mono",
          text: `${room.id}${room.tocs.length > 1 ? ` · also #${room.tocs.slice(1).join(", #")}` : ""}`,
        })
      ),
      h("button", {
        type: "button",
        class: "icon-btn",
        title: "Deselect room (Esc)",
        text: "✕",
        onclick: () => handlers.onRoom(null),
      })
    );

    const links = ctx.layout.links.filter((l) => l.a === room.id || l.b === room.id);
    const connNodes = links.map((l) =>
      linkRow(ctx, room, l.a === room.id ? l.b : l.a, l)
    );
    if (ctx.layout.worldExits.has(room.id)) {
      connNodes.unshift(
        h("div", { class: "link-row" }, h("span", { class: "link-arrow mono", text: "→" }), h("span", { class: "tag wm", text: "World Map" }), h("span", { class: "link-mode mono", text: "exit" }))
      );
    }
    for (const ext of ctx.layout.external.filter((e) => e.room === room.id)) {
      const d = ctx.describeModel(ext.dest);
      connNodes.push(
        h(
          "div",
          { class: "link-row" },
          h("span", { class: "link-arrow mono", text: "→" }),
          h("button", {
            type: "button",
            class: "chip ext-chip",
            text: d.stageName ? `${d.stageName} ${d.shortName}` : d.shortName,
            title: ext.dest,
            onclick: () => d.stageName && handlers.onStage(d.stageName, ext.dest),
            disabled: !d.stageName,
          }),
          h("span", { class: "link-mode mono", text: ext.mode })
        )
      );
    }

    const sections = [];
    sections.push(
      h("div", { class: "card-section" }, h("h4", { text: "Connections" }),
        connNodes.length ? connNodes : h("div", { class: "dim-text", text: "No links to other rooms." }))
    );

    if (room.items.length) {
      sections.push(
        h("div", { class: "card-section" }, h("h4", { text: "Items" }),
          room.items.map((item, i) => itemRow(ctx, room.id, i, item, false)))
      );
    }

    const encNodes = [];
    if (room.randomTables.length) {
      for (const t of room.randomTables) {
        encNodes.push(
          h("div", { class: "enc-table" },
            h("div", { class: "enc-head" }, h("span", { text: "Random encounters" }),
              h("span", { class: "mono enc-base", text: `${formatChance(t.chance)} base` })),
            formationRows(ctx, t.formations))
        );
      }
    } else {
      encNodes.push(h("div", { class: "dim-text", text: "No random encounters." }));
    }
    sections.push(h("div", { class: "card-section" }, h("h4", { text: "Encounters" }), encNodes));

    els.roomCard.append(head, ...sections);
  }

  function itemRow(ctx, roomId, index, item, withRoom) {
    const kind = ITEM_KIND_LABELS[item.container_kind] || "Chest";
    const active = sameHighlight(ctx.highlight, { kind: "item", key: `${roomId}:${index}` });
    const room = ctx.stage.byId.get(roomId);
    return h(
      "button",
      {
        type: "button",
        class: "item-row" + (active ? " active" : ""),
        title: `${kind} · zone ${item.zone_index}${item.arm_owner ? ` · ${item.arm_owner}` : ""}`,
        onclick: () => handlers.onItem(roomId, index),
      },
      h("span", { class: "item-dot", style: `background:${itemColorCss(item)}` }),
      h("span", { class: "item-name", text: itemDisplayName(item) }),
      h("span", { class: "item-kind mono", text: withRoom ? `${roomShortName(room)} · ${kind}` : kind })
    );
  }

  function tabOverview(ctx) {
    const s = ctx.stage;
    const lay = ctx.layout;
    const nodes = [];

    const wm = [...lay.worldExits].sort();
    nodes.push(
      h("div", { class: "card-section" }, h("h4", { text: "World map access" }),
        wm.length ? roomChips(ctx, wm) : h("div", { class: "dim-text", text: "No door leads back to the world map." }),
        h("div", { class: "hint-text", text: "Rooms whose exit warps to Filgaia." }))
    );

    const extByStage = new Map();
    for (const e of lay.external) {
      const d = ctx.describeModel(e.dest);
      const key = d.stageName || d.shortName;
      if (!extByStage.has(key)) extByStage.set(key, { d, rooms: new Set(), dests: new Set() });
      extByStage.get(key).rooms.add(e.room);
      extByStage.get(key).dests.add(e.dest);
    }
    if (extByStage.size) {
      nodes.push(
        h("div", { class: "card-section" }, h("h4", { text: "Connected areas" }),
          [...extByStage.entries()].map(([key, v]) =>
            h("div", { class: "link-row" },
              h("button", {
                type: "button",
                class: "chip ext-chip",
                text: key,
                disabled: !v.d.stageName,
                onclick: () => handlers.onStage(v.d.stageName, [...v.dests][0]),
              }),
              h("span", { class: "link-mode mono", text: `from ${[...v.rooms].map((id) => roomShortName(s.byId.get(id))).join(", ")}` })
            )))
      );
    }

    const shelf = lay.clusters.slice(1).reduce((n, c) => n + c.ids.length, 0);
    nodes.push(
      h("div", { class: "card-section" }, h("h4", { text: "3D layout" }),
        h("p", { class: "hint-text", text:
          `${lay.clusters[0].ids.length} of ${s.rooms.length} rooms are snapped together by matching door coordinates.` +
          (shelf ? ` ${shelf} room${shelf === 1 ? " has" : "s have"} no reliable doorway and ${shelf === 1 ? "sits" : "sit"} on the side shelf.` : "") +
          " Use Spread if rooms overlap where the floors stack." }))
    );
    return nodes;
  }

  function tabMonsters(ctx) {
    const s = ctx.stage;
    if (!s.monsters.length) {
      return h("div", { class: "empty-state", text: "No random encounters in this stage." });
    }
    return [
      h("div", { class: "hint-text", text: "Click a monster to light up the rooms where it appears." }),
      s.monsters.map((m) => {
        const active = sameHighlight(ctx.highlight, { kind: "monster", key: m.name });
        const level = m.minLevel
          ? m.minLevel === m.maxLevel
            ? `Lv ${Number(m.maxLevel.toFixed(0))}`
            : `Lv ${Math.round(m.minLevel)}–${Math.round(m.maxLevel)}`
          : "";
        return h(
          "div",
          { class: "monster-row" + (active ? " active" : "") },
          h("button", {
            type: "button",
            class: "monster-main",
            onclick: () => handlers.onHighlight(active ? null : { kind: "monster", key: m.name }),
          },
            h("span", { class: "monster-title", text: m.name }),
            h("span", { class: "monster-meta mono", text: [level, `${m.rooms.length} room${m.rooms.length === 1 ? "" : "s"}`, `up to ${formatChance(m.bestShare)}`].filter(Boolean).join(" · ") })
          ),
          m.albumId != null
            ? h("a", { class: "icon-btn", href: `../album/#monster=${m.albumId}`, target: "_blank", rel: "noopener", title: "Open in Monster Album", text: "↗" })
            : null
        );
      }),
    ];
  }

  function tabEncounters(ctx) {
    const s = ctx.stage;
    if (!s.pools.length) {
      return h("div", { class: "empty-state", text: "No random-encounter tables in this stage." });
    }
    return [
      h("div", { class: "hint-text", text: "Rooms with the same table share a pool. Click a header to light up its rooms." }),
      s.pools.map((p) => {
        const active = sameHighlight(ctx.highlight, { kind: "pool", key: String(p.index) });
        const chance = p.chances.length === 1 ? formatChance(p.chances[0]) : `${formatChance(p.chances[0])}–${formatChance(p.chances[p.chances.length - 1])}`;
        return h(
          "div",
          { class: "enc-table pool" + (active ? " active" : "") },
          h("button", {
            type: "button",
            class: "enc-head pool-head",
            onclick: () => handlers.onHighlight(active ? null : { kind: "pool", key: String(p.index) }),
          },
            h("span", { text: `Pool ${p.index + 1} · ${p.rooms.length} room${p.rooms.length === 1 ? "" : "s"}` }),
            h("span", { class: "mono enc-base", text: `${chance} base` })),
          formationRows(ctx, p.formations),
          roomChips(ctx, p.rooms)
        );
      }),
    ];
  }

  function tabItems(ctx) {
    const s = ctx.stage;
    if (!s.items.length) {
      return h("div", { class: "empty-state", text: "No chests or event items found." });
    }
    return [
      h("div", { class: "hint-text", text: "Click an item to fly to it in 3D." }),
      s.items.map((e) => itemRow(ctx, e.room, e.index, e.item, true)),
    ];
  }

  function tabRooms(ctx) {
    return ctx.stage.rooms.map((room) => {
      const badges = [];
      if (room.items.length) badges.push(h("span", { class: "tag item", text: `◆${room.items.length}` }));
      if (room.hasRandomEncounters) badges.push(h("span", { class: "tag enc", text: `⚔${formatChance(roomMaxChance(room))}` }));
      if (ctx.layout.worldExits.has(room.id)) badges.push(h("span", { class: "tag wm", text: "WM" }));
      const dim = ctx.highlightRooms && !ctx.highlightRooms.has(room.id);
      return h(
        "button",
        {
          type: "button",
          class: "room-row" + (ctx.selectedId === room.id ? " active" : "") + (dim ? " dim" : ""),
          onclick: () => handlers.onRoom(room.id),
        },
        h("span", { class: "room-row-id mono", text: roomShortName(room) }),
        h("span", { class: "room-row-badges" }, badges)
      );
    });
  }

  const TAB_RENDERERS = {
    overview: tabOverview,
    monsters: tabMonsters,
    encounters: tabEncounters,
    items: tabItems,
    rooms: tabRooms,
  };

  function renderTabs(ctx) {
    els.tabBar.innerHTML = "";
    for (const t of TABS) {
      const count =
        t.id === "monsters" ? ctx.stage.monsters.length :
        t.id === "encounters" ? ctx.stage.pools.length :
        t.id === "items" ? ctx.stage.items.length :
        t.id === "rooms" ? ctx.stage.rooms.length : null;
      els.tabBar.appendChild(
        h("button", {
          type: "button",
          class: "tab-btn" + (tab === t.id ? " active" : ""),
          onclick: () => {
            tab = t.id;
            renderInfo(ctx);
          },
        }, t.label, count != null ? h("span", { class: "count", text: count }) : null)
      );
    }
    const scroll = els.tabBody.scrollTop;
    els.tabBody.innerHTML = "";
    els.tabBody.append(...[TAB_RENDERERS[tab](ctx)].flat(Infinity));
    els.tabBody.scrollTop = scroll;
  }

  function renderInfo(ctx) {
    if (!ctx) {
      els.stageInfo.classList.add("hidden");
      els.stageEmpty.classList.remove("hidden");
      return;
    }
    els.stageInfo.classList.remove("hidden");
    els.stageEmpty.classList.add("hidden");
    renderSummary(ctx);
    renderRoomCard(ctx);
    renderTabs(ctx);
  }

  return {
    renderStageList,
    renderInfo,
    setTab(id) {
      tab = id;
    },
  };
}
