// Extract public-domain Natural Earth ADM1 geometry from the pinned archive.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import polygonClipping from 'polygon-clipping';
const [input,output]=process.argv.slice(2);
assert.ok(input&&output);
const data=JSON.parse(fs.readFileSync(input,'utf8'));
const rows=data.features.filter(f=>f.properties.iso_3166_2==='AE-RK');
assert.ok(rows.length,'No Natural Earth Ras Al Khaimah administrative feature');
const parts=rows.flatMap(f=>f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates);
const geometry={type:'MultiPolygon',coordinates:polygonClipping.union(...parts)};
const points=geometry.coordinates.flat(2);
assert.ok(points.length>20&&points.every(([x,y])=>x>55&&x<57&&y>24&&y<27));
const hash=crypto.createHash('sha256').update(JSON.stringify(geometry)).digest('hex');
const result={source:'https://github.com/nvkelso/natural-earth-vector/blob/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_10m_admin_1_states_provinces.geojson',iso:'AE-RK',hash,geometry};
fs.writeFileSync(output,JSON.stringify(result)+'\n');
console.log('Pinned Natural Earth mask:',rows.map(f=>f.properties.name),hash,points.length);
