// Spatial and topological layout for one stage (a group of rooms sharing a
// retail area name). Pure functions: no DOM, no three.js.
//
// Rooms are separate meshes in their own local frame, but every room uses the
// same compass (+X east, +Z north, +Y down). A door trigger in room A and the
// arrival point in room B describe the same physical spot, so
//   pos[B] = pos[A] + triggerA - triggerB
// snaps the two meshes together. Only links whose trigger zone leads to one
// destination are trusted for placement (tiers 1 and 2). Zones that fan out to
// many rooms (elevators, warp pads) and scripted warps without coordinates
// say nothing about geometry, so they are links in the graph but never move a
// room.

const MAX_DOOR_MISMATCH = 512;

// Tiers: 1 = both directions are single-destination zones whose trigger and
// arrival points agree; 2 = one direction only; 3 = zone fans out to several
// rooms; 4 = no trigger coordinates (pitfalls, scripted warps).
export const RELIABLE_TIER = 2;

function usableXyz(v) {
  if (!v) return false;
  return Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])) > 2;
}

function l1(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function collectConnections(stage) {
  const ids = new Set(stage.rooms.map((r) => r.id));
  const raw = new Map();
  const zoneDests = new Map();
  const worldExits = new Set();
  const external = [];
  for (const room of stage.rooms) {
    if (room.returnsToWorldMap) worldExits.add(room.id);
    for (const c of room.conns) {
      if (c.dest_kind === "world_map") {
        worldExits.add(room.id);
        continue;
      }
      const dest = c.dest_model_id;
      if (!dest || dest === room.id) continue;
      if (!ids.has(dest)) {
        external.push({ room: room.id, dest, mode: c.trigger_mode || "warp" });
        continue;
      }
      const key = `${room.id}>${dest}`;
      if (!raw.has(key)) raw.set(key, []);
      raw.get(key).push(c);
      if (c.source_zone_index != null) {
        const zk = `${room.id}#${c.source_zone_index}`;
        if (!zoneDests.has(zk)) zoneDests.set(zk, new Set());
        zoneDests.get(zk).add(dest);
      }
    }
  }
  return { raw, zoneDests, worldExits, external };
}

function isFanOut(zoneDests, room, conn) {
  if (conn.source_zone_index == null) return false;
  return (zoneDests.get(`${room}#${conn.source_zone_index}`)?.size || 0) > 1;
}

function bestDoorway(u, v, raw, zoneDests) {
  let best = null;
  for (const c1 of raw.get(`${u}>${v}`) || []) {
    const s1 = c1.source_trigger_xyz;
    const d1 = c1.dest_xyz;
    if (!s1 || !d1) continue;
    for (const c2 of raw.get(`${v}>${u}`) || []) {
      const s2 = c2.source_trigger_xyz;
      const d2 = c2.dest_xyz;
      if (!s2 || !d2) continue;
      if (isFanOut(zoneDests, u, c1) || isFanOut(zoneDests, v, c2)) continue;
      const mismatch = l1(d1, s2) + l1(d2, s1);
      if (best === null || mismatch < best.mismatch) {
        best = {
          mismatch,
          delta: [s1[0] - s2[0], s1[1] - s2[1], s1[2] - s2[2]],
        };
      }
    }
  }
  return best && best.mismatch <= MAX_DOOR_MISMATCH ? best : null;
}

// One-directional hop: trigger s in `src`, arrival d in `dst`.
function bestOneWay(src, dst, raw, zoneDests) {
  let best = null;
  for (const c of raw.get(`${src}>${dst}`) || []) {
    const s = c.source_trigger_xyz;
    const d = c.dest_xyz;
    if (!s || !usableXyz(d)) continue;
    const tier = isFanOut(zoneDests, src, c) ? 3 : 2;
    if (best === null || tier < best.tier) {
      best = { tier, delta: [s[0] - d[0], s[1] - d[1], s[2] - d[2]] };
    }
  }
  return best;
}

function buildLinks(stage, ctx) {
  const { raw, zoneDests } = ctx;
  const pairs = new Map();
  for (const key of raw.keys()) {
    const [u, v] = key.split(">");
    pairs.set(pairKey(u, v), [u < v ? u : v, u < v ? v : u]);
  }
  const links = [];
  for (const [, [a, b]] of [...pairs.entries()].sort()) {
    const ab = raw.get(`${a}>${b}`) || [];
    const ba = raw.get(`${b}>${a}`) || [];
    const modes = new Set([...ab, ...ba].map((c) => c.trigger_mode || "warp"));
    const link = {
      a,
      b,
      dir: ab.length && ba.length ? "both" : ab.length ? "ab" : "ba",
      modes: [...modes],
      tier: 4,
      delta: null,
      mismatch: 0,
    };
    const doorway = bestDoorway(a, b, raw, zoneDests);
    if (doorway) {
      link.tier = 1;
      link.delta = doorway.delta;
      link.mismatch = doorway.mismatch;
    } else {
      const fwd = bestOneWay(a, b, raw, zoneDests);
      const back = bestOneWay(b, a, raw, zoneDests);
      let pick = null;
      if (fwd && (!back || fwd.tier <= back.tier)) {
        pick = { tier: fwd.tier, delta: fwd.delta };
      } else if (back) {
        pick = {
          tier: back.tier,
          delta: [-back.delta[0], -back.delta[1], -back.delta[2]],
        };
      }
      if (pick) {
        link.tier = pick.tier;
        link.delta = pick.delta;
      }
    }
    link.aligned = link.tier <= RELIABLE_TIER && link.delta !== null;
    links.push(link);
  }
  return links;
}

// Positions rooms with a best-first walk over aligned links, tier 1 before 2.
function placeClusters(stage, links, worldExits) {
  const adj = new Map(stage.rooms.map((r) => [r.id, []]));
  for (const l of links) {
    if (!l.aligned) continue;
    adj.get(l.a).push({ to: l.b, link: l, delta: l.delta });
    adj.get(l.b).push({
      to: l.a,
      link: l,
      delta: [-l.delta[0], -l.delta[1], -l.delta[2]],
    });
  }
  const order = [...stage.rooms].sort(
    (x, y) =>
      Number(worldExits.has(y.id)) - Number(worldExits.has(x.id)) ||
      x.toc - y.toc
  );
  const seen = new Set();
  const clusters = [];
  for (const root of order) {
    if (seen.has(root.id)) continue;
    const pos = new Map([[root.id, [0, 0, 0]]]);
    seen.add(root.id);
    const frontier = [];
    const push = (from) => {
      for (const e of adj.get(from)) {
        if (!pos.has(e.to)) frontier.push({ from, ...e });
      }
      frontier.sort((p, q) => q.link.tier - p.link.tier || q.link.mismatch - p.link.mismatch);
    };
    push(root.id);
    while (frontier.length) {
      const e = frontier.pop();
      if (pos.has(e.to)) continue;
      const p = pos.get(e.from);
      pos.set(e.to, [p[0] + e.delta[0], p[1] + e.delta[1], p[2] + e.delta[2]]);
      seen.add(e.to);
      push(e.to);
    }
    clusters.push({ ids: [...pos.keys()], pos });
  }
  clusters.sort(
    (a, b) =>
      b.ids.length - a.ids.length ||
      Number(b.ids.some((i) => worldExits.has(i))) -
        Number(a.ids.some((i) => worldExits.has(i)))
  );
  clusters.forEach((c, i) => {
    c.main = i === 0;
  });
  return clusters;
}

export function buildLayout(stage) {
  const ctx = collectConnections(stage);
  const links = buildLinks(stage, ctx);
  const clusters = placeClusters(stage, links, ctx.worldExits);
  const clusterOf = new Map();
  clusters.forEach((c, i) => c.ids.forEach((id) => clusterOf.set(id, i)));
  return {
    links,
    clusters,
    clusterOf,
    worldExits: ctx.worldExits,
    external: ctx.external,
  };
}

// Layered left-to-right graph for the schematic. Layers are BFS depth from a
// world-map exit (or the lowest room id), over every link regardless of tier.
export function layoutGraph(stage, layout, { colW = 128, rowH = 54 } = {}) {
  const adj = new Map(stage.rooms.map((r) => [r.id, []]));
  for (const l of layout.links) {
    adj.get(l.a).push(l.b);
    adj.get(l.b).push(l.a);
  }
  const roots = [...stage.rooms].sort(
    (x, y) =>
      Number(layout.worldExits.has(y.id)) - Number(layout.worldExits.has(x.id)) ||
      x.toc - y.toc
  );
  const nodes = new Map();
  let rowBase = 0;
  let maxLayer = 0;
  for (const root of roots) {
    if (nodes.has(root.id)) continue;
    const rowsInLayer = [];
    const queue = [[root.id, 0]];
    nodes.set(root.id, { layer: 0, row: 0 });
    let head = 0;
    while (head < queue.length) {
      const [id, layer] = queue[head++];
      const row = rowsInLayer[layer] || 0;
      rowsInLayer[layer] = row + 1;
      nodes.get(id).row = rowBase + row;
      maxLayer = Math.max(maxLayer, layer);
      for (const next of adj.get(id).sort()) {
        if (nodes.has(next)) continue;
        nodes.set(next, { layer: layer + 1, row: 0 });
        queue.push([next, layer + 1]);
      }
    }
    rowBase += Math.max(...rowsInLayer) + 1;
  }
  for (const n of nodes.values()) {
    n.x = n.layer * colW;
    n.y = n.row * rowH;
  }
  return {
    nodes,
    width: (maxLayer + 1) * colW,
    height: Math.max(rowBase - 1, 1) * rowH,
  };
}
