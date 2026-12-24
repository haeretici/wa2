// World-map encounter hit tests.
// Walks match 0x800742C8 (land, slot 16) and 0x80074438 (sea, slot 15).
// A hit is the half-open box x0 <= x < x1 and z0 <= z < z1.
// See projects/wa2/docs/04_stage_archives.md and projects/wa2/docs/10_encounters.md.

export const WALKS = {
  land: [
    {
      id: "forward",
      label: "Forward",
      first: 1,
      last: 63,
      step: 1,
      title: "Flag 1832 clear. Walks indices 1..63.",
    },
    {
      id: "back",
      label: "Flag 1832",
      first: 62,
      last: 0,
      step: -1,
      title: "Flag 1832 set. Walks indices 62..0.",
    },
  ],
  sea: [
    {
      id: "forward",
      label: "Forward",
      first: 1,
      last: 31,
      step: 1,
      title: "Flags 456 and 1101 clear. Walks indices 1..31.",
    },
    {
      id: "flag456",
      label: "Flag 456",
      first: 30,
      last: 0,
      step: -1,
      title: "Flag 456 set. Walks indices 30..0.",
    },
    {
      id: "flag1101",
      label: "Flag 1101",
      first: 27,
      last: 0,
      step: -1,
      title: "Flag 1101 set and flag 456 clear. Walks indices 27..0.",
    },
  ],
};

export function regionHolds(spot, x, z) {
  return spot.x0 <= x && x < spot.x1 && spot.z0 <= z && z < spot.z1;
}

export function intersecting(spots, table, x, z) {
  const hits = [];
  for (const spot of spots) {
    if (spot.kind !== "encounter" || spot.table !== table) continue;
    if (regionHolds(spot, x, z)) hits.push(spot);
  }
  return hits;
}

// Omitted indices are zero boxes, so skipping them matches the retail walk
// for every point inside the world.
export function scanWalk(spots, table, walk, x, z) {
  const byIndex = new Map();
  for (const spot of spots) {
    if (spot.kind === "encounter" && spot.table === table) {
      byIndex.set(spot.index, spot);
    }
  }
  let index = walk.first;
  for (let n = 0; n < 80; n++) {
    const spot = byIndex.get(index);
    if (spot && regionHolds(spot, x, z)) return spot;
    if (index === walk.last) return null;
    index += walk.step;
  }
  return null;
}

export function walkWinners(spots, table, x, z) {
  const wins = new Map();
  for (const walk of WALKS[table]) {
    const winner = scanWalk(spots, table, walk, x, z);
    if (!winner) continue;
    const list = wins.get(winner.key);
    if (list) list.push(walk);
    else wins.set(winner.key, [walk]);
  }
  return wins;
}

export function formationsFor(spot, sub) {
  if (sub === 2 && Array.isArray(spot.alt)) return spot.alt;
  return spot.encounters || [];
}

export function boxArea(spot) {
  return (spot.x1 - spot.x0) * (spot.z1 - spot.z0);
}

export function sortPinSpots(hits, wins, table) {
  const order = new Map(WALKS[table].map((walk, index) => [walk.id, index]));
  return [...hits].sort((a, b) => {
    const aWalks = wins.get(a.key);
    const bWalks = wins.get(b.key);
    const aWin = aWalks && aWalks.length ? 0 : 1;
    const bWin = bWalks && bWalks.length ? 0 : 1;
    if (aWin !== bWin) return aWin - bWin;
    const aFull = a.full_map ? 1 : 0;
    const bFull = b.full_map ? 1 : 0;
    if (aFull !== bFull) return aFull - bFull;
    const aOrder = aWalks && aWalks.length
      ? Math.min(...aWalks.map((walk) => order.get(walk.id)))
      : 50;
    const bOrder = bWalks && bWalks.length
      ? Math.min(...bWalks.map((walk) => order.get(walk.id)))
      : 50;
    if (aOrder !== bOrder) return aOrder - bOrder;
    const area = boxArea(a) - boxArea(b);
    if (area !== 0) return area;
    return a.index - b.index;
  });
}

export function defaultPinFocus(list, wins, table) {
  const forwardId = WALKS[table][0].id;
  for (const spot of list) {
    const walks = wins.get(spot.key) || [];
    if (walks.some((walk) => walk.id === forwardId)) return spot.key;
  }
  const local = list.find((spot) => !spot.full_map);
  return (local || list[0] || {}).key || null;
}
