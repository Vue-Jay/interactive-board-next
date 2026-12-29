#!/usr/bin/env python3
"""Read-only evidence: Bukhara/Khiva protectorates and early Soviet republics.
Usage: python scripts/audit-russia-central-asia-protectorates-1897.py HEIDATA_SHAPE_DIR BASELINE_ATLAS OUTPUT_DIR
Inputs: public CC BY 4.0 Sablin et al., Transcultural Empire, DOI 10.11588/DATA/10064 v3.1.
Do not apply these one-date external polygons to annual packs. Test point evidence
through the historical windows separately; only 1897 is geometrically modelled.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import shapely
from shapely.geometry import shape, Point, mapping
from shapely.ops import unary_union

SOURCE_SHA='fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'
FILES={
 'cpg':(2082,'3ad3031f5503a4404af825262ee8232cc04d4ea6683d42c5dd0a2f2a27ac9824'),
 'dbf':(2083,'7735b81cc1229b8bfb25d7c44f5dec8235d7a64088993e3815073af4df15516c'),
 'prj':(2084,'a02a27b1d1982c8516d83398e85a3c8b1aef1713c13ef4d84d7bde17430c07c4'),
 'shp':(2087,'0971fe115f1e8d74770d96d40dad6c197cc77a8b46f7b0c48be4f6ce2f76ae3a'),
 'shx':(2088,'52f869b744ada72954560740dcd80b112b87cc28aac0e38169e1212bd6fe4bbd')
}
ANCHORS={'Bukhara':(64.42,39.77),'Khiva':(60.36,41.38)}
TOL=1e-8

def sha(x): return hashlib.sha256(x).hexdigest()
def wkbhash(g): return sha(shapely.to_wkb(g.normalize(),byte_order=1,output_dimension=2))
def valid(g):
 assert g.geom_type in ('Polygon','MultiPolygon') and not g.is_empty and g.is_valid and g.area>0
 return g

def main():
 p=argparse.ArgumentParser(description=__doc__)
 for s in ('shape_dir','baseline','out'): p.add_argument(s,type=Path)
 a=p.parse_args()
 for suffix,(_,digest) in FILES.items():
  path=a.shape_dir/('1897RussianEmpire.'+suffix)
  assert sha(path.read_bytes())==digest,f'Changed source {suffix}'
 with tempfile.TemporaryDirectory(prefix='central-asia-1897-gis-') as tmp:
  target=Path(tmp)/'protectorates.geojson'
  subprocess.run(['ogr2ogr','-f','GeoJSON','-where',"NAMEENG IN ('Bukhara emirate','Khiva khanate')",'-select','NAMERUS,NAMEENG','-t_srs','EPSG:4326','-lco','COORDINATE_PRECISION=8',str(target),str(a.shape_dir/'1897RussianEmpire.shp')],check=True)
  records=json.loads(target.read_text())['features']
 assert len(records)==2
 external={f['properties']['NAMEENG'].split()[0]:valid(shape(f['geometry'])) for f in records}
 assert set(external)==set(ANCHORS)
 assert external['Bukhara'].intersection(external['Khiva']).area<TOL
 for name,g in external.items():
  assert g.covers(Point(*ANCHORS[name]))
  assert not g.covers(Point(*ANCHORS['Khiva' if name=='Bukhara' else 'Bukhara']))
 manifest_data=(a.baseline/'manifest.json').read_bytes();manifest=json.loads(manifest_data)
 assert manifest['source']['sha256']==SOURCE_SHA
 cache={};geom_cache={}
 def year_rows(y):
  block=next(b for b in manifest['blocks'] if b['from']<=y<=b['to'])
  if block['file'] not in cache:
   data=(a.baseline/block['file']).read_bytes();assert sha(data)==block['sha256'] and len(data)==block['bytes']
   cache[block['file']]=json.loads(data)
  pack=cache[block['file']]
  def geometry(r):
   if r['geometryId'] not in geom_cache: geom_cache[r['geometryId']]=shape(pack['geometries'][r['geometryId']])
   return geom_cache[r['geometryId']]
  return [(r,geometry(r)) for r in pack['records'] if r['from']<=y<=r['to'] and r['role']=='polity' and r['geometryStatus']=='candidate']
 def record(r): return {k:r[k] for k in ('sourceIndex','sourceName','sourceFrom','sourceTo','geometryId')}
 annual=[];missing={'Bukhara':0,'Khiva':0};soviet_point_omissions=0;year_data={}
 for y in range(1867,1926):
  polities=year_rows(y);year_data[y]=polities
  owners={n:[record(r) for r,g in polities if g.covers(Point(*coord))] for n,coord in ANCHORS.items()}
  for n,start in [('Bukhara',1869),('Khiva',1874)]:
   if start<=y<=1916:
    assert [r['sourceName'] for r in owners[n]]==['Russian Empire'],(y,n,owners[n])
    missing[n]+=1
  if 1921<=y<=1923:
   for n in ANCHORS:
    assert len(owners[n])==1 and owners[n][0]['sourceName'] in ('Republics of the Soviet Union','Union of Soviet Socialist Republics'),(y,n,owners[n])
    soviet_point_omissions+=1
  annual.append({'year':y,'owners':owners})
 assert missing=={'Bukhara':48,'Khiva':43} and soviet_point_omissions==6
 # Contemporary 1897 candidate cuts are limited to the existing imperial
 # polygon. The part overlapping Afghanistan is *not* transferred.
 base=year_data[1897];(imperial,ig),=[(r,g) for r,g in base if r['sourceName']=='Russian Empire'];valid(ig)
 assert imperial['sourceIndex']==12145 and imperial['geometryId']=='acdde8d7eb8d16da2b3a6c911b956b6d3d58ad03fb9509b51271580d633d276c'
 peer_overlap={};cuts={};details={}
 for n,mask in external.items():
  cut=valid(mask.intersection(ig));cuts[n]=cut
  assert cut.covers(Point(*ANCHORS[n])) and cut.difference(mask).area<TOL
  for r,g in base:
   if r['sourceIndex']==imperial['sourceIndex'] or not g.intersects(mask):continue
   cross=mask.intersection(g).area
   if cross>1e-8:peer_overlap.setdefault(n,[]).append({'owner':record(r),'sourceMaskOverlapSquareDegrees':cross})
   assert g.intersection(cut).area<TOL, (n,r['sourceIndex'])
  details[n]={'sourceAreaSquareDegrees':mask.area,'imperialCutAreaSquareDegrees':cut.area,'cutFraction':cut.area/mask.area,'outsideImperialSourceSquareDegrees':mask.difference(ig).area,'sourceWkbSha256':wkbhash(mask),'cutWkbSha256':wkbhash(cut)}
 assert cuts['Bukhara'].intersection(cuts['Khiva']).area<TOL
 assert {n:len(v) for n,v in peer_overlap.items()}=={'Bukhara':1}
 assert peer_overlap['Bukhara'][0]['owner']['sourceName']=='Emirate of Afghanistan'
 assert abs(details['Bukhara']['outsideImperialSourceSquareDegrees']-0.27585)<1e-5
 assert details['Khiva']['outsideImperialSourceSquareDegrees']<TOL
 corrected=valid(ig.difference(unary_union(list(cuts.values()))))
 union_error=ig.symmetric_difference(unary_union([corrected,*cuts.values()])).area
 assert union_error<TOL and all(corrected.intersection(g).area<TOL for g in cuts.values())
 # The old Khiva geometry is literally reused in 1918/19; Bukhara almost
 # reproduces its earlier source, neither later outline is independent proof.
 stale=[]
 for n,raw_name,earlier in [('Khiva','Khanate of Khiva',1872),('Bukhara','Emirate of Bukhara',1867)]:
  (old,og),=[(r,g) for r,g in year_data[earlier] if r['sourceName']==raw_name]
  for y in (1918,1919):
   (new,ng),=[(r,g) for r,g in year_data[y] if r['sourceName']==raw_name]
   if n=='Khiva': assert old['geometryId']==new['geometryId'] and og.equals(ng)
   stale.append({'polity':n,'earlierYear':earlier,'earlierRecord':record(old),'laterYear':y,'laterRecord':record(new),'equalGeometryId':old['geometryId']==new['geometryId'],'oldLaterIoU':og.intersection(ng).area/og.union(ng).area,'dated1897LaterIoU':external[n].intersection(ng).area/external[n].union(ng).area})
 fs=[]
 def feature(name,g,kind):
  return {'type':'Feature','properties':{'id':name,'kind':kind,'year':1897,'normalizedWkbSha256':wkbhash(g),'source':'https://doi.org/10.11588/DATA/10064','license':'CC BY 4.0','attribution':'Sablin, Kuchinskiy, Korobeinikov, Mikhaylov, Kudinov, Kitaeva, Aleksandrov, Zimina, Zhidkov (2015), Transcultural Empire, HeiDATA v3.1, DOI 10.11588/DATA/10064','derivation':'selected record; transformed/rounded EPSG:4326, GEOS normalize'+(' and intersect existing Cliopatria Russian Empire polygon, not applied' if kind=='unapplied-dependent-polity-candidate' else '')},'geometry':mapping(g.normalize())}
 for n in ('Bukhara','Khiva'):
  fs.extend([feature(n+'-1897-source',external[n],'dated-independent-academic-gis'),feature(n+'-1897-cut',cuts[n],'unapplied-dependent-polity-candidate')])
 geo=(json.dumps({'type':'FeatureCollection','features':fs},ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode()
 a.out.mkdir(parents=True,exist_ok=True)
 (a.out/'historical-atlas-russia-central-asia-1897-candidate-20261230.geojson').write_bytes(geo)
 report={'schemaVersion':1,'mode':'offline evidence only; no atlas geometry changed','baseManifestSha256':sha(manifest_data),'cliopatriaSha256':SOURCE_SHA,'externalSource':{'doi':'https://doi.org/10.11588/DATA/10064','version':'3.1','license':'CC BY 4.0','files':{s:{'fileId':i,'sha256':h} for s,(i,h) in FILES.items()},'gdal':subprocess.check_output(['ogr2ogr','--version'],text=True).strip(),'shapely':shapely.__version__,'geos':shapely.geos_version_string},'anchorProbesLonLat':ANCHORS,'annualPointObservations':annual,'annualStatesInspected':len(annual),'confirmedImperialPointYearOmissions':missing,'confirmedEarlySovietPointYearOmissions1921Through1923':soviet_point_omissions,'datedGeometryDryRun1897':{'imperialSource':record(imperial),'candidatePolities':details,'untransferredThirdOwnerOverlap':peer_overlap,'candidateImperialGeometryWkbSha256':wkbhash(corrected),'combinedTerritorySymmetricDifferenceSquareDegrees':union_error},'staleSourceComparisons':stale,'geometryEvidenceFileSha256':sha(geo),'actualGeometryCardsChanged':0,'territorialFindingsClosed':0}
 (a.out/'historical-atlas-russia-central-asia-1897-receipt-20261230.json').write_text(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False)+'\n')
 print(json.dumps({k:report[k] for k in ('annualStatesInspected','confirmedImperialPointYearOmissions','confirmedEarlySovietPointYearOmissions1921Through1923','geometryEvidenceFileSha256','actualGeometryCardsChanged','territorialFindingsClosed')},ensure_ascii=False))

if __name__=='__main__':main()
