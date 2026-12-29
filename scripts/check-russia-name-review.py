#!/usr/bin/env python3
"""Check current dated labels against explicit expectations, retaining the archived observations.
Does not certify history or close any finding.
"""
import hashlib
import json
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
registry = json.loads((pathlib.Path(__file__).resolve().parents[1] / 'docs/historical-atlas-russia-name-review-20261202.json').read_text(encoding='utf-8'))
ledger = json.loads((root / 'russia-discovery-ledger.json').read_text(encoding='utf-8'))
metadata = json.loads((root / 'russia-metadata-classification.json').read_text(encoding='utf-8'))
assert ledger['sourceSha256'] == registry['sourceSha256'], 'Source changed; review names again'
findings = {r['id']:r for r in ledger['findings']}
meta = {r['id']:r for r in metadata['results']}
units = {r['id']:r for r in ledger['reviewUnits']}
seen = set()
current = registry.get('currentLabelCheck', {})
successors = current.get('splitRevisionSuccessors', {})
used_successors = set()
used_current_ids = set()
def read_successor_revision(identity, year):
    manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
    assert manifest['source']['sha256']==registry['sourceSha256']
    block = next(b for b in manifest['blocks'] if b['from']<=year<=b['to'])
    data = (root / block['file']).read_bytes()
    assert hashlib.sha256(data).hexdigest()==block['sha256']
    rows = [r for r in json.loads(data)['records'] if r['id']==identity]
    assert len(rows)==1
    return rows[0]

expected_overrides = current.get('expectedFallbackRu', {})
assert set(expected_overrides) <= {g['sourceName'] for g in registry['groups'] if not g['observedLabelRu']}
assert all(isinstance(label, str) and label.strip() for label in expected_overrides.values())
updated = 0
counts = {'groups':len(registry['groups']), 'findings':0, 'missingRussianLabel':0, 'existingCompatibleLabel':0, 'partialIntervals':0, 'closed':0}
for group in registry['groups']:
    observed = group['observedLabelRu']
    expected = expected_overrides.get(group['sourceName'], observed)
    category = 'fallback-russian-label' if expected else 'visible-russian-label-missing'
    for m in group['members']:
        archived_id = m['id']
        successor = successors.get(archived_id)
        if successor:
            # Explicit, pinned identity reconciliation; not a name-only search.
            # The dated label correction split the old revision at 1993.
            assert archived_id not in findings, f'Unexpected old revision still present: {archived_id}'
            r = findings[successor['findingId']]
            unit = units[r['key']]
            assert r['key']==successor['revisionId']
            revision = read_successor_revision(r['key'], successor['from'])
            for field in ('sourceIndex','entityId','geometryId'):
                assert unit[field]==successor[field], (archived_id, field, unit.get(field))
            for field in ('sourceIndex','sourceWikidata','sourceFrom','sourceTo','entityId','geometryId'):
                assert revision[field]==successor[field], (archived_id, field, revision.get(field))
            assert (r['from'],r['to'])==(successor['from'],successor['to'])==(m['from'],m['to'])
            assert successor['archivedFrom']<=m['from']<=m['to']<=successor['archivedTo']
            assert m['partialRevision']==(successor['archivedFrom']!=m['from'] or successor['archivedTo']!=m['to'])
            used_successors.add(archived_id)
        else:
            r = findings[archived_id]
            assert m['partialRevision']==(r['from']!=m['from'] or r['to']!=m['to'])
        assert archived_id not in seen and r['id'] not in used_current_ids and r['status']=='open-candidate' and r['kind']=='record-metadata-review'
        used_current_ids.add(r['id'])
        seen.add(m['id'])
        record = meta[r['key']]
        assert record['name']==group['sourceName'] and record['sourceName']==group['sourceName'] and record['role']=='polity'
        assert r['from']<=m['from']<=m['to']<=r['to']
        matching = [s for s in record['spans'] if s['from']<=m['to'] and s['to']>=m['from']]
        assert matching and all(s['category']==category and s['visible']==expected for s in matching), (
            m['id'], group['sourceName'], (m['from'],m['to']), category, expected, matching
        )
        covered = set()
        for s in matching:
            covered.update(range(max(s['from'],m['from']), min(s['to'],m['to'])+1))
        assert covered==set(range(m['from'],m['to']+1)), 'Incomplete label interval'
        updated+=int(expected!=observed)
        counts['findings']+=1
        counts['existingCompatibleLabel' if observed else 'missingRussianLabel']+=1
        counts['partialIntervals']+=int(m['partialRevision'])
assert used_successors==set(successors), 'Unverified or unused successor reconciliation'
assert counts==registry['counts'], (counts,registry['counts'])
assert updated==current.get('expectedUpdatedFindings',0), updated
print('RUSSIA_NAME_REVIEW '+json.dumps({**counts,'updatedVisibleLabels':updated,'reconciledSplitRevisions':len(used_successors)},ensure_ascii=False))
