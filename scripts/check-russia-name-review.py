#!/usr/bin/env python3
"""Check current dated labels against explicit expectations, retaining the archived observations.
Does not certify history or close any finding.
"""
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
seen = set()
current = registry.get('currentLabelCheck', {})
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
        r = findings[m['id']]
        assert m['id'] not in seen and r['status']=='open-candidate' and r['kind']=='record-metadata-review'
        seen.add(m['id'])
        record = meta[r['key']]
        assert record['name']==group['sourceName'] and record['sourceName']==group['sourceName'] and record['role']=='polity'
        assert r['from']<=m['from']<=m['to']<=r['to']
        assert m['partialRevision']==(r['from']!=m['from'] or r['to']!=m['to'])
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
assert counts==registry['counts'], (counts,registry['counts'])
assert updated==current.get('expectedUpdatedFindings',0), updated
print('RUSSIA_NAME_REVIEW '+json.dumps({**counts,'updatedVisibleLabels':updated},ensure_ascii=False))
