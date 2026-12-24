// Field-search crystals for the Filgaia world map. They are a viewer aid, not
// retail mesh: the world-map GLB is terrain plus Slot 17 props, and each item
// spot from the spot table becomes one mesh when the map loads.
//
// Coordinates are the anchor node's local space, before its 0.005 scale.
// glb_x / glb_z are already `x - 10240` / `z - 10240`. PSX Y points down, so
// the crystal rises toward smaller Y: the base sits 8 units above the zone
// and the tip is 28 units further along that axis.

import * as THREE from "three";

export const FIELD_ITEM_MARKER_RADIUS = 7;
export const FIELD_ITEM_MARKER_HEIGHT = 28;
export const FIELD_ITEM_MARKER_LIFT = 8;
export const FIELD_ITEM_MARKER_COLOR = 0xffc636;

function faceNormal(p0, p1, p2) {
  const ax = p1[0] - p0[0];
  const ay = p1[1] - p0[1];
  const az = p1[2] - p0[2];
  const bx = p2[0] - p0[0];
  const by = p2[1] - p0[1];
  const bz = p2[2] - p0[2];
  const x = ay * bz - az * by;
  const y = az * bx - ax * bz;
  const z = ax * by - ay * bx;
  const length = Math.hypot(x, y, z);
  if (length < 1e-8) return [0, 1, 0];
  return [x / length, y / length, z / length];
}

export function createFieldItemCrystalGeometry() {
  const radius = FIELD_ITEM_MARKER_RADIUS;
  const height = FIELD_ITEM_MARKER_HEIGHT;
  const baseY = -FIELD_ITEM_MARKER_LIFT;
  const ringY = baseY - height * 0.35;
  const tipY = baseY - height;
  const ring = [];
  for (let k = 0; k < 6; k++) {
    const angle = (k * Math.PI) / 3;
    ring.push([radius * Math.cos(angle), ringY, radius * Math.sin(angle)]);
  }
  const bottom = [0, baseY, 0];
  const tip = [0, tipY, 0];
  const positions = [];
  const normals = [];
  const push = (p0, p1, p2) => {
    const normal = faceNormal(p0, p1, p2);
    for (const point of [p0, p1, p2]) {
      positions.push(point[0], point[1], point[2]);
      normals.push(normal[0], normal[1], normal[2]);
    }
  };
  for (let k = 0; k < 6; k++) {
    const a = ring[k];
    const c = ring[(k + 1) % 6];
    push(tip, a, c);
    push(bottom, c, a);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  geometry.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(normals, 3)
  );
  return geometry;
}

// One shared geometry and material. `visibleFor(spot)` hides collected spots;
// omit it to show every spot. The caller parents `group` on the world-map
// anchor so the GLB scale and rotation apply.
export function createFieldItemMarkers(spots, { visibleFor = null } = {}) {
  const group = new THREE.Group();
  group.name = "field-item-markers";
  const geometry = createFieldItemCrystalGeometry();
  const material = new THREE.MeshStandardMaterial({
    color: FIELD_ITEM_MARKER_COLOR,
    roughness: 1,
    metalness: 0,
  });
  const entries = [];
  for (const spot of spots || []) {
    if (!spot || !Number.isFinite(spot.glb_x) || !Number.isFinite(spot.glb_z)) {
      continue;
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `field-item-marker:${spot.key ?? ""}`;
    mesh.position.set(spot.glb_x, Number(spot.y) || 0, spot.glb_z);
    mesh.userData.fieldItem = true;
    mesh.userData.spot = spot;
    if (visibleFor) mesh.visible = Boolean(visibleFor(spot));
    group.add(mesh);
    entries.push({ spot, mesh });
  }
  return { group, entries };
}

export function fieldItemSpotFromObject(object) {
  let node = object;
  while (node) {
    if (node.userData && node.userData.fieldItem && node.userData.spot) {
      return node.userData.spot;
    }
    node = node.parent;
  }
  return null;
}
