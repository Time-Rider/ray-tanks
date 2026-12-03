import { cross, distanceToSegment, dot, edges, subtract, type Segment, type Vector } from "./geometry.ts";

export type ShapeRandom = () => number;

// Limits for generated outlines; outlines that break them are regenerated.
// Spikes, cracks, and triangles are allowed. The limits only exclude defects:
// corners sharper than about 9 degrees, parts thinner than the outline stroke
// (where a laser could also slip between nearly touching walls), degenerate
// edges, and stick-like shapes that cover under about 16% of their circle.
const MIN_EDGE_UNITS = 2;
const MIN_WIDTH_UNITS = 3;
const MAX_TURN = Math.PI * 0.95;
const MIN_TURN = 0.05;
const MIN_AREA = 0.5;
const SHAPE_ATTEMPTS = 40;

function between(random: ShapeRandom, min: number, max: number): number {
  return min + random() * (max - min);
}

function point(x: number, y: number): Vector {
  return {
    x,
    y
  };
}

export function signedArea(polygon: Vector[]): number {
  let area = 0;

  for (let index = 0; index < polygon.length; index++) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    area += current.x * next.y - next.x * current.y;
  }

  return area / 2;
}

function orient(polygon: Vector[]): Vector[] {
  return signedArea(polygon) < 0 ? [...polygon].reverse() : polygon;
}

/**
 * A star-shaped blob: vertices at uneven angles around the origin with random
 * distances. Up to two "bites" pull a run of neighboring vertices deep inward,
 * carving notches, pockets, or C- and L-like cuts, and some blobs get a crack:
 * one vertex pulled far inward between two close neighbors. Because the angles
 * increase and every gap is under half a turn, the outline never crosses itself.
 */
function blobOutline(random: ShapeRandom, count: number): Vector[] {
  const weights = Array.from({ length: count }, () => between(random, 0.55, 1.45));
  const radii = weights.map(() => between(random, 0.75, 1));
  const bites = random() < 0.25 ? 0 : random() < 0.65 ? 1 : 2;

  for (let bite = 0; bite < bites; bite++) {
    const first = Math.floor(random() * count);
    const span = 1 + Math.floor(random() * Math.max(1, Math.floor(count / 3)));
    const depth = between(random, 0.2, 0.6);

    for (let offset = 0; offset < span; offset++) {
      radii[(first + offset) % count] = depth * between(random, 0.85, 1.15);
    }
  }

  if (count >= 5 && random() < 0.3) {
    // Weights are the angular gaps after each vertex, so shrinking the two gaps
    // around the tip brings its neighbors together into a narrow mouth.
    const tip = Math.floor(random() * count);
    const narrow = between(random, 0.12, 0.3);
    radii[tip] = between(random, 0.1, 0.45);
    weights[(tip + count - 1) % count] *= narrow;
    weights[tip] *= narrow;
  }

  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const aspect = between(random, 0.5, 1);
  let angle = between(random, 0, Math.PI * 2);
  return weights.map((weight, index) => {
    const vertex = point(Math.cos(angle) * radii[index], Math.sin(angle) * radii[index] * aspect);
    angle += Math.PI * 2 * weight / total;
    return vertex;
  });
}

/**
 * A bent stroke: a random path of two to four points, thickened with a width
 * that varies along the path. Each end is flat (two vertices) or pointed (one).
 * Depending on its turns it can resemble an L, V, U, C, S, or hook, with random
 * proportions. It has at most `count` vertices; `roughen` adds the rest.
 */
