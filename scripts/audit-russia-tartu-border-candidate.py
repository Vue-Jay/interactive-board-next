#!/usr/bin/env python3
"""Evidence only: inspect dated Estonian National Archives county vectors.

Usage (Python 3 + Shapely 2.1 / GEOS, GDAL ogr2ogr):
  python scripts/audit-russia-tartu-border-candidate.py COUNTY1922.zip COUNTY1938.zip BASELINE_ATLAS OUTPUT_DIR

Do not import into the runtime atlas: its schema has no independently dated
foreign cartographic transfer provenance yet. This produces reproducible cut
masks and dry-run geometry proofs, without changing any source or atlas pack.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import zipfile

import shapely
from shapely.geometry import Point, mapping, shape
from shapely.ops import unary_union

SOURCE_SHA = 'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a'
ARCHIVE_SHA = {1922:'d92bd38419c057ab08321564d103bc42593d480beb33311c170c954250fdd934',1938:'b324be61e553f1ea75b1abf6ce5f145e6f4d168eb68b666f7060ef30a30285d3'}
ARCHIVES = {y:f'https://geoportaal.maaruum.ee/docs/haldus_asustus/ajaloolised/Maakond_{y}.zip' for y in ARCHIVE_SHA}
COUNTIES = {'Järva','Valga','Viljandi','Võru','Petseri','Tartu','Pärnu','Viru','Harju','Saare','Lääne'}
ESTONIAN_IDS = {12539:'38ef6570ffacd24d6e907d86ba3fe725bacc3cd2b4450f9b8302b8f5a399dd4b',12751:'986a4c23bf484cebdb525c5ed47ffce0bf739d67faa281f85879e889c54f7bdf',12823:'986a4c23bf484cebdb525c5ed47ffce0bf739d67faa281f85879e889c54f7bdf'}
SOVIET_IDS = {12535:'3a3dcc1ebec7a3d11aabbb0b8806fe152a520ad723aa9562d7d95ee8e1b0d23c',12550:'9c65053144e6c865cbbc58b57b176d2641f2974e2a74ddc311bb3620b8853b96',12591:'118a5f9fc2127185d7cfad79d8dc4395b8bf57012bf79606de16bcc9384a1e87',12636:'1261c5b01046fccc35bad2cfcf11638d7a70eb526c3f005525bc66248222c89f',12673:'d509470c941cfdabfcea85f4d71ef7b37fbf494f90034eb3c27cf9d998eb988b',12720:'1a544f0e8f95e76ef55f1a1492a4c85010c9c07bcd918929ed2d480f1ea4a401',12733:'0b80a4ddca8f2294f16a93513fa222250742ac4ac3c276c28cba00c145d1f291'}
ANCHORS = {'Narva':(28.19,59.38),'Ivangorod':(28.21,59.37),'Pechory':(27.61,57.81),'Tartu':(26.72,58.38),'Kingisepp':(28.61,59.37),'Pskov':(28.33,57.82)}
TOL = 1e-9


def sha_bytes(data): return hashlib.sha256(data).hexdigest()
def read_bytes_checked(path, expected):
    data = path.read_bytes()
    assert sha_bytes(data) == expected, f'Hash mismatch: {path.name}'
    return data


def normalized_hash(g):
    return sha_bytes(shapely.to_wkb(g.normalize(), output_dimension=2, byte_order=1))


def valid_area(g):
    assert not g.is_empty and g.is_valid and g.geom_type in ('Polygon','MultiPolygon') and g.area > 0, (g.geom_type,g.is_valid)
    return g


def source_counties(path, year, temp_dir):
    read_bytes_checked(path, ARCHIVE_SHA[year])
    basename = f'Maakond_{year}'
    # Extract only the necessary GIS components, never vendor metadata paths.
    with zipfile.ZipFile(path) as archive:
        for suffix in ('.shp','.shx','.dbf','.prj','.cpg'):
            name = basename + suffix
            (temp_dir/name).write_bytes(archive.read(name))
    assert 'Estonia_1997_Estonia_National_Grid' in (temp_dir/(basename+'.prj')).read_text()
    outfile = temp_dir/('county-'+str(year)+'.geojson')
    subprocess.run(['ogr2ogr','-f','GeoJSON','-t_srs','EPSG:4326','-lco','COORDINATE_PRECISION=8',str(outfile),str(temp_dir/(basename+'.shp'))],check=True)
    items = json.loads(outfile.read_text())['features']
    assert len(items) == 11
    data={};repairs=[]
    for row in items:
        name=row['properties']['NIMI'];g=shape(row['geometry'])
        if not g.is_valid:
            # Three western source counties contain self-touching rings.
            # This repair is only for the coarse whole-country IoU witness;
            # never repair Viru/Petseri, which define the actual cut mask.
            assert (year,name) in {(1922,'Saare'),(1922,'Lääne'),(1938,'Saare')}
            repaired=valid_area(shapely.make_valid(g))
            assert abs(repaired.area-g.area)<1e-12
            repairs.append({'year':year,'county':name,'invalidity':shapely.is_valid_reason(g),'areaDifferenceSquareDegrees':repaired.area-g.area,'usedOnlyForWholeCountryWitness':True})
            g=repaired
        data[name]=valid_area(g)
    assert set(data) == COUNTIES
    return data,repairs


def annual_records(directory):
    manifest_bytes = (directory/'manifest.json').read_bytes()
    manifest = json.loads(manifest_bytes)
    assert manifest['source']['sha256'] == SOURCE_SHA
    pack_cache = {}
    def year_records(year):
        block = next(b for b in manifest['blocks'] if b['from']<=year<=b['to'])
        if block['file'] not in pack_cache:
            payload = read_bytes_checked(directory/block['file'], block['sha256'])
            assert len(payload) == block['bytes']
            pack_cache[block['file']] = json.loads(payload)
        pack = pack_cache[block['file']]
        return [(record, shape(pack['geometries'][record['geometryId']])) for record in pack['records']
                if record['from']<=year<=record['to'] and record['role']=='polity' and record['geometryStatus']=='candidate']
    return year_records, sha_bytes(manifest_bytes)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ['county1922','county1938','baseline','out']:
        parser.add_argument(key,type=Path)
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='tartu-county-audit-') as tmp:
        source1922,repair1922=source_counties(args.county1922,1922,Path(tmp))
        source1938,repair1938=source_counties(args.county1938,1938,Path(tmp))
        evidence={1922:source1922,1938:source1938}
    all_outline={year:valid_area(unary_union(list(data.values()))) for year,data in evidence.items()}
    iou=all_outline[1922].intersection(all_outline[1938]).area/all_outline[1922].union(all_outline[1938]).area
    assert iou>0.9997, 'Independent year witnesses disagree substantially'
    for name in ('Narva','Ivangorod','Pechory','Tartu'):
        assert all(g.covers(Point(*ANCHORS[name])) for g in all_outline.values())
    for name in ('Kingisepp','Pskov'):
        assert all(not g.covers(Point(*ANCHORS[name])) for g in all_outline.values())
    # Intersect the actual *two dated county pairs*. No bounding rectangle,
    # manually interpolated boundary, modern mask or nearest-year fallback.
    county_common={n:valid_area(evidence[1922][n].intersection(evidence[1938][n])) for n in ('Viru','Petseri')}
    common=valid_area(unary_union(list(county_common.values())))
    assert all(common.covers(Point(*ANCHORS[n])) for n in ('Narva','Ivangorod','Pechory'))
    assert all(not common.covers(Point(*ANCHORS[n])) for n in ('Kingisepp','Pskov'))
    years, baseline_sha = annual_records(args.baseline)
    entries=[]; candidates={}
    for year in range(1921,1940):
        polities=years(year)
        est=[(r,g) for r,g in polities if r['sourceName']=='Estonia']
        sov=[(r,g) for r,g in polities if r['sourceName'] in ('Republics of the Soviet Union','Union of Soviet Socialist Republics')]
        assert len(est)==len(sov)==1, year
        (er,eg),(sr,sg)=est[0],sov[0]
        assert ESTONIAN_IDS.get(er['sourceIndex'])==er['geometryId'], year
        assert SOVIET_IDS.get(sr['sourceIndex'])==sr['geometryId'], year
        valid_area(eg);valid_area(sg)
        old_overlap=eg.intersection(sg)
        cut=valid_area(common.intersection(sg).difference(eg))
        # Two mutually corroborated historical counties, no additional
        # geography. Both affected areas must be genuine Soviet-only portions.
        assert cut.difference(common).area<TOL and cut.difference(sg).area<TOL and cut.intersection(eg).area<TOL
        assert all(sg.covers(Point(*ANCHORS[n])) and not eg.covers(Point(*ANCHORS[n])) and cut.covers(Point(*ANCHORS[n])) for n in ('Narva','Ivangorod'))
        assert eg.covers(Point(*ANCHORS['Pechory'])) and not cut.covers(Point(*ANCHORS['Pechory']))
        assert all(not cut.covers(Point(*ANCHORS[n])) for n in ('Tartu','Kingisepp','Pskov'))
        max_third=0.0
        for other,g in polities:
            if other['sourceIndex'] in (er['sourceIndex'],sr['sourceIndex']): continue
            if not g.intersects(cut): continue
            valid_area(g)
            overlap=g.intersection(cut).area
            assert overlap<TOL, (year,other['sourceIndex'],overlap)
            max_third=max(max_third,overlap)
        # Dry-run both resulting actual annual geometries, not just the mask.
        eg_new=valid_area(eg.union(cut));sg_new=valid_area(sg.difference(cut))
        union_error=eg.union(sg).symmetric_difference(eg_new.union(sg_new)).area
        new_overlap=eg_new.intersection(sg_new)
        overlap=new_overlap.area
        # The 1936–39 baseline already has a minute positive-area overlap.
        # This distinct pre-existing defect is not concealed or enlarged.
        assert union_error<TOL and new_overlap.symmetric_difference(old_overlap).area<TOL, (year,union_error,old_overlap.area,overlap)
        assert abs(eg_new.area-eg.area-cut.area)<TOL
        assert abs(sg.area-sg_new.area-cut.area)<TOL
        assert all(eg_new.covers(Point(*ANCHORS[n])) and not sg_new.covers(Point(*ANCHORS[n])) for n in ('Narva','Ivangorod','Pechory'))
        assert all(sg_new.covers(Point(*ANCHORS[n])) and not eg_new.covers(Point(*ANCHORS[n])) for n in ('Kingisepp','Pskov'))
        variant='1921-1935' if year<=1935 else '1936-1939'
        expected_area=0.29700431268494476 if year<=1935 else 0.2723636306772891
        assert abs(cut.area-expected_area)<TOL
        if variant in candidates:
            assert cut.equals(candidates[variant]), f'Changed geometry in {year}'
        else:
            candidates[variant]=cut
        entries.append({'year':year,'recipient':{'sourceIndex':er['sourceIndex'],'sourceName':er['sourceName'],'geometryId':er['geometryId']},'donor':{'sourceIndex':sr['sourceIndex'],'sourceName':sr['sourceName'],'geometryId':sr['geometryId']},'cutVariant':variant,'cutAreaSquareDegrees':cut.area,'cutWkbSha256':normalized_hash(cut),'recipientResultWkbSha256':normalized_hash(eg_new),'donorResultWkbSha256':normalized_hash(sg_new),'validResult':True,'combinedTerritorySymmetricDifferenceSquareDegrees':union_error,'baselineOverlapSquareDegrees':old_overlap.area,'resultOverlapSquareDegrees':overlap,'newOverlapBeyondBaselineSquareDegrees':new_overlap.difference(old_overlap).area,'maxThirdPolityOverlapSquareDegrees':max_third})
    # The transition years remain distinct; no cut has been emitted for them.
    assert [r['year'] for r in entries]==list(range(1921,1940))
    assert len(candidates)==2
    fs=[]
    def feature(name,geom,**properties):
        return {'type':'Feature','properties':{'id':name,'normalizedWkbSha256':normalized_hash(geom),**properties},'geometry':mapping(geom.normalize())}
    for y in (1922,1938):
        for n in ('Viru','Petseri'):
            fs.append(feature(f'witness-{y}-{n}',evidence[y][n],kind='historical-source-county',year=y,county=n,attribution='Rahvusarhiiv / Maa- ja Ruumiamet',source=ARCHIVES[y],archiveSha256=ARCHIVE_SHA[y]))
    for n,g in county_common.items():
        fs.append(feature('common-'+n,g,kind='intersection-of-two-dated-county-vectors'))
    for variant,cut in candidates.items():
        a,b=map(int,variant.split('-'))
        fs.append(feature('cut-'+variant,cut,kind='unapplied-source-component-cut-candidate',validInterval=[a,b],operation='intersect two dated county masks with original Soviet polygon; subtract from Soviet source and union to Estonia only after separate accepted integration',areaSquareDegrees=cut.area))
    args.out.mkdir(parents=True,exist_ok=True)
    # Canonical compact JSON makes the evidence independently hashable.
    geo_data=(json.dumps({'type':'FeatureCollection','features':fs},ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode()
    (args.out/'historical-atlas-russia-tartu-border-candidate-20261230.geojson').write_bytes(geo_data)
    report={'schemaVersion':1,'mode':'offline-evidence-dry-run-no-atlas-mutation','sourceSha256':SOURCE_SHA,'baselineManifestSha256':baseline_sha,'historicalSourceArchives':{str(y):{'url':ARCHIVES[y],'sha256':ARCHIVE_SHA[y],'countyCount':11,'sourceCrs':'EPSG:3301'} for y in (1922,1938)},'coordinateConversion':'GDAL ogr2ogr EPSG:4326, lon/lat, 8 decimals','gdalVersion':subprocess.check_output(['ogr2ogr','--version'],text=True).strip(),'shapelyVersion':shapely.__version__,'geosVersion':shapely.geos_version_string,'fullCountyUnionWitnessIoU':iou,'westernCountyTechnicalRepairs':repair1922+repair1938,'commonMasksSquareDegrees':{n:g.area for n,g in county_common.items()},'anchorProbesLonLat':ANCHORS,'yearlyProofs':entries,'geometryEvidenceFileSha256':sha_bytes(geo_data),'yearlyProofCount':len(entries),'candidateGeometryVariants':len(candidates),'atlasCardsActuallyChanged':0,'registryClosed':0,'transitionYearsUntouched':[1920,1940]}
    (args.out/'historical-atlas-russia-tartu-border-receipt-20261230.json').write_text(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False)+'\n')
    print(json.dumps({k:report[k] for k in ('yearlyProofCount','candidateGeometryVariants','fullCountyUnionWitnessIoU','geometryEvidenceFileSha256','atlasCardsActuallyChanged','registryClosed')},ensure_ascii=False))

if __name__=='__main__':
    main()
