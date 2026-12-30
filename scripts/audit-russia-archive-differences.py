"""Locate archive-only and atlas-only areas for all scoped named-union findings.
Diagnostic differences are NOT instructions to replace the atlas with archival data.
"""
import hashlib
import json
import pathlib
import sys
from collections import defaultdict
from pyproj import Transformer
from shapely import transform
from shapely.errors import GEOSException
import math
from shapely.ops import unary_union
from importlib.util import spec_from_file_location, module_from_spec
# The existing standalone audit has a hyphenated filename, not a Python module name.
spec = spec_from_file_location('atlas_geometry_diagnostics', pathlib.Path(__file__).with_name('audit-historical-unique-geometries.py'))
assert spec is not None and spec.loader is not None
geometry_module = module_from_spec(spec)
spec.loader.exec_module(geometry_module)
diagnostic_geometry = geometry_module.diagnostic_geometry
polygons = geometry_module.polygons

root, archive = map(pathlib.Path, sys.argv[1:3])
read = lambda p: json.loads(p.read_text(encoding='utf-8'))
ledger = read(root/'russia-discovery-ledger.json')
geos = read(root/'unique-geometry-audit.json')
manifest = read(root/'manifest.json')
findings = [r for r in ledger['findings'] if r['kind']=='archive-union-disagreement']
keys = {(r['from'],r['key']):r['id'] for r in findings}
assert len(keys)==len(findings) and len(set(keys.values()))==len(findings)
assert all(r['from']==r['to'] and r['status']=='open-candidate' for r in findings)
by_id = {r['id']:r for r in findings}
snapshots = {s['year']:s for s in geos['snapshots']}
assert len(snapshots)==len(geos['snapshots'])
groups = [(s,r,keys[(s['year'],r['archiveName'])]) for s in geos['snapshots'] for r in s['namedUnionComparisons'] if (s['year'],r['archiveName']) in keys]
assert len({ident for _,_,ident in groups})==len(groups), 'Duplicate archive union comparison'
wanted = {gid for _,r,_ in groups for gid in r['atlasGeometryIds']}
geom = {}
for block in manifest['blocks']:
    data=(root/block['file']).read_bytes()
    assert hashlib.sha256(data).hexdigest()==block['sha256']
    for gid,raw in json.loads(data)['geometries'].items():
        if gid in wanted and gid not in geom:
            geom[gid] = diagnostic_geometry(raw)[0]
assert set(geom)==wanted
inverse=Transformer.from_crs('EPSG:6933','EPSG:4326',always_xy=True)
def summary(g):
    parts=sorted((p for p in polygons(g) if not p.is_empty and p.area>0),key=lambda p:p.area,reverse=True)
    out=[]
    for p in parts[:12]:
        # Inverse-project the point computed in the equal-area CRS, rather than
        # asking GEOS for a representative point of the inverse-projected ring.
        q=transform(p,inverse.transform,interleaved=False)
        point=transform(p.representative_point(),inverse.transform,interleaved=False)
        bounds=list(q.bounds)
        coords=list(point.coords[0]) if not point.is_empty else []
        if not bounds or not all(math.isfinite(v) for v in bounds+coords) or not coords:
            out.append({'areaKm2':round(p.area/1e6,2),'coordinateStatus':'unavailable'})
            continue
        out.append({'areaKm2':round(p.area/1e6,2),'bounds':[round(v,4) for v in bounds],'representativePoint':[round(v,4) for v in coords]})
    return {'totalKm2':round(g.area/1e6,2),'componentCount':len(parts),'largestComponents':out}
