#!/usr/bin/env python3
"""Read-only Memel/Klaipeda 1929 evidence; no polity geometry changes.

python scripts/audit-russia-memel-1929.py GOV_ARCHIVE.zip BASELINE_88b052 OUTPUT_DIR
1929 administrative map-derived GIS, official SSVA release CC BY 4.0.
Only a mathematical duplicate-removal sensitivity study on exact 1929.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import zipfile

import shapely
from shapely.geometry import Point,shape,mapping
from shapely.ops import unary_union

MANIFEST='a35a58631d7bc3ca845e4d4338f01a98f69b34184f4b70dc92e1d4aec75afec8'
CLIO='fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'
ZIP_SHA='2e00793aa66873d140f78f09ed425a7f397ec2823554b19308f83a22fbabf7b7'
SOURCE='https://data.gov.lt/datasets/3547/distribution/16601/download/'
METADATA='https://www.geoportal.lt/metadata-catalog/catalog/search/resource/details.page?uuid=%7BC55AA111-006F-49EA-8591-7F378130787F%7D'
ATTRIBUTION='Statybos sektoriaus vystymo agentūra / Lithuanian Geoportal, Tarpukario Lietuvos administracinis suskirstymas (2018 release; downloaded from Lithuanian Open Data Portal dataset 3547), 1929 cartographic source, CC BY 4.0; transformed, selected and intersected'
COUNTIES=('Klaipėdos','Šilutės','Pagėgių')
# Approximate coordinate probes, not exact historic settlement outlines.
SIX={'Klaipeda':(21.14,55.71),'Silute':(21.48,55.35),'Pagegiai':(21.91,55.14),'Rusne-probe':(21.38,55.3),'Priekule-probe':(21.32,55.56),'Kintai-probe':(21.26,55.42)}
CONTROL={'Gdansk':(18.64,54.35),'Gargzdai':(21.4,55.71),'Palanga':(21.07,55.92),'Sovetsk':(21.88,55.08),'Taurage':(22.28,55.25)}
PROBES={**SIX,**CONTROL,'Nida-edge-probe':(21.01,55.31)}
DAN='Free City of Danzig'; LT='Kingdom of Lithuania'; DE='Weimar Republic'
TOL=1e-8

def sha(b):return hashlib.sha256(b).hexdigest()
def wkb(g):return sha(shapely.to_wkb(g.normalize(),byte_order=1,output_dimension=2))
def valid(g):
 assert not g.is_empty and g.is_valid and g.geom_type in ('Polygon','MultiPolygon') and g.area>0,(g.geom_type,g.is_valid)
 return g
def near(x,y):assert abs(x-y)<TOL,(x,y)
def record(r):return {k:r[k]for k in ('sourceName','sourceIndex','sourceFrom','sourceTo','geometryId')}
def dump(o):return (json.dumps(o,ensure_ascii=False,indent=2,allow_nan=False)+'\n').encode()

def main():
 p=argparse.ArgumentParser(description=__doc__)
 for name in ('source_zip','baseline','out'): p.add_argument(name,type=Path)
 a=p.parse_args()
 assert sha(a.source_zip.read_bytes())==ZIP_SHA,'Changed original Lithuania 1929 archive'
 raw=(a.baseline/'manifest.json').read_bytes();assert sha(raw)==MANIFEST;m=json.loads(raw);assert m['source']['sha256']==CLIO
 with tempfile.TemporaryDirectory(prefix='memel1929-') as td:
  t=Path(td)
  names=('Apskritys','Valsciai','Ribos')
  with zipfile.ZipFile(a.source_zip) as z:
   for n in names:
    for ext in ('.shp','.dbf','.shx','.prj','.cpg'):
     name=n+ext;(t/name).write_bytes(z.read(name))
  assert len({(t/(n+'.prj')).read_bytes() for n in names})==1
  for n in names:
   out=subprocess.check_output(['ogrinfo','-so','-al',str(t/(n+'.shp'))],text=True)
   assert 'ID["EPSG",3346]' in out and 'LKS94 / Lithuania TM' in out,(n,out)
  def convert(out,inp,fields,precision,opts,crs,polygons=True):
   subprocess.run(['ogr2ogr','-f','GeoJSON','-select',fields,'-lco',f'COORDINATE_PRECISION={precision}',*opts,str(t/out),str(inp)],check=True)
   d=json.loads((t/out).read_bytes());assert d['crs']['properties']['name']==crs
   return [(f['properties'],valid(shape(f['geometry'])) if polygons else shape(f['geometry']))for f in d['features']]
  wgs='urn:ogc:def:crs:OGC:1.3:CRS84'; native='urn:ogc:def:crs:EPSG::3346'; to4326=['-t_srs','EPSG:4326']
  county=convert('county.geojson',t/'Apskritys.shp','Apskritis',8,to4326,wgs)
  volost=convert('volost.geojson',t/'Valsciai.shp','name,Apskritis,tikrinimas',8,to4326,wgs)
  lines=convert('lines.geojson',t/'Ribos.shp','Siena',8,to4326,wgs,False)
  original=convert('original.geojson',t/'Apskritys.shp','Apskritis',4,[],native)
  roundtrip=convert('roundtrip.geojson',t/'county.geojson','Apskritis',4,['-t_srs','EPSG:3346'],native)
 assert len(county)==len(original)==len(roundtrip)==32 and len(volost)==413 and len(lines)==2
 cg={p['Apskritis']:g for p,g in county};og={p['Apskritis']:g for p,g in original};rg={p['Apskritis']:g for p,g in roundtrip}
 assert cg.keys()==og.keys()==rg.keys() and len(cg)==32
 roundchecks=[]
 for n in (*COUNTIES,'Kretingos','Tauragės'):
  hd=og[n].hausdorff_distance(rg[n]);iou=og[n].intersection(rg[n]).area/og[n].union(rg[n]).area
  assert hd<.001 and iou>.99999995,(n,hd,iou)
  roundchecks.append({'county':n,'roundtripHausdorffMetres':hd,'roundtripIoU':iou})
 me=valid(unary_union([cg[n]for n in COUNTIES]));near(me.area,.35264709645852776)
 district=[(p,g)for p,g in volost if p['Apskritis'] in COUNTIES];assert len(district)==3
 # Source intentionally represents the three autonomous-region counties in
 # both layers; lower-level names are absent. Do not invent 1929 volost names.
 assert all(p['name'] is None for p,g in district)
 near(me.symmetric_difference(unary_union([g for p,g in district])).area,0)
 german_line,=[g for p,g in lines if p['Siena']=='su Vokietija']
 assert german_line.is_valid and german_line.geom_type=='LineString'
 near(german_line.length,2.2190573071544404)
 near(me.boundary.intersection(german_line).length,2.2184357565344586)
 ext={}
 for name,xy in PROBES.items():
  q=Point(*xy);matches=[(p,g)for p,g in county if g.covers(q)]
  ext[name]={'point':xy,'counties':[{'name':p['Apskritis'],'interiorMarginDegrees':g.boundary.distance(q)}for p,g in matches],'memelSourceCovers':me.covers(q)}
  if name in SIX:
   assert len(matches)==1 and matches[0][0]['Apskritis'] in COUNTIES and matches[0][1].boundary.distance(q)>.005,name
  elif name=='Nida-edge-probe':
   assert me.covers(q) and me.boundary.distance(q)<.001
  else:assert not me.covers(q),name
 assert [x['name']for x in ext['Klaipeda']['counties']]==['Klaipėdos']
 assert [x['name']for x in ext['Silute']['counties']]==['Šilutės']
 assert [x['name']for x in ext['Pagegiai']['counties']]==['Pagėgių']
 cache={};gc={}
 def rows(y):
  b=next(b for b in m['blocks'] if b['from']<=y<=b['to'])
  if b['file'] not in cache:
   r=(a.baseline/b['file']).read_bytes();assert len(r)==b['bytes'] and sha(r)==b['sha256'];cache[b['file']]=json.loads(r)
  pk=cache[b['file']]
  for r in pk['records']:
   if r['from']<=y<=r['to'] and r['role']=='polity' and r['geometryStatus']=='candidate':
    if r['geometryId'] not in gc:gc[r['geometryId']]=shape(pk['geometries'][r['geometryId']])
    yield r,gc[r['geometryId']]
 annual=[];base=None;early=0;duplicate=0;transition=0
 for y in range(1918,1941):
  yr=list(rows(y));owners={n:[record(r)for r,g in yr if g.covers(Point(*xy))]for n,xy in PROBES.items()}
  if y==1929:base=yr
  expected={'German Empire'} if y==1918 else {DAN} if y<=1923 else {DAN,LT} if y<=1935 else {LT} if y<=1938 else {'Nazi Germany'}
  for n in SIX:assert {r['sourceName']for r in owners[n]}==expected,(n,y,owners[n])
  if y==1919:transition+=len(SIX)
  elif 1920<=y<=1923:early+=len(SIX)
  elif 1924<=y<=1935:duplicate+=len(SIX)
  if 1919<=y<=1939:
   assert [r['sourceName']for r in owners['Gdansk']]==[DAN]
   for n in ('Gargzdai','Palanga','Taurage'):assert [r['sourceName']for r in owners[n]]==[LT],(n,y)
   (dr,dg),=[(r,g)for r,g in yr if r['sourceName']==DAN]
   assert dr['sourceIndex']==(12499 if y==1919 else 12548 if y<=1935 else 12756 if y<=1938 else 12829)
   if y<=1935:
    parts=list(shapely.get_parts(dg));assert len(parts)==2
    assert parts[0].covers(Point(*CONTROL['Gdansk'])) and all(parts[1].covers(Point(*xy))for xy in SIX.values())
   else:assert dg.geom_type=='Polygon' and not me.intersects(dg)
  assert owners['Nida-edge-probe']==[],(y,owners['Nida-edge-probe'])
  annual.append({'year':y,'transitionOrWarControl':y in (1919,1920,1923,1924,1925,1939,1940),'owners':owners})
 assert early==24 and duplicate==72 and transition==6 and base
 (rr,dz),=[(r,g)for r,g in base if r['sourceName']==DAN]
 (lr,lt),=[(r,g)for r,g in base if r['sourceName']==LT]
 (gr,de),=[(r,g)for r,g in base if r['sourceName']==DE]
 valid(dz);valid(lt);valid(de)
 assert rr['sourceIndex']==12548 and rr['geometryId']=='cb208f675a99885cbb5dba8512f1fdc8ccbf29e46e5381446d76f4ac676b5c39'
 assert lr['sourceIndex']==12610 and lr['geometryId']=='fd9e1b6e9128bab2250a6832873f6061bd156e6de6570c5afa3e0cfa56b4201a'
 assert gr['sourceIndex']==12618 and gr['geometryId']=='4291da7cd5fbaa941bb320649c0dd659630e57069bfae5629adda81cd2723513'
 proper,component=map(valid,shapely.get_parts(dz))
 near(proper.area,.358041354076704);near(component.area,.3281039083522046)
 assert proper.covers(Point(*CONTROL['Gdansk'])) and not proper.intersects(me) and not proper.intersects(component)
 near(component.intersection(lt).area,.3087464497988813);near(component.intersection(de).area,.011899516237419697)
 iou=component.intersection(me).area/component.union(me).area;near(iou,.5572817212299385)
 covered=[];external_intersections=[]
 for r,g in base:
  if g.intersects(me):
   x=me.intersection(g);covered.append(x)
   if x.area>TOL:external_intersections.append({'record':record(r),'intersectionSquareDegrees':x.area})
 assert {x['record']['sourceName']for x in external_intersections}=={DAN,LT,DE}
 uncovered=me.difference(unary_union(covered)).area;near(uncovered,.007365250961134125)
 # No transfer. Only existing disputed Danzig coverage also covered by LT
 # and independently evidenced by the exact 1929 polygons. Keep all other
 # source pieces, even clearly mislabelled but without sufficient geometry.
 dup=valid(component.intersection(lt).intersection(me));near(dup.area,.23470654377314737)
 pieces=sorted(shapely.get_parts(dup),key=lambda p:p.area,reverse=True);assert len(pieces)==3
 near(pieces[0].area,.22876326140332784)
 assert all(pieces[0].contains(Point(*xy)) for xy in SIX.values())
 for q in (component,lt,me):near(dup.difference(q).area,0)
 other_touches=[]
 for r,g in base:
  if r['sourceName'] not in (DAN,LT) and dup.intersects(g):
   inter=dup.intersection(g);near(inter.area,0)
   other_touches.append({'record':record(r),'contactType':inter.geom_type,'areaSquareDegrees':inter.area,'lengthDegrees':inter.length})
 assert [x['record']['sourceName']for x in other_touches]==[DE]
 newd=valid(dz.difference(dup));err=dz.union(lt).symmetric_difference(newd.union(lt)).area
 near(err,0);near(newd.intersection(lt).area,.07403990602573418)
 near(newd.intersection(de).area,dz.intersection(de).area)
 # Original western Danzig polygon exactly retained.
 assert any(g.equals_exact(proper,0) for g in shapely.get_parts(newd)) or any(g.equals(proper) for g in shapely.get_parts(newd))
 changes=[]
 for name,xy in PROBES.items():
  q=Point(*xy);before=sorted(r['sourceName']for r,g in base if g.covers(q))
  after=sorted(r['sourceName']for r,g in base if (newd if r['sourceName']==DAN else g).covers(q))
  assert (before!=after)==(name in SIX)
  if name in SIX:assert before==sorted([DAN,LT]) and after==[LT]
  changes.append({'name':name,'before':before,'after':after})
 def feat(id,g,kind,desc):
  return {'type':'Feature','properties':{'id':id,'kind':kind,'referenceYear':1929,'source':SOURCE,'sourceSha256':ZIP_SHA,'license':'CC BY 4.0','attribution':ATTRIBUTION,'originalCRS':'EPSG:3346','outputCRS':'OGC:CRS84','normalizedWkbSha256':wkb(g),'derivation':desc,'scope':'historical source and unapplied duplicate-removal candidate, not an installed polity polygon'},'geometry':mapping(g.normalize())}
 geo=(json.dumps({'type':'FeatureCollection','features':[
  *[feat('memel1929-'+n,cg[n],'dated-administrative-source','Single county from Apskritys')for n in COUNTIES],
  feat('memel1929-three-counties',me,'dated-administrative-source','Union of three historically attested counties'),
  feat('memel1929-duplicate-candidate',dup,'unapplied-duplicate-removal-candidate','Intersection of 1929 source counties, original eastern Danzig component and original Lithuania; zero third-owner area') ]},ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode()
 report={'schemaVersion':1,'mode':'read-only 1929 source/dry run, no transfer and no atlas geometry change','baseManifestSha256':sha(raw),'cliopatriaSha256':CLIO,
  'source':{'referenceYear':1929,'downloadUrl':SOURCE,'originalPortalDownload':'https://www.geoportal.lt/download/opendata/Valsciai/Tarpukario_valsciai.zip','catalog':'https://data.gov.lt/datasets/3547/?resource_version=3181','metadata':METADATA,'sha256':ZIP_SHA,'attribution':ATTRIBUTION,'license':'CC BY 4.0','originalCRS':'EPSG:3346','outputCRS':'OGC:CRS84','counties':len(county),'volosts':len(volost),'borderLines':len(lines),'roundtripChecks':roundchecks,'projectionCaveat':'explicit identical PRJs; roundtrip checks numerical conversion only, not historical map position accuracy; source map 1:750000','mapOriginal':'https://bib.gwsh.edu.pl/ici/recorddetail?id=oai%3Apolona.pl%3A113778958','mapPreview':'https://commons.wikimedia.org/wiki/File:Mapa_rozsiedlenia_ludno%C5%9Bci_polskiej_na_terenie_Litwy_w_1929.jpg','mapPreviewRenderedJpegSha256':'8fda339b6e9115fb274e113a475d1670a87ebea1fc5c5cb94f6af64b67e33235','mapPreviewCaveat':'visual web-returned 1000x757 preview; no raw high-resolution raster, no georeferencing, not used to derive polygons','volostAggregateSymmetricDifferenceSquareDegrees':me.symmetric_difference(unary_union([g for p,g in district])).area,'volostCaveat':'three county aggregate records have null subdivision names; no claim to independent 1929 lower-level boundaries','germanBorderLineLengthDegrees':german_line.length,'germanBorderLineSharedWithMemelDegrees':me.boundary.intersection(german_line).length},
  'software':{'shapely':shapely.__version__,'geos':shapely.geos_version_string,'gdal':subprocess.check_output(['ogr2ogr','--version'],text=True).strip()},
  'annualStatesInspected':len(annual),'wrongDanzigPointYears1920To1923':early,'duplicatePointYears1924To1935':duplicate,'transitional1919ObservationsNotIncluded':transition,'countCaveat':'6 rounded probes × 16 years=96 repeated observations (24 wrong,72 duplicate); 1919 transitional 6 separate; not independent boundaries; Nida edge probe not counted',
  'annualPointObservations':annual,'dated1929PointObservations':ext,'mapCardYears1919To1939':list(range(1919,1940)),
  'dryRun1929':{'danzigRecord':record(rr),'lithuaniaRecord':record(lr),'germanyRecord':record(gr),'originalDanzigWesternAreaSquareDegrees':proper.area,'originalDanzigEasternAreaSquareDegrees':component.area,'originalDanzigEasternWkbSha256':wkb(component),'externalMemelAreaSquareDegrees':me.area,'sourceComparisonIoU':iou,'externalRegionIntersections':external_intersections,'externalUncoveredSquareDegrees':uncovered,'originalEasternDanzigLithuaniaOverlapSquareDegrees':component.intersection(lt).area,'originalEasternDanzigGermanyOverlapSquareDegrees':component.intersection(de).area,'selectedDuplicateAreaSquareDegrees':dup.area,'selectedDuplicateWkbSha256':wkb(dup),'selectedPartsSquareDegrees':[g.area for g in pieces],'thirdPolitiesBoundaryTouch':other_touches,'newDanzigWkbSha256':wkb(newd),'remainingDanzigLithuaniaOverlapSquareDegrees':newd.intersection(lt).area,'unchangedDanzigGermanyOverlapSquareDegrees':newd.intersection(de).area,'combinedTerritorySymmetricDifferenceSquareDegrees':err,'probeChanges':changes,'open':'No import, no transfer, no full component removal. Existing Germany overlap and all unproven remainder retained; no Nida coast reconstruction.'},
  'historicalSources':{'VersaillesArticle99':'https://history.state.gov/historicaldocuments/frus1919Parisv13/ch12subch10','VersaillesArticle100':'https://history.state.gov/historicaldocuments/frus1919Parisv13/ch12subch11','MemelConvention1924':'https://treaties.un.org/doc/Publication/UNTS/LON/Volume%2029/v29.pdf#page=87','MemelMuseum':'https://archyvas.mlimuziejus.lt/en/history-of-the-region/','LithuanianEncyclopedia':'https://www.vle.lt/straipsnis/klaipedos-krastas/'},
  'geometryEvidenceSha256':sha(geo),'actualGeometryCardsChanged':0,'territorialFindingsClosed':0}
 a.out.mkdir(parents=True,exist_ok=True)
 (a.out/'historical-atlas-russia-memel-1929-candidate-20261230.geojson').write_bytes(geo)
 (a.out/'historical-atlas-russia-memel-1929-receipt-20261230.json').write_bytes(dump(report))
 print(json.dumps({k:report[k]for k in ('annualStatesInspected','wrongDanzigPointYears1920To1923','duplicatePointYears1924To1935','transitional1919ObservationsNotIncluded','geometryEvidenceSha256','actualGeometryCardsChanged','territorialFindingsClosed')},ensure_ascii=False))
if __name__=='__main__':main()
