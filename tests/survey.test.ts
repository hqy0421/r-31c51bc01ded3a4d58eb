import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffCoverage } from '../src/coverage/diff';
import { calculateCoverage } from '../src/coverage/summary';
import { FIELD_PLAN } from '../src/design/plan';
import { MemoryJournal } from '../src/journal/memory';
import { installTraining, OPENING_TRIALS, TRAINING_TIME } from '../src/journal/training';
import { StaleSnapshot, SurveyJournal } from '../src/journal/survey';
import { cellPosition, distanceMeters, trainingFix } from '../src/marking/origin';

const trial = OPENING_TRIALS[0]!;
const first = FIELD_PLAN.quadrats[0]!;
const fix = trainingFix(first, TRAINING_TIME);
const moss = { visitId: 'Q01-A', cellId: 'E2', taxonId: 'moss', reviewerId: 'avery', chosenId: 'observation-6', reason: 'Readings checked in field notes' };
const sedge = { visitId: 'Q01-A', cellId: 'E2', taxonId: 'sedge', reviewerId: 'rowan', chosenId: 'observation-5', reason: 'Sheet verified against field photos' };

test('origin quality and eligibility gate production writes', async () => {
  const journal = new SurveyJournal(new MemoryJournal());
  await assert.rejects(journal.observe(0, trial), /Mark the quadrat/);
  await assert.rejects(journal.mark(0, first.id, { ...fix, accuracyM: 13 }), /quality/);
  await assert.rejects(journal.mark(0, first.id, { ...fix, latitude: fix.latitude + 0.001 }), /outside/);
  const origin = await journal.mark(0, first.id, fix);
  const sample = cellPosition(origin, first.cells[3]!);
  assert.ok(Math.abs(distanceMeters(origin.fix, sample) - Math.sqrt(13)) < 0.001);
  await assert.rejects(journal.mark(1, first.id, fix), /already marked/);
  await assert.rejects(journal.observe(1, { ...trial, cellId: 'OTHER' }), /cell in this quadrat/);
  await assert.rejects(journal.observe(1, { ...trial, visitId: 'Q01-B', observerId: 'sam' }), /not qualified/);
  await assert.rejects(journal.observe(1, { ...trial, fields: { ...trial.fields, M1: '' } }), /0 to 100/);
  await assert.rejects(journal.observe(1, { ...trial, fields: { ...trial.fields, M1: '-1' } }), /0 to 100/);
  await assert.rejects(journal.observe(1, { ...trial, taxonomyId: '2026b' }), /outside the selected register/);
  assert.equal((await journal.snapshot()).revision, 1);
});

test('repeat measurements retain evidence and undisputed species enter the estimate', async () => {
  const storage = new MemoryJournal();
  await installTraining(storage);
  const journal = new SurveyJournal(storage);
  const state = await journal.snapshot();
  const firstVisit = journal.coverage(state, 'Q01-A');
  const edge = firstVisit.species[0]!.strata[0]!;
  const cell = journal.review(state, 'Q01-A')[0]!;
  assert.equal(state.observations.length, 7);
  assert.equal(cell.observations.length, 3);
  assert.deepEqual(edge.samples, [{ cellId: 'E1', observationId: 'observation-2', percent: 20, source: 'first' }]);
  assert.equal(firstVisit.species[0]!.percent, 44);
  assert.deepEqual(firstVisit.species[0]!.pendingCells, ['E2']);
  // Sedge is genuinely disputed at E2; the agreed forb value already counts there.
  assert.equal(firstVisit.species[1]!.percent, 27);
  assert.deepEqual(firstVisit.species[1]!.pendingCells, ['E2']);
  assert.equal(firstVisit.species[2]!.percent, 5);
  assert.deepEqual(firstVisit.species[2]!.pendingCells, []);
  assert.deepEqual(firstVisit.unresolvedCells, ['E2']);
  assert.deepEqual(firstVisit.missingCells, ['I2']);
  assert.equal(journal.coverage(state, 'Q01-B').species[0]!.percent, 48);
  assert.equal(journal.coverage(state, 'Q02-A').species[0]!.percent, null);
  assert.equal(journal.coverage(state, 'Q01-A').species[2]!.strata[0]!.samples[0]!.percent, 0);
  await assert.rejects(installTraining(storage), StaleSnapshot);
});

