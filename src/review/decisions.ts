import { requiredById, visitLayout, type SurveyPlan } from '../design/plan';
import type { Observation } from '../observations/readings';
import { requireQualified, type Observer } from '../taxonomy/register';

export type Decision = {
  id: string;
  visitId: string;
  cellId: string;
  taxonId: string;
  reviewerId: string;
  chosenId: string;
  chosenPercent: number;
  observationIds: readonly string[];
  reason: string;
  enteredAt: string;
};
export type DecisionDraft = Pick<Decision,
  'visitId' | 'cellId' | 'taxonId' | 'reviewerId' | 'chosenId' | 'reason'>;

export type EffectiveReading = {
  observationId: string;
  percent: number;
  source: 'first' | 'decision';
  decisionId?: string;
};
export type TaxonStatus = 'unobserved' | 'agreed' | 'confirmed' | 'open';
export type TaxonReview = {
  taxonId: string;
  status: TaxonStatus;
  effective?: EffectiveReading;
  decision?: Decision;
  decisions: readonly Decision[];
};
export type CellReview = {
  cellId: string;
  observations: readonly Observation[];
  conflictTaxa: readonly string[];
  taxa: readonly TaxonReview[];
};

function conflicts(a: Observation, b: Observation, plan: SurveyPlan): string[] {
  const first = new Map(a.readings.map((item) => [item.taxonId, item.percent]));
  const second = new Map(b.readings.map((item) => [item.taxonId, item.percent]));
  return plan.targetTaxa.filter((taxon) => {
    const left = first.get(taxon);
    const right = second.get(taxon);
    return left == null || right == null || Math.abs(left - right) > plan.conflictPoints;
  });
}

// A ruling stays in force while every observation recorded after it corroborates
// the adopted percent for its species. Later readings that say nothing new about
// the species leave confirmed results untouched.
export function decisionInForce(
  decision: Decision, entries: readonly Observation[], plan: SurveyPlan,
): boolean {
  const seen = new Set(decision.observationIds);
  return entries.every((entry) => {
    if (seen.has(entry.id)) return true;
    const reading = entry.readings.find((item) => item.taxonId === decision.taxonId);
    return reading == null || Math.abs(reading.percent - decision.chosenPercent) <= plan.conflictPoints;
  });
}

export function evaluateVisit(
  plan: SurveyPlan, visitId: string, allObservations: readonly Observation[], allDecisions: readonly Decision[],
): CellReview[] {
  const { cells } = visitLayout(plan, visitId);
  const observations = allObservations.filter((item) => item.visitId === visitId);
  const decisions = allDecisions.filter((item) => item.visitId === visitId);
  return cells.map(({ id: cellId }) => {
    const entries = observations.filter((item) => item.cellId === cellId);
    const contested = new Set<string>();
    entries.forEach((a, index) => {
      for (const b of entries.slice(index + 1)) {
        if (a.observerId !== b.observerId) conflicts(a, b, plan).forEach((taxon) => contested.add(taxon));
      }
    });
    const taxa = plan.targetTaxa.map((taxonId): TaxonReview => {
      const related = decisions.filter((item) => item.cellId === cellId && item.taxonId === taxonId);
      // Journal order is authoritative. The latest ruling still in force governs.
      const governing = related.filter((item) => decisionInForce(item, entries, plan)).at(-1);
      if (entries.length === 0) return { taxonId, status: 'unobserved', decisions: related };
      if (!contested.has(taxonId)) {
        const first = entries[0]!;
        const reading = first.readings.find((item) => item.taxonId === taxonId);
        return {
          taxonId,
          status: 'agreed',
          decisions: related,
          effective: reading
            ? { observationId: first.id, percent: reading.percent, source: 'first' }
            : undefined,
        };
      }
      const chosen = governing && entries.find((item) => item.id === governing.chosenId);
      const adopted = chosen?.readings.find((item) => item.taxonId === taxonId);
      if (governing && adopted) {
        return {
          taxonId,
          status: 'confirmed',
          decision: governing,
          decisions: related,
          effective: {
            observationId: governing.chosenId,
            percent: adopted.percent,
            source: 'decision',
            decisionId: governing.id,
          },
        };
      }
      return { taxonId, status: 'open', decisions: related };
    });
    return {
      cellId,
      observations: entries,
      conflictTaxa: taxa.filter((taxon) => taxon.status === 'open').map((taxon) => taxon.taxonId),
      taxa,
    };
  });
}

export function approveDecision(
  plan: SurveyPlan, roster: readonly Observer[], cell: CellReview,
  draft: DecisionDraft, id: string, enteredAt: string,
): Decision {
  const { visit } = visitLayout(plan, draft.visitId);
  const taxon = draft.cellId === cell.cellId
    ? cell.taxa.find((item) => item.taxonId === draft.taxonId)
    : undefined;
  if (!taxon || taxon.status !== 'open') {
    throw new Error('This cell has no unresolved conflict for the selected species.');
  }
  requireQualified(roster, draft.reviewerId, 'reviewer', visit.observedOn);
  if (cell.observations.some((item) => item.observerId === draft.reviewerId)) {
    throw new Error('A field observer cannot adjudicate their own cell.');
  }
  const chosen = requiredById(cell.observations, draft.chosenId, 'observation in this cell');
  const reading = chosen.readings.find((item) => item.taxonId === draft.taxonId);
  if (!reading) throw new Error('The chosen observation has no reading for this species.');
  const reason = draft.reason.trim();
  if (reason.length < 5) throw new Error('Add a short reason for the review decision.');
  return {
    ...draft, id, enteredAt, reason, chosenPercent: reading.percent,
    observationIds: cell.observations.map((item) => item.id),
  };
}
