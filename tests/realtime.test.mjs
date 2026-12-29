import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, globals = {}) {
  const exports = {};
  const source = readFileSync(new URL(`../src/${file}.ts`, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, ...globals });
  return exports;
}
const { documentFingerprint, sharedBoardFingerprint, isOwnRemoteRevision, remoteUpdateDecision } = load('boardSync');
const document = { version: 1, title: 'Board', view: { x: 0, y: 0, zoom: 1 }, items: [] };

test('own echo before RPC acknowledgement waits; afterwards it cannot reapply', () => {
  assert.equal(remoteUpdateDecision(4, 5, true, true), 'defer');
  // HTTP save succeeded with version 5, but the user already made another edit.
  assert.equal(remoteUpdateDecision(5, 5, false, true), 'ignore');
  assert.equal(remoteUpdateDecision(5, 4, false, false), 'ignore');
});

test('unsaved edits and active drafts conflict; a clean viewer applies changes', () => {
  assert.equal(remoteUpdateDecision(4, 5, false, true), 'conflict');
  assert.equal(remoteUpdateDecision(4, 5, false, false), 'apply');
  // Another tab/device using the same account is still an external change.
  assert.equal(remoteUpdateDecision(5, 6, false, false), 'apply');
});

test('changing local pan or zoom is not a collaborative document edit', () => {
  const original={...document,items:[{id:'one',kind:'pen',points:[{x:1,y:1}]}]};
  const anotherView={...original,view:{x:400,y:-200,zoom:3}};
  assert.equal(documentFingerprint(original),documentFingerprint(anotherView),
    'the fingerprint deliberately omits personal viewport state');
  assert.equal(sharedBoardFingerprint(original),sharedBoardFingerprint(anotherView));
  assert.notEqual(sharedBoardFingerprint(original),
    sharedBoardFingerprint({...anotherView,items:[...anotherView.items,{id:'two',kind:'pen'}]}));
  assert.equal(remoteUpdateDecision(2,3,false,
    sharedBoardFingerprint(original)!==sharedBoardFingerprint(anotherView)),'apply');
});

test('subject and background sharing edits are real shared revisions', () => {
  const baseline={...document,subject:'',backgroundShared:true};
  const changedSubject={...baseline,subject:'chemistry'};
  const changedSharing={...baseline,backgroundShared:false};
  assert.notEqual(documentFingerprint(baseline),documentFingerprint(changedSubject),
    'Changing only the board subject must create a server revision');
  assert.notEqual(sharedBoardFingerprint(baseline),sharedBoardFingerprint(changedSharing),
    'Changing only background-sharing must not be lost by autosave');
  assert.equal(documentFingerprint(document),documentFingerprint(baseline),
    'Missing legacy metadata is equivalent to the default values');
  assert.equal(documentFingerprint(changedSubject),sharedBoardFingerprint(changedSubject),
    'The personal viewport is omitted by both fingerprint helpers');
  assert.equal(documentFingerprint(changedSubject),
    documentFingerprint({...changedSubject,view:{x:55,y:-1,zoom:4}}),
    'Different student zoom and pan never produce a shared conflict');
});

test('lost HTTP acknowledgement identifies own save without ignoring another device', () => {
  const attempt = { version: 5, fingerprint: documentFingerprint(document) };
  const row = { updated_by: 'owner', version: 5, document };
  assert.equal(isOwnRemoteRevision(row, 'owner', attempt), true);
  assert.equal(isOwnRemoteRevision({ ...row, updated_by: 'editor' }, 'owner', attempt), false);
  assert.equal(isOwnRemoteRevision({ ...row, version: 6 }, 'owner', attempt), false);
  assert.equal(isOwnRemoteRevision({ ...row, document: { ...document, title: 'Another device' } }, 'owner', attempt), false);
  const {createDocumentFingerprintReader}=load('boardSync');
  const read=createDocumentFingerprintReader();
  let hashes=0;
  const counted=doc=>{hashes++;return read(doc)};
  assert.equal(isOwnRemoteRevision(row,'owner',attempt,counted),true);
  assert.equal(isOwnRemoteRevision({...row,updated_by:'student'},'owner',attempt,counted),false);
  assert.equal(isOwnRemoteRevision({...row,document:{...document,title:'Other tab'}},'owner',attempt,counted),false);
  assert.equal(hashes,2,'Foreign revisions skip hashing; same-user edits still compare exact contents');
});

