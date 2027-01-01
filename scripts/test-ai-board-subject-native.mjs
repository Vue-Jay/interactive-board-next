import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const server=await createServer({configFile:'./vite.config.ts',server:{middlewareMode:true},appType:'custom'});
try{
 const {mechanicsAssistant:m,opticsAssistant:o,periodicAssistant:p,atlasAssistant:a}=await server.ssrLoadModule('/src/aiBoardSubjectDraft.ts');
 const {emptyMechanics,mechanicsValid}=await server.ssrLoadModule('/src/lektrusMechanicsModel.ts');
 const {emptyOptics,makeOpticalElement,validOptics}=await server.ssrLoadModule('/src/lektrusOpticsModel.ts');
 const {createAtlasDocument}=await server.ssrLoadModule('/src/lektrusAtlasModel.ts');
 const {acceptedLegacyEditorDraft,stampNewBoardItemAuthors}=await server.ssrLoadModule('/src/lektrusBoardObjectAuth.ts');
 const {renderedObjectResponseTarget}=await server.ssrLoadModule('/src/aiBoardObjectResponse.ts');
 const {mergeDetachedBoardItem}=await server.ssrLoadModule('/src/lektrusBoardThreeWayMerge.ts');
 const {mergeEditedValue}=await server.ssrLoadModule('/src/lektrusLiveEditorMerge.ts');
 let n=0;
 const yes=(f,d,args,expected)=>{const copy=structuredClone(d),r=f(d,...args);assert.ok(r.ok,args.join(' '));assert.deepEqual(d,copy);assert.deepEqual(r.next,expected);n++;return r.next};
 const no=(f,d,...args)=>{assert.equal(f(d,...args).ok,false,args.join(' '));n++};
 const mech={...emptyMechanics(),bodies:[{id:'b',kind:'block',x:10,y:20,width:50,height:50,label:'A',mass:1}],forces:[{id:'f',bodyId:'b',x:0,y:0,angle:0,length:100,magnitude:10,label:'F',showValue:false}]};
 const body={type:'body',id:'b'},force={type:'force',id:'f'};
 yes(m,mech,[body,'Установи массу 5 кг'],{...mech,bodies:[{...mech.bodies[0],mass:5}]});
 yes(m,mech,[force,'Установи силу 20 Н'],{...mech,forces:[{...mech.forces[0],magnitude:20}]});
 yes(m,mech,[force,'Установи угол силы 45°'],{...mech,forces:[{...mech.forces[0],angle:45}]});
 yes(m,mech,[null,'Скрой сетку'],{...mech,grid:false});
 for(const command of ['Установи массу -1 кг','Установи массу 10000001 кг','Установи силу 20 Н','Установи массу 5 кг; удали'])no(m,mech,body,command);
 const lens={...makeOpticalElement('converging-lens',100,200),id:'lens'},inter={...makeOpticalElement('interface',200,200),id:'i'},src={...makeOpticalElement('source',20,200),id:'s'};
 const optic={...emptyOptics(),elements:[lens,inter,src],rays:[{id:'r',sourceId:'s',angle:0,color:'#ffffff'}]};
 const oc={kind:'element',id:'lens'},oi={kind:'element',id:'i'},or={kind:'ray',id:'r'};
 yes(o,optic,[oc,'Установи фокусное расстояние 150'],{...optic,elements:[{...lens,focalLength:150},inter,src]});
 yes(o,optic,[oi,'Установи показатель преломления 2 1,7'],{...optic,elements:[lens,{...inter,n2:1.7},src]});
 yes(o,optic,[or,'Установи угол луча 20°'],{...optic,rays:[{...optic.rays[0],angle:20}]});
 yes(o,optic,[null,'Скрой нормали'],{...optic,normals:false});
 for(const [sel,c] of [[oc,'Установи фокусное расстояние 501'],[oi,'Установи показатель преломления 2 0,9'],[or,'Установи угол луча 86°'],[null,'Установи угол луча 20°']])no(o,optic,sel,c);
 const periodic={selected:[2],layout:'school',showNames:true,title:'P'};
 yes(p,periodic,['Выдели элементы H O Fe'],{...periodic,selected:[1,8,26]});
 yes(p,periodic,['Установи длинную таблицу'],{...periodic,layout:'long'});
 yes(p,periodic,['Скрой названия элементов'],{...periodic,showNames:false});
 for(const c of ['Выдели элементы H H','Выдели элементы Xx','Выдели элементы 119'])no(p,periodic,c);
 no(p,{...periodic,selected:[999]},'Установи длинную таблицу');
 const atlas=createAtlasDocument('history');yes(a,atlas,['Установи год 1815'],{...atlas,year:1815});
 no(a,atlas,'Установи год 1812');no(a,createAtlasDocument('geography'),'Установи год 1815');
 yes(a,atlas,['Скрой подписи'],{...atlas,showLabels:false});
 // Execute actual BoardApp detached target, save and live commit paths.
 const app=readFileSync(new URL('../src/BoardApp.tsx',import.meta.url),'utf8');
 const slice=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
 const source=slice('  const detachedEditorResult=','  const scienceEditorFields=')+slice('   const livePhysicalEditorUpdate=','  const graphDraftFromItem=');
 const item={id:'mech',kind:'graph',graphFigureId:'physics-forces',text:'M',x:10,y:10,width:850,height:525,scienceMechanics:mech};
 const wire=({existing=true,reject=false,changes={}}={})=>{
  const notices=[],published=[];
  const c={canEdit:true,isStudent:false,roleCapabilities:{canUseTeacherTools:true},demoMode:false,membershipCanSend:()=>true,saveBlocked:false,boardResumePendingRef:{current:false},layoutEditing:false,presentation:false,gesture:{current:null},agentEditorEvidence:{current:[item.id]},agentSelectionRef:{current:existing?[item.id]:[]},detachedEditorOrigin:{current:{base:item,existing}},subjectAssistantFence:{current:null},membershipWrite:{current:{epoch:1}},itemsRef:{current:existing?[item]:[]},committedDisplayItems:existing?[item]:[],remoteLiveItems:{},remoteObjectPoses:{},remoteEditorFor:()=>null,renderedObjectResponseTarget,mergeDetachedBoardItem,mergeEditedValue,acceptedLegacyEditorDraft,stampNewBoardItemAuthors,authUser:{id:'teacher'},setNotice:m=>notices.push(m),structurallyLockedForStudent:()=>false,mechanicsValid,validOptics,circuitIsDocument:()=>false,commitSubjectChange:(_,updated)=>{if(!reject)c.itemsRef.current=[updated]},editorDiff:()=>[],workChannel:{current:{publishEdit:(...a)=>published.push(a)}},commit:next=>{if(reject)return false;c.itemsRef.current=stampNewBoardItemAuthors(c.itemsRef.current,next,'teacher');return true},...changes};
  const api=new Function(...Object.keys(c),ts.transpileModule(source+'\nreturn {subjectAssistantStage,subjectPhysicalAssistant,saveDetachedEditor};',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText)(...Object.values(c));return {c,api,notices,published};
 };
 const next=m(mech,body,'Установи массу 5 кг').next;
 let w=wire();assert.ok(w.api.subjectPhysicalAssistant(item,'scienceMechanics',mech,next).ok);assert.equal(w.c.itemsRef.current[0].scienceMechanics.bodies[0].mass,5);assert.equal(w.published.length,1);n++;
 w=wire({reject:true});assert.equal(w.api.subjectPhysicalAssistant(item,'scienceMechanics',mech,next).ok,false);assert.equal(w.published.length,0);n++;
 for(const changes of [{isStudent:true},{remoteEditorFor:()=>({})},{agentSelectionRef:{current:[]}},{committedDisplayItems:[{...item,hidden:true}]},{remoteLiveItems:{mech:{...item,scienceMechanics:next}}}]){
  w=wire({changes});assert.equal(w.api.subjectPhysicalAssistant(item,'scienceMechanics',mech,next).ok,false);n++;
 }
 w=wire({existing:false});assert.ok(w.api.subjectPhysicalAssistant(item,'scienceMechanics',mech,next).ok);assert.equal(w.c.itemsRef.current.length,0);
 assert.ok(w.api.saveDetachedEditor(item,{...item,scienceMechanics:next},true,['text']));assert.equal(w.c.itemsRef.current[0].scienceMechanics.bodies[0].mass,5);n++;
 w=wire({existing:false});assert.ok(w.api.subjectAssistantStage(item));w.c.membershipWrite.current.epoch++;assert.equal(w.api.saveDetachedEditor(item,{...item,scienceMechanics:next},true,['text']),false);n++;
 console.log('Native subject editors:',n,'checks passed');
}finally{await server.close()}
