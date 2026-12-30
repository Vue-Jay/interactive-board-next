#!/usr/bin/env python3
"""Group immutable discovery findings for research only; never change statuses.
Usage: python scripts/group-russia-discovery-work.py PACK_DIR_OR_ARTIFACT_ZIP OUT_JSON
"""
import collections
import hashlib
import json
import pathlib
import sys
import zipfile

source, target = map(pathlib.Path, sys.argv[1:3])
archive = zipfile.ZipFile(source) if source.is_file() else None

def load(name):
    if archive:
        paths = [p for p in archive.namelist() if p.endswith('/'+name) or p == name]
        if len(paths) != 1:
            raise ValueError(f'Expected one artifact entry: {name}')
        return json.loads(archive.read(paths[0]))
    return json.loads((source/name).read_text(encoding='utf-8'))

def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))

def unique(rows, key):
    result = {key(r): r for r in rows}
    if len(result) != len(rows):
        raise ValueError('Duplicate diagnostic identity')
    return result

ledger = load('russia-discovery-ledger.json')
findings = unique(ledger['findings'], lambda r: r['id'])
metadata = unique(load('russia-metadata-classification.json')['results'], lambda r: r['id'])
triage_rows = load('russia-archive-triage.json')['groups']
triage = unique([dict(r, category=k) for k, rows in triage_rows.items() for r in rows], lambda r: r['id'])
localization_report = load('russia-archive-differences.json')
localized = unique(localization_report['findings'], lambda r: r['id'])
units = unique(ledger['reviewUnits'], lambda r: r['id'])
if len(findings) != ledger['counts']['openCandidates'] or any(r['status'] != 'open-candidate' for r in findings.values()):
    raise ValueError('Expected immutable open discovery ledger')
if set(metadata) != {r['key'] for r in findings.values() if r['kind']=='record-metadata-review'}:
    raise ValueError('Metadata classification differs from ledger')
if set(triage) != {r['id'] for r in findings.values() if r['kind']=='archive-identity-unmatched'}:
    raise ValueError('Archive identity triage differs from ledger')
if set(localized) != {r['id'] for r in findings.values() if r['kind']=='archive-union-disagreement'}:
    raise ValueError('Archive union localization incomplete')
localization_statuses = collections.Counter(r['status'] for r in localized.values())
if set(localization_statuses)-{'open-difference-localized','uncomparable','not-reproduced-seed'}:
    raise ValueError('Unknown archive union localization status')
not_reproduced = {r['id'] for r in localized.values() if r['status']=='not-reproduced-seed'}
if (localization_report['counts'] != {'requested':len(localized),
        'localized':localization_statuses['open-difference-localized'],
        'uncomparable':localization_statuses['uncomparable'],
        'notReproduced':len(not_reproduced)}
        or localization_report['notReproducedIds'] != sorted(not_reproduced)):
    raise ValueError('Archive union localization status totals differ')
geometry_snapshots = unique(load('unique-geometry-audit.json')['snapshots'], lambda s: s['year'])
for ident,d in localized.items():
    r=findings[ident]
    if (d['name'],d['year']) != (r['key'],r['from']) or r['from']!=r['to']:
        raise ValueError(f'Archive union identity differs: {ident}')
    if d['status']=='not-reproduced-seed':
        # Preserve the specific earlier observation. No missing current
        # finding may be converted into a seed-only row to pass this gate.
        observed=r['observations']
        current=d.get('currentSnapshot',{})
        snapshot=geometry_snapshots.get(d['year'],{})
        actual_archive_rows=[row for row in snapshot.get('rows',[]) if row['archiveName']==d['name']]
        if (len(observed)!=1 or observed[0].get('earlierObservation')!=d.get('earlierObservation')
                or observed[0].get('workflowRun')!=d.get('workflowRun')
                or not current.get('file') or not current.get('sha256') or not current.get('archiveRows')
                or current['file']!=snapshot.get('file') or current['sha256']!=snapshot.get('sha256')
                or current['archiveRows']!=actual_archive_rows
                or any(row['archiveName']==d['name'] for row in snapshot.get('namedUnionComparisons',[]))
                or d.get('earlierObservation',{}).get('status')!='named-union-disagreement'
                or any(k in d for k in ('iou','archiveOnly','atlasOnly','atlasGeometryIds'))):
            raise ValueError(f'Invalid historical-only localization: {ident}')
    elif d['status']=='uncomparable' and not d.get('reason'):
        raise ValueError(f'Missing uncomparable reason: {ident}')
    elif d['status']=='open-difference-localized':
        required=('atlasGeometryIds','iou','archiveOnly','atlasOnly')
        if any(k not in d for k in required) or not d['atlasGeometryIds']:
            raise ValueError(f'Missing comparable archive union evidence: {ident}')
        latest=r['observations'][-1]
        if 'atlasGeometryIds' in latest and sorted(latest['atlasGeometryIds'])!=sorted(d['atlasGeometryIds']):
            raise ValueError(f'Archive union geometry IDs differ: {ident}')