test('JSONB property ordering does not cause an autosave echo', () => {
  const reordered = { items: [], view: { zoom: 1, y: 0, x: 0 }, title: 'Board', version: 1 };
  assert.equal(documentFingerprint(document), documentFingerprint(reordered));
  assert.notEqual(documentFingerprint(document), documentFingerprint({ ...document, title: 'Local edit' }));
});

function harness(options = {}) {
  const sockets = [], statuses = [], documents = [], timers = new Map(), listeners = new Map();
  let timerId = 0;
  let reads = 0;
  let probes = 0;
  class Socket {
    static OPEN = 1;
    readyState = 0;
    sent = [];
    closed = false;
    constructor(url) { this.url = url; sockets.push(this); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.closed = true; this.readyState = 3; }
    open() { this.readyState = 1; this.onopen?.(); }
    message(event, payload = {}, topic = 'realtime:board:board-id', ref = null) {
      this.onmessage?.({ data: JSON.stringify({ event, payload, topic, ref }) });
    }
    ready() { this.message('system', { extension: 'postgres_changes', status: 'ok' }); }
  }
  const backend = {
    isRemoteBackendEnabled: () => options.enabled !== false,
    getRealtimeSocketUrl: () => 'wss://test.invalid?apikey=public',
    getRemoteSession: options.session ?? (async () => ({ access_token: 'user-token' })),
    getRemoteBoardDocument: async id => {
      reads++;
      return options.read ? options.read(id) : { board_id: id, version: reads, document };
    },
    getRemoteBoardDocumentVersion: async id => {
      probes++;
      return options.probeVersion ? options.probeVersion(id) : null;
    },
  };
  const clock = (callback, ms, interval) => { const id = ++timerId; timers.set(id, { callback, ms, interval }); return id; };
  const { subscribeBoardDocument } = load('boardRealtime', {
    require: () => backend, WebSocket: Socket, navigator: { onLine: true },
    setTimeout: (fn, ms) => clock(fn, ms, false), clearTimeout: id => timers.delete(id),
    setInterval: (fn, ms) => clock(fn, ms, true), clearInterval: id => timers.delete(id),
    window: {
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: name => listeners.delete(name),
    },
  });
  const stop = subscribeBoardDocument('board-id', row => documents.push(row), status => statuses.push(status));
  const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const fire = ms => {
    const entry = [...timers].find(([, timer]) => timer.ms === ms);
    assert.ok(entry, `expected timer ${ms}`);
    if (!entry[1].interval) timers.delete(entry[0]);
    entry[1].callback();
  };
  return { sockets, statuses, documents, timers, listeners, stop, tick, fire, reads: () => reads, probes: () => probes };
}

test('subscription uses current-board filters and JWT; ready and events fetch latest', async () => {
  const h = harness(); await h.tick();
  const ws = h.sockets[0]; ws.open();
  const join = ws.sent[0];
  assert.equal(join.event, 'phx_join');
  assert.equal(join.payload.access_token, 'user-token');
  assert.equal(join.payload.config.postgres_changes.length, 2);
  for (const filter of join.payload.config.postgres_changes) {
    assert.equal(filter.table, 'board_documents');
    assert.equal(filter.filter, 'board_id=eq.board-id');
  }
  ws.ready(); await h.tick();
  assert.equal(h.statuses.at(-1), 'online');
  assert.equal(h.documents.length, 1);
  ws.message('postgres_changes'); await h.tick();
  assert.equal(h.documents.length, 2);
  ws.message('postgres_changes', {}, 'realtime:board:other'); await h.tick();
  assert.equal(h.documents.length, 2);
  h.stop();
});

test('unmount/board switch/logout cleanup closes socket and removes all timers/listeners', async () => {
  const h = harness(); await h.tick(); const ws = h.sockets[0]; ws.open(); ws.ready(); await h.tick();
  const previousMessage = ws.onmessage;
  h.stop(); h.stop();
  assert.equal(ws.closed, true);
  assert.equal(h.timers.size, 0);
  assert.equal(h.listeners.size, 0);
  const count = h.reads();
  previousMessage({ data: JSON.stringify({ topic: 'realtime:board:board-id', event: 'postgres_changes' }) });
  await h.tick();
  assert.equal(h.reads(), count);
});

test('cleanup before session resolves cannot create a late socket', async () => {
  let resolve;
  const h = harness({ session: () => new Promise(done => { resolve = done; }) });
  h.stop(); resolve({ access_token: 'user-token' }); await h.tick();
  assert.equal(h.sockets.length, 0);
  assert.equal(h.timers.size, 0);
});

