export interface SmartMatchCandidate {
  readonly variantIndex: number;
  readonly score: number;
  readonly reason: string;
}

export interface SmartMatchPhotoScores {
  readonly photoId: string;
  readonly candidates: readonly SmartMatchCandidate[];
}

export interface SmartMatchAssignment {
  readonly photoId: string;
  readonly variantIndex: number;
  readonly score: number;
  readonly reason: string;
  readonly reused: boolean;
}

interface FlowEdge {
  to: number;
  rev: number;
  cap: number;
  cost: number;
}

const DEFAULT_FALLBACK_SCORE = 12;
/**
 * Reuse penalty on the 0-100 compatibility score scale.
 * - Keeps distinct variants strongly preferred whenever compatible alternatives exist.
 * - Still allows reusing a well-matched variant rather than forcing an incompatible
 *   person-count/framing mismatch (score gap > 60).
 */
export const DEFAULT_REUSE_PENALTY = 60;

function addEdge(graph: FlowEdge[][], from: number, to: number, cap: number, cost: number): void {
  graph[from].push({ to, rev: graph[to].length, cap, cost });
  graph[to].push({ to: from, rev: graph[from].length - 1, cap: 0, cost: -cost });
}

/**
 * Globally optimal assignment of unlocked photos to theme variants using
 * minimum-cost maximum-flow with tiered reuse penalties.
 *
 * Guarantees:
 * - Maximizes total visual compatibility score.
 * - Strongly avoids repeating variants (including variants already manually locked).
 * - When photo count exceeds variant count, reuses the best-fitting variants smoothly.
 */
export function solveThemeSmartMatch(params: {
  readonly photos: readonly SmartMatchPhotoScores[];
  readonly variantCount: number;
  readonly lockedVariantCounts?: ReadonlyMap<number, number>;
  readonly reusePenalty?: number;
}): SmartMatchAssignment[] {
  const { photos, variantCount, lockedVariantCounts } = params;
  const reusePenalty = params.reusePenalty ?? DEFAULT_REUSE_PENALTY;
  const photoCount = photos.length;
  if (photoCount === 0 || variantCount <= 0) return [];

  const source = 0;
  const photoOffset = 1;
  const variantOffset = photoOffset + photoCount;
  const sink = variantOffset + variantCount;
  const nodeCount = sink + 1;
  const graph: FlowEdge[][] = Array.from({ length: nodeCount }, () => []);

  // Index candidate scores & reasons per photo for O(1) lookup.
  const scoreMaps: Array<Map<number, { score: number; reason: string }>> = photos.map((photo) => {
    const map = new Map<number, { score: number; reason: string }>();
    for (const c of photo.candidates) {
      if (c.variantIndex < 0 || c.variantIndex >= variantCount) continue;
      const clamped = Math.round(Math.min(100, Math.max(0, c.score)));
      const prev = map.get(c.variantIndex);
      if (!prev || clamped > prev.score) {
        map.set(c.variantIndex, { score: clamped, reason: c.reason });
      }
    }
    return map;
  });

  // Source -> each photo (capacity 1, cost 0)
  for (let i = 0; i < photoCount; i += 1) {
    addEdge(graph, source, photoOffset + i, 1, 0);
    const map = scoreMaps[i];
    for (let v = 0; v < variantCount; v += 1) {
      const score = map.get(v)?.score ?? DEFAULT_FALLBACK_SCORE;
      addEdge(graph, photoOffset + i, variantOffset + v, 1, -score);
    }
  }

  // Each variant -> sink with tiered reuse slots.
  // Each photo could theoretically pick the same variant in extreme mismatch cases,
  // so provide up to photoCount slots per variant (monotonic increasing cost).
  for (let v = 0; v < variantCount; v += 1) {
    const locked = Math.max(0, lockedVariantCounts?.get(v) ?? 0);
    for (let slot = 0; slot < photoCount; slot += 1) {
      addEdge(graph, variantOffset + v, sink, 1, (locked + slot) * reusePenalty);
    }
  }

  // Successive Shortest Augmenting Path (SPFA) for exact min-cost max-flow.
  const dist = new Array<number>(nodeCount);
  const prevNode = new Array<number>(nodeCount);
  const prevEdge = new Array<number>(nodeCount);
  const inQueue = new Array<boolean>(nodeCount);

  for (let pushed = 0; pushed < photoCount; pushed += 1) {
    dist.fill(Number.POSITIVE_INFINITY);
    prevNode.fill(-1);
    prevEdge.fill(-1);
    inQueue.fill(false);

    dist[source] = 0;
    const queue: number[] = [source];
    inQueue[source] = true;

    for (let head = 0; head < queue.length; head += 1) {
      const u = queue[head];
      inQueue[u] = false;
      const edges = graph[u];
      for (let ei = 0; ei < edges.length; ei += 1) {
        const edge = edges[ei];
        if (edge.cap <= 0) continue;
        const nextDist = dist[u] + edge.cost;
        if (nextDist < dist[edge.to]) {
          dist[edge.to] = nextDist;
          prevNode[edge.to] = u;
          prevEdge[edge.to] = ei;
          if (!inQueue[edge.to]) {
            queue.push(edge.to);
            inQueue[edge.to] = true;
          }
        }
      }
    }

    if (prevNode[sink] === -1) break;

    let cur = sink;
    while (cur !== source) {
      const p = prevNode[cur];
      const ei = prevEdge[cur];
      const edge = graph[p][ei];
      edge.cap -= 1;
      graph[cur][edge.rev].cap += 1;
      cur = p;
    }
  }

  // Extract chosen variant for each photo and track reuse status.
  const usageCounts = new Map<number, number>();
  if (lockedVariantCounts) {
    for (const [v, count] of lockedVariantCounts) {
      if (count > 0) usageCounts.set(v, count);
    }
  }

  const assignments: SmartMatchAssignment[] = [];
  for (let i = 0; i < photoCount; i += 1) {
    let chosenVariant = i % variantCount;
    for (const edge of graph[photoOffset + i]) {
      if (edge.to >= variantOffset && edge.to < sink && edge.cap === 0) {
        chosenVariant = edge.to - variantOffset;
        break;
      }
    }
    const prevUsed = usageCounts.get(chosenVariant) ?? 0;
    usageCounts.set(chosenVariant, prevUsed + 1);
    const meta = scoreMaps[i].get(chosenVariant);
    assignments.push({
      photoId: photos[i].photoId,
      variantIndex: chosenVariant,
      score: meta?.score ?? DEFAULT_FALLBACK_SCORE,
      reason: meta?.reason || "按构图与场景特征综合分配",
      reused: prevUsed > 0,
    });
  }

  return assignments;
}
