import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

const source=readFileSync(new URL('../src/boardPair.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const {startBoardPair}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));

test('motion lane bounds coalesced pen samples, rejects replay and returns to server on loss',async t=>{
  const timers=new Map(),frames=new Map(),received=[],sent=[],status=[];
  let id=0;
  const dc={readyState:'open',label:'board-motion',bufferedAmount:0,send:packet=>sent.push(packet),close(){}};
  class Connection{
    iceGatheringState='complete';
    createDataChannel(name,options){
      assert.equal(name,dc.label);
      assert.deepEqual(options,{ordered:false,maxRetransmits:0});
      return dc;
    }
    createOffer(){return {type:'offer',sdp:'v=0\r\na=candidate:fixture'}}
    setLocalDescription(description){this.localDescription=description}
    close(){}
  }
  const mocks={RTCPeerConnection:Connection,window:{setTimeout:fn=>{timers.set(++id,fn);return id}},
    clearTimeout:n=>timers.delete(n),requestAnimationFrame:fn=>{frames.set(++id,fn);return id},cancelAnimationFrame:n=>frames.delete(n)};
  for(const [key,value] of Object.entries(mocks)){
    const old=globalThis[key];
    globalThis[key]=value;
    t.after(()=>{globalThis[key]=old});
  }
  function paint(now){
    const batch=Array.from(frames.values());frames.clear();
    for(const fn of batch)fn(now);
  }
  const pair=startBoardPair('a','b',async()=>({target:'tab'}),p=>received.push(p),s=>status.push(s));
  await new Promise(resolve=>setImmediate(resolve));
  dc.onopen();
  for(let i=0;i<200;i++)pair.send({x:i,y:-i,stroke:1,mode:1});
  paint(100);
  assert.equal(sent.length,1);
  assert.equal(sent[0].byteLength,520);
  dc.onmessage({data:sent[0]});
  paint(120);
  dc.onmessage({data:sent[0]});
  paint(140);
  assert.equal(received.length,1);
  assert.deepEqual(received[0].points.at(-1),[199,-199]);
  assert.equal(received[0].points.length,32);
  dc.onclose();
  assert.equal(pair.send({x:1,y:0,stroke:2,mode:0}),false);
  assert.deepEqual(status,[true,false]);
  assert.equal(timers.size,0);
});
