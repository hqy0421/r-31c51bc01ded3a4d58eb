import { visitLayout, type SurveyPlan, type Visit } from '../design/plan';
import type { Snapshot } from '../journal/survey';
import { evaluateVisit } from '../review/decisions';

export type CellStage = 'missing' | 'conflict' | 'observed' | 'reviewed';
export type VisitStage = 'unmarked' | 'ready' | 'collecting' | 'needs-review' | 'complete';
export type FieldCell = {
  id: string;
  stratumId: string;
  stage: CellStage;
  records: number;
  observerIds: readonly string[];
  conflictTaxa: readonly string[];
  confirmedTaxa: readonly string[];
  effectiveTaxa: readonly string[];
};

export type FieldLayer = {
  id: string;
  label: string;
  planned: number;
  observed: number;
  effective: number;
  unresolved: number;
  missing: number;
};

export type VisitProgress = {
  visit: Visit;
  siteLabel: string;
  stage: VisitStage;
  marked: boolean;
  complete: number;
  remaining: number;
  outstandingReview: number;
  rawRecords: number;
  archiveCount: number;
  cells: FieldCell[];
  layers: FieldLayer[];
};

export function inspectProgress(plan: SurveyPlan, state: Snapshot, visitId: string): VisitProgress {
  const { visit, quadrat, cells, strata } = visitLayout(plan, visitId);
  const evaluations = evaluateVisit(plan, visitId, state.observations, state.decisions);
  const byCell = new Map(evaluations.map((entry) => [entry.cellId, entry]));
  const marked = state.origins.some((origin) => origin.quadratId === quadrat.id);
  const mapped = cells.map(({ id, stratumId }): FieldCell => {
    const row = byCell.get(id);
    const records = row?.observations ?? [];
    const open = row?.conflictTaxa ?? [];
    const confirmed = row?.taxa.filter((taxon) => taxon.status === 'confirmed')
      .map((taxon) => taxon.taxonId) ?? [];
    const effective = row?.taxa.filter((taxon) => taxon.effective).map((taxon) => taxon.taxonId) ?? [];
    return {
      id,
      stratumId,
      stage: classCell(records.length, open.length, confirmed.length),
      records: records.length,
      observerIds: Array.from(new Set(records.map((record) => record.observerId))),
      conflictTaxa: open,
      confirmedTaxa: confirmed,
      effectiveTaxa: effective,
    };
  });
  const layers = strata.map(({ id, label }) => summarizeLayer(id, label, mapped));
  const complete = layers.reduce((total, layer) => total + layer.effective, 0);
  const remaining = layers.reduce((total, layer) => total + layer.missing, 0);
  const outstandingReview = layers.reduce((total, layer) => total + layer.unresolved, 0);
  const rawRecords = mapped.reduce((total, cell) => total + cell.records, 0);
  return {
    visit,
    siteLabel: quadrat.label,
    stage: classifyVisit(marked, rawRecords, remaining, outstandingReview),
    marked,
    complete,
    remaining,
    outstandingReview,
    rawRecords,
    archiveCount: state.archives.filter((archive) => archive.coverage.visitId === visitId).length,
    cells: mapped,
    layers,
  };
}

function classCell(count: number, open: number, confirmed: number): CellStage {
  if (count === 0) return 'missing';
  if (open > 0) return 'conflict';
  return confirmed > 0 ? 'reviewed' : 'observed';
}

function summarizeLayer(id: string, label: string, cells: readonly FieldCell[]): FieldLayer {
  const included = cells.filter((cell) => cell.stratumId === id);
  const missing = included.filter((cell) => cell.stage === 'missing').length;
  const unresolved = included.filter((cell) => cell.stage === 'conflict').length;
  const observed = included.length - missing;
  return {
    id,
    label,
    planned: included.length,
    observed,
    effective: observed - unresolved,
    unresolved,
    missing,
  };
}

function classifyVisit(marked: boolean, records: number, missing: number, disputes: number): VisitStage {
  if (!marked) return 'unmarked';
  if (disputes > 0) return 'needs-review';
  if (records === 0) return 'ready';
  return missing > 0 ? 'collecting' : 'complete';
}

export function progressLabel(stage: VisitStage): string {
  switch (stage) {
    case 'unmarked': return 'Origin needed';
    case 'ready': return 'Ready to sample';
    case 'collecting': return 'Sampling in progress';
    case 'needs-review': return 'Review needed';
    case 'complete': return 'All planned cells represented';
  }
}