assert summary(geometry_module.shape({'type':'Polygon','coordinates':[]}))=={'totalKm2':0.0,'componentCount':0,'largestComponents':[]}
rows=[]
cached={}
for s,r,ident in groups:
    if s['file'] not in cached:
        data=(archive/s['file']).read_bytes()
        assert hashlib.sha256(data).hexdigest()==s['sha256']
        cached[s['file']]=json.loads(data)['features']
    features=cached[s['file']]
    a=[diagnostic_geometry(features[i]['geometry'])[0] for i in r['archiveIndices']]
    b=[geom[g] for g in r['atlasGeometryIds']]
    if any(g is None for g in a+b) or not a or not b:
        rows.append({'id':ident,'year':s['year'],'name':r['archiveName'],'status':'uncomparable','reason':'Excluded or empty geometry'})
        continue
    try:
        old,new=unary_union(a),unary_union(b)
        row={'id':ident,'year':s['year'],'name':r['archiveName'],'status':'open-difference-localized','iou':r['iou'],'atlasRevisionIds':r['atlasRevisionIds'],'archiveIndices':r['archiveIndices'],'atlasGeometryIds':r['atlasGeometryIds'],'archiveOnly':summary(old.difference(new)),'atlasOnly':summary(new.difference(old))}
    except (GEOSException, ValueError, IndexError) as err:
        row={'id':ident,'year':s['year'],'name':r['archiveName'],'status':'uncomparable','reason':str(err)}
        print('RUSSIA_LOCALIZATION_EXCEPTION '+json.dumps(row,ensure_ascii=False))
    rows.append(row)
    if r['archiveName']=='Russian Empire' or (r['archiveName']=='Japan' and s['year']>=1992):
        print('RUSSIA_LOCALIZED_DIFFERENCE '+json.dumps(row,ensure_ascii=False))
missing=set(keys.values())-{r['id'] for r in rows}
# Seed-only findings remain open even if the current year-effective title
# no longer matches an archival name. Record the observed absence, not a
# fabricated geometry comparison. A missing current observation or snapshot
# is still an error: all current disagreements must have a localization row.
for ident in sorted(missing):
    finding=by_id[ident]
    year,name=finding['from'],finding['key']
    observations=finding['observations']
    if len(observations)!=1 or 'earlierObservation' not in observations[0]:
        raise ValueError(f'Current archive union missing: {ident}')
    observation=observations[0]
    previous=observation['earlierObservation']
    if (not isinstance(observation.get('workflowRun'),int) or previous.get('year')!=year
            or previous.get('archiveName')!=name or previous.get('status')!='named-union-disagreement'
            or snapshots.get(year) is None):
        raise ValueError(f'Unverifiable historical archive union: {ident}')
    current=snapshots[year]
    if any(r['archiveName']==name for r in current['namedUnionComparisons']):
        raise ValueError(f'Current archive union was not localized: {ident}')
    archive_rows=[r for r in current['rows'] if r['archiveName']==name]
    if not archive_rows:
        raise ValueError(f'Current archive name missing from snapshot: {ident}')
    if current['file'] not in cached:
        data=(archive/current['file']).read_bytes()
        assert hashlib.sha256(data).hexdigest()==current['sha256']
        cached[current['file']]=json.loads(data)['features']
    features=cached[current['file']]
    assert all(0<=r['archiveIndex']<len(features) and
               str((features[r['archiveIndex']].get('properties') or {}).get('NAME') or '')==name
               for r in archive_rows), f'Archive snapshot name witness differs: {ident}'
    rows.append({'id':ident,'year':year,'name':name,'status':'not-reproduced-seed',
                 'reason':'Current snapshot has the archive name but no same-effective-name union; earlier disagreement remains open.',
                 'earlierObservation':previous,'workflowRun':observation['workflowRun'],
                 'currentSnapshot':{'file':current['file'],'sha256':current['sha256'],
                                    'archiveRows':archive_rows}})
assert len(rows)==len(findings) and {r['id'] for r in rows}==set(keys.values())
report={'notice':'Equal-area EPSG:6933 diagnostic; coordinates and difference components do not certify which source is correct. No candidate is closed.','counts':{'requested':len(keys),'localized':sum(r['status']=='open-difference-localized' for r in rows),'uncomparable':sum(r['status']=='uncomparable' for r in rows),'notReproduced':len(missing)},'notReproducedIds':sorted(missing),'findings':rows}
(root/'russia-archive-differences.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('RUSSIA_LOCALIZED_SUMMARY '+json.dumps(report['counts']))
