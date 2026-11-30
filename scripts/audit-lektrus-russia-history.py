"""Diagnostic annual Russia-region audit using generated atlas packs and GEOS.
No point result, name match or overlap metric is a certification of a frontier.
Usage: python scripts/audit-lektrus-russia-history.py PACK_DIR GEOS_REPORT OUT_JSON
"""
import hashlib
import json
import pathlib
import re
import sys
from collections import defaultdict
from shapely import make_valid
from shapely.geometry import Point, shape

root, geos_file, out = map(pathlib.Path, sys.argv[1:])
scope = json.loads((pathlib.Path(__file__).resolve().parents[1] / 'docs/historical-atlas-russia-scope.json').read_text(encoding='utf-8'))
manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
anchors = scope['anchors']
assert len({a['id'] for a in anchors}) == len(anchors)
points = {a['id']: Point(a['lon'], a['lat']) for a in anchors}
geometry_hits, records = {}, {}
for block in manifest['blocks']:
    data = (root / block['file']).read_bytes()
    assert hashlib.sha256(data).hexdigest() == block['sha256']
    pack = json.loads(data)
    for gid, raw in pack['geometries'].items():
        if gid in geometry_hits:
            continue
        g = shape(raw)
        lo, bottom, hi, top = g.bounds if not g.is_empty else (0, 0, 0, 0)
        possible = [(aid, pt) for aid, pt in points.items() if lo <= pt.x <= hi and bottom <= pt.y <= top]
        if possible and not g.is_valid:
            g = make_valid(g)
        geometry_hits[gid] = [aid for aid, pt in possible if g.covers(pt)]
    for r in pack['records']:
        assert r['id'] not in records or records[r['id']] == r
        records[r['id']] = r
assert len(records) == manifest['counts']['revisions']
years = [y for y in range(manifest['to'], manifest['from'] - 1, -1) if y != 0]
# Each year has a trace even when the source has no political coverage.
annual = {y: defaultdict(set) for y in years}
pat = re.compile(scope['archiveNamesPattern'], re.I)
regional_records = []
browser = set()
focus = set(scope['browserYears'])
focus_name = re.compile(scope.get('browserNamePattern', r'^(Russia|Russian Federation|Ukraine|Soviet Union|USSR|Union of Soviet Socialist Republics)
for r in records.values():
    if r['role'] != 'polity' or r['geometryStatus'] == 'rejected':
        continue
    hits = geometry_hits[r['geometryId']]
    if hits or pat.search(r['name']) or pat.search(r['sourceName']):
        regional_records.append({'id': r['id'], 'sourceIndex': r['sourceIndex'], 'name': r['name'], 'sourceName': r['sourceName'], 'from': r['from'], 'to': r['to'], 'geometryId': r['geometryId'], 'anchors': hits})
    if focus_name.fullmatch(r['name']) and any(r['from'] <= y <= r['to'] for y in focus):
        browser.add(r['sourceIndex'])
    for y in range(max(r['from'],manifest['from']), min(r['to'],manifest['to'])+1):
        if y == 0:
            continue
        for aid in hits:
            annual[y][aid].add(r['name'])
# Lossless run-length encoding per anchor; preserve no-coverage and overlaps.
traces = {}
for aid in points:
    spans = []
    for y in years:
        owners = sorted(annual[y][aid])
        if spans and spans[-1]['owners'] == owners and spans[-1]['from'] == y + 1:
            spans[-1]['from'] = y
        else:
            spans.append({'from': y, 'to': y, 'owners': owners})
    traces[aid] = spans
checks = []
for rule in scope['transitionChecks']:
    before, after = [sorted(annual[rule[k]][rule['anchor']]) for k in ('before','after')]
    matched = [any(re.search(rule[k+'Pattern'], n, re.I) for n in names) for k,names in [('before',before),('after',after)]]
    checks.append(dict(rule, beforeOwners=before, afterOwners=after, status='anchor-match-not-boundary-proof' if all(matched) else 'candidate-needs-review'))
geos = json.loads(geos_file.read_text(encoding='utf-8'))
archive = [{'year': s['year'], **r} for s in geos['snapshots'] for r in s['namedUnionComparisons'] if pat.search(r['archiveName'])]
archive.sort(key=lambda r: (-r['year'],r['archiveName']))
assert browser, 'No Russian/Soviet browser source identities found'
focus_anchors = ['helsinki','tampere','jyvaskyla','kuopio','viipuri','sortavala','petsamo','hamina']
focus_years = [1809,1815,1914,1916,1917,1918,1920,1938,1939,1940,1944,1945,1947]
print('RUSSIA_FINLAND_TRACE ' + json.dumps({str(y):{a:sorted(annual[y][a]) for a in focus_anchors} for y in focus_years},ensure_ascii=False))
print('RUSSIA_1991_TRACE ' + json.dumps({a:sorted(annual[1991][a]) for a in points},ensure_ascii=False))
report = {'notice': scope['notice'], 'years': len(years), 'from': manifest['from'], 'to': manifest['to'], 'anchors': len(anchors), 'regionalRecordCount': len(regional_records), 'yearAnchorChecks': len(years)*len(anchors), 'transitionChecks': checks, 'namedUnionComparisons': archive, 'browserSourceIndices': sorted(browser), 'traces': traces, 'regionalRecords': regional_records, 'unverifiedYears': [2025,2026]}
out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'years':len(years),'anchors':len(anchors),'regionalRecords':len(regional_records),'transitionChecks':checks,'namedUnionComparisons':[{k:r[k] for k in ('year','archiveName','iou','status','archivePolygonCount','atlasPolygonCount')} for r in archive],'browserSourceIndices':sorted(browser)},ensure_ascii=False))
), re.I)
for r in records.values():
    if r['role'] != 'polity' or r['geometryStatus'] == 'rejected':
        continue
    hits = geometry_hits[r['geometryId']]
    if hits or pat.search(r['name']) or pat.search(r['sourceName']):
        regional_records.append({'id': r['id'], 'sourceIndex': r['sourceIndex'], 'name': r['name'], 'sourceName': r['sourceName'], 'from': r['from'], 'to': r['to'], 'geometryId': r['geometryId'], 'anchors': hits})
    if focus_name.fullmatch(r['name']) and any(r['from'] <= y <= r['to'] for y in focus):
        browser.add(r['sourceIndex'])
    for y in range(max(r['from'],manifest['from']), min(r['to'],manifest['to'])+1):
        if y == 0:
            continue
        for aid in hits:
            annual[y][aid].add(r['name'])
