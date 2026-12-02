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
localized = unique(load('russia-archive-differences.json')['findings'], lambda r: r['id'])
units = unique(ledger['reviewUnits'], lambda r: r['id'])
if len(findings) != ledger['counts']['openCandidates'] or any(r['status'] != 'open-candidate' for r in findings.values()):
    raise ValueError('Expected immutable open discovery ledger')
if set(metadata) != {r['key'] for r in findings.values() if r['kind']=='record-metadata-review'}:
    raise ValueError('Metadata classification differs from ledger')
if set(triage) != {r['id'] for r in findings.values() if r['kind']=='archive-identity-unmatched'}:
    raise ValueError('Archive identity triage differs from ledger')
if set(localized) != {r['id'] for r in findings.values() if r['kind']=='archive-union-disagreement'}:
    raise ValueError('Archive union localization incomplete')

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
        key = [d['name'], sorted(obs['atlasGeometryIds']), d['iou'], d['archiveOnly'], d['atlasOnly']]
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
for g in groups.values():
    g['members'].sort(key=lambda r:(-r['to'],-r['from'],r['id']))
    g['latestYear'] = max(r['to'] for r in g['members'])
    g['count'] = len(g['members'])
all_members = [r['id'] for g in groups.values() for r in g['members']]
if len(all_members) != len(set(all_members)) or set(all_members) != set(findings):
    raise ValueError('Work grouping lost or duplicated findings')
by_kind = {kind:{'findings':sum(g['count'] for g in groups.values() if g['kind']==kind), 'groups':sum(g['kind']==kind for g in groups.values())} for kind in sorted(ledger['byKind'])}
if {k:v['findings'] for k,v in by_kind.items()} != ledger['byKind']:
    raise ValueError('Work grouping kind totals differ')
report = {'notice':'Research grouping only. Shared keys do not prove historical equivalence or justify closing any candidate.', 'sourceSha256':ledger['sourceSha256'], 'counts':{'findings':len(findings),'groups':len(groups),'closed':0}, 'byKind':by_kind, 'groups':sorted(groups.values(),key=lambda g:(-g['latestYear'],g['kind'],-g['count'],g['id']))}
target.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('RUSSIA_RESEARCH_GROUPS '+json.dumps({'counts':report['counts'],'byKind':by_kind},ensure_ascii=False))
