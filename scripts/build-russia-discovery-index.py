"""Build the discovery index directly from immutable generated packs, not acceptance tests."""
import hashlib
import json
import pathlib
import sys
from collections import defaultdict

root=pathlib.Path(sys.argv[1])
manifest=json.loads((root/'manifest.json').read_text(encoding='utf-8'))
records={}
for block in manifest['blocks']:
    data=(root/block['file']).read_bytes()
    assert hashlib.sha256(data).hexdigest()==block['sha256']
    for r in json.loads(data)['records']:
        assert r['id'] not in records or records[r['id']]==r
        records[r['id']]=r
assert len(records)==manifest['counts']['revisions']
counts=defaultdict(int)
units=[]
for r in records.values():
    start,end=r['from'],r['to']
    for y in range(start,end+1):
        if y: counts[y]+=1
    units.append({'id':r['id'],'entityId':r['entityId'],'geometryId':r['geometryId'],'name':r['name'],'intervals':[{'from':start,'to':end}],'reviewStatus':'pending-independent-review'})
years=[y for y in range(manifest['to'],manifest['from']-1,-1) if y]
assert len(years)==5424
periods=[{'from':y,'to':y,'records':counts[y]} for y in years]
report={'source':manifest['source'],'from':manifest['from'],'to':manifest['to'],'reviewUnits':units,'periods':periods,'notice':'Discovery index from every generated revision; NOT an acceptance registry. No records are certified.'}
(root/'change-review-registry.json').write_text(json.dumps(report,ensure_ascii=False),encoding='utf-8')
print('RUSSIA_DISCOVERY_INDEX '+json.dumps({'years':len(years),'revisions':len(units),'recordYears':sum(counts.values())}))