function strokeOutline(random: ShapeRandom, count: number): Vector[] {
  const pathPoints = 2 + Math.floor(random() * (Math.min(4, Math.ceil(count / 2)) - 1));
  let pointedEnds = Math.max(0, pathPoints * 2 - count);

  while (pointedEnds < 2 && pathPoints * 2 - pointedEnds > 4 && random() < 0.3) {
    pointedEnds++;
  }

  const pointedStart = pointedEnds === 2 || (pointedEnds === 1 && random() < 0.5);
  const pointedFinish = pointedEnds === 2 || (pointedEnds === 1 && !pointedStart);
  const path: Vector[] = [point(0, 0)];
  const headings: number[] = [];
  let heading = 0;

  for (let index = 1; index < pathPoints; index++) {
    if (index > 1) {
      heading += between(random, 0.5, 1.9) * (random() < 0.5 ? -1 : 1);
    }

    headings.push(heading);
    const length = between(random, 0.7, 1.3);
    const previous = path[index - 1];
    path.push(point(previous.x + Math.cos(heading) * length, previous.y + Math.sin(heading) * length));
  }

  const widths = path.map(() => between(random, 0.2, 0.34));
  const left: Vector[] = [];
  const right: Vector[] = [];

  for (let index = 0; index < path.length; index++) {
    const before = headings[Math.max(0, index - 1)];
    const after = headings[Math.min(headings.length - 1, index)];
    const middle = Math.atan2(Math.sin(before) + Math.sin(after), Math.cos(before) + Math.cos(after));
    // Mitered joins keep the stroke width constant on both sides of a bend.
    const miter = widths[index] / Math.cos((after - before) / 2);
    const normal = point(-Math.sin(middle), Math.cos(middle));
    left.push(point(path[index].x + normal.x * miter, path[index].y + normal.y * miter));
    right.push(point(path[index].x - normal.x * miter, path[index].y - normal.y * miter));
  }

  const start = path[0];
  const finish = path[path.length - 1];
  const startTip = point(start.x - Math.cos(headings[0]) * widths[0] * 1.5,
    start.y - Math.sin(headings[0]) * widths[0] * 1.5);
  const finishHeading = headings[headings.length - 1];
  const finishTip = point(finish.x + Math.cos(finishHeading) * widths[path.length - 1] * 1.5,
    finish.y + Math.sin(finishHeading) * widths[path.length - 1] * 1.5);
  return [
    ...(pointedStart ? [startTip] : [left[0]]),
    ...left.slice(1, -1),
    ...(pointedFinish ? [finishTip] : [left[left.length - 1], right[right.length - 1]]),
    ...right.slice(1, -1).reverse(),
    ...(pointedStart ? [] : [right[0]])
  ];
}

// Adds vertices by splitting the longest edges and nudging each new vertex sideways.
function roughen(random: ShapeRandom, outline: Vector[], count: number): Vector[] {
  const result = [...outline];

  while (result.length < count) {
    let longest = 0;
    let longestLength = -1;

    for (let index = 0; index < result.length; index++) {
      const next = result[(index + 1) % result.length];
      const edgeLength = Math.hypot(next.x - result[index].x, next.y - result[index].y);

      if (edgeLength > longestLength) {
        longest = index;
        longestLength = edgeLength;
      }
    }

    const a = result[longest];
    const b = result[(longest + 1) % result.length];
    const along = between(random, 0.35, 0.65);
    const nudge = between(random, 0.06, 0.14) * (random() < 0.5 ? -1 : 1);
    // Perpendicular to the edge, scaled by its length.
    result.splice(longest + 1, 0, point(
      a.x + (b.x - a.x) * along - (b.y - a.y) * nudge,
      a.y + (b.y - a.y) * along + (b.x - a.x) * nudge
    ));
  }

  return result;
}

function jitter(random: ShapeRandom, outline: Vector[], amount: number): Vector[] {
  return outline.map((vertex) => point(
    vertex.x + between(random, -amount, amount),
    vertex.y + between(random, -amount, amount)
  ));
}

function segmentsCross(first: Segment, second: Segment): boolean {
  const side = (segment: Segment, target: Vector) => cross(subtract(segment.b, segment.a), subtract(target, segment.a));
  return side(first, second.a) * side(first, second.b) < 0 && side(second, first.a) * side(second, first.b) < 0;
}

function segmentGap(first: Segment, second: Segment): number {
  if (segmentsCross(first, second)) {
    return 0;
  }

  return Math.min(
    distanceToSegment(first.a, second),
    distanceToSegment(first.b, second),
    distanceToSegment(second.a, first),
    distanceToSegment(second.b, first)
  );
}

/**
 * Checks an outline scaled to the unit circle with positive winding, for an
 * obstacle of the given world `radius`: it must not cross itself, every corner
 * must turn noticeably without folding back on itself, and edges, cracks, and
 * thin parts must stay wide enough to see. It must also not be a stick.
 */
export function isWellFormedOutline(outline: Vector[], radius: number): boolean {
  if (outline.length < 3 || signedArea(outline) < MIN_AREA) {
    return false;
  }

  const minEdge = MIN_EDGE_UNITS / radius;
  const minWidth = MIN_WIDTH_UNITS / radius;
  const sides = edges(outline);

  for (let index = 0; index < sides.length; index++) {
    const incoming = subtract(sides[index].b, sides[index].a);
    const outgoing = subtract(sides[(index + 1) % sides.length].b, sides[(index + 1) % sides.length].a);
    const turn = Math.abs(Math.atan2(cross(incoming, outgoing), dot(incoming, outgoing)));

    if (Math.hypot(incoming.x, incoming.y) < minEdge || turn < MIN_TURN || turn > MAX_TURN) {
      return false;
    }
  }

  for (let first = 0; first < sides.length; first++) {
    // The first and last edges share a vertex, so they are adjacent too.
    const last = first === 0 ? sides.length - 1 : sides.length;

    for (let second = first + 2; second < last; second++) {
      if (segmentGap(sides[first], sides[second]) < minWidth) {
        return false;
      }
    }
  }

  return true;
}

