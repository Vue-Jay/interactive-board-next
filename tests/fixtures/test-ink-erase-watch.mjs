import assert from 'node:assert/strict';
import {watchErasedIds} from './ink-erase-watch.mjs';
let listener, observer, disconnected=false;
const live=new Set(['a','b']);
const session={get:id=>live.has(id)?{}:undefined,subscribeChanges:fn=>{listener=fn;return()=>{listener=null}}};
class FakeObserver{
  constructor(fn){this.fn=fn;this.records=[];observer=this}
  observe(world,options){assert.deepEqual(options,{childList:true})}
  takeRecords(){return this.records.splice(0)}
  disconnect(){disconnected=true}
}
const node=id=>({getAttribute:()=>id});
const watch=watchErasedIds({},session,['a','b'],FakeObserver);
// An uncut target moved in the SVG is not a resurrection.
observer.fn([{removedNodes:[node('b')],addedNodes:[node('b')]}]);
assert.equal(watch.report().violations,0);
live.delete('a');listener(new Set(['a']),false);
observer.fn([{removedNodes:[node('a')],addedNodes:[]}]);
assert.deepEqual(watch.report(),{storeRemoved:1,svgRemoved:1,violations:0,examples:[]});
// Catch even transient reappearance between two external probes.
live.add('a');listener(new Set(['a']),false);live.delete('a');listener(new Set(['a']),false);
observer.records.push({removedNodes:[],addedNodes:[node('a')]},{removedNodes:[node('a')],addedNodes:[]});
assert.equal(watch.report().violations,2);
assert.deepEqual(watch.report().examples.map(x=>x.kind),['store_reappeared','svg_reappeared']);
assert.equal(watch.stop().violations,2);assert.equal(listener,null);assert.ok(disconnected);
assert.throws(()=>watchErasedIds({},session,['missing'],FakeObserver),/invalid_targets/);
console.log('Erase watcher: transient store/SVG resurrection and cleanup verified');
