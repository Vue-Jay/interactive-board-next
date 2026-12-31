import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
try {
  const {prepareBoardAgentPlan:prepare,validateBoardAgentBaseline:validate,verifyBoardAgentReadback:verified}=await server.ssrLoadModule('/src/aiBoardAgentExecution.ts');
  const {assistantContextItems}=await server.ssrLoadModule('/src/aiBoardDraftFlow.ts');
  const {parseDocument,stroke,packDocumentInk,expandDocumentInk}=await server.ssrLoadModule('/src/boardModel.ts');
  const {personalBoardEdit,applyPersonalBoardEdit,appendBoardSnapshotHistory}=await server.ssrLoadModule('/src/lektrusPersonalBoardHistory.ts');
  const {syncBoundConnectors}=await server.ssrLoadModule('/src/boardConnectorProjection.ts');
  const {parseBoardAgentPlan}=await server.ssrLoadModule('/src/aiBoardAgentPlan.ts');
  let assertions=0;
  const item=(id,text,extra={})=>({id,kind:'text',x:0,y:0,width:100,height:100,text,createdBy:'teacher',...extra});
  const cmd=(command,selectedTarget=false)=>({kind:'board-command',command,selectedTarget});
  const plan=(...actions)=>({actions,summary:[],needsConfirmation:false});
  const context=(items=[],overrides={})=>{
    let id=0;
    const ctx={items,center:{x:500,y:500},selectedIds:[],createId:()=>`new-${++id}`,canEdit:true,isStudent:false,actorId:'teacher',isBoardOwner:true,canChangeObjectLocks:true,canCreateKind:()=>true,canUseTool:()=>true,...overrides};
    return {...ctx,visibleItems:overrides.visibleItems??(all=>assistantContextItems(all,ctx.isStudent))};
  };
  function ready(p,ctx){const before=structuredClone(ctx.items),selected=ctx.selectedIds.slice();const r=prepare(p,ctx);assert.equal(r.status,'ready',JSON.stringify(r));assert.deepEqual(ctx.items,before);assert.deepEqual(ctx.selectedIds,selected);assert.ok(r.receipt.length===p.actions.length);assert.equal(verified(r,r.nextItems),true);assertions++;return r;}
  function blocked(p,ctx){const before=structuredClone(ctx.items),selected=ctx.selectedIds.slice();const r=prepare(p,ctx);assert.equal(r.status,'blocked',JSON.stringify(r));assert.deepEqual(ctx.items,before);assert.deepEqual(ctx.selectedIds,selected);assert.ok(!('nextItems' in r));assertions++;}

  const existing=[item('one','Задача'),item('two','Другая')];
  const createMove=plan(cmd({kind:'create-text',text:'Новый текст'}),cmd({kind:'move',query:'',direction:'right'},true));
  // AI-created text is canonical before persistence, not silently enriched
  // on reopening. Require exact semantic/property equality, including style.
  const canonicalText=ready(createMove,context([])).nextItems[0];
  const reloadedText=parseDocument(JSON.stringify({version:1,title:'QA',view:{x:0,y:0,zoom:1},items:[canonicalText]})).items[0];
  assert.deepEqual(reloadedText,canonicalText,'AI text must round-trip without adding or changing style or content');
  for(const key of ['textAlign','fontWeight','fontStyle','textDecoration','textList','lineHeight'])assert.ok(Object.hasOwn(canonicalText,key),key);
  let ctx=context(existing);
  let r=ready(createMove,ctx);
  assert.equal(r.changed,true);assert.equal(r.nextItems.length,3);assert.equal(r.selectedIds[0],'new-1');assert.equal(r.nextItems.at(-1).createdBy,'teacher');assert.equal(r.nextItems.at(-1).x,460);
  assert.equal(r.needsConfirmation,true);assert.equal(validate(r,existing,[]),false);assert.equal(validate(r,existing,[],true),true);
  assert.equal(validate(r,[...existing].reverse(),[],true),false);assert.equal(validate(r,existing,['one'],true),false);
  assert.equal(validate(r,[{...existing[0],text:'Другая задача'},existing[1]],[],true),false);
  assert.equal(verified(r,r.nextItems.map(x=>x.id==='new-1'?{...x,x:x.x+1}:x)),false);
  blocked(plan(cmd({kind:'create-text',text:'Новый'}),cmd({kind:'rename',query:'Не найден',text:'Изменено'})),ctx);
  blocked(plan(cmd({kind:'move',query:'Зада',direction:'left'})),ctx); // no prefix/fuzzy mutation
  blocked(plan(cmd({kind:'rename',query:'Тема',text:'Новая'})),context([item('a','Тема'),item('b','Тема')]));
  blocked(plan(cmd({kind:'rename',query:'Секрет',text:'Изменено'})),context([item('secret','Секрет',{hidden:true})]));
  blocked(plan(cmd({kind:'resize',query:'',direction:'larger',percent:25},true)),context([item('a','A'),item('b','B',{locked:true})],{selectedIds:['a','b']}));
  blocked(plan(cmd({kind:'delete',query:'',},true)),context([item('a','A'),item('b','B',{hidden:true})],{selectedIds:['a','b']}));

  r=ready(plan(cmd({kind:'delete',query:'«Задача»'})),ctx);assert.equal(r.needsConfirmation,true);assert.deepEqual(r.removedIds,['one']);assert.equal(validate(r,existing,[]),false);assert.equal(validate(r,existing,[],true),true);assert.deepEqual(r.nextItems,[existing[1]]);
  r=ready(plan(cmd({kind:'duplicate',query:'Задача'})),context(existing,{actorId:'co-teacher',isBoardOwner:false}));assert.equal(r.nextItems.at(-1).createdBy,'co-teacher');assert.equal(r.nextItems[0].createdBy,'teacher');assert.deepEqual(r.selectedIds,['new-1']);
  blocked(plan(cmd({kind:'duplicate',query:'Задача'})),context(existing,{createId:()=>existing[0].id}));
  blocked(plan(cmd({kind:'create-text',text:'1'}),cmd({kind:'create-text',text:'2'})),context([],{createId:()=> 'same'}));
  r=ready(plan(cmd({kind:'create-text',text:'1'}),cmd({kind:'create-text',text:'2'})),context([]));assert.ok(r.nextItems[0].x+r.nextItems[0].width<r.nextItems[1].x);

  const student={isStudent:true,isBoardOwner:false,actorId:'student',canChangeObjectLocks:false,canCreateKind:kind=>!['formula','graph','table','checklist','quiz','flashcard','cover','linkmedia','frame'].includes(kind)};
  blocked(plan(cmd({kind:'delete',query:'Задача'})),context(existing,student));
  blocked(plan(cmd({kind:'rename',query:'Задача',text:'Новая'})),context(existing,student));
  blocked(plan(cmd({kind:'create-formula',text:'x=7'})),context(existing,student));
  blocked(plan(cmd({kind:'duplicate',query:'Тест'})),context([item('q','Тест',{kind:'quiz'})],student));
  blocked(plan(cmd({kind:'lock',query:'Задача'})),context(existing,student));
  blocked(plan(cmd({kind:'show',query:'Тема'})),context([item('hidden','Тема',{hidden:true})],student));
  r=ready(plan(cmd({kind:'create-text',text:'Моя задача'}),cmd({kind:'rename',query:'',text:'Исправлено'},true)),context(existing,student));assert.equal(r.nextItems.at(-1).createdBy,'student');assert.equal(r.nextItems.at(-1).text,'Исправлено');
  r=ready(plan(cmd({kind:'move',query:'Задача',direction:'right'})),context(existing,student));assert.equal(r.nextItems[0].x,160);assert.equal(r.nextItems[0].createdBy,'teacher');
  r=ready(plan(cmd({kind:'delete',query:'Моя задача'})),context([item('mine','Моя задача',{createdBy:'student'})],student));assert.equal(r.nextItems.length,0);assert.equal(r.needsConfirmation,true);
  r=ready(plan(cmd({kind:'delete',query:'Штрих'})),context([item('stroke','Штрих',{kind:'pen',points:[{x:0,y:0},{x:1,y:1}]})],student));assert.equal(r.nextItems.length,0);assert.equal(r.needsConfirmation,true);
  const covered=[item('secret','Под шторкой'),item('cover','Шторка',{kind:'cover',coverOpen:false,coverOpacity:1})];
  blocked(plan(cmd({kind:'rename',query:'Под шторкой',text:'Открыт'})),context(covered,student));
  blocked(plan(cmd({kind:'move',query:'Шторка',direction:'left'})),context(covered,student));
  r=ready(plan({kind:'select',target:'all'}),context([...covered,item('visible','Видимое',{x:300})],student));assert.ok(!r.selectedIds.includes('secret'));assert.equal(r.changed,false);

  r=ready(plan({kind:'select',target:{query:'Задача'}},{kind:'camera',action:'fit-selected'}),ctx);assert.equal(r.changed,false);assert.equal(r.camera,'fit-selected');assert.deepEqual(r.selectedIds,['one']);
  blocked(plan({kind:'camera',action:'fit-selected'}),context(existing,{selectedIds:[]}));
  blocked(plan({kind:'camera',action:'fit-selected'}),context([item('h','Секрет',{hidden:true})],{selectedIds:['h']}));
  blocked(plan({kind:'camera',action:'zoom-in'},{kind:'select',target:'all'}),ctx);
  blocked(plan({kind:'tool',tool:'pen'}),context(existing,{canUseTool:()=>false}));
  blocked(plan({kind:'tool',tool:'pen'},{kind:'tool',tool:'marker'}),ctx);
  r=ready(plan({kind:'tool',tool:'pen'}),ctx);assert.equal(r.tool,'pen');assert.equal(r.changed,false);assert.equal(r.needsConfirmation,false);
  // The actual editor clears selection when changing to a nonselection tool.
  for(const tool of ['hand','pen','marker','eraser','sticky','text','shape','connector','frame','table','formula','graph','checklist','quiz','flashcard','cover','media','linkmedia']){
    r=ready(plan({kind:'tool',tool}),context(existing,{selectedIds:['one']}));assert.deepEqual(r.selectedIds,[]);assert.equal(r.changed,false);assert.equal(validate(r,existing,['one']),true);
  }
  for(const tool of ['select','lasso']){r=ready(plan({kind:'tool',tool}),context(existing,{selectedIds:['one']}));assert.deepEqual(r.selectedIds,['one']);}
  blocked(plan({kind:'tool',tool:'pen'},{kind:'select',target:{query:'Задача'}}),context(existing,{selectedIds:['one']}));
  blocked(plan({kind:'tool',tool:'pen'},cmd({kind:'move',query:'',direction:'right'},true)),context(existing,{selectedIds:['one']}));
  r=ready(plan({kind:'tool',tool:'pen'},{kind:'ink-setting',tool:'pen',size:4},{kind:'camera',action:'fit-all'}),context(existing,{selectedIds:['one']}));assert.deepEqual(r.selectedIds,[]);assert.equal(r.tool,'pen');

  blocked(plan({kind:'select',target:'all'}),context(existing,{canEdit:false}));
  blocked(plan(cmd({kind:'create-fraction',numerator:-1,denominator:3,mode:'circle'})),ctx);
  blocked(plan(cmd({kind:'resize',query:'Задача',direction:'larger',percent:Infinity})),ctx);
  blocked(plan(cmd({kind:'move',query:'Задача',direction:'sideways'})),ctx);
  blocked(plan(cmd({kind:'create-graph',expression:'window.alert(1)',title:'bad'})),ctx);
  blocked(plan(cmd({kind:'create-linkmedia',url:'https://example.com',title:'x'})),ctx);
  blocked(plan(cmd({kind:'undo'})),ctx);

  const grouped=[item('a','Первый',{groupId:'g'}),item('b','Второй',{groupId:'g'})];
  blocked(plan(cmd({kind:'ungroup',query:'Первый'})),context(grouped));
  r=ready(plan(cmd({kind:'ungroup',query:''},true)),context(grouped,{selectedIds:['a','b']}));assert.ok(r.nextItems.every(x=>!x.groupId));
  blocked(plan(cmd({kind:'lock',query:''},true)),context([item('a','A'),item('stroke','S',{kind:'pen'})],{selectedIds:['a','stroke']}));
  blocked(plan({kind:'select',target:'all'},cmd({kind:'delete',query:''},true)),context(existing));
  blocked(plan(cmd({kind:'group',query:''},true)),context([...grouped,item('c','Свободный')],{selectedIds:['a','c']}));
  const linked=syncBoundConnectors([item('target','Цель'),item('arrow','Стрелка',{kind:'connector',x:50,y:50,width:300,height:10,connectorStart:{x:0,y:5},connectorEnd:{x:300,y:5},connectorStartBinding:{itemId:'target',nx:0.5,ny:0.5},connectorStyle:'arrow',connectorRouting:'straight'})]);
  blocked(plan(cmd({kind:'move',query:'Цель',direction:'left'})),context(linked)); // would change unselected connector

  const parsed=parseBoardAgentPlan('Создай текст: «План урока»; затем перемести выделенное вправо');
  assert.equal(parsed?.kind,'plan');
  r=ready(parsed.plan,context([]));assert.equal(r.nextItems.length,1);assert.equal(r.nextItems[0].text,'План урока');assert.equal(r.needsConfirmation,true);
  const tampered=ready(plan(cmd({kind:'create-text',text:'Исходный'})),context([]));
  tampered.nextItems[0].text='Подмена';
  assert.equal(validate(tampered,[],[],true),false);assert.equal(verified(tampered,tampered.nextItems),false);
  // Exact geometry, model persistence and one atomic undo receipt.
  const exact=plan({kind:'geometry',shape:'rectangle',x:-40.25,y:20,width:160,height:90,text:'Схема'},
    {kind:'position',x:200,y:300},{kind:'size',width:200,height:100},{kind:'style',target:'selected',patch:{color:'#FF8800'}},
    {kind:'ink-setting',tool:'pen',color:'#00FFAA',size:6.5},{kind:'ink-path',tool:'pen',points:[{x:10.25,y:20.5},{x:70.25,y:90},{x:-5,y:80}]},
    {kind:'tool',tool:'pen'},{kind:'camera',action:'pan',dx:100,dy:-45});
  ctx=context(existing);
  r=ready(exact,ctx);
  assert.equal(r.changed,true);assert.equal(r.needsConfirmation,true);assert.equal(r.nextItems.length,4);
  const [sh,ink]=r.nextItems.slice(-2);
  assert.deepEqual([sh.x,sh.y,sh.width,sh.height,sh.shapeType,sh.color,sh.text],[200,300,200,100,'rectangle','#ff8800','Схема']);
  assert.equal(ink.kind,'pen');assert.equal(ink.color,'#00ffaa');assert.equal(ink.weight,6.5);assert.equal(ink.createdBy,'teacher');
  assert.deepEqual(ink.points.map(p=>({x:ink.x+p.x,y:ink.y+p.y})),exact.actions[5].points);
  assert.deepEqual(r.settings,[{kind:'ink-setting',tool:'pen',color:'#00ffaa',size:6.5}]);assert.equal(r.tool,'pen');assert.deepEqual(r.selectedIds,[]);assert.deepEqual(r.cameraParameters,{dx:100,dy:-45});
  assert.equal(validate(r,existing,[]),false);assert.equal(validate(r,existing,['one'],true),false);assert.equal(validate(r,existing,[],true),true);
  const packed=packDocumentInk({version:1,title:'QA',view:{x:0,y:0,zoom:1},items:r.nextItems.slice(-2)});
  const reloaded=expandDocumentInk(parseDocument(JSON.stringify(packed)));assert.deepEqual(reloaded,[sh,ink]);
  const history=appendBoardSnapshotHistory([existing],0,r.nextItems,false,false);assert.equal(history.entries.length,2);assert.equal(history.cursor,1);assert.deepEqual(history.entries[0],existing);assert.deepEqual(history.entries[1],r.nextItems);
  const edit=personalBoardEdit(existing,r.nextItems);assert.ok(edit);const undone=applyPersonalBoardEdit(r.nextItems,edit,'undo');assert.deepEqual(undone.items,existing);assert.equal(undone.conflicts,0);const redone=applyPersonalBoardEdit(undone.items,edit,'redo');assert.deepEqual(redone.items,r.nextItems);assert.equal(redone.conflicts,0);
  const tamperedEffects=ready(exact,context(existing));tamperedEffects.settings[0].size=99;assert.equal(validate(tamperedEffects,existing,[],true),false);
  const tamperedCamera=ready(exact,context(existing));tamperedCamera.cameraParameters.dx=101;assert.equal(validate(tamperedCamera,existing,[],true),false);
  const tamperedSelection=ready(exact,context(existing));tamperedSelection.selectedIds.push('one');assert.equal(validate(tamperedSelection,existing,[],true),false);
  const tamperedConfirmation=ready(exact,context(existing));tamperedConfirmation.needsConfirmation=false;assert.equal(validate(tamperedConfirmation,existing,[]),false);
  const defaults={pen:{color:'#112233',size:4.5},marker:{color:'#334455',size:12.5}};
  r=ready(plan({kind:'ink-path',tool:'marker',points:[{x:0,y:0},{x:10,y:15}]}),context([],{inkPreferences:defaults}));assert.equal(r.nextItems[0].color,'#334455');assert.equal(r.nextItems[0].weight,12.5);assert.deepEqual(defaults,{pen:{color:'#112233',size:4.5},marker:{color:'#334455',size:12.5}});
  r=ready(plan({kind:'geometry',shape:'circle',width:120,height:120}),context([]));assert.deepEqual([r.nextItems[0].x,r.nextItems[0].y,r.nextItems[0].width,r.nextItems[0].height],[440,440,120,120]);
  r=ready(plan(cmd({kind:'create-text',text:'Заголовок'}),{kind:'position',x:-120,y:20},{kind:'size',width:400,height:120},{kind:'style',target:'selected-text',patch:{color:'#AA3344',fontSize:32,fontWeight:'bold',fontStyle:'italic',textAlign:'center'}}),context([]));
  let styled=r.nextItems[0];assert.deepEqual([styled.x,styled.y,styled.width,styled.height,styled.color,styled.fontSize,styled.fontWeight,styled.fontStyle,styled.textAlign],[-120,20,400,120,'#aa3344',32,'bold','italic','center']);assert.deepEqual(parseDocument(JSON.stringify({version:1,title:'QA',view:{x:0,y:0,zoom:1},items:[styled]})).items[0],styled);
  r=ready(plan({kind:'camera',action:'zoom-exact',zoom:2}),context(existing));assert.equal(r.changed,false);assert.deepEqual(r.cameraParameters,{zoom:2});
  r=ready(plan({kind:'ink-setting',tool:'eraser',size:55}),context(existing));assert.equal(r.changed,false);assert.deepEqual(r.settings,[{kind:'ink-setting',tool:'eraser',size:55}]);
  const tools=['sticky','text','shape','connector','frame','table','formula','graph','checklist','quiz','flashcard','cover','media','linkmedia'];for(const tool of tools){r=ready(plan({kind:'tool',tool}),context(existing));assert.equal(r.tool,tool);assert.equal(r.changed,false);}

  const ownInk={...stroke('stroke','pen',[{x:50,y:70},{x:100.25,y:100}], '#112233',3,1,true),createdBy:'student'};
  r=ready(plan({kind:'style',target:'selected',patch:{color:'#445566',weight:8}}),context([ownInk],{...student,selectedIds:['stroke']}));
  styled=r.nextItems[0];assert.equal(styled.weight,8);assert.equal(styled.color,'#445566');assert.equal(styled.createdBy,'student');assert.deepEqual(styled.points.map(p=>({x:styled.x+p.x,y:styled.y+p.y})),ownInk.points.map(p=>({x:ownInk.x+p.x,y:ownInk.y+p.y})));assert.deepEqual(parseDocument(JSON.stringify({version:1,title:'QA',view:{x:0,y:0,zoom:1},items:[styled]})).items[0],styled);
  blocked(plan({kind:'style',target:'selected',patch:{color:'#445566'}}),context([{...ownInk,createdBy:'teacher'}],{...student,selectedIds:['stroke']}));
  blocked(plan({kind:'style',target:'selected',patch:{weight:6}}),context([{...ownInk,inkRoot:'root-ink',inkTrace:[0,1]}],{selectedIds:['stroke']}));
  blocked(plan({kind:'style',target:'selected',patch:{fontSize:20}}),context([item('sh','Shape',{kind:'shape',shapeType:'rectangle'})],{selectedIds:['sh']}));
  blocked(plan({kind:'style',target:'selected-text',patch:{color:'#123456'}}),context([item('sh','Shape',{kind:'shape',shapeType:'rectangle'})],{selectedIds:['sh']}));
  blocked(plan({kind:'style',target:'selected',patch:{fontWeight:'bold'}}),context([item('a','Текст'),item('b','Фигура',{kind:'shape',shapeType:'rectangle'})],{selectedIds:['a','b']}));
  blocked(plan({kind:'style',target:'selected',patch:{color:'#112233',createdBy:'evil'}}),context(existing,{selectedIds:['one']}));
  blocked(plan({kind:'style',target:'selected',patch:{color:'#112233'}}),context([item('q','Тест',{kind:'quiz'})],{...student,selectedIds:['q']}));
  blocked(plan({kind:'style',target:'selected',patch:{fontSize:97}}),context(existing,{selectedIds:['one']}));
  blocked(plan({kind:'style',target:'selected',patch:{color:'red'}}),context(existing,{selectedIds:['one']}));
  blocked(plan({kind:'position',x:200,y:300}),context([item('hidden','Секрет',{hidden:true})],{selectedIds:['hidden']}));
  blocked(plan({kind:'size',width:50,height:80}),context([item('locked','Текст',{locked:true})],{selectedIds:['locked']}));
  blocked(plan({kind:'position',x:200,y:300}),context(existing,{selectedIds:['one','two']}));
  blocked(plan({kind:'size',width:50,height:80}),context([item('g','График',{kind:'graph'})],{selectedIds:['g']}));
  blocked(plan({kind:'size',width:100,height:80}),context([item('sh','Круг',{kind:'shape',shapeType:'circle'})],{selectedIds:['sh']}));
  blocked(plan({kind:'geometry',shape:'circle',x:1,y:2,width:100,height:80}),ctx);
  blocked(plan({kind:'geometry',shape:'triangle',x:1,width:100,height:80}),ctx);
  blocked(plan({kind:'geometry',shape:'rectangle',x:99999,y:0,width:100,height:80}),ctx);
  blocked(plan({kind:'geometry',shape:'rectangle',width:23,height:80}),ctx);
  blocked(plan({kind:'geometry',shape:'rectangle',width:200,height:80}),context([],{canCreateKind:()=>false}));
  blocked(plan({kind:'ink-path',tool:'pen',points:[{x:0,y:0},{x:0,y:0}]}),ctx);
  blocked(plan({kind:'ink-path',tool:'pen',points:[{x:0,y:0},{x:1.123,y:4}]}),ctx);
  blocked(plan({kind:'ink-path',tool:'pen',points:[{x:0,y:0},{x:1,y:4}],weight:23}),ctx);
  blocked(plan({kind:'ink-path',tool:'marker',points:[{x:0,y:0},{x:1,y:4}],weight:1.2}),ctx);
  blocked(plan({kind:'ink-setting',tool:'eraser',color:'#111111'}),ctx);
  blocked(plan({kind:'ink-setting',tool:'eraser',size:6.5}),ctx);
  blocked(plan({kind:'ink-setting',tool:'pen',size:5.25}),ctx);
  blocked(plan({kind:'ink-setting',tool:'pen',size:5},{kind:'ink-setting',tool:'pen',size:6}),ctx);
  r=ready(plan({kind:'ink-setting',tool:'pen',size:5},{kind:'ink-setting',tool:'pen',color:'#112233'},{kind:'ink-path',tool:'pen',points:[{x:0,y:0},{x:20,y:30}]}),context([]));assert.deepEqual(r.settings,[{kind:'ink-setting',tool:'pen',size:5},{kind:'ink-setting',tool:'pen',color:'#112233'}]);assert.equal(r.nextItems[0].weight,5);assert.equal(r.nextItems[0].color,'#112233');
  blocked(plan({kind:'geometry',shape:'rectangle',x:null,y:null,width:100,height:80}),ctx);
  blocked(plan({kind:'camera',action:'pan',dx:0,dy:0}),ctx);
  blocked(plan({kind:'camera',action:'zoom-exact',zoom:9}),ctx);
  blocked(plan({kind:'camera',action:'zoom-exact',zoom:1,dx:1}),ctx);
  blocked(plan({kind:'geometry',shape:'rectangle',width:100,height:80},{kind:'ink-setting',tool:'eraser',size:5}),ctx);

  // Old primitives must not quietly break frame/group relationships or ink.
  blocked(plan(cmd({kind:'move',query:'Первый',direction:'right'})),context(grouped));
  r=ready(plan(cmd({kind:'move',query:'',direction:'right'},true)),context(grouped,{selectedIds:['a','b']}));assert.ok(r.nextItems.every(x=>x.x===160&&x.groupId==='g'));
  blocked(plan(cmd({kind:'duplicate',query:''},true)),context(grouped,{selectedIds:['a','b']}));
  blocked(plan(cmd({kind:'resize',query:'',direction:'larger',percent:25},true)),context(grouped,{selectedIds:['a','b']}));
  blocked(plan(cmd({kind:'reset-rotation',query:''},true)),context(grouped,{selectedIds:['a','b']}));
  r=ready(plan(cmd({kind:'duplicate',query:''},true)),context([item('x','A',{x:10,y:15}),item('y','B',{x:120,y:25})],{selectedIds:['x','y']}));assert.deepEqual(r.nextItems.slice(-2).map(i=>[i.x,i.y]),[[50,55],[160,65]]);
  blocked(plan(cmd({kind:'rotate',query:'',degrees:25},true)),context([{...ownInk,inkRoot:'root-ink',inkTrace:[0,1]}],{selectedIds:['stroke']}));
  blocked(plan({kind:'camera',action:'pan',dx:3001,dy:0}),ctx);
  const frame={...item('frame','Урок',{kind:'frame'}),width:500,height:500},child=item('child','Внутри',{x:50,y:50});
  blocked(plan(cmd({kind:'move',query:'Урок',direction:'right'})),context([frame,child]));
  blocked(plan(cmd({kind:'duplicate',query:''},true)),context([frame,child],{selectedIds:['frame','child']}));
  blocked(plan({kind:'position',x:200,y:300}),context([frame,child],{selectedIds:['frame']}));
  r=ready(plan(cmd({kind:'move',query:'',direction:'right'},true)),context([frame,child],{selectedIds:['frame','child']}));assert.deepEqual(r.nextItems.map(x=>[x.id,x.x]),[['frame',160],['child',210]]);
  blocked(plan(cmd({kind:'resize',query:'',direction:'larger',percent:25},true)),context([ownInk],{selectedIds:['stroke']}));
  blocked(plan(cmd({kind:'duplicate',query:''},true)),context([{...ownInk,inkRoot:'root-ink',inkTrace:[0,1]}],{selectedIds:['stroke']}));
  blocked(plan(cmd({kind:'resize',query:'Задача',direction:'smaller',percent:100})),context(existing));
  blocked(plan(cmd({kind:'resize',query:'Круг',direction:'wider',percent:25})),context([item('sh','Круг',{kind:'shape',shapeType:'circle'})]));
  blocked(plan(cmd({kind:'resize',query:'Урок',direction:'larger',percent:25})),context([frame,child]));
  blocked(plan(cmd({kind:'resize',query:'Стикер',direction:'larger',percent:25})),context([item('s','Стикер',{kind:'sticky',stickerInk:[{id:'support',kind:'pen',color:'#112233',weight:0.03,points:[{x:.1,y:.1},{x:.2,y:.2}]}]})]));
  console.log(`Board agent executor: ${assertions} atomic staging scenarios passed; extra baseline, receipt, provenance and geometry assertions passed.`);
}finally{await server.close();}