test('per-species rulings confirm partial results, late evidence withdraws only affected species', async () => {
  const storage = new MemoryJournal();
  await installTraining(storage);
  const journal = new SurveyJournal(storage, undefined, undefined, undefined, () => TRAINING_TIME);
  await assert.rejects(journal.decide(8, { ...moss, reviewerId: 'mei' }), /not qualified/);
  await assert.rejects(journal.decide(8, { ...moss, chosenId: 'observation-2' }), /observation in this cell/);
  await assert.rejects(journal.decide(8, { ...moss, taxonId: 'forb' }), /no unresolved conflict/);
  // Confirming moss alone delivers the moss estimate while sedge stays under review.
  const mossRuling = await journal.decide(8, moss);
  assert.equal(mossRuling.chosenPercent, 70);
  assert.deepEqual(mossRuling.observationIds, ['observation-5', 'observation-6']);
  let coverage = journal.coverage(await journal.snapshot(), 'Q01-A');
  assert.equal(coverage.species[0]!.percent, 54);
  assert.deepEqual(coverage.species[0]!.pendingCells, []);
  assert.equal(coverage.species[1]!.percent, 27);
  assert.deepEqual(coverage.species[1]!.pendingCells, ['E2']);
  assert.deepEqual(coverage.unresolvedCells, ['E2']);
  // Sedge is confirmed through a different observer's original reading.
  const sedgeRuling = await journal.decide(9, sedge);
  assert.equal(sedgeRuling.chosenPercent, 10);
  coverage = journal.coverage(await journal.snapshot(), 'Q01-A');
  assert.equal(coverage.species[1]!.percent, 23);
  assert.equal(coverage.effectiveCells, 3);
  const archive = await journal.archive(10, 'Q01-A');
  assert.equal(archive.throughRevision, 10);
  assert.deepEqual(archive.registers.map((register) => register.id), ['2026a', '2026b']);
  assert.ok(archive.roster.some((observer) => observer.id === 'avery'));
  // A late reading carrying both species disputes only the adopted moss value.
  await journal.observe(11, OPENING_TRIALS[3]!);
  const reopened = await new SurveyJournal(storage).snapshot();
  coverage = journal.coverage(reopened, 'Q01-A');
  assert.deepEqual(coverage.unresolvedCells, ['E2']);
  assert.equal(coverage.species[0]!.percent, 44);
  assert.deepEqual(coverage.species[0]!.pendingCells, ['E2']);
  assert.equal(coverage.species[1]!.percent, 23);
  assert.deepEqual(coverage.species[1]!.pendingCells, []);
  assert.deepEqual(reopened.archives, [archive]);
  assert.deepEqual(
    calculateCoverage(archive.plan, archive.coverage.visitId, archive.observations, archive.decisions),
    archive.coverage,
  );
  // The archive explains exactly how it differs from the current estimate.
  const drift = diffCoverage(archive.coverage, coverage);
  assert.equal(drift.identical, false);
  const mossDrift = drift.species.find((item) => item.taxonId === 'moss')!;
  assert.equal(mossDrift.before, 54);
  assert.equal(mossDrift.after, 44);
  assert.deepEqual(mossDrift.changes.map((change) => change.cellId), ['E2']);
  assert.equal(mossDrift.changes[0]!.before?.observationId, 'observation-6');
  assert.equal(mossDrift.changes[0]!.after, undefined);
  assert.deepEqual(drift.species.find((item) => item.taxonId === 'sedge')!.changes, []);
});