# Lossless run-length encoding per anchor; preserve no-coverage and overlaps.
traces = {}
for aid in points:
    spans = []
    for y in years:
        owners = sorted(annual[y][aid])
        if spans and spans[-1]['owners'] == owners and spans[-1]['from'] == y + 1:
            spans[-1]['from'] = y
        else:
            spans.append({'from': y, 'to': y, 'owners': owners})
    traces[aid] = spans
checks = []
for rule in scope['transitionChecks']:
    before, after = [sorted(annual[rule[k]][rule['anchor']]) for k in ('before','after')]
    matched = [any(re.search(rule[k+'Pattern'], n, re.I) for n in names) for k,names in [('before',before),('after',after)]]
    checks.append(dict(rule, beforeOwners=before, afterOwners=after, status='anchor-match-not-boundary-proof' if all(matched) else 'candidate-needs-review'))
geos = json.loads(geos_file.read_text(encoding='utf-8'))
archive = [{'year': s['year'], **r} for s in geos['snapshots'] for r in s['namedUnionComparisons'] if pat.search(r['archiveName'])]
archive.sort(key=lambda r: (-r['year'],r['archiveName']))
assert browser, 'No Russian/Soviet browser source identities found'
report = {'notice': scope['notice'], 'years': len(years), 'from': manifest['from'], 'to': manifest['to'], 'anchors': len(anchors), 'regionalRecordCount': len(regional_records), 'yearAnchorChecks': len(years)*len(anchors), 'transitionChecks': checks, 'namedUnionComparisons': archive, 'browserSourceIndices': sorted(browser), 'traces': traces, 'regionalRecords': regional_records, 'unverifiedYears': [2025,2026]}
out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'years':len(years),'anchors':len(anchors),'regionalRecords':len(regional_records),'transitionChecks':checks,'namedUnionComparisons':[{k:r[k] for k in ('year','archiveName','iou','status','archivePolygonCount','atlasPolygonCount')} for r in archive],'browserSourceIndices':sorted(browser)},ensure_ascii=False))