groups = {}
for r in findings.values():
    kind = r['kind']
    obs = r['observations'][-1]
    if kind == 'record-metadata-review':
        m = metadata[r['key']]
        # Shared name research; each independent identity and date stays open.
        key = [m['sourceName'], m['name'], m['role'], units[r['key']]['geometryStatus'], sorted({(s['category'],s['visible']) for s in m['spans']})]
    elif kind == 'archive-identity-unmatched':
        t = triage[r['id']]
        best = t.get('best') or {}
        key = [t['category'], t['key'][0], best.get('entityId'), best.get('name')]
        # An unnamed archival fragment has no shared identity merely because
        # every other unnamed fragment also has an empty name.
        if not str(t['key'][0] or '').strip():
            key.append(r['id'])
    elif kind == 'archive-union-disagreement':
        d = localized[r['id']]
        # Repeated metrics and geometry IDs indicate a shared diagnostic signature,
        # not equality of external source polygons or a common historical error.
        if d['status']=='open-difference-localized':
            key = [d['name'], sorted(d['atlasGeometryIds']), d['iou'], d['archiveOnly'], d['atlasOnly']]
        else:
            # Without current comparable metrics, never merge candidates on
            # an inferred geometric signature. Retain each stable identity.
            key = [d['status'],d['name'],r['id']]
    elif kind == 'multiple-political-owners':
        key = sorted(obs['owners'])
    elif kind == 'expected-owner-missing':
        evidence = obs.get('earlierObservation', obs)
        key = [r['key'], evidence.get('rule',{}).get('pattern'), evidence.get('observed', evidence.get('owners'))]
    else:
        key = [r['id']]
    signature = canonical([kind,key])
    gid = hashlib.sha256(signature.encode()).hexdigest()
    group = groups.setdefault(gid, {'id':gid, 'kind':kind, 'researchKey':key, 'members':[]})
    group['members'].append({'id':r['id'],'key':r['key'],'from':r['from'],'to':r['to'],'status':r['status']})
def work_lane(g):
    kind, key = g['kind'], g['researchKey']
    if kind == 'record-metadata-review':
        categories = {entry[0] for entry in key[-1]}
        if 'visible-russian-label-missing' in categories:
            return 'localization-missing-in-some-years'
        if 'rejected-provenance' in categories:
            return 'rejected-source-provenance'
        return 'existing-label-needs-historical-review'
    if kind == 'archive-identity-unmatched':
        return 'archive-identity-'+key[0]
    if kind == 'archive-union-disagreement':
        return {'not-reproduced-seed':'archive-boundary-historical-only','uncomparable':'archive-boundary-uncomparable'}.get(key[0],'archive-boundary-comparison')
    if kind in ('expected-owner-missing','multiple-political-owners','transition-mismatch'):
        return 'political-authority-and-transition'
    if kind == 'dated-geometry-not-certified':
        return 'dated-source-gap'
    return 'other-diagnostic-review'

lanes = collections.defaultdict(lambda: {'findings':0,'groups':0,'preliminaryAssessed':0})
for g in groups.values():
    g['members'].sort(key=lambda r:(-r['to'],-r['from'],r['id']))
    g['latestYear'] = max(r['to'] for r in g['members'])
    g['count'] = len(g['members'])
    g['workLane'] = work_lane(g)
    g['preliminaryAssessed'] = sum('historicalAssessment' in findings[r['id']] for r in g['members'])
    lane = lanes[g['workLane']]
    lane['findings'] += g['count']
    lane['groups'] += 1
    lane['preliminaryAssessed'] += g['preliminaryAssessed']
all_members = [r['id'] for g in groups.values() for r in g['members']]
if len(all_members) != len(set(all_members)) or set(all_members) != set(findings):
    raise ValueError('Work grouping lost or duplicated findings')
by_kind = {kind:{'findings':sum(g['count'] for g in groups.values() if g['kind']==kind), 'groups':sum(g['kind']==kind for g in groups.values())} for kind in sorted(ledger['byKind'])}
if {k:v['findings'] for k,v in by_kind.items()} != ledger['byKind']:
    raise ValueError('Work grouping kind totals differ')
# Source availability is not historical acceptance. Distinguish genuinely
# absent regional drawable data from a broken browser selection.
drawable = [r for r in units.values() if r['geometryStatus']=='candidate']
zero_ranges = []
for row in sorted(ledger['annualCoverage'], key=lambda r:r['year'], reverse=True):
    y = row['year']
    if any(r['from']<=y<=r['to'] for r in drawable):
        continue
    if zero_ranges and zero_ranges[-1]['from']==y+1:
        zero_ranges[-1]['from']=y
        zero_ranges[-1]['years']+=1
    else:
        zero_ranges.append({'from':y,'to':y,'years':1})
assessed = sum('historicalAssessment' in r for r in findings.values())
if sum(v['findings'] for v in lanes.values()) != len(findings) or sum(v['groups'] for v in lanes.values()) != len(groups) or sum(v['preliminaryAssessed'] for v in lanes.values()) != assessed:
    raise ValueError('Work lane totals differ')
report = {'notice':'Research grouping only. Shared keys do not prove historical equivalence or justify closing any candidate. No-drawable years indicate a source limitation, not absence of historical communities.', 'sourceSha256':ledger['sourceSha256'], 'counts':{'findings':len(findings),'groups':len(groups),'closed':0}, 'byKind':by_kind, 'archiveUnionLocalization':dict(sorted(localization_statuses.items())), 'workLanes':dict(sorted(lanes.items())), 'preliminaryAssessed':assessed, 'sourceAvailability':{'earliestRegionalDrawableYear':min((r['from'] for r in drawable),default=None),'noRegionalDrawableYearRanges':zero_ranges}, 'groups':sorted(groups.values(),key=lambda g:(-g['latestYear'],g['kind'],-g['count'],g['id']))}
target.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('RUSSIA_RESEARCH_GROUPS '+json.dumps({'counts':report['counts'],'byKind':by_kind},ensure_ascii=False))
print('RUSSIA_RESEARCH_LANES '+json.dumps({'workLanes':report['workLanes'],'preliminaryAssessed':assessed,'sourceAvailability':report['sourceAvailability']},ensure_ascii=False))