test('cleanup suppresses a late REST response', async () => {
  let resolve;
  const h = harness({ read: () => new Promise(done => { resolve = done; }) });
  await h.tick(); h.sockets[0].open(); h.sockets[0].ready(); await h.tick();
  h.stop(); resolve({ board_id: 'board-id', version: 8, document }); await h.tick();
  assert.equal(h.documents.length, 0);
});

test('disconnect retries and rereads changes missed during outage', async () => {
  const h = harness(); await h.tick(); const ws = h.sockets[0]; ws.open(); ws.ready(); await h.tick();
  ws.onclose();
  assert.equal(h.statuses.at(-1), 'reconnecting');
  assert.equal(ws.closed, true);
  h.fire(1000); await h.tick();
  const next = h.sockets[1]; next.open(); next.ready(); await h.tick();
  assert.equal(h.documents.length, 2);
  assert.equal(h.statuses.at(-1), 'online');
  h.stop();
});

test('unanswered heartbeat reconnects; local mode creates no subscription', async () => {
  const h = harness(); await h.tick(); h.sockets[0].open(); h.sockets[0].ready();
  h.fire(25000); h.fire(25000);
  assert.equal(h.sockets[0].closed, true);
  h.stop();
  const local = harness({ enabled: false }); await local.tick();
  assert.equal(local.sockets.length, 0);
  assert.equal(local.timers.size, 0);
  assert.equal(local.listeners.size, 0);
  local.stop();
});

test('expired JWT is refreshed on the existing channel', async () => {
  let token = 'initial-token';
  const h = harness({ session: async () => ({ access_token: token }) });
  await h.tick(); const ws = h.sockets[0]; ws.open(); ws.ready(); await h.tick();
  token = 'refreshed-token';
  h.fire(20000); await h.tick();
  const update = ws.sent.at(-1);
  assert.equal(update.event, 'access_token');
  assert.equal(update.payload.access_token, token);
  assert.equal(h.sockets.length, 1);
  h.stop();
});

test('join timeout retries and cleanup cancels the pending retry', async () => {
  const h = harness(); await h.tick(); h.sockets[0].open();
  h.fire(15000);
  assert.equal(h.sockets[0].closed, true);
  assert.equal(h.statuses.at(-1), 'reconnecting');
  assert.equal(h.timers.size, 1);
  h.stop();
  assert.equal(h.timers.size, 0);
});


test('full Realtime record is applied immediately, without an extra REST fetch',async()=>{
  const h=harness();await h.tick();
  const ws=h.sockets[0];ws.open();ws.ready();await h.tick();
  assert.equal(h.reads(),1);
  const latest={board_id:'board-id',version:31,
    document:{...document,title:'Immediate peer edit'}};
  ws.message('postgres_changes',{data:{record:latest}});
  assert.equal(h.documents.length,2,'full WAL row is applied within the message callback');
  assert.equal(h.documents[1].version,31);
  assert.equal(h.reads(),1,'fast path must avoid a second authenticated fetch');
  ws.message('postgres_changes',{data:{record:latest}});
  assert.equal(h.documents.length,2,'duplicate event must not trigger another application');
  ws.message('postgres_changes',{record:{...latest,version:29}});
  assert.equal(h.documents.length,2,'late event must never roll back a newer version');
  h.stop();
});

test('key-only notifications are coalesced and still recover via RLS',async()=>{
  const h=harness();await h.tick();const ws=h.sockets[0];
  ws.open();ws.ready();await h.tick();
  ws.message('postgres_changes');
  ws.message('postgres_changes');
  ws.message('postgres_changes');
  await h.tick();
  assert.equal(h.reads(),2,'burst must trigger just one REST read');
  assert.equal(h.documents.length,2);
  h.stop();
});

test('a slow initial REST result cannot overwrite a newer Realtime record',async()=>{
  let release;
  const h=harness({read:()=>new Promise(resolve=>{release=resolve})});
  await h.tick();const ws=h.sockets[0];ws.open();ws.ready();await h.tick();
  const newRow={board_id:'board-id',version:40,
    document:{...document,title:'New live state'}};
  ws.message('postgres_changes',{data:{record:newRow}});
  release({board_id:'board-id',version:39,document});
  await h.tick();
  assert.equal(h.documents.length,1);
  assert.equal(h.documents[0].version,40);
  h.stop();
});

