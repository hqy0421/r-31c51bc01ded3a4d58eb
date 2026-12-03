import { visitLayout, type SurveyPlan } from '../design/plan';
import { evaluateVisit, type Decision, type EffectiveReading } from '../review/decisions';
import type { Observation } from '../observations/readings';

export type CellEvidence = EffectiveReading & { cellId: string };
export type StratumCoverage = {
  stratumId: string;
  weight: number;
  samples: CellEvidence[];
  mean: number | null;
  sum: number;
};
export type SpeciesCoverage = {
  taxonId: string;
  strata: StratumCoverage[];
  percent: number | null;
  pendingCells: string[];
};
export type Coverage = {
  visitId: string;
  plannedCells: number;
  effectiveCells: number;
  unresolvedCells: string[];
  missingCells: string[];
  species: SpeciesCoverage[];
};

export function calculateCoverage(
  plan: SurveyPlan, visitId: string, observations: readonly Observation[], decisions: readonly Decision[],
): Coverage {
  const { cells, strata } = visitLayout(plan, visitId);
  const review = evaluateVisit(plan, visitId, observations, decisions);
  const byCell = new Map(review.map((cell) => [cell.cellId, cell]));
  const statusOf = (cellId: string, taxonId: string) =>
    byCell.get(cellId)?.taxa.find((taxon) => taxon.taxonId === taxonId);
  const species = plan.targetTaxa.map((taxonId) => {
    const layers = strata.map(({ id: stratumId, weight }) => {
      const samples = cells.filter((cell) => cell.stratumId === stratumId).flatMap(({ id: cellId }) => {
        const effective = statusOf(cellId, taxonId)?.effective;
        return effective ? [{ cellId, ...effective }] : [];
      });
      const sum = samples.reduce((total, row) => total + row.percent, 0);
      return { stratumId, weight, samples, sum, mean: samples.length ? sum / samples.length : null };
    });
    const participating = layers.filter((layer) => layer.mean !== null);
    const weight = participating.reduce((total, layer) => total + layer.weight, 0);
    const percent = weight > 0
      ? participating.reduce((total, layer) => total + (layer.mean ?? 0) * (layer.weight / weight), 0)
      : null;
    const pendingCells = cells.filter((cell) => statusOf(cell.id, taxonId)?.status === 'open')
      .map((cell) => cell.id);
    return { taxonId, strata: layers, percent, pendingCells };
  });
  return {
    visitId,
    plannedCells: cells.length,
    // A cell counts as effective once every target species has an adopted value.
    effectiveCells: review.filter((cell) => cell.observations.length > 0
      && cell.taxa.every((taxon) => taxon.effective)).length,
    unresolvedCells: review.filter((cell) => cell.conflictTaxa.length > 0).map((cell) => cell.cellId),
    missingCells: review.filter((cell) => cell.observations.length === 0).map((cell) => cell.cellId),
    species,
  };
}
