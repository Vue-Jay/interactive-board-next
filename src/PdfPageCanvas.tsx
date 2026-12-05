import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { beginPdfPageRender, retainPdfSource } from "./pdfPagination";
import "./lektrusPdfPreview.css";

type Props = { src: string; page?: number; title?: string; maxPixels?: number; onPageCount?: (count: number) => void };

/** Render the actual PDF page on platforms that cannot display PDF iframes. */
export default function PdfPageCanvas({ src, page = 1, title = "PDF", maxPixels = 1_500_000, onPageCount }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loaded,setLoaded]=useState<{src:string;document:PDFDocumentProxy}|null>(null);
  const pdf=loaded?.src===src?loaded.document:null;
  const renderGeneration=useRef(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    let current = true;
    const lease=retainPdfSource(src);
    setLoaded(null);setStatus("loading");
    void lease.promise.then(document=>{
      if(current)setLoaded({src,document});
    },()=>{if(current)setStatus("error");});
    return ()=>{current=false;lease.release();};
  }, [src]);
  useEffect(() => { if (pdf) onPageCount?.(pdf.numPages); }, [pdf, onPageCount]);
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    const target = canvas.current;
    const generation=++renderGeneration.current;
    let current = true;
    let render: RenderTask | undefined;
    setStatus("loading");
    void (async () => {
      try {
        const documentPage = await pdf.getPage(Math.max(1, Math.min(pdf.numPages, Math.round(page))));
        if (!current) return;
        render = beginPdfPageRender(documentPage,target,maxPixels);
        await render.promise;
        if (current) setStatus("ready");
      } catch { if (current) setStatus("error"); }
    })();
    return () => {
      current=false;
      const releaseCanvas=()=>{
        // StrictMode or a new effect can reuse this DOM canvas. Do not
        // clear a newer render when an older cancelled promise settles.
        if(canvas.current===target&&renderGeneration.current!==generation)return;
        target.width=0;target.height=0;
      };
      if(render){
        render.cancel();
        void render.promise.then(releaseCanvas,releaseCanvas);
      }else releaseCanvas();
    };
  }, [pdf, page, maxPixels]);
  return <div className="lektrus-pdf-canvas-stage" data-pdf-status={status}>
    <canvas key={`${src}:${page}:${maxPixels}`} ref={canvas} className="lektrus-pdf-canvas" role="img" aria-label={`${title}, страница ${page}`} hidden={status!=="ready"}/>
    {status!=="ready"&&<span role="status">{status==="loading"?"Загрузка страницы PDF…":"Не удалось открыть страницу PDF"}</span>}
  </div>;
}

export function PdfDocumentViewer({src,title,initialPage=1}:{src:string;title:string;initialPage?:number}) {
  const [page,setPage]=useState(initialPage);
  const [count,setCount]=useState(0);
  useEffect(()=>{setPage(initialPage);setCount(0);},[src,initialPage]);
  const updateCount=useCallback((value:number)=>{setCount(value);setPage(p=>Math.max(1,Math.min(value,p)));},[]);
  return <div className="lektrus-pdf-document-viewer">
    <div className="lektrus-pdf-page-controls"><button type="button" aria-label="Предыдущая страница PDF" disabled={page<=1} onClick={()=>setPage(p=>Math.max(1,p-1))}>‹</button><span>{page} / {count||"…"}</span><button type="button" aria-label="Следующая страница PDF" disabled={!count||page>=count} onClick={()=>setPage(p=>Math.min(count,p+1))}>›</button></div>
    <PdfPageCanvas src={src} title={title} page={page} maxPixels={3_000_000} onPageCount={updateCount}/>
  </div>;
}
