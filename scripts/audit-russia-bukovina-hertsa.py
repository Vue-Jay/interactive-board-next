#!/usr/bin/env python3
"""Read-only proof of Bukovina/Herța and Romania's 1945–46 absence.

python scripts/audit-russia-bukovina-hertsa.py ROHGIS.gpkg ORIGINAL_WGS84.zip OSS1942.jpg LOC1946.jpg MAP1942_RECONSTRUCTION.png BASELINE RECEIPT.json
No map coordinates or geometry inferred from the rasters and no transfer of the
1930 administrative geography to 1940–1947. Requires GDAL, Shapely and Pillow.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unicodedata
import zipfile

from PIL import Image
from shapely.geometry import Point,shape
from shapely.ops import unary_union

MANIFEST='a35a58631d7bc3ca845e4d4338f01a98f69b34184f4b70dc92e1d4aec75afec8'
CLIO='fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'
GPKG_SHA='c05bd3307e6866428c154a334c2b760b625abf6ae98d7047f04d7e34509d5543'
ZIP_SHA='1fa139f91657333318432f761f5283b94596f7483f68dc8acc6cf4d822381c33'
OSS_SHA='86db5b60bd2f128e279439bfc3a72b28ca822f96c5daac82ba05b458eb4d49d1'
LOC_SHA='52f779edac79352c524136ebbc7e5fd10d9f5caf69f1a69eb9166437f322173e'
RECON_SHA='e42655f75399355900646d23e4758e02022ab2642166c3ca0ea9ad84eae2dd31'
ROM='Kingdom of Romania';USSR='Union of Soviet Socialist Republics';GER='Nazi Germany';POST='Socialist Republic of Romania'
COUNTIES=('Cernăuți','Storojineț','Rădăuți','Dorohoi','Suceava','Câmpulung')
# Approximate modern city-area points, not historical municipal boundaries.
NORTH={'Chernivtsi':(25.94,48.29),'Storozhynets':(25.73,48.16),'Hertsa':(26.26,48.15),'Zastavna':(25.84,48.52),
       'Vyzhnytsia':(25.19,48.25),'Putyla':(25.09,48.0),'Hlyboka':(25.93,48.09)}
CONTROL={'Siret':(26.07,47.95),'Radauti':(25.92,47.84),'Dorohoi':(26.40,47.96),'Suceava':(26.25,47.65),'Darabani':(26.60,48.18),'Mihaileni':(26.17,47.97),
         'Bucharest':(26.10,44.43),'Iasi':(27.59,47.16),'Craiova':(23.80,44.33),'Brasov':(25.60,45.66),'Cluj':(23.59,46.77),'Timisoara':(21.23,45.76),'Ploiesti':(26.02,44.94),'Roman':(26.92,46.93)}
PROBES={**NORTH,**CONTROL}
LOCAL=('Chernivtsi','Storozhynets','Hertsa','Zastavna','Vyzhnytsia','Putyla','Hlyboka','Siret','Radauti','Dorohoi','Suceava','Darabani','Mihaileni')
ANCHORS={'Chernivtsi':('Cernăuți','Cernăuți'),'Storozhynets':('Storojineț','Storojineț'),'Hertsa':('Dorohoi','Herța'),
         'Zastavna':('Cernăuți','Zastavna'),'Vyzhnytsia':('Storojineț','Vijnița'),'Putyla':('Rădăuți','Putila'),'Hlyboka':('Storojineț','Flondoreni'),
         'Siret':('Rădăuți','Siret'),'Radauti':('Rădăuți','Rădăuți'),'Dorohoi':('Dorohoi','Dorohoi'),'Suceava':('Suceava','Suceava'),
         'Darabani':('Dorohoi','Darabani'),'Mihaileni':('Dorohoi','Mihăileni')}

def sha(b):return hashlib.sha256(b).hexdigest()
def record(r):return {k:r[k]for k in ('sourceName','sourceIndex','sourceFrom','sourceTo','geometryId')}
def names(rs):return [r['sourceName']for r in rs]
def val(g):assert g.is_valid and not g.is_empty and g.area>0 and g.geom_type in ('Polygon','MultiPolygon');return g
def norm(s):return ''.join(c for c in unicodedata.normalize('NFD',s.lower())if not unicodedata.combining(c))
def near(a,b,tol=1e-8):assert abs(a-b)<tol,(a,b)

def main():
 p=argparse.ArgumentParser(description=__doc__)
 for n in ('gpkg','original_zip','oss_map','loc_map','reconstruction','baseline','output'):p.add_argument(n,type=Path)
 a=p.parse_args()
 for path,h,desc in ((a.gpkg,GPKG_SHA,'RoHGIS'),(a.original_zip,ZIP_SHA,'WGS84 comparator'),(a.oss_map,OSS_SHA,'OSS map'),(a.loc_map,LOC_SHA,'LOC map'),(a.reconstruction,RECON_SHA,'1942 scholarly reconstruction')):
  assert sha(path.read_bytes())==h,f'Changed source {desc}'
 for path,dim,fmt in ((a.oss_map,(2000,1327),'JPEG'),(a.loc_map,(5259,6556),'JPEG'),(a.reconstruction,(1377,1211),'PNG')):
  with Image.open(path)as im:assert im.size==dim and im.format==fmt;im.verify()
 raw=(a.baseline/'manifest.json').read_bytes();assert sha(raw)==MANIFEST;m=json.loads(raw);assert m['source']['sha256']==CLIO
 with tempfile.TemporaryDirectory(prefix='bukovina1930-')as td:
  t=Path(td)
  for layer in ('jud_interb','plasi_interb'):
   info=subprocess.check_output(['ogrinfo','-so',str(a.gpkg),layer],text=True);assert 'ID["EPSG",3844]'in info and 'Pulkovo 1942(58) / Stereo70'in info
  with zipfile.ZipFile(a.original_zip)as z:
   for e in ('.shp','.dbf','.shx','.prj'):
    n='judete_1930_GEOwgs84'+e;member,=[x for x in z.namelist()if Path(x).name==n];(t/n).write_bytes(z.read(member))
  src=t/'judete_1930_GEOwgs84.shp'
  info=subprocess.check_output(['ogrinfo','-oo','ENCODING=CP1250','-so','-al',str(src)],text=True);assert 'ID["EPSG",4326]'in info
  def convert(out,inp,fields,opts,layer=None):
   dest=t/out;subprocess.run(['ogr2ogr','-f','GeoJSON','-select',fields,'-lco','COORDINATE_PRECISION=8',*opts,str(dest),str(inp),*([layer]if layer else [])],check=True)
   d=json.loads(dest.read_bytes());assert d['crs']['properties']['name']=='urn:ogc:def:crs:OGC:1.3:CRS84';return [(f['properties'],val(shape(f['geometry'])))for f in d['features']]
  county=convert('county.json',a.gpkg,'Nume',['-t_srs','EPSG:4326'],'jud_interb')
  district=convert('district.json',a.gpkg,'Nume,Județ,Rang',['-t_srs','EPSG:4326'],'plasi_interb')
  cmp=convert('cmp.json',src,'Nume',['-oo','ENCODING=CP1250'])
 assert len(county)==len(cmp)==71 and len(district)==494
 cg={p['Nume']:g for p,g in county};og={norm(p['Nume']):g for p,g in cmp}
 assert len(cg)==len(og)==71 and set(map(norm,cg))==og.keys()
 transforms=[]
 for c in COUNTIES:
  x,y=cg[c],og[norm(c)];iou=x.intersection(y).area/x.union(y).area;haus=x.hausdorff_distance(y)
  assert iou>.99995 and haus<1e-5,(c,iou,haus);transforms.append({'county':c,'iou':iou,'hausdorffDegrees':haus})
 external={}
 for n,xy in PROBES.items():
  q=Point(*xy);c=[(p,g)for p,g in county if g.covers(q)];d=[(p,g)for p,g in district if g.covers(q)]
  assert len(c)==1 and len(d)==1,(n,c,d)
  if n in LOCAL:assert (c[0][0]['Nume'],d[0][0]['Nume'])==ANCHORS[n],(n,c,d)
  external[n]={'county':c[0][0]['Nume'],'district':d[0][0],'interiorMarginDegrees':d[0][1].boundary.distance(q)}
 h={p['Rang']:g for p,g in district if p['Județ']=='Dorohoi'and p['Nume']=='Herța'}
 assert h.keys()=={'II','III'};near(h['II'].intersection(h['III']).area,0)
 hu=val(unary_union(list(h.values())));near(hu.area,.1229893473396403);near(hu.difference(cg['Dorohoi']).area,0)
 assert h['III'].covers(Point(*NORTH['Hertsa']))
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
 annual=[];intersections=[];war=0;postwar=0;verified1930=[]
 for y in range(1919,1950):
  yr=list(rows(y));owners={n:[record(r)for r,g in yr if g.covers(Point(*xy))]for n,xy in PROBES.items()}
  for n in NORTH:
   expect=ROM if y<=1939 else GER if y in (1942,1943)else USSR
   assert names(owners[n])==[expect],(y,n,owners[n])
  for n in CONTROL:
   expect=POST if y>=1948 else USSR if y in (1945,1946)or y==1944 and(n in LOCAL or n in ('Iasi','Roman'))else ROM
   assert names(owners[n])==[expect],(y,n,owners[n])
  romanian=[record(r)for r,g in yr if 'romania'in r['sourceName'].lower()]
  assert len(romanian)==(0 if y in (1945,1946)else 1),(y,romanian)
  if y in (1942,1943):war+=len(NORTH)
  if y in (1945,1946):postwar+=len(CONTROL)
  if y==1930:
   (rr,rg),=[(r,g)for r,g in yr if r['sourceName']==ROM]
   (sr,sg),=[(r,g)for r,g in yr if r['sourceName']==USSR]
   for n in COUNTIES:
    z=cg[n];near(z.difference(rg).area,0);near(z.intersection(sg).area,0)
    verified1930.append({'county':n,'areaSquareDegrees':z.area,'sourceRomanianCoverageSquareDegrees':z.intersection(rg).area,'sourceSovietOverlapSquareDegrees':z.intersection(sg).area})
  if y in (1930,1939,*range(1940,1949)):
   parts=[{'record':record(r),'intersectionSquareDegrees':hu.intersection(g).area}for r,g in yr if hu.intersection(g).area>1e-8]
   near(sum(x['intersectionSquareDegrees']for x in parts),hu.area)
   amounts={p['record']['sourceName']:p['intersectionSquareDegrees']for p in parts}
   if y in (1930,1939):assert list(amounts)==[ROM]
   elif y in (1940,1941,1942,1943,1947,1948):
    small=GER if y in (1942,1943)else USSR;large=POST if y==1948 else ROM
    near(amounts[small],.03289898578526181);near(amounts[large],.09009036155437837)
   else:assert list(amounts)==[USSR]
   intersections.append({'year':y,'parts':parts,'note':'diagnostic overlap with 1930 district only; NOT a dated boundary at this year'})
  annual.append({'year':y,'owners':owners,'romanianPolityRecords':romanian,'status':'transition'if y in (1940,1941,1944,1947)else 'wartime-administration-review'if y in (1942,1943)else 'separate-Romania-missing'if y in (1945,1946)else 'control'})
 assert war==14 and postwar==28 and len(annual)==31
 result={'mode':'evidence-and-context-only','baselineCommit':'88b052ae3504232e3a966de3819aa613ec06efb5','baselineManifestSha256':MANIFEST,'clioSourceSha256':CLIO,
  'sources':[{'title':'RoHGIS, Județele și plășile din Regatul României 1930','authors':'Andrei Nacu, Cezar Buterez and geo-spatial.org contributors','source':'https://geo-spatial.org/vechi/download/rohgis','data':'https://gitlab.com/m8ro/rohgis/-/raw/master/date_geografice/date_rohgis_v01.gpkg?inline=false&ref_type=heads','sha256':GPKG_SHA,'licence':'CC BY 4.0','projection':'EPSG:3844','comparisonSource':'https://geo-spatial.org/vechi/file_download/29417','originalWGS84Sha256':ZIP_SHA,'comparatorProjection':'EPSG:4326','transformationChecks':transforms,'note':'Same historical basis in two formats, not two independent maps; 1930 only'},
   {'title':'Rumania: Eastern Frontier','institution':'US Office of Strategic Services; American Geographical Society Library, UWM item 29424','source':'https://collections.lib.uwm.edu/digital/collection/agdm/id/29424/','image':'https://collections.lib.uwm.edu/digital/iiif/agdm/29424/full/2000,/0/default.jpg','sha256':OSS_SHA,'rights':'US Government map; no scan/derived geometry embedded','mapDate':'compiled/drawn November 26, 1942; legend defines 1940 frontier, NOT 1942 actual administration','scale':'1:2,600,000','visual':'1940 new Rumania–Russia boundary marked magenta; Herța and Dorohoi shown separately near the line'},
   {'title':'European U.S.S.R. Administrative Divisions, July 1, 1946','institution':'Library of Congress, G7011.F7 1946 .U5, 2014585445, US Government map','source':'https://www.loc.gov/item/2014585445/','image':'https://upload.wikimedia.org/wikipedia/commons/f/f0/European_U.S.S.R._administrative_divisions_-_July_1%2C_1946_LOC_2014585445.jpg','sha256':LOC_SHA,'rights':'Public domain US Government work','scale':'1:7,000,000','mapDate':'July 1, 1946; Soviet source editions 1943 and 1945','visual':'Legend: solid red shows USSR frontier, separate from 1937 international boundary; Romanian Bucharest outside, Chernivtsi and Moldavian SSR inside; west frontiers not definitive, US recognition caveat'},
   {'title':'Guvernământul Bucovinei, May 1942','author':'Andrein, modern reconstruction from Buletinul Administratiei Provinciale a Bucovinei vol I (1941/42) and II (1942)','source':'https://commons.wikimedia.org/wiki/File:GUVERNAMANTUL_BUCOVINEI.png','image':'https://upload.wikimedia.org/wikipedia/commons/c/c2/GUVERNAMANTUL_BUCOVINEI.png','sha256':RECON_SHA,'rights':'CC BY-SA 3.0; modern reconstruction, not original period scan; image not embedded','visual':'Romanian Governorate with Cernăuți capital, Herța in Dorohoi; counties/districts not sovereign boundaries, no verified CRS'}],
  'primaryDocuments':[{'date':'1940-06-26','source':'https://history.state.gov/historicaldocuments/frus1940v01/d502','note':'Soviet note text names Bessarabia and part of Bukovina, not Herța separately'},
   {'date':'1941-09-04','source':'https://upload.wikimedia.org/wikipedia/commons/7/71/Monitorul_Oficial_al_Rom%C3%A2niei._Partea_1_1941-09-04%2C_nr._209.pdf#page=2','note':'Monitorul Oficial no. 209, Law 790 of 3 Sep, arts 1 and 15 administrative provinces with Cernăuți center'},
   {'date':'1942-05-27','source':'https://upload.wikimedia.org/wikipedia/commons/1/15/Monitorul_Oficial_al_Rom%C3%A2niei._Partea_1_1942-05-27%2C_nr._120.pdf#page=43','note':'Monitorul Oficial no. 120, printed p4341, finance order no.12818 establishes Herța tax district in Dorohoi effective 1 Apr 1942'},
   {'date':'1943-07-15','source':'https://upload.wikimedia.org/wikipedia/commons/5/51/Monitorul_Oficial_al_Rom%C3%A2niei._Partea_a_2-a_1943-07-15%2C_nr._163.pdf#page=5','note':'Monitorul Oficial II no.163, printed p4857, Dorohoi Tribunal ruling 19 Apr 1943 documents Herța court and registry'},
   {'date':'1944-08-25','source':'https://history.state.gov/historicaldocuments/frus1944v04/d209','note':'Soviet government declaration of no intention to infringe Romanian independence; distinguish claim from conduct'},
   {'date':'1944-09-12','source':'https://avalon.law.yale.edu/wwii/rumania.asp','note':'Armistice art 4 restoration of boundary of 28 June 1940'},
   {'date':'1945-03-08/09','source':'https://history.state.gov/historicaldocuments/frus1945v05/d370','note':'Exchange Groza–Stalin on restoration of Romanian administration in northern Transylvania, pending peace treaty'},
   {'date':'1946','source':'https://history.state.gov/historicaldocuments/frus1946v04/d58','note':'Separate Romanian government participation in peace negotiations, its claim of sovereign rights'},
   {'date':'1947-02-10','source':'https://wwws.loc.gov/law/help/us-treaties/bevans/m-ust000004-0403.pdf#page=2','note':'Peace treaty arts 1–2, treaty entered into force 15 September 1947'}],
  'approximateProbes':PROBES,'externalAdministration1930':external,'countyCoverage1930':verified1930,'hertsa1930AreaSquareDegrees':hu.area,'hertsa1930PartAreasSquareDegrees':{k:g.area for k,g in h.items()},
  'hertsa1930DiagnosticOverlapByYear':intersections,'annual':annual,'wartimeNorthernPointYears1942to1943':war,'postwarRomanianControlPointYears1945to1946':postwar,
  'cluj1945Caveat':'Administration returned in March 1945; no Jan 1 attribution claimed','repeatedObservationsNotIndependentGeometries':True,
  'militaryVsLegal':'1942–43 German fill does not distinguish Romanian civil administration. 1945–46 Soviet fill conflates military/political influence with the distinct Romanian state. Exact political/occupation geometry open.',
  'externalRastersGeoreferenced':False,'polityGeometryChanged':0,'territorialFindingsClosed':0}
 a.output.write_bytes((json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False)+'\n').encode());print(json.dumps({'years':len(annual),'prewarCountiesCovered':len(verified1930),'hertsa1930Area':hu.area,'warPointYears':war,'postwarControlPointYears':postwar,'geometryChanged':0},ensure_ascii=False))

if __name__=='__main__':main()