test('concurrent reviews of different species both commit, same species conflicts', async () => {
  const storage = new MemoryJournal();
  await installTraining(storage);
  const journal = new SurveyJournal(storage);
  const outcomes = await Promise.allSettled([journal.decide(8, moss), journal.decide(8, sedge)]);
  assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 2);
  let state = await journal.snapshot();
  assert.equal(state.revision, 10);
  assert.deepEqual(state.decisions.map((decision) => decision.taxonId).sort(), ['moss', 'sedge']);
  assert.equal(journal.coverage(state, 'Q01-A').species[0]!.percent, 54);
  assert.equal(journal.coverage(state, 'Q01-A').species[1]!.percent, 23);
  // A second ruling for an already confirmed species is rejected.
  const rival = await Promise.allSettled([
    journal.decide(10, { ...moss, reviewerId: 'rowan', chosenId: 'observation-5' }),
  ]);
  assert.ok(rival[0]?.status === 'rejected');
  state = await journal.snapshot();
  assert.equal(state.decisions.length, 2);
});

test('a stale decision cannot silently attach to later observations', async () => {
  const storage = new MemoryJournal();
  await installTraining(storage);
  const journal = new SurveyJournal(storage);
  const outcomes = await Promise.allSettled([
    journal.decide(8, moss),
    journal.decide(8, { ...moss, reviewerId: 'rowan', chosenId: 'observation-5' }),
  ]);
  assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1);
  const rejected = outcomes.find((outcome) => outcome.status === 'rejected');
  assert.ok(rejected?.reason instanceof StaleSnapshot);
  const state = await journal.snapshot();
  assert.equal(state.revision, 9);
  assert.equal(state.decisions.length, 1);
});

test('stale review forms revalidate only the cell and species at stake', async () => {
  const storage = new MemoryJournal();
  await installTraining(storage);
  const journal = new SurveyJournal(storage);
  // Progress on another visit leaves the rendered form usable.
  await journal.observe(8, { visitId: 'Q01-B', cellId: 'E1', observerId: 'mei', taxonomyId: '2026b', fields: { VM: '40', RS: '44', CL: '0' } });
  const decided = await journal.decide(8, moss);
  assert.equal(decided.id, 'decision-10');
  // A corroborating late reading does not disturb a pending sedge form.
  await journal.observe(10, { visitId: 'Q01-A', cellId: 'E2', observerId: 'jules', taxonomyId: '2026b', fields: { VM: '72', RS: '12', CL: '11' } });
  const confirmed = await journal.decide(10, sedge);
  assert.deepEqual(confirmed.observationIds, ['observation-5', 'observation-6', 'observation-11']);
  const state = await journal.snapshot();
  assert.equal(journal.coverage(state, 'Q01-A').species[0]!.percent, 54);
  assert.equal(journal.coverage(state, 'Q01-A').species[1]!.percent, 23);
  // A late reading that disputes the adopted value forces a fresh look.
  const disputed = new MemoryJournal();
  await installTraining(disputed);
  const replay = new SurveyJournal(disputed);
  await replay.observe(8, OPENING_TRIALS[3]!);
  await assert.rejects(replay.decide(8, moss), StaleSnapshot);
});

test('batch re-measurements append atomically and withdraw only affected rulings', async () => {
  const storage = new MemoryJournal();
  await installTraining(storage);
  const journal = new SurveyJournal(storage, undefined, undefined, undefined, () => TRAINING_TIME);
  await journal.decide(8, moss);
  await journal.decide(9, sedge);
  const batch = await journal.observeBatch([
    { visitId: 'Q01-A', cellId: 'I2', observerId: 'jules', taxonomyId: '2026b', fields: { VM: '45', RS: '20', CL: '5' } },
    OPENING_TRIALS[3]!,
  ]);
  assert.deepEqual(batch.map((entry) => entry.id), ['observation-11', 'observation-12']);
  const state = await journal.snapshot();
  assert.equal(state.revision, 12);
  const coverage = journal.coverage(state, 'Q01-A');
  assert.deepEqual(coverage.missingCells, []);
  assert.deepEqual(coverage.unresolvedCells, ['E2']);
  assert.equal(coverage.species[0]!.percent, 39.5);
  assert.equal(coverage.species[1]!.percent, 21.5);
  await assert.rejects(journal.observeBatch([]), /at least one/);
});