function circleThrough(points: Vector[]): { center: Vector; radius: number } | null {
  if (points.length === 2) {
    const [a, b] = points;
    return {
      center: point((a.x + b.x) / 2, (a.y + b.y) / 2),
      radius: Math.hypot(a.x - b.x, a.y - b.y) / 2
    };
  }

  const [a, b, c] = points;
  const determinant = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));

  if (Math.abs(determinant) < 1e-12) {
    return null;
  }

  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const center = point(
    (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / determinant,
    (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / determinant
  );
  return {
    center,
    radius: Math.hypot(a.x - center.x, a.y - center.y)
  };
}

// The smallest circle containing every vertex is defined by two or three of them;
// outlines have at most twelve vertices, so checking every candidate is cheap.
export function minimalEnclosingCircle(outline: Vector[]): { center: Vector; radius: number } {
  // Start from a circle around the bounding box, which always contains every vertex.
  const xs = outline.map((vertex) => vertex.x);
  const ys = outline.map((vertex) => vertex.y);
  const boxCenter = point((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
  let best = {
    center: boxCenter,
    radius: Math.max(...outline.map((vertex) => Math.hypot(vertex.x - boxCenter.x, vertex.y - boxCenter.y)))
  };

  const consider = (candidate: Vector[]) => {
    const circle = circleThrough(candidate);

    if (!circle || circle.radius >= best.radius) {
      return;
    }

    const tolerance = circle.radius * 1e-9;

    if (outline.every((vertex) =>
      Math.hypot(vertex.x - circle.center.x, vertex.y - circle.center.y) <= circle.radius + tolerance)) {
      best = circle;
    }
  };

  for (let i = 0; i < outline.length; i++) {
    for (let j = i + 1; j < outline.length; j++) {
      consider([
        outline[i],
        outline[j]
      ]);

      for (let k = j + 1; k < outline.length; k++) {
        consider([
          outline[i],
          outline[j],
          outline[k]
        ]);
      }
    }
  }

  return best;
}

// Centers an outline on its smallest enclosing circle and scales that circle to radius 1.
function fitToUnitCircle(outline: Vector[]): Vector[] {
  const { center } = minimalEnclosingCircle(outline);
  const centered = outline.map((vertex) => point(vertex.x - center.x, vertex.y - center.y));
  // Measured from the vertices so rounding can never leave one outside the unit circle.
  const extent = Math.max(...centered.map((vertex) => Math.hypot(vertex.x, vertex.y)));
  return centered.map((vertex) => point(vertex.x / extent, vertex.y / extent));
}

// A plain convex polygon on an ellipse, used if no random outline passes the checks.
function fallbackOutline(random: ShapeRandom, count: number): Vector[] {
  const aspect = between(random, 0.65, 1);
  return Array.from({ length: count }, (_, vertex) => {
    const angle = Math.PI * 2 * vertex / count;
    return point(Math.cos(angle), Math.sin(angle) * aspect);
  });
}

/**
 * Creates a random obstacle with `minVertices` to `maxVertices` corners whose
 * vertices all lie within `radius` of `center`, touching that circle, so
 * circle-based placement checks remain valid. The outline may be convex or
 * concave, never crosses itself, and has a positive signed area.
 */
export function createObstacle(
  center: Vector, radius: number, random: ShapeRandom, minVertices: number, maxVertices: number
): Vector[] {
  // The vertex count is chosen once so that rejected outlines do not bias it.
  const count = Math.floor(between(random, minVertices, maxVertices + 1));
  let outline: Vector[] | null = null;

  for (let attempt = 0; attempt < SHAPE_ATTEMPTS && !outline; attempt++) {
    // Bent strokes need at least two path points; tiny counts are always blobs.
    const raw = count >= 4 && random() < 0.4
      ? roughen(random, strokeOutline(random, count), count)
      : blobOutline(random, count);
    const candidate = orient(fitToUnitCircle(jitter(random, raw, 0.04)));

    if (isWellFormedOutline(candidate, radius)) {
      outline = candidate;
    }
  }

  outline ??= orient(fitToUnitCircle(fallbackOutline(random, count)));
  const rotation = between(random, 0, Math.PI * 2);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return outline.map((vertex) => point(
    center.x + (vertex.x * cos - vertex.y * sin) * radius,
    center.y + (vertex.x * sin + vertex.y * cos) * radius
  ));
}
