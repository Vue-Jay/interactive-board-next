import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { readFileSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'


// Ship the same branded, dependency-free recovery screen in every web and
// native build. The template also survives a failed initial JS module load.
const recoveryDocument=readFileSync(new URL('./src/serviceUnavailableDocument.html',import.meta.url),'utf8')
const recoveryStyle=recoveryDocument.match(/<style>[\s\S]*?<\/style>/)?.[0]
const recoveryMain=recoveryDocument.match(/<main\b[\s\S]*?<\/main>/)?.[0]
const recoveryScript=recoveryDocument.match(/<script>[\s\S]*?<\/script>/)?.[0]
if(!recoveryStyle||!recoveryMain||!recoveryScript)throw new Error('Missing service recovery template')
const recoveryTemplate='<template id="lektrus-unavailable-template">'+recoveryStyle+recoveryMain+'</template>'
const initialModuleFallback=`<script>
window.addEventListener('error',function(event){
  if(!event.target||event.target.tagName!=='SCRIPT'||event.target.type!=='module')return;
  function show(){
    var root=document.getElementById('root'),template=document.getElementById('lektrus-unavailable-template');
    if(!root||root.childNodes.length||!template)return;
    root.appendChild(template.content.cloneNode(true));
    root.querySelector('[data-u-status]').textContent='Ошибка загрузки';
    root.querySelector('[data-u-title]').textContent='Не удалось открыть Lektrus';
    root.querySelector('[data-u-description]').textContent='Интерфейс не загрузился. Проверяем восстановление подключения.';
    window.lektrusRecoverDocument(root);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',show,{once:true});else show();
},true);
</script>`

// Identify the loaded bundle, not a version fetched from the current server.
// This identifies the exact compiled bundle even on Amvera without GITHUB_SHA.
const webBuild=randomUUID();
const journalBuild=process.env.GITHUB_SHA || webBuild;
// PDF.js ships its deterministic standard-font substitutes separately from
// the worker. Keep them same-origin in dev and in the built web/native app.
// Include the upstream font licenses; never resolve a request into a path.
const pdfFontDirectory=new URL('./node_modules/pdfjs-dist/standard_fonts/',import.meta.url);
const pdfFontFiles=new Map(readdirSync(pdfFontDirectory,{withFileTypes:true})
  .filter(entry=>entry.isFile()&&(/^[A-Za-z0-9_-]+\.(?:pfb|ttf)$/.test(entry.name)||/^LICENSE(?:[_.-][A-Za-z0-9_.-]+)?$/.test(entry.name)))
  .map(entry=>[entry.name,readFileSync(new URL(entry.name,pdfFontDirectory))]));
if(!pdfFontFiles.has('LiberationSans-Regular.ttf')||!pdfFontFiles.has('FoxitFixed.pfb'))
  throw new Error('Missing PDF.js standard fonts');
export default defineConfig({
  define: {'import.meta.env.VITE_LEKTRUS_JOURNAL_BUILD':JSON.stringify(journalBuild),'import.meta.env.VITE_LEKTRUS_WEB_BUILD':JSON.stringify(webBuild)},
  plugins: [react(), {
    name: 'lektrus-pdf-standard-fonts',
    configureServer(server){
      server.middlewares.use((req,res,next)=>{
        const path=req.url?.split('?')[0]??'';
        const prefix='/pdf-standard-fonts/';
        if(!path.startsWith(prefix)){next();return}
        const name=path.slice(prefix.length),data=pdfFontFiles.get(name);
        if(!data||(req.method!=='GET'&&req.method!=='HEAD')){res.statusCode=404;res.end();return}
        res.setHeader('Content-Type','application/octet-stream');
        res.setHeader('Content-Length',data.length);
        res.setHeader('Cache-Control','no-store');
        res.end(req.method==='HEAD'?undefined:data);
      })
    },
    generateBundle(){
      for(const [name,source] of pdfFontFiles)
        this.emitFile({type:'asset',fileName:'pdf-standard-fonts/'+name,source});
    }
  }, {
    name: 'lektrus-offline-curriculum-manifest',
    generateBundle(_options,bundle){
      const chunks=Object.values(bundle);
      const sourceEntries=['aiCurriculumGenerator.ts','LektrusSchoolDiagramView.tsx'];
      const optional=sourceEntries.map(source=>chunks.find(chunk=>chunk.type==='chunk'&&chunk.facadeModuleId?.endsWith('/'+source)));
      const board=chunks.find(chunk=>chunk.type==='chunk'&&chunk.facadeModuleId?.endsWith('/BoardApp.tsx'));
      if(!board||board.type!=='chunk')throw Error('Missing board entry');
      function staticClosure(entryName:string){
        const paths=new Set<string>();
        function visit(name:string){
          if(paths.has(name))return;
          const chunk=bundle[name];
          if(!chunk||chunk.type!=='chunk'||!/^assets\/[A-Za-z0-9._-]+\.js$/.test(name))
            throw Error('Invalid offline curriculum dependency');
          paths.add(name);
          for(const style of chunk.viteMetadata?.importedCss??[]){
            if(bundle[style]?.type!=='asset'||!/^assets\/[A-Za-z0-9._-]+\.css$/.test(style))
              throw Error('Invalid offline curriculum stylesheet');
            paths.add(style);
          }
          chunk.imports.forEach(visit);
        }
        visit(entryName);
        return paths;
      }
      const initial=staticClosure(board.fileName),assets=new Set<string>();
      for(const entry of optional){
        if(!entry||entry.type!=='chunk')throw Error('Missing optional board runtime');
        if(initial.has(entry.fileName))throw Error('The board must not statically load optional views');
        for(const dependency of staticClosure(entry.fileName))assets.add(dependency);
      }
      if(assets.size>40)throw Error('Optional board cache exceeds the worker manifest limit');
      this.emitFile({type:'asset',fileName:'ai-offline-assets.json',
        source:JSON.stringify({board:board.fileName,assets:[...assets].sort()})});
    }
  }, {
    name: 'lektrus-service-recovery',
    transformIndexHtml: {order:'pre',handler(html){
      return html.replace('</head>',recoveryScript+initialModuleFallback+'</head>').replace('<div id="root"></div>','<div id="root"></div>'+recoveryTemplate)
    }},
    generateBundle(){
      this.emitFile({type:'asset',fileName:'service-unavailable.html',source:recoveryDocument});
      this.emitFile({type:'asset',fileName:'web-build.json',source:JSON.stringify({build:webBuild})});
    },
    configureServer(server){server.middlewares.use('/service-unavailable.html',(_req,res)=>{
      res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(recoveryDocument)
    })},
  }],
  worker: { format: 'es', plugins: () => [{
    name: 'pdf-worker-fallback-export',
    // Vite strips entry exports from worker bundles. The PDF library also
    // imports the same URL in its main-thread fallback, which needs this export.
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk' && chunk.isEntry && chunk.facadeModuleId?.endsWith('/pdfWorker.ts')) {
        if (!chunk.exports.includes('WorkerMessageHandler')) {
          chunk.code += '\nexport const WorkerMessageHandler = globalThis.pdfjsWorker.WorkerMessageHandler;\n';
        }
      }
    },
  }] },
  ...(process.env.LEKTRUS_NATIVE_BUILD === 'true' ? {
    // Android 7–9 emulator images can ship WebView 69; iOS minimum is 15.0.
    build: { target: ['chrome69', 'safari15'], cssTarget: ['chrome69', 'safari15'] },
    css: { postcss: { plugins: [{
      postcssPlugin: 'native-viewport-unit-fallback',
      Declaration(decl) {
        // Chromium 69–83 ignores the inset shorthand. Split its top-level
        // CSS values without breaking nested var()/calc() expressions.
        if (decl.prop === 'inset') {
          const values:string[]=[];let depth=0,token='';
          for(const ch of decl.value){
            if(ch==='(')depth++;else if(ch===')')depth--;
            if(!depth&&/\s/.test(ch)){if(token){values.push(token);token='';}}
            else token+=ch;
          }
          if(token)values.push(token);
          if(values.length>=1&&values.length<=4){
            const [top,right=top,bottom=top,left=right]=values;
            for(const [prop,value] of Object.entries({top,right,bottom,left}))decl.cloneBefore({prop,value});
          }
        }
        if (/\d(?:d|s|l)v[hw]\b/.test(decl.value)) {
          const value=decl.value.replace(/(\d)(?:d|s|l)v([hw])\b/g,'$1v$2');
          decl.cloneBefore({ value });
        }
      },
    }] } },
  } : {}),
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
  },
})
