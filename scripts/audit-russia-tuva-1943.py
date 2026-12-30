#!/usr/bin/env python3
"""Read-only Tuva evidence: named places on an independently dated map.

python scripts/audit-russia-tuva-1943.py POINTS.zip RCIN_MAP.pdf BASELINE RECEIPT.json
No external geometry, coordinates from the licensed/ambiguous-source GIS,
or polygon changes are output. Requires GDAL, Poppler and Shapely.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import subprocess
import tempfile
import zipfile

import shapely
from shapely.geometry import Point,shape

MANIFEST='a35a58631d7bc3ca845e4d4338f01a98f69b34184f4b70dc92e1d4aec75afec8'
CLIO='fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'
ZIP_SHA='679c9299fc74477925874db864243ce4577c72741f46bdd2330f1904120d5a5f'
PDF_SHA='bb2d718cb0b45d0115c148d558321e0d5963f0599801b470c327b2da67cfcc63'
GIS_METADATA='https://geodata-prod.lib.utexas.edu/catalog/berkeley-s7pd8t/metadata'
GIS_SOURCE='https://spatial.lib.berkeley.edu/public/berkeley-s7pd8t/data.zip'
MAP_CATALOG='https://www.rcin.org.pl/dlibra/publication/225425/edition/216470'
MAP_SOURCE='https://rcin.org.pl/Content/216470/PDF/WA51_225425_PAND20198-r1942_Ostasiatischer-Raum_0001.pdf'
USSR='Union of Soviet Socialist Republics'; SOV='Republics of the Soviet Union'
IMPERIAL='Russian Empire'; REPUBLIC='Russian Republic'; MPR="Mongolian People's Republic"
# These are approximate, present-day geographic probes in the respective
# localities, NOT transcriptions of the historical GIS points or exact settlement
# positions. Shagonar was relocated: its probe is explicitly modern. The older
# existing Kyzyl locator is tracked independently, not counted as another probe.
TUVA={'Kyzyl-region':(94.44,51.72),'Chadan-region':(91.58,51.28),'Shagonar-modern-region':(92.92,51.53),
      'Turan-region':(93.91,52.14),'Samagaltai-region':(95.00,50.60),'KyzylMazhalyk-region':(90.60,51.14),
      'SarygSep-region':(95.60,51.48)}
CONTROL={'Ulaangom':(92.07,49.98),'Khovd':(91.65,48.01),'KoshAgach':(88.66,49.99),'Abakan':(91.44,53.72),'Khatgal':(100.16,50.45)}
PROBES={**TUVA,**CONTROL}
# Map labels only, not modern settlement identifications or a territorial layer.
PLACES=('Saryg Sep','Samagaldai','Shaganar','Chadan','Kyzyl Mazhalyk','Todzha',"Nikol'skoe",'Turan','Kyzyl')
SOURCE_CONTROLS=('Ulan Bator','Ulan Kom','Abakan','Minusinsk')

def sha(b):return hashlib.sha256(b).hexdigest()
def record(r):return {k:r[k]for k in ('sourceName','sourceIndex','sourceFrom','sourceTo','geometryId')}
def names(records):return [r['sourceName']for r in records]
def distance_km(a,b):
 lon1,lat1=map(math.radians,a);lon2,lat2=map(math.radians,b)
 v=math.sin((lat2-lat1)/2)**2+math.cos(lat1)*math.cos(lat2)*math.sin((lon2-lon1)/2)**2
 return 6371*2*math.asin(math.sqrt(v))

def main():
 p=argparse.ArgumentParser(description=__doc__)
 for n in ('points_zip','map_pdf','baseline','output'):p.add_argument(n,type=Path)
 a=p.parse_args()
 assert sha(a.points_zip.read_bytes())==ZIP_SHA,'Changed original 1943 GIS ZIP'
 assert sha(a.map_pdf.read_bytes())==PDF_SHA,'Changed RCIN raster PDF'
 info=subprocess.check_output(['pdfinfo',str(a.map_pdf)],text=True)
 assert 'Ostasiatischer - Raum' in info and 'Pages:           1' in info
 raw=(a.baseline/'manifest.json').read_bytes();assert sha(raw)==MANIFEST;m=json.loads(raw);assert m['source']['sha256']==CLIO
 with tempfile.TemporaryDirectory(prefix='tuva1943-') as td:
  t=Path(td)
  with zipfile.ZipFile(a.points_zip) as z:
   for ext in ('.shp','.dbf','.shx','.prj','.cpg'):
    n='cities_1943'+ext;(t/n).write_bytes(z.read(n))
  layer=t/'cities_1943.shp';prj_sha=sha((t/'cities_1943.prj').read_bytes())
  checked=subprocess.check_output(['ogrinfo','-so','-al',str(layer)],text=True)
  assert 'ID["ESRI",102012]' in checked and 'Asia_Lambert_Conformal_Conic' in checked and 'Feature Count: 106' in checked
  def convert(out,inp,precision,opts,crs):
   dest=t/out
   subprocess.run(['ogr2ogr','-f','GeoJSON','-lco',f'COORDINATE_PRECISION={precision}',*opts,str(dest),str(inp)],check=True)
   d=json.loads(dest.read_bytes());assert d['crs']['properties']['name']==crs
   fs=d['features'];assert all(f['geometry']['type']=='Point' and shape(f['geometry']).is_valid and not shape(f['geometry']).is_empty for f in fs)
   assert all(set(f['properties'])=={'Id','cityType','mapName','nameMN','nameEN'} for f in fs),'No country field in this source'
   assert len(fs)==106 and len({f['properties']['mapName']for f in fs})==106
   return {f['properties']['mapName']:f for f in fs}
  wgs='urn:ogc:def:crs:OGC:1.3:CRS84';native='urn:ogc:def:crs:ESRI::102012'
  orig=convert('native.json',layer,4,[],native)
  pts=convert('wgs.json',layer,8,['-t_srs','EPSG:4326'],wgs)
  back=convert('back.json',t/'wgs.json',4,['-t_srs','ESRI:102012'],native)
  assert orig.keys()==pts.keys()==back.keys()
  assert all(orig[n]['properties']==pts[n]['properties']==back[n]['properties']for n in pts)
  error=max(math.dist(orig[n]['geometry']['coordinates'],back[n]['geometry']['coordinates'])for n in pts)
  assert error<.002,error # numerical transform, not georeferencing accuracy
  types=Counter(f['properties']['cityType']for f in pts.values())
  assert types=={'important town':49,'other place':36,'Aimak capital':19,'National capital':2}
  assert {n for n,f in pts.items()if f['properties']['cityType']=='National capital'}=={'Kyzyl','Ulan Bator'}
  for n in PLACES:
   assert pts[n]['properties']['cityType']==('National capital' if n=='Kyzyl' else 'Aimak capital')
  # Gross source-vs-current-probe variation: deliberately not applied to historical points.
  comparisons={n:round(distance_km(pts[n]['geometry']['coordinates'],TUVA[n+'-region']),3) for n in ('Kyzyl','Chadan','Turan')}
  assert comparisons['Kyzyl']<10 and comparisons['Chadan']>10 and comparisons['Turan']>20
 cache={};gc={}
 def rows(y):
  b=next(b for b in m['blocks']if b['from']<=y<=b['to'])
  if b['file']not in cache:
   r=(a.baseline/b['file']).read_bytes();assert len(r)==b['bytes']and sha(r)==b['sha256'];cache[b['file']]=json.loads(r)
  pk=cache[b['file']]
  for r in pk['records']:
   if r['from']<=y<=r['to']and r['role']=='polity'and r['geometryStatus']=='candidate':
    g=gc.get(r['geometryId'])
    if g is None:g=gc[r['geometryId']]=shape(pk['geometries'][r['geometryId']])
    yield r,g
 annual=[];base=None;full=0
 for y in range(1911,1947):
  yr=list(rows(y));owners={n:[record(r)for r,g in yr if g.covers(Point(*xy))]for n,xy in PROBES.items()}
  expected='Qing Dynasty' if y==1911 else 'Republic of Uryankhay' if y<=1913 else IMPERIAL if y<=1916 else REPUBLIC if y<=1919 else SOV if y<=1921 else USSR
  for n in TUVA:assert names(owners[n])==[expected],(y,n,owners[n])
  for n in ('KoshAgach','Abakan'):
   assert names(owners[n])==[IMPERIAL if y<=1916 else expected],(y,n,owners[n])
  for n in ('Ulaangom','Khovd','Khatgal'):
   expect=['Qing Dynasty']if y==1911 else []if 1920<=y<=1921 else ['Great Mongol State']if y<=1925 else [MPR]
   assert names(owners[n])==expect,(y,n,owners[n])
  # Absence of independent named Tuva polity from the exact published pack.
  separate=[record(r)for r,g in yr if any(s in r['sourceName'].lower()for s in ('tannu','tuvan','tuvin','tyva','uryankhay','uriankhai')) or r['sourceName'].lower()=='tuva']
  if 1912<=y<=1913:assert names(separate)==['Republic of Uryankhay']
  elif 1921<=y<=1944:assert separate==[],(y,separate)
  if 1922<=y<=1943:full+=len(TUVA)
  if y==1943:base=yr
  annual.append({'year':y,'status':('transition-year-no-all-year-claim' if y in (1914,1917,1918,1921,1944) else 'full-year-Tuva-omitted' if 1922<=y<=1943 else 'control-or-other-history'),
                 'owners':owners,'separateNamedTuvaRecords':separate})
 assert full==154 and base
 # Historical-source points used transiently, without reproducing their locations.
 placechecks=[]
 for n in (*PLACES,*SOURCE_CONTROLS):
  q=shape(pts[n]['geometry']);matches=[(r,g)for r,g in base if g.covers(q)]
  target=MPR if n in ('Ulan Bator','Ulan Kom')else USSR
  assert [r['sourceName']for r,g in matches]==[target],(n,matches)
  assert matches[0][1].boundary.distance(q)>.4
  placechecks.append({'mapName':n,'cityType':pts[n]['properties']['cityType'],'baseline1943Owners':[record(r)for r,g in matches],
                      'interiorMarginDegrees':round(matches[0][1].boundary.distance(q),6),
                      'observation':('control' if n in SOURCE_CONTROLS else 'named-Tuva-place-in-USSR-fill')})
 existing=Point(94.4534,51.7191);matches=[(r,g)for r,g in base if g.covers(existing)]
 assert [r['sourceName']for r,g in matches]==[USSR]
 result={
  'mode':'evidence-and-context-only','baselineCommit':'88b052ae3504232e3a966de3819aa613ec06efb5','baselineManifestSha256':MANIFEST,'clioSourceSha256':CLIO,
  'existingOpenFindingIds':['dc06489eb73aa50a667c','e694e6abc802f19c3c1f'],
  'externalSources':[
   {'catalog':GIS_METADATA,'url':GIS_SOURCE,'sha256':ZIP_SHA,'map':'Outer Mongolia and Tannu Tuva, OSS Research and Analysis Branch, 1943, 1:5,100,000',
    'digitization':'Susan Powell and Fernando Navarro, UC Berkeley Library, Mongolian 20th-century Historical GIS Database project, catalogue 2019; ArcMap Adjust; source georeferencing not independently validated',
    'license':'Publicly accessible; provenance/acknowledgement stated, redistribution licence not established here. No imported source geometries or coordinates.',
    'projection':'ESRI:102012 / Asia_Lambert_Conformal_Conic / WGS 84','prjSha256':prj_sha,'transformationRoundtripMaxMetres':error,'pointCount':106,
    'fields':['Id','cityType','mapName','nameMN','nameEN'],'cityTypes':dict(types),'nationalCapitalLabels':['Kyzyl','Ulan Bator'],
    'approximateDistancesToIndependentModernProbesKm':comparisons,'note':'No country attribution field, no territorial polygons. Source-map raster itself not inspected here.'},
   {'catalog':MAP_CATALOG,'url':MAP_SOURCE,'sha256':PDF_SHA,'map':'Ostasiatischer-Raum 1:10,000,000, published I.1942 (D56), underlying map XI.1940',
    'rights':'RCIN catalogue: Material outside of copyright protection','projection':'Not independently established; not georeferenced',
    'manualVisualObservation':'Separate outlined TANNU-TUWA, Kysyl Ch inside; right-margin I.1942 (D56). Base map timing and wartime perspective constrain interpretation; exact border not derived.',
    'automatedCheck':'Exact PDF SHA and metadata only; visual observation recorded by investigator.'}],
  'chronology':[{'date':'1914-04-04 Julian / 1914-04-17 Gregorian','event':'Russian protectorate decision; status not synonymous with exact territorial outline','source':'https://gosarhivrt.ru/?p=2251'},
    {'date':'1921-08-14','event':'Constituent khural decision on independent internal affairs under Soviet Russian foreign affairs patronage','source':'https://gosarhivrt.ru/?p=10512'},
    {'date':'1925-07-22','event':'Formal Soviet recognition (archive catalogue; manuscript not directly read)','source':'https://www.prlib.ru/item/1379092'},
    {'date':'1926','event':'Name Tuvan People’s Republic in 1926 constitution','source':'https://eo.iea.ras.ru/wp-content/uploads/2002/02/eoarchive_moskalenko_2002_2.pdf'},
    {'date':'1944-08-17','event':'Little Khural request for admission','source':'https://gosarhivrt.ru/?p=13369'},
    {'date':'1944-10-11','event':'USSR Presidium admission protocol','source':'https://www.prlib.ru/item/1823458'},
    {'date':'1944-10-13','event':'RSFSR admission and Tuvan autonomous oblast decree','source':'https://www.prlib.ru/item/1955079'}],
  'approximateModernProbes':PROBES,'yearsAudited':'1911–1946','annual':annual,'fullYearTuvanPointYears1922to1943':full,
  'pointYearsAreRepeatedProbesNotIndependentFindings':True,'transitionYears':[1921,1944],'sourceMap1943PlaceChecks':placechecks,
  'existingLocator1943':{'id':'rus-kyzyl-tuva','owners':[record(r)for r,g in matches]},
  'externalSourceGeometryEmbedded':False,'polityGeometryChanged':0,'territorialFindingsClosed':0
 }
 a.output.write_bytes((json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False)+'\n').encode())
 print(json.dumps({'years':len(annual),'fullYearTuvanPointYears':full,'source1943NamedTuvaPlaces':len(PLACES),'source1943Controls':len(SOURCE_CONTROLS),'pointTransformRoundtripMaxMetres':error,'approximateDistancesKm':comparisons,'geometryChanged':0,'findingsClosed':0},ensure_ascii=False))

if __name__=='__main__':main()
