#!/usr/bin/env python3
"""Read-only evidence for Bessarabia's 1930 actual administration; no map transfer.

python scripts/audit-russia-bessarabia-1930.py ROHGIS.gpkg ORIGINAL_WGS84.zip BASELINE_88b052 OUTPUT_DIR
Original WGS84 is only a transformation cross-check, not an independent history
or a source for the derivative geometry. All generated geometry is derived from
RoHGIS CC BY 4.0. Reference year 1930 only; legal recognition is disputed.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unicodedata
import zipfile

import shapely
from shapely.geometry import Point, shape, mapping
from shapely.ops import unary_union

MANIFEST='a35a58631d7bc3ca845e4d4338f01a98f69b34184f4b70dc92e1d4aec75afec8'
CLIO='fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'
GPKG_SHA='c05bd3307e6866428c154a334c2b760b625abf6ae98d7047f04d7e34509d5543'
ZIP_SHA='1fa139f91657333318432f761f5283b94596f7483f68dc8acc6cf4d822381c33'
SOURCE='https://gitlab.com/m8ro/rohgis/-/raw/master/date_geografice/date_rohgis_v01.gpkg?inline=false&ref_type=heads'
COMPARATOR='https://geo-spatial.org/vechi/file_download/29417'
ATTRIBUTION='RoHGIS, Andrei Nacu and Cezar Buterez; Bessarabian county boundaries contributed by Călin Pantea to the original geo-spatial.org dataset; Județele și plășile din Regatul României (1930), CC BY 4.0; transformed, selected and intersected'
COUNTIES=('Tighina','Cetatea Albă','Ismail','Hotin','Lăpușna','Cahul','Orhei','Bălți','Soroca')
ADJACENT=('cernauti','radauti','storojinet')
# Rounded coordinates, not municipal outlines. Only Bender is a claim about a
# named historic settlement, corroborated by the city's historical account.
PROBES={'Bender':(29.48,46.84),'Kitskany-probe':(29.62,46.78),'Copanca-probe':(29.61,46.72),'GuraBicului-probe':(29.46,46.92),'Palanca-probe':(30.09,46.41),'Tiraspol-control':(29.64,46.84),'Chisinau-control':(28.84,47.02),'Soroca-control':(28.30,48.16),'Hotin-control':(26.50,48.51),'Ismail-control':(28.84,45.35),'Ribnitsa-control':(29.01,47.77),'Dubasari-control':(29.17,47.27)}
CONTESTED=('Bender','Kitskany-probe','Copanca-probe','GuraBicului-probe','Palanca-probe')
MAIN=CONTESTED[:4]
ROMANIA='Kingdom of Romania'; SOV='Union of Soviet Socialist Republics'; SOV_PRE='Republics of the Soviet Union'
TOL=1e-8

def sha(b): return hashlib.sha256(b).hexdigest()
def wkb(g): return sha(shapely.to_wkb(g.normalize(),byte_order=1,output_dimension=2))
def nrm(s): return ''.join(c for c in unicodedata.normalize('NFD',s.lower()) if not unicodedata.combining(c))
def valid(g):
 assert not g.is_empty and g.is_valid and g.geom_type in ('Polygon','MultiPolygon') and g.area>0, (g.geom_type,g.is_valid)
 return g
def near(x,y): assert abs(x-y)<TOL,(x,y)
def record(r): return {k:r[k] for k in ('sourceName','sourceIndex','sourceFrom','sourceTo','geometryId')}
def dump(o): return (json.dumps(o,ensure_ascii=False,indent=2,allow_nan=False)+'\n').encode()

def main():
 p=argparse.ArgumentParser(description=__doc__)
 for name in ('gpkg','original_zip','baseline','out'): p.add_argument(name,type=Path)
 a=p.parse_args()
 assert sha(a.gpkg.read_bytes())==GPKG_SHA,'Changed RoHGIS GeoPackage snapshot'
 assert sha(a.original_zip.read_bytes())==ZIP_SHA,'Changed original WGS84 snapshot'
 manifest=(a.baseline/'manifest.json').read_bytes();assert sha(manifest)==MANIFEST
 m=json.loads(manifest);assert m['source']['sha256']==CLIO
 with tempfile.TemporaryDirectory(prefix='bessarabia1930-') as td:
  t=Path(td)
  # Exact source SRS and direct comparator. No guessed input CRS.
  o=subprocess.check_output(['ogrinfo','-so',str(a.gpkg),'jud_interb'],text=True);assert 'ID["EPSG",3844]' in o and 'Pulkovo 1942(58) / Stereo70' in o
  o=subprocess.check_output(['ogrinfo','-so',str(a.gpkg),'plasi_interb'],text=True);assert 'ID["EPSG",3844]' in o
  with zipfile.ZipFile(a.original_zip) as z:
   for ext in ('.shp','.dbf','.shx','.prj'):
    name='judete_1930_GEOwgs84'+ext
    member,=[x for x in z.namelist() if Path(x).name==name]
    (t/name).write_bytes(z.read(member))
  src=t/'judete_1930_GEOwgs84.shp'
  o=subprocess.check_output(['ogrinfo','-oo','ENCODING=CP1250','-so','-al',str(src)],text=True);assert 'ID["EPSG",4326]' in o
  def convert(out,inp,fields,opts,layer=None):
   subprocess.run(['ogr2ogr','-f','GeoJSON','-select',fields,'-lco','COORDINATE_PRECISION=8',*opts,str(t/out),str(inp),*([layer] if layer else [])],check=True)
   d=json.loads((t/out).read_bytes());assert d['type']=='FeatureCollection' and d['crs']['properties']['name']=='urn:ogc:def:crs:OGC:1.3:CRS84'
   return [(f['properties'],valid(shape(f['geometry']))) for f in d['features']]
  county=convert('county.geojson',a.gpkg,'Nume',['-t_srs','EPSG:4326'],'jud_interb')
  district=convert('district.geojson',a.gpkg,'Nume,Județ,Rang',['-t_srs','EPSG:4326'],'plasi_interb')
  original=convert('original.geojson',src,'Nume',['-oo','ENCODING=CP1250'])
 assert len(county)==len(original)==71 and len(district)==494
 cg={nrm(p['Nume']):g for p,g in county};og={nrm(p['Nume']):g for p,g in original}
 assert len(cg)==len(og)==71 and cg.keys()==og.keys()
 transforms=[]
 for n in (*(nrm(n) for n in COUNTIES),*ADJACENT):
  iou=cg[n].intersection(og[n]).area/cg[n].union(og[n]).area;haus=cg[n].hausdorff_distance(og[n])
  assert iou>.999975 and haus<4.2e-6,(n,iou,haus)
  transforms.append({'county':n,'iou':iou,'hausdorffDegrees':haus})
 bs={n:cg[nrm(n)] for n in COUNTIES};bes=valid(unary_union(list(bs.values())))
 near(bes.area,5.42265727427223)
 bender,=[g for p,g in district if p['Județ']=='Tighina' and p['Nume']=='Bender' and p['Rang']=='III']
 near(bender.area,.010772076283452923)
 ext={}
 for name,xy in PROBES.items():
  q=Point(*xy);matches=[(p,g) for p,g in district if g.covers(q)]
  ext[name]={'point':xy,'county':[n for n,g in bs.items() if g.covers(q)],'district':[dict(p,interiorMarginDegrees=g.boundary.distance(q)) for p,g in matches]}
  if name in CONTESTED:
   assert len(matches)==1 and matches[0][1].boundary.distance(q)>.01 and len(ext[name]['county'])==1,name
  elif name in ('Tiraspol-control','Ribnitsa-control','Dubasari-control'):
   assert not matches and not ext[name]['county'],name
 assert [d['Nume'] for d in ext['Bender']['district']]==['Bender']
 assert ext['Bender']['county']==['Tighina']
 assert ext['Palanca-probe']['county']==['Cetatea Albă']
 assert all(ext[n]['county']==['Tighina'] for n in MAIN)
 assert bender.contains(Point(*PROBES['Bender']))
 # Repeated point/year observations do not constitute separate maps for those years.
 cache={};gc={}
 def rows(y):
  b=next(b for b in m['blocks'] if b['from']<=y<=b['to'])
  if b['file'] not in cache:
   raw=(a.baseline/b['file']).read_bytes();assert sha(raw)==b['sha256'] and len(raw)==b['bytes'];cache[b['file']]=json.loads(raw)
  pk=cache[b['file']]
  for r in pk['records']:
   if r['from']<=y<=r['to'] and r['role']=='polity' and r['geometryStatus']=='candidate':
    if r['geometryId'] not in gc:gc[r['geometryId']]=shape(pk['geometries'][r['geometryId']])
    yield r,gc[r['geometryId']]
 annual=[];base=None;repeated=0;romanian_cards=[]
 for y in range(1917,1948):
  yr=list(rows(y)); owners={n:[record(r) for r,g in yr if g.covers(Point(*xy))] for n,xy in PROBES.items()}
  if y==1930:base=yr
  if any(r['sourceName']==ROMANIA for r,g in yr):romanian_cards.append(y)
  want=None
  if y==1919:want="Ukrainian People's Republic"
  elif 1920<=y<=1921:want=SOV_PRE
  elif 1922<=y<=1939:want=SOV
  if want:
   for n in CONTESTED:
    # Copanca coordinate is already in source Romania beginning in 1936.
    expected=ROMANIA if n=='Copanca-probe' and y>=1936 else want
    assert [r['sourceName'] for r in owners[n]]==[expected],(y,n,owners[n])
    if expected!=ROMANIA:repeated+=1
   for n in ('Chisinau-control','Soroca-control','Hotin-control','Ismail-control'):
    assert [r['sourceName']for r in owners[n]]==[ROMANIA],(y,n)
   assert [r['sourceName']for r in owners['Tiraspol-control']]==[want]
  if y in (1917,1940,1941,1945,1946,1947):
   expected='Russian Republic' if y==1917 else SOV
   assert all([r['sourceName']for r in owners[n]]==[expected] for n in CONTESTED),(y,owners)
  annual.append({'year':y,'transitionOrWarControl':y in (1917,1918,1940,1941,1942,1943,1944,1947),'owners':owners})
 assert repeated==101 and romanian_cards==[*range(1919,1945),1947]
 assert base
 (rr,ro),=[(r,g)for r,g in base if r['sourceName']==ROMANIA]
 (sr,sov),=[(r,g)for r,g in base if r['sourceName']==SOV]
 valid(ro);valid(sov)
 assert rr['sourceIndex']==12528 and rr['geometryId']=='b6adc16f19048c88b083929178f88cace10b930f9deedb16aefae7abb98412da'
 assert sr['sourceIndex']==12673 and sr['geometryId']=='d509470c941cfdabfcea85f4d71ef7b37fbf494f90034eb3c27cf9d998eb988b'
 near(ro.intersection(sov).area,0)
 coverage={'Romania':bes.intersection(ro).area,'USSR':bes.intersection(sov).area,'uncovered':bes.difference(ro.union(sov)).area}
 near(coverage['Romania'],5.149484827839002);near(coverage['USSR'],.18918771544728916);near(coverage['uncovered'],.08398473098593849)
 for r,g in base:
  if r['sourceName'] not in (ROMANIA,SOV):assert bes.intersection(g).area<TOL
 by_county=[{'county':n,'sourceAreaSquareDegrees':g.area,'sourceRomaniaIntersection':g.intersection(ro).area,'sourceSovietIntersection':g.intersection(sov).area} for n,g in bs.items()]
 parts=sorted(shapely.get_parts(bs['Tighina'].intersection(sov)),key=lambda g:g.area,reverse=True)
 assert len(parts)==2 and all(valid(g) for g in parts)
 cut=parts[0];near(cut.area,.04234957053767581);near(cut.boundary.intersection(ro.boundary).length,.40533722055160115)
 assert cut.intersection(ro).area<TOL and cut.difference(bs['Tighina']).area<TOL and cut.difference(sov).area<TOL
 for n in MAIN:assert cut.contains(Point(*PROBES[n])) and cut.boundary.distance(Point(*PROBES[n]))>.01,n
 assert not cut.covers(Point(*PROBES['Palanca-probe']))
 district_overlaps=[]; district_pieces=[]
 for pp,g in district:
  area=cut.intersection(g).area
  if area>TOL:
   district_overlaps.append({'district':pp['Nume'],'county':pp['Județ'],'intersectionSquareDegrees':area});district_pieces.append(cut.intersection(g))
 assert {d['district']for d in district_overlaps}=={'Căușani','Bender','Bulboaca'}
 assert {d['county']for d in district_overlaps}=={'Tighina'}
 district_union=unary_union(district_pieces);district_gap=cut.difference(district_union).area
 # County and district generalisation are not exactly identical. Retain the
 # explicitly measured tiny gap as a source uncertainty, not a transfer rule.
 assert abs(district_gap-1.8929301894447439e-7)<1e-12
 near(sum(x.area for x in district_pieces)-district_union.area,0)
 assert district_union.area/cut.area>.99999
 for r,g in base:
  if r['sourceName'] not in (ROMANIA,SOV):assert not cut.intersects(g),(r,'third owner contact')
 newro=valid(ro.union(cut));news=valid(sov.difference(cut))
 err=ro.union(sov).symmetric_difference(newro.union(news)).area
 near(err,0);near(newro.intersection(news).area,0)
 changes=[]
 for name,xy in PROBES.items():
  pnt=Point(*xy)
  before=ROMANIA if ro.covers(pnt) else SOV if sov.covers(pnt) else None
  after=ROMANIA if newro.covers(pnt) else SOV if news.covers(pnt) else None
  assert (before!=after)==(name in MAIN)
  if name in MAIN:assert after==ROMANIA and before==SOV
  changes.append({'name':name,'before':before,'after':after})
 def feat(id,g,kind,desc):
  return {'type':'Feature','properties':{'id':id,'kind':kind,'referenceYear':1930,'source':SOURCE,'sourceSha256':GPKG_SHA,'license':'CC BY 4.0','attribution':ATTRIBUTION,'originalCRS':'EPSG:3844','outputCRS':'OGC:CRS84','coordinateReferenceCaveat':'Transformed and verified against original author WGS84 release. This is digitised historical administration, not legal recognition or cadastral survey.','normalizedWkbSha256':wkb(g),'derivation':desc},'geometry':mapping(g.normalize())}
 geo=(json.dumps({'type':'FeatureCollection','features':[
  feat('bessarabia1930-nine-counties',bes,'dated-administrative-source','Union of nine RoHGIS 1930 county polygons; no assertion of legal sovereignty'),
  feat('bessarabia1930-tighina',bs['Tighina'],'dated-administrative-source','Tighina county'),
  feat('bessarabia1930-bender',bender,'dated-administrative-source','Bender urban district; not a modern city footprint'),
  feat('bessarabia1930-tighina-candidate',cut,'unapplied-administration-candidate','Largest connected intersection of Tighina and Cliopatria USSR in 1930; four point witnesses, shared Romanian boundary, no third polity contact')
 ]},ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode()
 report={'schemaVersion':1,'mode':'read-only 1930 actual-administration candidate; no legal transfer or production geometry','baseManifestSha256':sha(manifest),'cliopatriaSha256':CLIO,
  'source':{'referenceYear':1930,'metadata':'https://rohgis.ro/judete_plasi_1930/','methodology':'https://geo-spatial.org/vechi/download/romania-limitele-administrative-ale-jude-elor-interbelice-1930','sourceUrl':SOURCE,'sha256':GPKG_SHA,'originalCRS':'EPSG:3844','convertedCRS':'OGC:CRS84','attribution':ATTRIBUTION,'license':'CC BY 4.0','counties':len(county),'districts':len(district),'referenceCaveat':'1930 reference only, small adjustments 1929–1938 may not be reflected; historical georeferenced map not a surveyed or internationally agreed legal boundary'},
  'projectionCrossCheck':{'sourceUrl':COMPARATOR,'sha256':ZIP_SHA,'encoding':'CP1250','originalCRS':'EPSG:4326','same cartographic source':'author original WGS84 release is transformation comparator, not independent historical corroboration; no redistribution','controlCounties':transforms,'minIoU':min(r['iou']for r in transforms),'maxHausdorffDegrees':max(r['hausdorffDegrees']for r in transforms)},
  'software':{'shapely':shapely.__version__,'geos':shapely.geos_version_string,'gdal':subprocess.check_output(['ogr2ogr','--version'],text=True).strip()},
  'annualStatesInspected':len(annual),'repeatedDisagreementCoordinateYearObservations1919To1939':repeated,'countCaveat':'101 repeated point/year observations, not 101 independent geometry findings or actual corrections; only Bender is historical name corroborated, other four are probes at rounded coordinates.',
  'annualPointObservations':annual,'dated1930DistrictAndCountyPointObservations':ext,'romanianContextCardYears':romanian_cards,'missingRomanianSourceCardYears':[1918,1945,1946],
  'dryRun1930':{'romaniaRecord':record(rr),'sovietRecord':record(sr),'bessarabiaSourceAreaSquareDegrees':bes.area,'bessarabiaCoverageSquareDegrees':coverage,'countyIntersections':by_county,'selectedCutAreaSquareDegrees':cut.area,'selectedCutWkbSha256':wkb(cut),'selectedBoundarySharedWithRomaniaDegrees':cut.boundary.intersection(ro.boundary).length,'otherTighinaComponentAreaSquareDegrees':parts[1].area,'otherSovietOverlapNotTransferredSquareDegrees':coverage['USSR']-cut.area,'districtIntersections':district_overlaps,'districtUnionCoverageRatio':district_union.area/cut.area,'districtUncoveredSquareDegrees':district_gap,'newRomaniaWkbSha256':wkb(newro),'newSovietWkbSha256':wkb(news),'newRomaniaSovietOverlapSquareDegrees':newro.intersection(news).area,'combinedTerritorySymmetricDifferenceSquareDegrees':err,'probeChanges':changes,'legalStatusCaveat':'A mathematical sensitivity study of a representation of actual administration only: no whole Bessarabia or Bukovina transfer, no river demarcation, no geometry change.'},
  'historicalSources':{'SfatulTarii1918':'https://docs.historyrussia.org/ru/nodes/108956-ofitsialnaya-deklaratsiya-locale-nil-sfatul-tseriy-locale-nil-ob-obedinenii-bessarabii-s-rumyniey-9-aprelya-1918-g','BenderHistory':'https://bendery.gospmr.org/istosngor.html','RussianAndUkrainianProtest1920':'https://history.state.gov/historicaldocuments/frus1920v03/d508','Vienna1924':'https://docs.historyrussia.org/ru/nodes/285570-zayavlenie-sovetskoy-delegatsii-na-zasedanii-sovetsko-rumynskoy-konferentsii-v-vene-2-aprelya-1924-g','SovietNotes1940':'https://docs.historyrussia.org/ru/nodes/72289','FRUS1940':'https://history.state.gov/historicaldocuments/frus1940v01/d501','FRUS1944':'https://history.state.gov/historicaldocuments/frus1944v04/d152','Armistice1944':'https://avalon.law.yale.edu/wwii/rumania.asp','Paris1947':'https://treaties.un.org/doc/publication/UNTS/Volume%2042/v42.pdf#page=46'},
  'geometryEvidenceSha256':sha(geo),'actualGeometryCardsChanged':0,'territorialFindingsClosed':0}
 a.out.mkdir(parents=True,exist_ok=True)
 (a.out/'historical-atlas-russia-bessarabia-1930-candidate-20261230.geojson').write_bytes(geo)
 (a.out/'historical-atlas-russia-bessarabia-1930-receipt-20261230.json').write_bytes(dump(report))
 print(json.dumps({k:report[k] for k in ('annualStatesInspected','repeatedDisagreementCoordinateYearObservations1919To1939','geometryEvidenceSha256','actualGeometryCardsChanged','territorialFindingsClosed')},ensure_ascii=False))
if __name__=='__main__':main()
