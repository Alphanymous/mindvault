/**
 * Barnes-Hut repulsion over a quadtree, shared by both graph layouts: every node pushes every other with a
 * 1/distance falloff, far groups of nodes counted as one. Pools are reused every tick, so a tick allocates nothing.
 * Ported from EleSync's dashboard layout; about four times faster here than d3-force's many-body force.
 */
const THETA_SQUARED = 0.81
const MAX_DEPTH = 40

/** What the tree needs of a node: its position, its charge (how hard it pushes), its mass (how hard it is to move) and its velocity. */
export interface Body { x: number; y: number; vx: number; vy: number; charge: number; mass: number }

export interface BarnesHut {
  /** Rebuild the tree from the nodes' current positions; call once per tick before repel. */
  build(): void
  /** Add node i's push from all the others to its velocity, scaled by `strength` and, unless `perMass` is false, divided by its mass. */
  repel(i: number, strength: number, perMass?: boolean): void
}

export function createBarnesHut(nodes: Body[]): BarnesHut {
  const count = nodes.length
  const capacity = count * 8 + 64
  const cx = new Float64Array(capacity), cy = new Float64Array(capacity), half = new Float64Array(capacity)
  const mass = new Float64Array(capacity), sumX = new Float64Array(capacity), sumY = new Float64Array(capacity)
  const leaf = new Int32Array(capacity), kids = new Int32Array(capacity * 4)
  const stack = new Int32Array(512)
  let used = 0

  function newCell(x: number, y: number, h: number): number {
    const cell = used++
    cx[cell] = x; cy[cell] = y; half[cell] = h
    mass[cell] = sumX[cell] = sumY[cell] = 0
    leaf[cell] = -1
    kids.fill(-1, cell * 4, cell * 4 + 4)
    return cell
  }
  function descend(cell: number, i: number, depth: number) {
    const n = nodes[i], quadrant = (n.x > cx[cell] ? 1 : 0) + (n.y > cy[cell] ? 2 : 0)
    let child = kids[cell * 4 + quadrant]
    if (child < 0) {
      const h = half[cell] / 2
      child = newCell(cx[cell] + (quadrant & 1 ? h : -h), cy[cell] + (quadrant & 2 ? h : -h), h)
      kids[cell * 4 + quadrant] = child
    }
    insert(child, i, depth + 1)
  }
  function insert(cell: number, i: number, depth: number) {
    const n = nodes[i], c = n.charge
    mass[cell] += c; sumX[cell] += n.x * c; sumY[cell] += n.y * c
    if (leaf[cell] === -1) { leaf[cell] = i; return }
    if (leaf[cell] >= 0) {
      // Coincident points or a full pool stay aggregated in one cell rather than splitting forever.
      if (depth >= MAX_DEPTH || used + 8 > capacity) return
      const other = leaf[cell]
      leaf[cell] = -2
      descend(cell, other, depth)
    }
    descend(cell, i, depth)
  }
  function build() {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const n of nodes) {
      if (n.x < minX) minX = n.x
      if (n.x > maxX) maxX = n.x
      if (n.y < minY) minY = n.y
      if (n.y > maxY) maxY = n.y
    }
    used = 0
    newCell((minX + maxX) / 2, (minY + maxY) / 2, Math.max(maxX - minX, maxY - minY) / 2 + 1)
    for (let i = 0; i < count; i++) insert(0, i, 0)
  }
  function repel(i: number, strength: number, perMass = true) {
    const n = nodes[i]
    let sp = 0, fx = 0, fy = 0
    stack[sp++] = 0
    while (sp > 0) {
      const cell = stack[--sp], m = mass[cell]
      if (m === 0) continue
      let dx = n.x - sumX[cell] / m, dy = n.y - sumY[cell] / m, d2 = dx * dx + dy * dy
      const owner = leaf[cell]
      if (owner === i) continue
      if (owner < 0 && half[cell] * half[cell] * 4 >= THETA_SQUARED * d2) {
        for (let q = 0; q < 4; q++) if (kids[cell * 4 + q] >= 0) stack[sp++] = kids[cell * 4 + q]
        continue
      }
      if (d2 < 1) { dx = i % 2 ? 0.5 : -0.5; dy = 0.5; d2 = 1 }
      const w = strength * m / d2
      fx += dx * w; fy += dy * w
    }
    const m = perMass ? n.mass : 1
    n.vx += fx / m; n.vy += fy / m
  }

  return { build, repel }
}
