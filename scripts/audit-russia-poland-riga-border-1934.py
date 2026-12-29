#!/usr/bin/env python3
"""Read-only Riga border evidence. Both external GIS inputs are independently dated.
Usage: python scripts/audit-russia-poland-riga-border-1934.py GIS1931 GIS1934 BASELINE OUTPUT_DIR
Only the 1934 map is used in the unapplied candidate masks. Never use these
geometries in another year, or substitute them for a legal boundary survey.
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

SOURCE_SHA = 'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'
BASELINE_SHA = 'a35a58631d7bc3ca845e4d4338f01a98f69b34184f4b70dc92e1d4aec75afec8'
EXTERNAL = {
  1931: {'sha256':'390724fee31580eddc508c3389a757871d5dd058112ff6c4c12689e79d0b2cd8',
         'crs':'urn:ogc:def:crs:EPSG::2180',
         'nameField':'wojewodztw',
         'metadata':'https://data.atlasfontium.pl/layers/datafontium_data:geonode:stat_w_19310/metadata_detail',
         'download':'https://data.atlasfontium.pl/geoserver/ows?outputFormat=json&request=GetFeature&service=WFS&srs=EPSG%3A2180&srsName=EPSG%3A2180&typename=geonode%3Astat_w_19310&version=1.0.0',
         'attribution':'Internetowy Atlas Polski Niepodległej, Instytut Historii im. Tadeusza Manteuffla PAN and Wydział Geodezji i Kartografii Politechniki Warszawskiej, dataset 2022-03-29; CC BY 4.0'},
  1934: {'sha256':'f4fb7900214747ba338a02e4329f0f5d60d3dde5d4ff9eb9edf4d6e8293588c1',
         'crs':'urn:ogc:def:crs:EPSG::4326',
         'nameField':'nazwa',
         'metadata':'https://data.atlasfontium.pl/layers/geonode:a__1934_rp_wojewodztwa/metadata_detail',
         'download':'https://data.atlasfontium.pl/geoserver/ows?outputFormat=json&request=GetFeature&service=WFS&srs=EPSG%3A4326&srsName=EPSG%3A4326&typename=geonode%3Aa__1934_rp_wojewodztwa&version=1.0.0',
         'attribution':'Tomasz Panecki / Instytut Historii PAN, Polska – województwa (ok. 1934), dataset 2023-06-26; CC BY 4.0, digitised from WIG 1934 map 1:1,000,000 edition 1',
         'originalMapCatalog':'https://igrek.amzp.pl/details.php?id=1763947',
         'originalMapArchive':'https://rcin.org.pl/dlibra/publication/41588/edition/29977'}
}
# Rounded longitude/latitude probes, not legal boundary coordinates.
# Radoshkovichi probe is close to the erroneous source line and supplementary.
POLISH_PROBES={'Glubokoe':(27.69,55.14),'Disna':(28.21,55.56),'Dokshitsy':(27.77,54.89),'Radoshkovichi':(27.24,54.16),'Ostrog':(26.52,50.33)}
CONTROL={'Minsk':(27.56,53.90),'Polotsk':(28.77,55.49),'Pinsk':(26.10,52.12)}
PROBES={**POLISH_PROBES,'Turov':(27.73,52.07),**CONTROL}
POL='Second Polish Republic';SOV='Union of Soviet Socialist Republics';EARLY='Republics of the Soviet Union'
TOL=1e-8

def sha(data): return hashlib.sha256(data).hexdigest()
def wkbhash(g): return sha(shapely.to_wkb(g.normalize(), byte_order=1, output_dimension=2))
def valid(g):
 assert g.geom_type in ('Polygon','MultiPolygon') and not g.is_empty and g.is_valid and g.area>0, (g.geom_type,g.is_valid)
 return g

def external_rows(year,file):
 meta=EXTERNAL[year]; data=file.read_bytes()
 assert sha(data)==meta['sha256'],f'Changed external WFS snapshot {year}'
 d=json.loads(data); assert d['crs']['properties']['name']==meta['crs']
 assert len(d['features'])==d['numberMatched']==d['numberReturned']==17
 if year==1931:
  # Retain geometry and administrative name only. Do not copy statistical fields.
  with tempfile.TemporaryDirectory(prefix='riga1931-') as tmp:
   target=Path(tmp)/'wgs84.geojson'
   subprocess.run(['ogr2ogr','-f','GeoJSON','-select',meta['nameField'],'-t_srs','EPSG:4326','-lco','COORDINATE_PRECISION=8',str(target),str(file)],check=True)
   transformed=json.loads(target.read_text())
   assert transformed['crs']['properties']['name']=='urn:ogc:def:crs:OGC:1.3:CRS84'
   rows=transformed['features']
 else: rows=d['features']
 assert len(rows)==17
 regions={f['properties'][meta['nameField']]:valid(shape(f['geometry'])) for f in rows}
 assert len(regions)==17
 u=valid(unary_union(list(regions.values())))
 out={'license':'CC BY 4.0',**meta,'snapshotTimeStamp':d.get('timeStamp'),'sourceRegionCount':len(regions),'sourceRegionIds':[f['id'] for f in d['features']], 'unionWkbSha256':wkbhash(u),'unionAreaSquareDegrees':u.area,'internalAreaOverlapSquareDegrees':sum(g.area for g in regions.values())-u.area,'probeMembership':{}}
 for n,coord in PROBES.items():
  p=Point(*coord);in_region=[name for name,g in regions.items() if g.covers(p)]
  expect=n in POLISH_PROBES or n=='Pinsk'
  assert (len(in_region)==1 if expect else len(in_region)==0) and u.covers(p)==expect, (year,n,in_region)
  assert u.boundary.distance(p)>.01, (year,n,'external point too near 1:1m boundary')
  out['probeMembership'][n]={'regions':in_region,'withinPoland':expect,'distanceFromUnionBoundaryDegrees':u.boundary.distance(p)}
 return regions,u,out

def main():
 p=argparse.ArgumentParser(description=__doc__)
 for n in ('gis1931','gis1934','baseline','out'): p.add_argument(n,type=Path)
 a=p.parse_args()
 r31,u31,e31=external_rows(1931,a.gis1931)
 r34,u34,e34=external_rows(1934,a.gis1934)
 # Different reference dates, two independent GIS witnesses. The 1931 union is
 # not used in the 1934 overlay construction below.
 assert e31['unionWkbSha256']!=e34['unionWkbSha256']
 data=(a.baseline/'manifest.json').read_bytes(); assert sha(data)==BASELINE_SHA
 m=json.loads(data); assert m['source']['sha256']==SOURCE_SHA
 cache={};geom_cache={}
 def year_rows(y):
  block=next(b for b in m['blocks'] if b['from']<=y<=b['to'])
  if block['file'] not in cache:
   raw=(a.baseline/block['file']).read_bytes();assert sha(raw)==block['sha256'] and len(raw)==block['bytes']
   cache[block['file']]=json.loads(raw)
  pack=cache[block['file']]
  def geometry(r):
   if r['geometryId'] not in geom_cache: geom_cache[r['geometryId']]=shape(pack['geometries'][r['geometryId']])
   return geom_cache[r['geometryId']]
  return [(r,geometry(r)) for r in pack['records'] if r['from']<=y<=r['to'] and r['role']=='polity' and r['geometryStatus']=='candidate']
 def record(r): return {k:r[k] for k in ('sourceName','sourceIndex','sourceFrom','sourceTo','geometryId')}
 annual=[];base=None;interwar_mismatches=0
 for y in range(1920,1941):
  rows=year_rows(y)
  if y==1934: base=rows
  owners={n:[record(r) for r,g in rows if g.covers(Point(*coord))] for n,coord in PROBES.items()}
  for n,o in owners.items():
   names=[r['sourceName'] for r in o]
   if y==1940: expected=SOV
   elif n in POLISH_PROBES or n in ('Minsk','Polotsk'): expected=SOV if y>=1922 else EARLY
   else: expected=POL
   assert names==[expected], (y,n,names,expected)
  if 1922<=y<=1938: interwar_mismatches+=len(POLISH_PROBES)+1
  annual.append({'year':y,'transitionOrControl':y in (1920,1921,1939,1940),'owners':owners})
 assert interwar_mismatches==102 and base is not None
 (pr,pg),=[(r,g) for r,g in base if r['sourceName']==POL]
 (sr,sg),=[(r,g) for r,g in base if r['sourceName']==SOV]
 valid(pg);valid(sg)
 assert pr['sourceIndex']==12590 and pr['geometryId']=='7494cea15d94dfa24f867055f90c9ad263ec7b71133832d00fa54c7ad303270e'
 assert sr['sourceIndex']==12720 and sr['geometryId']=='1a544f0e8f95e76ef55f1a1492a4c85010c9c07bcd918929ed2d480f1ea4a401'
 assert pg.intersection(sg).area<TOL
 # Candidate Soviet->Polish mask: exactly 1934 archival Poland intersection
 # with the original Soviet polygon. Other neighbors are never included.
 forward=valid(u34.intersection(sg));assert forward.intersection(pg).area<TOL
 assert abs(forward.area-.7935443676)<TOL
 # Candidate Polish->Soviet mask is strictly the one connected component
 # containing Turov, outside the 1934 Poland witness, adjacent to the Soviet
 # polygon and to no other owner. All other residual components remain open.
 residual=pg.difference(u34);revparts=[g for g in shapely.get_parts(residual) if g.covers(Point(*PROBES['Turov']))]
 assert len(revparts)==1;reverse=valid(revparts[0]);assert reverse.geom_type=='Polygon'
 adjacency=reverse.boundary.intersection(sg.boundary).length
 assert abs(reverse.area-.3635669000)<TOL and abs(adjacency-1.8643029)<1e-6
 assert reverse.intersection(u34).area<TOL and reverse.intersection(sg).area<TOL
 third=[];ext_overlap=[]
 for r,g in base:
  if r['sourceIndex'] in (pr['sourceIndex'],sr['sourceIndex']): continue
  assert forward.intersection(g).area<TOL and reverse.intersection(g).area<TOL,(r,'candidate overlap')
  # Strict Turov candidate adjacency: no third country even touching it.
  assert not reverse.intersects(g), (r,'third owner contacts Turov component')
  if g.intersects(u34):
   area=g.intersection(u34).area
   if area>TOL:ext_overlap.append({'owner':record(r),'externalPolishOverlapSquareDegrees':area})
  if g.intersects(pg) or g.intersects(forward) or g.intersects(reverse): third.append((r,g,pg.intersection(g).area,sg.intersection(g).area))
 # Union can retain a single zero-area line due to shared intersections;
 # remove only this zero-area artifact, never a polygon or a hole.
 raw_newp=pg.difference(reverse).union(forward)
 parts=shapely.get_parts(raw_newp)
 assert all(g.geom_type in ('Polygon','MultiPolygon') or g.area==0 for g in parts)
 newp=valid(unary_union([g for g in parts if g.geom_type in ('Polygon','MultiPolygon')]))
 news=valid(sg.difference(forward).union(reverse))
 assert raw_newp.symmetric_difference(newp).area<TOL
 assert newp.intersection(news).area<TOL
 error=pg.union(sg).symmetric_difference(newp.union(news)).area
 assert error<TOL
 unchanged_overlaps=[]
 for r,g,po,so in third:
  np,ns=newp.intersection(g).area,news.intersection(g).area
  assert abs(np-po)<TOL and abs(ns-so)<TOL, (r,po,so,np,ns)
  if max(po,so)>TOL:unchanged_overlaps.append({'owner':record(r),'polandBefore':po,'polandAfter':np,'sovietBefore':so,'sovietAfter':ns})
 assert [x['owner']['sourceName'] for x in unchanged_overlaps]==['Free City of Danzig']
 probe_dry=[]
 for n,coord in PROBES.items():
  pnt=Point(*coord);in_pol=n in POLISH_PROBES or n=='Pinsk'
  assert newp.covers(pnt)==in_pol and news.covers(pnt)==(not in_pol)
  before=(pg if pg.covers(pnt) else sg);after=(newp if in_pol else news)
  probe_dry.append({'name':n,'before':POL if before is pg else SOV,'after':POL if in_pol else SOV,'oldOwnerBoundaryDistanceDegrees':before.boundary.distance(pnt),'newOwnerBoundaryDistanceDegrees':after.boundary.distance(pnt)})
 # The approximate Radoshkovichi point is near the *old* generalized Soviet
 # boundary. Do not turn a rounded probe into a claim of precise town limits.
 assert next(x for x in probe_dry if x['name']=='Radoshkovichi')['oldOwnerBoundaryDistanceDegrees']<.005
 # Additional direction/region/year evidence, not implemented in the atlas.
 fwd_regions={n:g.intersection(sg).area for n,g in r34.items() if g.intersection(sg).area>TOL}
 assert set(fwd_regions)=={'Wileńskie','Nowogrodzkie','Poleskie','Wołyńskie','Tarnopolskie'}
 def feature(id,g,kind,derivation):
  return {'type':'Feature','properties':{'id':id,'kind':kind,'year':1934,'normalizedWkbSha256':wkbhash(g),'source':EXTERNAL[1934]['metadata'],'license':'CC BY 4.0','attribution':EXTERNAL[1934]['attribution'],'derivation':derivation}, 'geometry':mapping(g.normalize())}
 features=[feature('poland-1934-source',u34,'dated-archival-derived-gis','union of 17 CC BY 4.0 voivodeship records, WGS84; not legal survey'),feature('soviet-to-poland-1934-candidate',forward,'unapplied-1934-candidate','intersection of 1934 Poland source with the 1934 Cliopatria Soviet polygon'),feature('poland-to-soviet-turov-1934-candidate',reverse,'unapplied-1934-candidate','one connected component of Cliopatria Poland outside 1934 Poland source, containing Turov, sharing Soviet boundary and no third owner')]
 geo=(json.dumps({'type':'FeatureCollection','features':features},ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode()
 report={'schemaVersion':1,'mode':'read-only 1934 dry-run evidence; no atlas geometry changed','baseManifestSha256':sha(data),'cliopatriaSha256':SOURCE_SHA,'software':{'gdal':subprocess.check_output(['ogr2ogr','--version'],text=True).strip(),'shapely':shapely.__version__,'geos':shapely.geos_version_string},'externalSources':{'1931':e31,'1934':e34},'roundedProbeCoordinatesLonLat':PROBES,'annualStatesInspected':len(annual),'interwarSourceProbeMismatchCount1922Through1938':interwar_mismatches,'countLimit':'102 repeated point/year observations of source geometry, not independent legal errors; Radoshkovichi rounded point near old line; 1920/1921/1939 transition excluded from count','annualPointObservations':annual,'dryRun1934':{'polishSource':record(pr),'sovietSource':record(sr),'polandOldVsArchiveIoU':pg.intersection(u34).area/pg.union(u34).area,'sovietToPolandSquareDegrees':forward.area,'sovietToPolandWkbSha256':wkbhash(forward),'sovietToPolandByExternalRegionSquareDegrees':fwd_regions,'polandToSovietTurovSquareDegrees':reverse.area,'polandToSovietTurovWkbSha256':wkbhash(reverse),'turovSharedSovietBoundaryLengthDegrees':adjacency,'otherPolishResidualOutsideArchiveNotTransferredSquareDegrees':residual.difference(reverse).area,'externalPolandOverlapWithThirdOwnersNotTransferred':ext_overlap,'preExistingThirdOwnerOverlapsUnchanged':unchanged_overlaps,'newPolandWkbSha256':wkbhash(newp),'newSovietWkbSha256':wkbhash(news),'newPolandSovietIntersectionSquareDegrees':newp.intersection(news).area,'combinedTerritorySymmetricDifferenceSquareDegrees':error,'probeChanges':probe_dry},'historicalSources':[{'title':'Riga peace text, 18 March 1921; NKID collection 1935 pp.119–146','url':'https://docs.historyrussia.org/ru/nodes/136134'},{'title':'Presidential Library: Riga peace','url':'https://www.prlib.ru/history/619101'},{'title':'Poland MFA archival documents: ratification exchange 30 April 1921','url':'https://www.gov.pl/web/rossija/-----6'},{'title':'Presidential Library: West Belarus incorporation 1939','url':'https://www.prlib.ru/history/619685'}],'geometryEvidenceFileSha256':sha(geo),'actualGeometryCardsChanged':0,'territorialFindingsClosed':0}
 a.out.mkdir(parents=True,exist_ok=True)
 (a.out/'historical-atlas-russia-poland-riga-1934-candidate-20261230.geojson').write_bytes(geo)
 (a.out/'historical-atlas-russia-poland-riga-1934-receipt-20261230.json').write_text(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False)+'\n')
 print(json.dumps({k:report[k] for k in ('annualStatesInspected','interwarSourceProbeMismatchCount1922Through1938','geometryEvidenceFileSha256','actualGeometryCardsChanged','territorialFindingsClosed')},ensure_ascii=False))

if __name__=='__main__': main()
