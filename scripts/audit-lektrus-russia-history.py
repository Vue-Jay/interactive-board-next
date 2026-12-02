"""Diagnostic annual Russia-region audit using generated atlas packs and GEOS.
No point result, name match or overlap metric is a certification of a frontier.
Usage: python scripts/audit-lektrus-russia-history.py PACK_DIR GEOS_REPORT OUT_JSON
"""
import hashlib
import json
import os
import pathlib
import re
import sys
from collections import defaultdict
from shapely import make_valid
from shapely.geometry import Point, shape, box

root, geos_file, out = map(pathlib.Path, sys.argv[1:4])
archive_dir = pathlib.Path(sys.argv[4]) if len(sys.argv)>4 else None
scope = json.loads((pathlib.Path(__file__).resolve().parents[1] / 'docs/historical-atlas-russia-scope.json').read_text(encoding='utf-8'))
manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
anchors = scope['anchors']
assert len({a['id'] for a in anchors}) == len(anchors)
points = {a['id']: Point(a['lon'], a['lat']) for a in anchors}
geometry_hits, geometry_regions, records = {}, {}, {}
regions = {r['id']: box(*r['bounds']) for r in scope['scopeBoxes']}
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
        possible_regions = [(rid, area) for rid, area in regions.items() if not g.is_empty and lo <= area.bounds[2] and hi >= area.bounds[0] and bottom <= area.bounds[3] and top >= area.bounds[1]]
        if (possible or possible_regions) and not g.is_valid:
            g = make_valid(g)
        geometry_hits[gid] = [aid for aid, pt in possible if g.covers(pt)]
        geometry_regions[gid] = [rid for rid, area in possible_regions if g.intersects(area) and g.intersection(area).area > 0]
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
configured_focus = os.environ.get('LEKTRUS_ATLAS_YEARS')
focus = set(map(int, configured_focus.split(','))) if configured_focus else set(scope['browserYears'])
assert focus and focus.issubset(years), 'Invalid regional browser years'
if configured_focus:
    assert focus == set(scope['browserYears']), 'Workflow years differ from regional scope; update both explicitly'

focus_name = re.compile(scope.get('browserNamePattern', r'^(Russia|Russian Federation|Ukraine|Soviet Union|USSR|Union of Soviet Socialist Republics)$'), re.I)
for r in records.values():
    hits = geometry_hits[r['geometryId']]
    regional = geometry_regions[r['geometryId']]
    if hits or regional or pat.search(r['name']) or pat.search(r['sourceName']):
        regional_records.append({'id': r['id'], 'entityId': r['entityId'], 'sourceIndex': r['sourceIndex'], 'name': r['name'], 'sourceName': r['sourceName'], 'nameRu': r.get('nameRu'), 'nameStatus': r.get('nameStatus'), 'role': r['role'], 'geometryStatus': r['geometryStatus'], 'from': r['from'], 'to': r['to'], 'geometryId': r['geometryId'], 'anchors': hits, 'regions':regional, 'review':r.get('review'), 'memberOf':r.get('memberOf',[]), 'components':r.get('components',[])})
    if r['role'] != 'polity' or r['geometryStatus'] == 'rejected':
        continue
    if (scope.get('browserSelection') != 'all-regional-drawable' and focus_name.fullmatch(r['name'])) and any(r['from'] <= y <= r['to'] for y in focus):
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
archive_region_indices = {}
if archive_dir:
    for s in geos['snapshots']:
        data = (archive_dir / s['file']).read_bytes()
        assert hashlib.sha256(data).hexdigest() == s['sha256']
        indices = set()
        for i, feature in enumerate(json.loads(data)['features']):
            raw = feature.get('geometry') or {}
            if raw.get('type') not in ('Polygon','MultiPolygon'):
                continue
            g = shape(raw)
            if g.is_empty:
                continue
            lo,bottom,hi,top = g.bounds
            possible = [area for area in regions.values() if lo <= area.bounds[2] and hi >= area.bounds[0] and bottom <= area.bounds[3] and top >= area.bounds[1]]
            if possible and not g.is_valid:
                g = make_valid(g)
            if any(g.intersects(area) and g.intersection(area).area > 0 for area in possible):
                indices.add(i)
        archive_region_indices[s['year']] = indices
