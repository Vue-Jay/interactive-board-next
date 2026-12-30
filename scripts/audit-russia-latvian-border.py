#!/usr/bin/env python3
"""Read-only annual checks for missing Latvia and the Pytalovo point.
Usage: python scripts/audit-russia-latvian-border.py TIMELINE_DIR OUTPUT.json
No territorial contours or external geometries are transformed or generated.
"""
import hashlib,json,sys
from pathlib import Path
from shapely.geometry import shape,Point
SOURCE='fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'
PROBES={'Riga':(24.105,56.949),'Liepaja':(21.011,56.505),'Daugavpils':(26.537,55.871),'Pytalovo':(27.92,57.063),'PytalovoControl':(27.91542263,57.06925277)}
LT='Republic of Latvia';DE='German Empire';RU='Union of Soviet Socialist Republics';PRE='Republics of the Soviet Union'
latviaRows=((12518,1920,1935),(12776,1936,1938),(12810,1939,1939))
sovietRows=((12535,1920,1921),(12550,1922,1923),(12591,1924,1925),(12636,1926,1928),(12673,1929,1931),(12720,1932,1935),(12733,1936,1939))
def sha(x):return hashlib.sha256(x).hexdigest()
def main():
 root,out=map(Path,sys.argv[1:]);mraw=(root/'manifest.json').read_bytes();m=json.loads(mraw);assert m['source']['sha256']==SOURCE
 cache={};geoms={}
 def state(y):
  b=next(b for b in m['blocks']if b['from']<=y<=b['to']);
  if b['file']not in cache:
   raw=(root/b['file']).read_bytes();assert sha(raw)==b['sha256'] and len(raw)==b['bytes'];cache[b['file']]=json.loads(raw)
  p=cache[b['file']];items=[]
  for r in p['records']:
   if not(r['from']<=y<=r['to']and r['role']=='polity'and r['geometryStatus']=='candidate'):continue
   k=r['geometryId'];
   if k not in geoms:geoms[k]=shape(p['geometries'][k])
   items.append((r,geoms[k]))
  return items
 result=[];min_margin=1.;years=range(1917,1947)
 for y in years:
  rows=state(y);owners={}
  for n,xy in PROBES.items():
   q=Point(*xy);owners[n]=[(r['sourceIndex'],r['sourceName'],r['geometryId'],g.boundary.distance(q))for r,g in rows if g.covers(q)]
  if y in (1918,1919):
   expected=12446 if y==1918 else 12487
   assert not any(r['sourceName']==LT for r,g in rows)
   for n in ('Riga','Liepaja','Daugavpils'):
    assert [(i,name)for i,name,*_ in owners[n]]==[(expected,DE)]
  if 1920<=y<=1939:
   lit=next(i for i,f,t in latviaRows if f<=y<=t);sat=next(i for i,f,t in sovietRows if f<=y<=t)
   for n in ('Riga','Liepaja','Daugavpils'):assert [(i,name)for i,name,*_ in owners[n]]==[(lit,LT)]
   for n in ('Pytalovo','PytalovoControl'):
    assert [(i,name)for i,name,*_ in owners[n]]==[(sat,PRE if y<=1921 else RU)]
    min_margin=min(min_margin,owners[n][0][3]);assert owners[n][0][3]>.005
  if y in (1940,1944,1945):
   expected={1940:12839,1944:12944,1945:12966}[y]
   for n in ('Pytalovo','PytalovoControl'):assert [(i,name)for i,name,*_ in owners[n]]==[(expected,RU)]
  result.append({'year':y,'latviaSeparateRows':[r['sourceIndex']for r,g in rows if r['sourceName']==LT],'pointOwners':owners})
 receipt={'sourceSha256':SOURCE,'manifestSha256':sha(mraw),'probes':PROBES,'minimumSovietInteriorMarginForPytalovo1920To1939Degrees':min_margin,'coverageYears':len(result),'openSourceGapYears1918To1919':2,'pytalovoUnresolvedBoundaryYears1920To1939':20,'uniqueNewTerrainPolygons':0,'closedTerritorialFindings':0,'observations':result}
 out.write_text(json.dumps(receipt,indent=2,ensure_ascii=False)+'\n');print({k:v for k,v in receipt.items()if k not in ('observations','probes')})
if __name__=='__main__':main()
