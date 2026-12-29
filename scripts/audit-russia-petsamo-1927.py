#!/usr/bin/env python3
"""Read-only Petsamo evidence from original Finnish SAPO 1927 coordinates.
Usage: python scripts/audit-russia-petsamo-1927.py SOURCE_TTL BASELINE_ATLAS OUTPUT_DIR
The raw geographic coordinates have no explicit geodetic datum in the literal.
They are used as long/lat cartographic *candidate* (as in ONKI Google Maps),
not as precise WGS84 demarcation. No source geometry is changed.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import shapely
from shapely.geometry import Polygon, Point, shape, mapping
from shapely.ops import unary_union

BASE_MANIFEST='a35a58631d7bc3ca845e4d4338f01a98f69b34184f4b70dc92e1d4aec75afec8'
CLIO='fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'
TTL_SHA='73e41bac970057867ffbb2a3d8ac7ab4f9a2ff346cff1a2f25fca49b6e479e23'
TTL_BLOB='4981e30a31d7d670b8c15cb925668fb51395dce1'
URI='http://www.yso.fi/onto/sapo/Petsamo(1921-1939)'
SOURCE_URL='https://raw.githubusercontent.com/rOpenGov/sorvi/main/data-raw/sapo-generation-polygons-1927.ttl'
ATTRIBUTION='FinnONTO Consortium (SAPO/Finnish Spatio-Temporal Ontology), Geological Survey of Finland digitisation of Petsamo 1927, archived ONKI download 4 August 2022; CC BY 3.0'
# No city name is attached to the two synthetic southern/central reference probes.
# Modern Nikel's approximate location is not a claim that the settlement existed in 1918.
NORTH={'Pechenga':(31.17,69.55),'Liinakhamari':(31.33,69.65),'modern-Nikel-location':(30.22,69.41)}
INLAND={'southern-corridor-probe':(29.44,68.34),'central-corridor-probe':(30.69,69.03)}
CONTROL={'Murmansk':(33.09,68.97),'Ivalo':(27.54,68.66),'Kirkenes':(30.04,69.73)}
PROBES={**NORTH,**INLAND,**CONTROL}
FIN='Republic of Finland'; SOV='Union of Soviet Socialist Republics'; SOV_PRE='Republics of the Soviet Union'; RUS='Russian Republic'; EMPIRE='Russian Empire'
TOL=1e-8

def sha(data): return hashlib.sha256(data).hexdigest()
def wkb(g): return sha(shapely.to_wkb(g.normalize(),byte_order=1,output_dimension=2))
def valid(g):
 assert g.geom_type in ('Polygon','MultiPolygon') and not g.is_empty and g.is_valid and g.area>0, (g.geom_type,g.is_valid)
 return g

def main():
 p=argparse.ArgumentParser(description=__doc__)
 for n in ('source_ttl','baseline','out'): p.add_argument(n,type=Path)
 a=p.parse_args();stored=a.source_ttl.read_bytes()
 raw=gzip.decompress(stored) if stored.startswith(b'\x1f\x8b') else stored
 assert sha(raw)==TTL_SHA,'Changed original SAPO Turtle snapshot'
 assert hashlib.sha1(f'blob {len(raw)}\0'.encode()+raw).hexdigest()==TTL_BLOB
 t=raw.decode('utf-8');assert 'Creative Commons Attribution 3.0 License' in t and 'FinnONTO Consortium' in t
 literal=re.findall(r'<'+re.escape(URI)+r'>\s+sapo:hasPolygon\s+"([^"\n]+)"',t)
 assert len(literal)==1 and t.count('sapo:hasPolygon')==1
 coords=[tuple(map(float,s.split(','))) for s in literal[0].split()]
 assert len(coords)==93 and coords[0]==coords[-1] and all(len(c)==2 and 28<c[0]<33 and 68<c[1]<71 for c in coords)
 petsamo=valid(Polygon(coords));assert abs(petsamo.area-2.948003393115006)<TOL
 for n,xy in PROBES.items():
  assert petsamo.covers(Point(*xy))==(n in NORTH or n in INLAND),n
 manifest=(a.baseline/'manifest.json').read_bytes();assert sha(manifest)==BASE_MANIFEST
 m=json.loads(manifest);assert m['source']['sha256']==CLIO
 cache={};gc={}
 def year_rows(y):
  b=next(b for b in m['blocks'] if b['from']<=y<=b['to'])
  if b['file'] not in cache:
   data=(a.baseline/b['file']).read_bytes();assert sha(data)==b['sha256'] and len(data)==b['bytes'];cache[b['file']]=json.loads(data)
  for r in cache[b['file']]['records']:
   if r['from']<=y<=r['to'] and r['role']=='polity' and r['geometryStatus']=='candidate':
    if r['geometryId'] not in gc:gc[r['geometryId']]=shape(cache[b['file']]['geometries'][r['geometryId']])
    yield r,gc[r['geometryId']]
 def record(r):return {n:r[n] for n in ('sourceIndex','sourceName','sourceFrom','sourceTo','geometryId')}
 annual=[];base=None;early_count=0;later_count=0
 transitions={1917,1918,1919,1920,1939,1940,1941,1942,1943,1944,1947}
 for y in range(1916,1949):
  rows=list(year_rows(y))
  if y==1927:base=rows
  owners={n:[record(r) for r,g in rows if g.covers(Point(*xy))] for n,xy in PROBES.items()}
  def require(n,owner):assert [r['sourceName'] for r in owners[n]]==[owner],(n,y,owners[n])
  if y==1916:
   for n in (*NORTH,*INLAND):require(n,EMPIRE)
  elif y==1917:
   for n in (*NORTH,*INLAND):require(n,RUS)
  elif 1918<=y<=1919:
   for n in NORTH:require(n,FIN);early_count+=1
   for n in INLAND:require(n,RUS)
  elif 1920<=y<=1939:
   for n in NORTH:require(n,FIN)
   for n in INLAND:
    require(n,SOV_PRE if y<=1921 else SOV)
    if y>=1921:later_count+=1
  elif y>=1945:
   for n in (*NORTH,*INLAND):require(n,SOV)
  annual.append({'year':y,'transitionOrWarControl':y in transitions,'owners':owners})
 assert early_count==6 and later_count==38 and base
 (fr,fg),=[(r,g) for r,g in base if r['sourceName']==FIN]
 (sr,sg),=[(r,g) for r,g in base if r['sourceName']==SOV]
 valid(fg);valid(sg)
 assert fr['sourceIndex']==12517 and fr['geometryId']=='49c65af2e3db510358d37fa4d047a078a86c1a29eea591451bf46c83c4eea2fb'
 assert sr['sourceIndex']==12636 and sr['geometryId']=='1261c5b01046fccc35bad2cfcf11638d7a70eb526c3f005525bc66248222c89f'
 assert fg.intersection(sg).area<TOL
 overlap=valid(petsamo.intersection(sg));parts=sorted(shapely.get_parts(overlap),key=lambda g:g.area,reverse=True)
 assert len(parts)==3 and abs(overlap.area-.6530650890846476)<TOL
 # Only large connected inland component with a substantial shared Finland edge.
 # No rebuilding coast, no Norwegian terrain, no filling source gaps.
 main=valid(parts[0]);assert main.geom_type=='Polygon' and abs(main.area-.6446202397475238)<TOL
 boundary=main.boundary.intersection(fg.boundary).length;assert abs(boundary-3.811062486834763)<TOL
 assert main.intersection(fg).area<TOL and main.difference(petsamo).area<TOL and main.difference(sg).area<TOL
 assert all(main.contains(Point(*xy)) and main.boundary.distance(Point(*xy))>.09 for xy in INLAND.values())
 foreign=[];covered=[]
 for r,g in base:
  if r['sourceIndex'] not in (fr['sourceIndex'],sr['sourceIndex']):assert not main.intersects(g),(r,'third owner contact')
  if g.intersects(petsamo):
   x=g.intersection(petsamo);covered.append(x)
   if x.area>TOL and r['sourceIndex'] not in (fr['sourceIndex'],sr['sourceIndex']):foreign.append({'record':record(r),'sourceIntersectionSquareDegrees':x.area})
 assert [x['record']['sourceName'] for x in foreign]==['Kingdom of Norway']
 uncovered=petsamo.difference(unary_union(covered)).area;assert abs(uncovered-.2832180573960694)<TOL
 newf=valid(fg.union(main));news=valid(sg.difference(main));err=fg.union(sg).symmetric_difference(newf.union(news)).area
 assert err<TOL and newf.intersection(news).area<TOL
 # All pairwise overlaps outside the moved region are untouched because the
 # selected component has no contact with any other political geometry.
 changed=[]
 for n,xy in PROBES.items():
  pnt=Point(*xy);before=FIN if fg.covers(pnt) else SOV if sg.covers(pnt) else None
  after=FIN if newf.covers(pnt) else SOV if news.covers(pnt) else None
  assert (after==FIN if n in NORTH or n in INLAND or n=='Ivalo' else after==SOV if n=='Murmansk' else after is None)
  assert (before!=after)==(n in INLAND)
  changed.append({'name':n,'before':before,'after':after,'pointInsideDatedSource':petsamo.covers(pnt)})
 def feat(id,g,kind,desc):return {'type':'Feature','properties':{'id':id,'kind':kind,'referenceYear':1927,'originalUri':URI,'source':SOURCE_URL,'sourceSha256':TTL_SHA,'normalizedWkbSha256':wkb(g),'license':'CC BY 3.0','attribution':ATTRIBUTION,'coordinateReferenceCaveat':'raw geographic lon/lat used as WGS84-compatible map candidate; exact datum not explicit in Turtle, no survey accuracy claimed','derivation':desc},'geometry':mapping(g.normalize())}
 gj=(json.dumps({'type':'FeatureCollection','features':[feat('petsamo-1927-source',petsamo,'dated-geographic-candidate','parsed exact 93-coordinate raw SAPO closed exterior'),feat('petsamo-1927-main-inland-cut',main,'unapplied-1927-candidate','largest connected intersection of SAPO Petsamo and 1927 Cliopatria USSR; no third owner contact')]},ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode()
 report={'schemaVersion':1,'mode':'read-only dated 1927 candidate only, no atlas geometry changed','baseManifestSha256':sha(manifest),'cliopatriaSha256':CLIO,'source':{'sha256':TTL_SHA,'gitBlobSha1':TTL_BLOB,'uri':URI,'referenceYear':1927,'sourceUrl':SOURCE_URL,'attribution':ATTRIBUTION,'license':'CC BY 3.0','authorMethodology':'https://aaltodoc.aalto.fi/bitstream/handle/123456789/19913/master_V%C3%A4%C3%A4t%C3%A4inen_Jari_2016.pdf?isAllowed=y&sequence=1#page=37','coordinateReferenceCaveat':'raw lon/lat; ONKI Google Maps display; Turtle no explicit geodetic datum; derivative CRAN sorvi EPSG:4386 ISN93 Iceland tag not used','sourceGeometryWkbSha256':wkb(petsamo),'coordinateCount':len(coords)},'software':{'shapely':shapely.__version__,'geos':shapely.geos_version_string},'roundedProbeCoordinatesLonLat':PROBES,'annualStatesInspected':len(annual),'sourceProbeObservations1918To1919':early_count,'repeatedInlandProbeObservations1921To1939':later_count,'countCaveat':'6 pre-Tartu source point/year observations and 38 repeated interwar point/year observations; geometry witness only 1927, legal border not military control; two inland probes are coordinate samples, not named settlements','annualPointObservations':annual,'dryRun1927':{'finlandRecord':record(fr),'sovietRecord':record(sr),'datedSourceAreaSquareDegrees':petsamo.area,'sourceOverlapWithFinlandSquareDegrees':petsamo.intersection(fg).area,'sourceOverlapWithUSSRAllPartsSquareDegrees':overlap.area,'selectedMainInlandAreaSquareDegrees':main.area,'selectedMainInlandWkbSha256':wkb(main),'selectedMainFinlandBoundaryLengthDegrees':boundary,'unselectedCoastalParts':[{'areaSquareDegrees':g.area,'bounds':g.bounds,'wkbSha256':wkb(g)} for g in parts[1:]],'notTransferredForeignOverlap':foreign,'uncoveredSourceAreaSquareDegrees':uncovered,'newFinlandWkbSha256':wkb(newf),'newSovietWkbSha256':wkb(news),'newFinlandSovietOverlapSquareDegrees':newf.intersection(news).area,'combinedTerritorySymmetricDifferenceSquareDegrees':err,'probeChanges':changed},'sourceTreaties':{'Tartu1920':'https://treaties.un.org/Pages/showDetails.aspx?objid=080000028023587d','TartuRatification':'https://www.prlib.ru/history/619628','Moscow1940':'https://www.prlib.ru/history/619090','Armistice1944':'https://www.prlib.ru/item/2005511','Paris1947':'https://treaties.un.org/Pages/showDetails.aspx?objid=080000028015beff','Separate1947Cession':'https://treaties.un.org/Pages/showDetails.aspx?objid=0800000280149b8d'},'geometryEvidenceSha256':sha(gj),'actualGeometryCardsChanged':0,'territorialFindingsClosed':0}
 a.out.mkdir(parents=True,exist_ok=True)
 (a.out/'historical-atlas-russia-petsamo-1927-candidate-20261230.geojson').write_bytes(gj)
 (a.out/'historical-atlas-russia-petsamo-1927-receipt-20261230.json').write_text(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False)+'\n')
 print(json.dumps({k:report[k] for k in ('annualStatesInspected','sourceProbeObservations1918To1919','repeatedInlandProbeObservations1921To1939','geometryEvidenceSha256','actualGeometryCardsChanged','territorialFindingsClosed')},ensure_ascii=False))

if __name__=='__main__':main()
