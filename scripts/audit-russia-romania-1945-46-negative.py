#!/usr/bin/env python3
"""Read-only comparator; no external geometry is included in the repository.
Usage: CShapes-2.0.zip TIMELINE_DIR OUTPUT.json; requires GDAL and Shapely.
The CShapes 2.0 licence is CC BY-NC-SA 4.0, unlike Cliopatria CC BY 4.0.
"""
import hashlib,json,subprocess,sys,tempfile,zipfile
from pathlib import Path
from shapely.geometry import shape,Point

C_SHAPES='7048e08742648c8ed5a99454bba17de845746e90035c23d5efcf6d1751f3deb6'
SOURCE='fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'

def sha(raw):return hashlib.sha256(raw).hexdigest()
def main():
 archive,root,out=map(Path,sys.argv[1:]);assert sha(archive.read_bytes())==C_SHAPES,'CShapes bytes changed'
 with tempfile.TemporaryDirectory() as td:
  t=Path(td)
  with zipfile.ZipFile(archive)as z:
   for e in ('dbf','shp','shx','prj'):
    n=f'CShapes-2.0.{e}';(t/n).write_bytes(z.read(n))
  p=t/'selected.geojson';subprocess.run(['ogr2ogr','-f','GeoJSON','-where',"cntry_name='Rumania'",'-lco','COORDINATE_PRECISION=8',str(p),str(t/'CShapes-2.0.shp')],check=True)
  ext=json.load(open(p))
 rows=ext['features'];assert len(rows)==11
 (r,)=tuple(f for f in rows if f['properties']['gwsdate']<='1945-12-31'<=f['properties']['gwedate'])
 dates=[r['properties']['gwsdate'],r['properties']['gwedate']];assert dates==['1940-09-07','2019-12-31']
 g=shape(r['geometry']);assert g.is_valid and g.covers(Point(23.59,46.77))
 assert g.covers(Point(26.10,44.43))
 mraw=(root/'manifest.json').read_bytes();m=json.loads(mraw);assert m['source']['sha256']==SOURCE
 cache={}
 def year(y):
  b=next(b for b in m['blocks']if b['from']<=y<=b['to']);raw=(root/b['file']).read_bytes();assert sha(raw)==b['sha256']
  p=cache.setdefault(b['file'],json.loads(raw));return [(r,shape(p['geometries'][r['geometryId']]))for r in p['records']if r['from']<=y<=r['to']and r['role']=='polity'and r['geometryStatus']=='candidate']
 s={};yy={}
 for y,i in ((1945,12966),(1946,13004),(1947,13029)):
  a=year(y);(rec,ss),=tuple((v,k)for v,k in a if v['sourceIndex']==i);s[y]=ss;yy[y]=a
  if y<1947:
   assert not any('romania'in v['sourceName'].lower()for v,k in a)
   assert all(ss.covers(Point(*xy))for xy in [(26.10,44.43),(37.62,55.75),(25.94,48.29)])
   assert abs(g.intersection(ss).area-27.314582659542427)<1e-8
   assert abs(g.difference(ss).area-.18402838467557725)<1e-8
 (rr,rom47),=tuple((v,k)for v,k in yy[1947]if v['sourceIndex']==13049)
 metrics={'comparisonAreaSquareDegrees':g.area,'comparisonInsideUSSR1945':g.intersection(s[1945]).area,'comparisonInsideUSSR1946':g.intersection(s[1946]).area,'sourceRomania1947UnionIoU':g.intersection(rom47).area/g.union(rom47).area,'sourceRomania1947SymmetricDifferenceSquareDegrees':g.symmetric_difference(rom47).area,'comparisonMissingFromUSSR1945':g.difference(s[1945]).area,'comparisonMissingFromUSSR1946':g.difference(s[1946]).area,'sourceRomania1947YugoslavOverlap1945':rom47.intersection(next(k for v,k in yy[1945]if v['sourceIndex']==12947)).area}
 assert abs(metrics['sourceRomania1947UnionIoU']-.9680904354023285)<1e-8;assert abs(metrics['sourceRomania1947SymmetricDifferenceSquareDegrees']-.8933159597375536)<1e-8
 assert abs(metrics['sourceRomania1947YugoslavOverlap1945']-.005277997174326773)<1e-8
 receipt={'status':'not-applied','manifestSha256':sha(mraw),'sourceSha256':SOURCE,'comparator':{'dataset':'CShapes 2.0','source':'https://icr.ethz.ch/data/cshapes/','archiveSha256':C_SHAPES,'license':'CC BY-NC-SA 4.0','dates':dates,'coversClujThroughoutInterval':True},'metrics':metrics,'gateFailures':['noncommercial share-alike comparator, no redistribution into application','same outline 1940-09-07 through 2019-12-31 does not separate March 1945 restoration of administration in Northern Transylvania','1947 source outline is a different year and intersects 1945 Yugoslavia; no temporal backfill'],'changedGeometryCount':0,'closedTerritorialFindings':0}
 out.write_text(json.dumps(receipt,indent=2,ensure_ascii=False)+'\n');print(json.dumps(receipt,ensure_ascii=False))
if __name__=='__main__':main()
