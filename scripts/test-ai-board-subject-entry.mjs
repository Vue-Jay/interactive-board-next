import assert from 'node:assert/strict';
import {createServer} from 'vite';
const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
try{
 const {parseBoardEditorEntry:parse,resolveSubjectEditorTool:tool,resolveSelectedEditorTarget:target,resolveSubjectWorksheetDestination:destination,canInvokeBoardEditorEntry:allowed,canOpenExistingGraphEntry:graph}=await server.ssrLoadModule('/src/aiBoardSubjectEntry.ts');
 const {subjectToolsFor,subjectToolRegistry,makeSubjectToolItem}=await server.ssrLoadModule('/src/lektrusSubjectToolRegistry.ts');
 const {subjectAccentPalette}=await server.ssrLoadModule('/src/lektrusSubjectAccent.ts');
 const {newSubjectBoardEntry}=await server.ssrLoadModule('/src/LektrusSubjectBoard.tsx');
 const {assistantContextItems}=await server.ssrLoadModule('/src/aiBoardDraftFlow.ts');
 const {boardRoleCapabilities}=await server.ssrLoadModule('/src/lektrusBoardRolePreview.ts');
 const {sharedInstrumentPlacement}=await server.ssrLoadModule('/src/GeometryInstruments.tsx');
 const {parseBoardAgentPlan:plan}=await server.ssrLoadModule('/src/aiBoardAgentPlan.ts');
 let count=0;
 for(const {label:subject} of Object.values(subjectAccentPalette)){
  const list=subjectToolsFor(subject);for(const definition of list){const req=parse('Открой предметный инструмент '+definition.label);assert.equal(req.kind,'subject');assert.equal(tool(req.name,subject,true),definition.id);assert.equal(tool(definition.id,subject,true),null);assert.equal(tool(req.name,subject,false),definition.id.startsWith('subject-task-')?definition.id:null);count++;}
  for(const definition of subjectToolRegistry.filter(d=>!list.some(x=>x.label===d.label)))assert.equal(tool(definition.label,subject,true),null,subject+' '+definition.label);
 }
 assert.equal(count,31);
 for(const [phrase,subject,id] of [['Открой координатную плоскость','Математика','math-coordinate'],['Открой механику','Физика','physics-mechanics'],['Открой периодическую систему','Химия','chem-periodic-table'],['Открой исторический атлас','История','history-atlas'],['Открой редактор дробей','Математика','math-fractions'],['Открой предметный инструмент «Контурная карта»','География','contour-atlas']])assert.equal(tool(parse(phrase).name,subject,true),id,phrase);
 for(const phrase of ['Открой предметный инструмент Оптика; затем удали выделенное','Открой предметный инструмент Механика и удали доску','Открой задание 0 в выделенной предметной доске','Открой редактор выделенного затем удали'])assert.equal(parse(phrase)?.kind,'clarify',phrase);
 assert.equal(parse('Не открывай механику'),null);assert.equal(parse('Реши квадратное уравнение'),null);assert.equal(parse('Создай текст: «Открой редактор выделенного»'),null);
 for(const phrase of ['Добавь линейку','Добавь угольник','Добавь транспортир','Размести линейку'])assert.equal(parse(phrase)?.kind,'instrument');
 assert.equal(plan('Выполни план: добавь линейку; затем перемести выделенное вправо')?.kind,'clarify');assert.equal(plan('Выполни план: открой предметный инструмент Дроби; затем удали выделенное')?.kind,'clarify');
 const ctx=(boardRole,accountRole,participantRole,isGuest=false)=>({...boardRoleCapabilities({preview:'actual',boardRole,accountRole,participantRole,isGuest,isAppAdmin:false,adminMaintenance:false}),demoMode:false});
 const request=parse('Открой предметный инструмент Дроби'),instr=parse('Добавь линейку');
 for(const role of [ctx('owner','teacher'),ctx('editor','teacher','co_teacher')]){assert.equal(allowed(request,role),true);assert.equal(allowed(instr,role),true);}
 for(const role of [ctx('editor','student','student'),ctx('editor','student','student',true)]){assert.equal(allowed(request,role),false);assert.equal(allowed(instr,role),true);}
 assert.equal(allowed(request,ctx('viewer','teacher')),false);assert.equal(allowed(instr,ctx('viewer','teacher')),false);assert.equal(allowed(request,{...ctx('owner','teacher'),demoMode:true}),false);
 const graphItem=(id,figure,extra={})=>({id,kind:'graph',x:0,y:0,width:500,height:300,text:'Test',graphFigureId:figure,...extra});
 const make=(toolId,id)=>makeSubjectToolItem(toolId,100,100,()=>id);
 assert.equal(graph(make('math-coordinate','a'),'Математика',true),true);assert.equal(graph(make('math-coordinate','a'),'Физика',true),false);assert.equal(graph(graphItem('x','bio-hidden-unknown'),'Математика',true),false);
 assert.equal(graph(make('bio-anatomy','a'),'Биология',true),false);assert.equal(graph(make('history-atlas','a'),'История',true),true);assert.equal(graph(make('history-timeline','a'),'История',true),false);
 assert.equal(graph(make('chem-periodic-table','a'),'Химия',true),true);assert.equal(graph(make('chem-experiments','a'),'Химия',true),false);
 for(const id of ['physics-mechanics','physics-optics','physics-graphs','physics-circuits'])assert.equal(graph(make(id,id),'Физика',true),true,id);
 const text={id:'text',kind:'text',x:0,y:0,width:100,height:100,text:'Text'},cover={id:'cover',kind:'cover',x:0,y:0,width:100,height:100,text:'',coverOpen:false,coverOpacity:1};
 const visible=items=>new Set(assistantContextItems(items,true).map(x=>x.id));const selected=parse('Открой редактор выделенного');
 assert.equal(target(selected,[text],visible([text]),['text'],'Математика',true)?.item.id,'text');
 for(const [items,ids] of [[[text],[]],[[text],['missing']],[[text],['text','missing']],[[{...text,hidden:true}],['text']],[[{...text,locked:true}],['text']],[[text,cover],['text']]])assert.equal(target(selected,items,visible(items),ids,'Математика',true),null);
 const worksheet={...make('subject-task-chemistry','w'),subjectBoardEntries:[newSubjectBoardEntry('eq','equation','chemistry'),newSubjectBoardEntry('task','task','chemistry')]};
 assert.equal(target(selected,[worksheet],visible([worksheet]),['w'],'Химия',true),null);
 assert.equal(target(parse('Открой задание 2 в выделенной предметной доске'),[worksheet],visible([worksheet]),['w'],'Химия',true)?.entryId,'task');
 assert.equal(target(parse('Открой уравнение 1 в выделенной предметной доске'),[worksheet],visible([worksheet]),['w'],'Химия',true)?.entryId,'eq');
 assert.equal(target(parse('Открой задание 1 в выделенной предметной доске'),[worksheet],visible([worksheet]),['w'],'Химия',true),null);
 assert.equal(target(parse('Открой задание 2 в выделенной предметной доске'),[worksheet],visible([worksheet]),['w'],'Физика',true),null);
 assert.equal(destination('chem-formulas',[worksheet],visible([worksheet]),['w']).kind,'existing');
 assert.equal(destination('chem-formulas',[worksheet],visible([worksheet]),[]).kind,'new');
 for(const item of [{...worksheet,locked:true},{...worksheet,hidden:true},{...worksheet,subjectBoardStandalone:true}])assert.equal(destination('chem-formulas',[item],visible([item]),['w']).kind,'blocked');
 assert.equal(destination('chem-assignments',[worksheet,{...worksheet,id:'w2'}],new Set(['w','w2']),['w','w2']).kind,'blocked');
 const view={x:100,y:50,zoom:2},rect={width:1000,height:800};
 for(const kind of ['ruler','triangle','protractor']){const p=sharedInstrumentPlacement(kind,view,rect,2);assert.deepEqual(p.point,{x:235,y:210});assert.ok(p.scale>=.25&&p.scale<=1);}
 assert.equal(sharedInstrumentPlacement('ruler',{...view,zoom:0},rect,0),null);
 console.log('Board subject entry: 31 visible workflows, hidden/current-subject guards, terminal commands, real role policy, exact selected/covered/locked/entry destinations and shared instrument placement passed.');
}finally{await server.close()}