test('malformed or cross-board full WAL records cannot apply to this board',async()=>{
  const h=harness();await h.tick();const ws=h.sockets[0];
  ws.open();ws.ready();await h.tick();
  ws.message('postgres_changes',{data:{record:{
    board_id:'another-board',version:50,document}}});
  await h.tick();
  assert.equal(h.documents.length,1);
  assert.equal(h.documents[0].board_id,'board-id');
  h.stop();
});


test('key-only thumbnail updates and unchanged reconnect read only revision metadata',async()=>{
  let serverVersion=1;
  const h=harness({
    read:()=>({board_id:'board-id',version:serverVersion,document}),
    probeVersion:()=>serverVersion,
  });
  await h.tick();const ws=h.sockets[0];ws.open();ws.ready();await h.tick();
  assert.equal(h.reads(),1,'First load must still fetch the full board');
  assert.equal(h.documents.length,1);
  // Preview PATCH keeps the same revision. Before optimization each notification
  // downloaded the entire board despite no new content.
  for(let i=0;i<4;i++){ws.message('postgres_changes');await h.tick()}
  assert.equal(h.reads(),1,'Unchanged key-only events must transfer zero full boards');
  assert.equal(h.probes(),4,'Each event verifies revision under the same RLS');
  serverVersion=2;
  ws.message('postgres_changes');await h.tick();
  assert.equal(h.reads(),2,'New revision must still fetch the full board');
  assert.equal(h.documents.at(-1).version,2);
  // Reconnection always refreshes a tiny version; no duplicate full-document GET.
  ws.onclose();h.fire(1000);await h.tick();
  const next=h.sockets[1];next.open();next.ready();await h.tick();
  assert.equal(h.reads(),2,'Unchanged reconnect must not reload a full document');
  serverVersion=3;
  next.message('postgres_changes');await h.tick();
  assert.equal(h.reads(),3,'Updates after reconnect must not be missed');
  assert.equal(h.documents.at(-1).version,3);
  h.stop();
});

test('failed or unavailable version probe falls back to full authenticated load',async()=>{
  const h=harness({probeVersion:()=>{throw new Error('version probe unavailable')}});
  await h.tick();const ws=h.sockets[0];ws.open();ws.ready();await h.tick();
  assert.equal(h.reads(),1);
  ws.message('postgres_changes');await h.tick();
  assert.equal(h.reads(),2,'Do not mistake a failed probe for an unchanged document');
  assert.equal(h.documents.at(-1).version,2);
  assert.equal(h.statuses.at(-1),'online');
  h.stop();
});

test('key-only WAL with an acknowledged revision skips even the version probe',async()=>{
  let serverVersion=1;
  const h=harness({
    read:()=>({board_id:'board-id',version:serverVersion,document}),
    probeVersion:()=>serverVersion,
  });
  await h.tick();const ws=h.sockets[0];ws.open();ws.ready();await h.tick();
  assert.equal(h.reads(),1);
  ws.message('postgres_changes',{data:{record:{board_id:'board-id',version:1}}});
  await h.tick();
  assert.equal(h.reads(),1);
  assert.equal(h.probes(),0,'Duplicate version metadata should require zero REST calls');
  serverVersion=2;
  ws.message('postgres_changes',{data:{record:{board_id:'board-id',version:2}}});
  await h.tick();
  assert.equal(h.probes(),1);
  assert.equal(h.reads(),2,'New version metadata still fetches the full board');
  assert.equal(h.documents.at(-1).version,2);
  h.stop();
});

test('full WAL document bypasses extra lightweight revision checks',async()=>{
  const h=harness({probeVersion:()=>99});
  await h.tick();const ws=h.sockets[0];ws.open();ws.ready();await h.tick();
  const before=h.probes(),reads=h.reads();
  ws.message('postgres_changes',{data:{record:{board_id:'board-id',version:12,document}}});
  assert.equal(h.documents.at(-1).version,12);
  assert.equal(h.probes(),before,'Complete WAL record already contains the revision');
  assert.equal(h.reads(),reads,'Complete WAL record needs no REST request');
  h.stop();
});

