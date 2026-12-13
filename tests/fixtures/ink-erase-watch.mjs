// Test-only observation of original IDs, before any intentional Undo/Redo.
export function watchErasedIds(world,session,ids,Observer=MutationObserver){
  const targets=new Set(ids),storeGone=new Set(),domGone=new Set();
  if(targets.size!==ids.length||ids.some(id=>!session.get(id)))throw Error('erase_watch_invalid_targets');
  let violations=0;
  const examples=[];
  function fail(kind,id){
    violations++;
    if(examples.length<8)examples.push({kind,id});
  }
  const unbind=session.subscribeChanges((keys,snapshot)=>{
    for(const id of snapshot?targets:keys){
      if(!targets.has(id))continue;
      if(!session.get(id))storeGone.add(id);
      else if(storeGone.has(id))fail('store_reappeared',id);
    }
  });
  function inspect(records){
    for(const record of records){
      for(const node of record.removedNodes){
        const id=node.getAttribute?.('data-ink-id');
        if(targets.has(id)&&storeGone.has(id))domGone.add(id);
      }
      for(const node of record.addedNodes){
        const id=node.getAttribute?.('data-ink-id');
        if(domGone.has(id))fail('svg_reappeared',id);
      }
    }
  }
  const observer=new Observer(inspect);
  observer.observe(world,{childList:true});
  function report(){
    inspect(observer.takeRecords());
    return {storeRemoved:storeGone.size,svgRemoved:domGone.size,violations,examples:examples.slice()};
  }
  return {report,stop(){const result=report();observer.disconnect();unbind();return result}};
}