archive = [{'year': s['year'], **r} for s in geos['snapshots'] for r in s['namedUnionComparisons'] if pat.search(r['archiveName']) or any(i in archive_region_indices.get(s['year'],set()) for i in r.get('archiveIndices',[]))]
archive.sort(key=lambda r: (-r['year'],r['archiveName']))
if scope.get('browserSelection')=='all-regional-drawable':
    browser={r['sourceIndex'] for r in regional_records if r['geometryStatus']!='rejected' and any(r['from']<=y<=r['to'] for y in focus)}
# The regional browser must use the exact visible revision IDs for each
# year, not source indices selected for a different era or another revision.
# Rejected source records stay in the discovery ledger, never in the click plan.
browser_plan = {}
if scope.get('browserSelection') == 'all-regional-drawable':
    selected = [r for r in regional_records if r['geometryStatus'] == 'candidate']
    for y in sorted(focus, reverse=True):
        ids = sorted(r['id'] for r in selected if r['from'] <= y <= r['to'])
        assert len(ids) == len(set(ids)), 'Duplicate regional browser identity'
        browser_plan[str(y)] = ids
    earliest = min(r['from'] for r in selected)
    empty_focus = not any(browser_plan.values())
    if empty_focus:
        assert scope.get('allowEmptyRegionalBrowserPlan') is True, 'No regional drawable revisions in entire focus'
        assert max(focus) < earliest, 'Empty plan must precede all regional drawable revisions'
    else:
        assert not scope.get('allowEmptyRegionalBrowserPlan'), 'Empty-plan mode cannot accept nonempty focus'
    out.with_name('russia-browser-plan.json').write_text(json.dumps({
        'sourceSha256': manifest['source']['sha256'],
        'sourceAvailabilityOnly': empty_focus,
        'earliestRegionalDrawableYear': earliest,
        'years': sorted(focus, reverse=True),
        'revisionIdsByYear': browser_plan,
        'total': sum(map(len, browser_plan.values())),
        'zeroRecordYears': [int(y) for y, ids in browser_plan.items() if not ids],
    }, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print('RUSSIA_BROWSER_PLAN '+json.dumps({'years':len(focus), 'total':sum(map(len,browser_plan.values())), 'zeroRecordYears':[int(y) for y,ids in browser_plan.items() if not ids]},ensure_ascii=False))
assert browser or (scope.get('allowEmptyRegionalBrowserPlan') is True and browser_plan and not any(browser_plan.values())), 'No Russian/Soviet browser source identities found'
# No finding is automatically closed. A broad region match is a screening unit,
# and the absence of an early source polygon is not itself a historical error.
findings = {}
def add(kind, key, start, end, evidence):
    ident = hashlib.sha256(json.dumps([kind,key,start,end],sort_keys=True,ensure_ascii=False).encode()).hexdigest()[:20]
    if ident in findings:
        findings[ident]['observations'].append(evidence)
    else:
        findings[ident] = {'id':ident,'kind':kind,'key':key,'from':start,'to':end,'status':'open-candidate','observations':[evidence]}
def spans_for(predicate, start, end):
    spans = []
    for y in range(start,end+1):
        if y == 0: continue
        value = predicate(y)
        if value is None: continue
        if spans and spans[-1][1]+1 == y and spans[-1][2] == value:
            spans[-1][1] = y
        else:
            spans.append([y,y,value])
    return spans
# Preserve earlier observed candidates even when the new comparison does not reproduce them.
seed_file = pathlib.Path(__file__).resolve().parents[1] / 'docs/historical-atlas-russia-discovery-seed.json'
seed = json.loads(seed_file.read_text(encoding='utf-8'))
for row in seed['findings']:
    add(row['kind'],row['key'],row['from'],row['to'],{'earlierObservation':row['evidence'],'workflowRun':seed['workflowRun']})
for rule in checks:
    if rule['status'] != 'anchor-match-not-boundary-proof':
        add('transition-mismatch',rule['id'],rule['before'],rule['after'],rule)
for rule in scope['expectedWindows']:
    pattern = re.compile(rule['pattern'],re.I)
    def unexpected(y):
        owners = sorted(annual[y][rule['anchor']])
        return owners if not any(pattern.search(n) for n in owners) else None
    for start,end,owners in spans_for(unexpected,rule['from'],rule['to']):
        add('expected-owner-missing',rule['anchor'],start,end,{'rule':rule,'observed':owners})
for aid,spans in traces.items():
    for span in spans:
        if len(span['owners']) > 1:
            add('multiple-political-owners',aid,span['from'],span['to'],span)
for r in archive:
    if r['status'] != 'named-union-high-overlap' or r.get('ambiguousAtlasIdentities'):
        add('archive-union-disagreement',r['archiveName'],r['year'],r['year'],r)
for s in geos['snapshots']:
    for row in s.get('rows',[]):
        if (pat.search(row['archiveName']) or row['archiveIndex'] in archive_region_indices.get(s['year'],set())) and row['status'] in ('spatial-only','no-spatial-match','excluded'):
            add('archive-identity-unmatched',[row['archiveName'],row['archiveIndex']],s['year'],s['year'],row)
for r in regional_records:
    if r['geometryStatus']=='rejected' or r.get('nameStatus') != 'reviewed' or not r.get('nameRu'):
        # Missing reviewed Russian name or rejected record requires examination,
        # not automatic resurrection of deliberately rejected source features.
        add('record-metadata-review',r['id'],r['from'],r['to'],{k:r[k] for k in ('name','sourceName','nameRu','nameStatus','role','geometryStatus','regions','review')})
    topology = geos.get('topology',{}).get(r['geometryId'],{})
    if topology.get('invalid') or topology.get('comparisonExcluded'):
        add('geometry-topology',r['id'],r['from'],r['to'],topology)
for y in [2026,2025]:
    add('dated-geometry-not-certified','modern-reference',y,y,{'reason':'A contemporary reference layer is not an independently dated annual snapshot.'})
# Every scoped revision is an independent review unit with annual interval.
# Include all years even when no scoped entity exists; no implicit approval.
year_counts = defaultdict(int)
for r in regional_records:
    for y in range(max(r['from'],manifest['from']),min(r['to'],manifest['to'])+1):
        if y: year_counts[y]+=1
ledger={'schemaVersion':1,'mode':'discovery-only','sourceSha256':manifest['source']['sha256'],'notice':scope['scopeNotice'],'counts':{'openCandidates':len(findings),'closed':0,'reviewUnits':len(regional_records),'yearsScreened':len(years),'yearRevisionOccurrences':sum(year_counts.values())},'byKind':{kind:sum(x['kind']==kind for x in findings.values()) for kind in sorted({x['kind'] for x in findings.values()})},'annualCoverage':[{'year':y,'reviewUnits':year_counts[y],'historicalAcceptance':'pending'} for y in years],'findings':sorted(findings.values(),key=lambda x:(-x['to'],x['kind'],x['id'])),'reviewUnits':sorted(regional_records,key=lambda r:(-r['to'],r['id'])),'completionGates':{'fullAnnualDataScreening':True,'independentHistoricalReview':False,'allPhysicalBrowserYears':False,'modernDatedGeometry':False,'fixingAuthorized':False}}
# Read adjudication observations without closing any candidate.
evidence_file=pathlib.Path(__file__).resolve().parents[1]/'docs/historical-atlas-russia-owner-evidence-20261130.json'
evidence=json.loads(evidence_file.read_text(encoding='utf-8'))
for row in evidence['observations']:
    if row['id'] in findings:
        findings[row['id']]['historicalAssessment']=row
period_rows=[]
for period in scope['auditPeriods']:
    lo,hi=period['from'],period['to']
    yy=[y for y in years if lo<=y<=hi]
    scoped=[r for r in regional_records if r['from']<=hi and r['to']>=lo]
    open_rows=[r for r in findings.values() if r['from']<=hi and r['to']>=lo]
    period_rows.append({**period,'yearsScreened':len(yy),'reviewUnits':len(scoped),'yearRevisionOccurrences':sum(year_counts[y] for y in yy),'openCandidates':len(open_rows),'historicalReviewComplete':False})
assert sum(p['yearsScreened'] for p in period_rows)==len(years)
ledger['periodCoverage']=period_rows
print('RUSSIA_PERIOD_DISCOVERY '+json.dumps(period_rows,ensure_ascii=False))
out.with_name('russia-discovery-ledger.json').write_text(json.dumps(ledger,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
# Distinguish aliases and fragment-sized matches from absent contours without closing any candidate.
triage = defaultdict(list)
for row in ledger['findings']:
    if row['kind'] != 'archive-identity-unmatched': continue
    observation = row['observations'][-1]
    matches = observation.get('bestSpatialCandidates',[])
    best = matches[0] if matches else {}
    if observation.get('status')=='excluded': category='excluded-archive-geometry'
    elif not matches: category='no-spatial-intersection'
    elif best.get('iou',0)>=0.85: category='strong-spatial-name-disagreement'
    elif best.get('archiveFraction',0)>=0.85: category='archive-fragment-or-containment'
    else: category='partial-spatial-overlap'
    triage[category].append({'id':row['id'],'key':row['key'],'year':row['from'],'best':best,'retrospectiveAlias':observation.get('retrospectiveAliasWithoutEffectiveMatch',False)})
triage_report={'notice':'Classification only. All candidates retained; not a boundary or identity verdict.','counts':{k:len(v) for k,v in triage.items()},'groups':dict(triage)}
out.with_name('russia-archive-triage.json').write_text(json.dumps(triage_report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('RUSSIA_ARCHIVE_TRIAGE '+json.dumps(triage_report['counts'],ensure_ascii=False))
for row in ledger['findings']:
    if row['kind'] in ('expected-owner-missing','transition-mismatch','multiple-political-owners'):
        print('RUSSIA_OWNER_FINDING '+json.dumps(row,ensure_ascii=False))
print('RUSSIA_ARCHIVE_SCOPE '+json.dumps({'snapshots':len(archive_region_indices),'archiveFeaturesInRegions':sum(map(len,archive_region_indices.values()))},ensure_ascii=False))
overlap_groups = defaultdict(list)
for row in ledger['findings']:
    if row['kind'] != 'multiple-political-owners': continue
    observation = row['observations'][-1]
    key = tuple(sorted(observation.get('owners',[])))
    overlap_groups[key].append({'id':row['id'],'anchor':row['key'],'from':row['from'],'to':row['to']})
overlap_report=[{'owners':list(k),'observations':v,'count':len(v)} for k,v in sorted(overlap_groups.items(),key=lambda item:(-len(item[1]),item[0]))]
out.with_name('russia-overlap-groups.json').write_text(json.dumps({'notice':'Grouping only; shared titles do not prove a single cause. All observations retained.','groups':overlap_report},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('RUSSIA_OVERLAP_GROUPS '+json.dumps([{'owners':r['owners'],'count':r['count']} for r in overlap_report],ensure_ascii=False))
print('RUSSIA_DISCOVERY_SUMMARY '+json.dumps({'counts':ledger['counts'],'byKind':ledger['byKind'],'completionGates':ledger['completionGates']},ensure_ascii=False))
print('RUSSIA_FINLAND_TRACE '+json.dumps({str(y):{a:sorted(annual[y][a]) for a in ['helsinki','tampere','jyvaskyla','kuopio','viipuri','sortavala','petsamo','hamina','helsinki-un']} for y in [1809,1815,1914,1916,1917,1918,1920,1938,1939,1940,1944,1945,1947]},ensure_ascii=False))
report = {'notice': scope['notice'], 'years': len(years), 'from': manifest['from'], 'to': manifest['to'], 'anchors': len(anchors), 'regionalRecordCount': len(regional_records), 'yearAnchorChecks': len(years)*len(anchors), 'transitionChecks': checks, 'namedUnionComparisons': archive, 'browserSourceIndices': sorted(browser), 'traces': traces, 'regionalRecords': regional_records, 'unverifiedYears': [2025,2026]}
out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'years':len(years),'anchors':len(anchors),'regionalRecords':len(regional_records),'transitionChecks':checks,'namedUnionComparisons':[{k:r[k] for k in ('year','archiveName','iou','status','archivePolygonCount','atlasPolygonCount')} for r in archive],'browserSourceIndices':sorted(browser)},ensure_ascii=False))
