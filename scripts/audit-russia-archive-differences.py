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
keys = {(r['from'],r['key']):r['id'] for r in ledger['findings'] if r['kind']=='archive-union-disagreement'}
groups = [(s,r,keys[(s['year'],r['archiveName'])]) for s in geos['snapshots'] for r in s['namedUnionComparisons'] if (s['year'],r['archiveName']) in keys]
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
        row={'id':ident,'year':s['year'],'name':r['archiveName'],'status':'open-difference-localized','iou':r['iou'],'atlasRevisionIds':r['atlasRevisionIds'],'archiveIndices':r['archiveIndices'],'archiveOnly':summary(old.difference(new)),'atlasOnly':summary(new.difference(old))}
    except (GEOSException, ValueError, IndexError) as err:
        row={'id':ident,'year':s['year'],'name':r['archiveName'],'status':'uncomparable','reason':str(err)}
        print('RUSSIA_LOCALIZATION_EXCEPTION '+json.dumps(row,ensure_ascii=False))
    rows.append(row)
    if r['archiveName']=='Russian Empire' or (r['archiveName']=='Japan' and s['year']>=1992):
        print('RUSSIA_LOCALIZED_DIFFERENCE '+json.dumps(row,ensure_ascii=False))
missing=set(keys.values())-{r['id'] for r in rows}
report={'notice':'Equal-area EPSG:6933 diagnostic; coordinates and difference components do not certify which source is correct. No candidate is closed.','counts':{'requested':len(keys),'localized':sum(r['status']=='open-difference-localized' for r in rows),'uncomparable':sum(r['status']=='uncomparable' for r in rows),'notReproduced':len(missing)},'notReproducedIds':sorted(missing),'findings':rows}
(root/'russia-archive-differences.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('RUSSIA_LOCALIZED_SUMMARY '+json.dumps(report['counts']))
