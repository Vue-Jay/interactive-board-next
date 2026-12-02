#!/usr/bin/env python3
"""Check historical label research against the immutable diagnostic artifact."""
import json, pathlib, sys, zipfile
base = pathlib.Path(sys.argv[1])
def load(name):
    if base.is_file():
        with zipfile.ZipFile(base) as z:
            p = [p for p in z.namelist() if p.endswith('/'+name) or p==name]
            assert len(p)==1, name
            return json.loads(z.read(p[0]))
    return json.loads((base/name).read_text(encoding='utf-8'))
root = pathlib.Path(__file__).resolve().parents[1]
registry = json.loads((root/'docs/historical-atlas-russia-soviet-name-review-20261202.json').read_text(encoding='utf-8'))
ledger = load('russia-discovery-ledger.json')
meta = {r['id']:r for r in load('russia-metadata-classification.json')['results']}
assert ledger['sourceSha256']==registry['sourceSha256']
findings = {r['id']:r for r in ledger['findings']}
previous = json.loads((root/'docs/historical-atlas-russia-name-review-20261202.json').read_text(encoding='utf-8'))
owners = json.loads((root/'docs/historical-atlas-russia-owner-evidence-20261130.json').read_text(encoding='utf-8'))
seen = {m['id'] for g in previous['groups'] for m in g['members']} | {r['id'] for r in owners['observations']}
counts = {'groups':len(registry['groups']),'findings':0,'missingRussianLabel':0,'compatibleLabel':0,'closed':0}
for g in registry['groups']:
    for id in g['ids']:
        r = findings[id]
        assert id not in seen and r['status']=='open-candidate' and r['kind']=='record-metadata-review'
        seen.add(id)
        m = meta[r['key']]
        assert m['name']==m['sourceName']==g['sourceName'] and m['role']=='polity'
        assert g['from']<=r['from']<=r['to']<=g['to'], id
        cat = 'fallback-russian-label' if g['observedLabelRu'] else 'visible-russian-label-missing'
        assert all(s['category']==cat and s['visible']==g['observedLabelRu'] for s in m['spans']), id
        counts['findings']+=1
        counts['compatibleLabel' if g['observedLabelRu'] else 'missingRussianLabel']+=1
assert counts==registry['counts'], counts
print('RUSSIA_SOVIET_NAME_REVIEW '+json.dumps(counts,ensure_ascii=False))