// Cached and uncached hashes agree, changing only one immutable item
// invalidates only that item's hash. Ordering remains shared board content.
{
 const first={id:"first",kind:"pen",points:[{x:0,y:0},{x:10,y:5}]};
 const second={id:"second",kind:"text",text:"board"};
 const doc={version:1,title:"Ink",items:[first,second]};
 const cache=new WeakMap();
 const original=documentFingerprint(doc,cache);
 assert.equal(original,documentFingerprint(doc));
 assert.ok(cache.has(first)&&cache.has(second));
 const changed={...doc,items:[{...first,points:[...first.points,{x:20,y:10}]},second]};
 assert.notEqual(documentFingerprint(changed,cache),original);
 assert.equal(documentFingerprint(changed,cache),documentFingerprint(changed));
 assert.notEqual(documentFingerprint({...doc,items:[second,first]},cache),original);
}


test('startup frame sampling excludes a background interval with no delivered hidden frames', () => {
  const {createVisibleFrameSampler}=load('boardSync');
  const sampler=createVisibleFrameSampler();
  sampler.sample(0,false);
  sampler.sample(16,false);
  sampler.reset(); // hide before the browser suspends rAF
  sampler.reset(); // show after 11 seconds, without a hidden callback
  sampler.sample(11086,false);
  sampler.sample(11102,false);
  sampler.sample(11182,false); // actual visible stall
  sampler.sample(11200,true);
  sampler.sample(13000,false);
  sampler.sample(13016,false);
  const result=sampler.summary();
  assert.equal(result.max_ms,80);
  assert.equal(result.slow_frames,1);
  assert.equal(result.count,4);
});


test('identical stored geometry with parser-added defaults has equal canonical checkpoints',()=>{
 const {parseRealtimeDocument}=load('boardModel');
 const {canonicalCheckpointFingerprints}=load('boardSync');
 const raw={...document,items:[
   {id:'shape',kind:'shape',x:10,y:20,width:30,height:40,text:''},
   {id:'pen',kind:'pen',x:0,y:0,width:20,height:10,text:'',color:'#123456',weight:2,points:[{x:0,y:0},{x:20,y:10}]},
 ]};
 const cache=new WeakMap(),hashCache=new WeakMap();
 const normalize=doc=>parseRealtimeDocument(doc,cache);
 const hash=doc=>documentFingerprint(doc,hashCache);
 const observed=normalize(raw);
 assert.equal(observed.items[0].shapeType,'rounded');
 // Align normalized board metadata to isolate the missing shape default.
 const editor={...observed,items:[raw.items[0],observed.items[1]]};
 assert.notEqual(hash(editor),hash(observed),'Raw editor ACK and receiver may differ without a geometry change');
 const canonical=canonicalCheckpointFingerprints(editor,observed,normalize,hash);
 assert.equal(canonical.ack_canonical_fingerprint,canonical.local_canonical_fingerprint);
 assert.equal(canonical.ack_canonical_fingerprint,hash(observed));
 const moved={...editor,items:[{...editor.items[0],x:11},editor.items[1]]};
 const divergent=canonicalCheckpointFingerprints(moved,observed,normalize,hash);
 assert.notEqual(divergent.local_canonical_fingerprint,divergent.ack_canonical_fingerprint);
 const erased={...editor,items:[editor.items[0]]};
 assert.notEqual(canonicalCheckpointFingerprints(erased,observed,normalize,hash).local_canonical_fingerprint,canonical.ack_canonical_fingerprint);
 assert.notEqual(canonicalCheckpointFingerprints({...editor,items:[...editor.items].reverse()},observed,normalize,hash).local_canonical_fingerprint,canonical.ack_canonical_fingerprint);
 assert.throws(()=>canonicalCheckpointFingerprints({...editor,items:[{...editor.items[0],width:0}]},observed,normalize,hash));
});


test('active frame sampler excludes idle and hidden gaps across drained journal windows',()=>{
 const {createVisibleFrameSampler}=load('boardSync');
 const sampler=createVisibleFrameSampler();
 sampler.sample(0,false);sampler.sample(16,false);sampler.sample(96,false);
 sampler.reset(); // idle between gestures
 sampler.sample(30000,false);sampler.sample(30016,false);
 sampler.sample(30020,true);sampler.reset();
 sampler.sample(60000,false);sampler.sample(60017,false);
 assert.deepEqual({...sampler.drain()},{max_ms:80,count:4,slow_frames:1,window_ms:129});
 assert.deepEqual({...sampler.drain()},{max_ms:0,count:0,slow_frames:0,window_ms:0});
 sampler.sample(80000,false);sampler.sample(80016,false);
 assert.deepEqual({...sampler.drain()},{max_ms:16,count:1,slow_frames:0,window_ms:16});
});
