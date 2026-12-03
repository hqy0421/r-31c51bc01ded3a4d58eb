import type { CellEvidence, Coverage } from './summary';

export type CellChange = { cellId: string; before?: CellEvidence; after?: CellEvidence };
export type SpeciesDiff = {
  taxonId: string;
  before: number | null;
  after: number | null;
  countedBefore: number;
  countedAfter: number;
  changes: CellChange[];
};
export type CoverageDiff = {
  visitId: string;
  identical: boolean;
  species: SpeciesDiff[];
};

function adoptedByCell(coverage: Coverage, taxonId: string): Map<string, CellEvidence> {
  const species = coverage.species.find((item) => item.taxonId === taxonId);
  return new Map((species?.strata ?? [])
    .flatMap((layer) => layer.samples.map((sample) => [sample.cellId, sample] as const)));
}

// Explains how an earlier estimate differs from a later one: per species, which
// cells changed their adopted evidence, entered the estimate or fell back to review.
export function diffCoverage(before: Coverage, after: Coverage): CoverageDiff {
  const species = after.species.map((next) => {
    const previous = before.species.find((item) => item.taxonId === next.taxonId);
    const earlier = adoptedByCell(before, next.taxonId);
    const current = adoptedByCell(after, next.taxonId);
    const cellIds = Array.from(new Set([...earlier.keys(), ...current.keys()])).sort();
    const changes = cellIds.flatMap((cellId): CellChange[] => {
      const oldEvidence = earlier.get(cellId);
      const newEvidence = current.get(cellId);
      const unchanged = oldEvidence && newEvidence
        && oldEvidence.observationId === newEvidence.observationId
        && oldEvidence.percent === newEvidence.percent;
      return unchanged ? [] : [{ cellId, before: oldEvidence, after: newEvidence }];
    });
    return {
      taxonId: next.taxonId,
      before: previous?.percent ?? null,
      after: next.percent,
      countedBefore: earlier.size,
      countedAfter: current.size,
      changes,
    };
  });
  return {
    visitId: after.visitId,
    identical: species.every((item) => item.changes.length === 0),
    species,
  };
}
