import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { Snapshot, SurveyJournal } from '../journal/survey';
import type { CellReview, DecisionDraft, TaxonReview } from '../review/decisions';
import { Action, Panel, Picker } from './controls';
import { ui } from './theme';

function DecisionForm({ cell, taxonId, visitId, journal, busy, onSave }: {
  cell: CellReview; taxonId: string; visitId: string; journal: SurveyJournal; busy: boolean;
  onSave: (draft: DecisionDraft) => void;
}) {
  const reviewers = journal.roster.filter((person) => person.role === 'reviewer');
  const [reviewerId, setReviewer] = useState(reviewers[0]?.id ?? '');
  const [chosenId, setChosen] = useState('');
  const [reason, setReason] = useState('');
  return <View style={ui.separator}>
    <Text style={ui.bold}>Resolve {taxonId}</Text>
    <Picker label="Independent reviewer" choices={reviewers.map((person) => ({ id: person.id, label: person.name }))}
      value={reviewerId} onChange={setReviewer} />
    <Picker label="Use observation" choices={cell.observations.map((entry) => ({ id: entry.id, label: entry.id }))}
      value={chosenId} onChange={setChosen} />
    <Text style={ui.label}>Reason for selecting this observation</Text>
    <TextInput accessibilityLabel="Review reason" style={ui.input} value={reason} onChangeText={setReason} />
    <Action label={`Confirm ${taxonId}`} disabled={busy || !chosenId || !reviewerId || reason.trim().length < 5}
      onPress={() => onSave({ visitId, cellId: cell.cellId, taxonId, reviewerId, chosenId, reason })} />
  </View>;
}

function TaxonLine({ taxon }: { taxon: TaxonReview }) {
  if (taxon.status === 'unobserved') return null;
  if (taxon.status === 'agreed') {
    return <Text style={ui.text}>
      {taxon.taxonId} · agreed · {taxon.effective?.percent}% from {taxon.effective?.observationId}
    </Text>;
  }
  if (taxon.status === 'confirmed' && taxon.decision) {
    return <Text style={ui.text}>
      {taxon.taxonId} · confirmed {taxon.effective?.percent}% from {taxon.decision.chosenId}
      {' '}by {taxon.decision.reviewerId} · {taxon.decision.reason}
    </Text>;
  }
  return <Text style={ui.notice}>{taxon.taxonId} · unresolved disagreement</Text>;
}

function earlierRulings(taxon: TaxonReview) {
  return taxon.decisions.filter((decision) => decision.id !== taxon.decision?.id)
    .map((decision) => ({
      id: decision.id,
      note: taxon.decision ? `superseded by ${taxon.decision.id}` : 'withdrawn by later readings',
    }));
}

export function ReviewScreen({ visitId, journal, state, busy, onSave }: {
  visitId: string; journal: SurveyJournal; state: Snapshot; busy: boolean;
  onSave: (draft: DecisionDraft) => void;
}) {
  return <>
    <Text style={ui.title}>Review field readings</Text>
    {journal.review(state, visitId).map((cell) => <Panel key={cell.cellId}>
      <Text style={ui.subtitle}>{cell.cellId} · {cell.observations.length} observations</Text>
      {cell.observations.length === 0 && <Text style={ui.text}>Awaiting first reading</Text>}
      {cell.taxa.map((taxon) => <TaxonLine key={taxon.taxonId} taxon={taxon} />)}
      {cell.observations.map((entry) => {
        const adopted = cell.taxa.filter((taxon) => taxon.effective?.observationId === entry.id)
          .map((taxon) => taxon.taxonId);
        return <View style={ui.separator} key={entry.id}>
          <Text style={ui.bold}>{entry.id} · {entry.observerId} · {entry.taxonomyId}
            {adopted.length > 0 ? ` · Counts for ${adopted.join(', ')}` : ''}</Text>
          <Text style={ui.text}>{entry.readings.map((item) => `${item.code} ${item.percent}%`).join(' · ')}</Text>
        </View>;
      })}
      {cell.taxa.flatMap((taxon) => earlierRulings(taxon).map((ruling) =>
        <Text key={ruling.id} style={ui.text}>{taxon.taxonId} · earlier ruling {ruling.id} {ruling.note}</Text>))}
      {cell.conflictTaxa.map((taxonId) => <DecisionForm
        key={`${taxonId}:${cell.observations.map((entry) => entry.id).join(',')}`}
        cell={cell} taxonId={taxonId} visitId={visitId} journal={journal} busy={busy} onSave={onSave} />)}
    </Panel>)}
  </>;
}
