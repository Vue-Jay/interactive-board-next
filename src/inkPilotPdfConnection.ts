/** Explicit loopback active PDF connection. Never used by the normal entry. */
import {controlledAdmissionUrl} from "./controlledWriterEntry";
import {createPilotMixedAssets} from "./inkPilotMixedAssets";
import {createPilotPreviewSlotResources} from "./inkPilotPreviewSlotResources";
import {openPilotPdfPreview} from "./pdfPagination";
import type {BoardInkPilotProps} from "./BoardInkPilotApp";
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export function createPilotPdfConnection(config:BoardInkPilotProps,root:SVGGElement,pageHost:string){
  const endpoint=new URL(controlledAdmissionUrl(config.url,pageHost));
  endpoint.pathname="/test/pdf-active";
  if(!config.sourceDigest||config.pdfAttachmentGrant===undefined||config.rasterGrant!==undefined)throw Error("pilot_pdf_connection_scope");
  const scope={board:config.board,author:config.author,pilotEpoch:config.pilotEpoch,legacyVersion:config.legacyVersion,
    sourceDigest:config.sourceDigest,url:config.url};
  endpoint.searchParams.set("epoch",String(scope.pilotEpoch));
  endpoint.searchParams.set("version",String(scope.legacyVersion));
  endpoint.searchParams.set("digest",scope.sourceDigest);
  const document=JSON.stringify(config.legacyDocument),imported=JSON.stringify(config.importedInkIds??[]);
  const loader=createPilotMixedAssets(scope,pageHost,config.legacyDocument,config.pdfAttachmentGrant,
    async(_scope,secret,signal)=>{
      const response=await fetch(endpoint.href,{headers:{Authorization:"Bearer "+secret},credentials:"omit",
        redirect:"error",cache:"no-store",signal});
      if(signal.aborted||!response.ok)throw Error("pilot_pdf_connection_denied");
      const value:unknown=await response.json();
      if(signal.aborted||!record(value)||value.protocol!==1||value.board!==scope.board||value.account!==scope.author||
        !record(value.admission)||value.admission.state!=="pilot"||value.admission.epoch!==scope.pilotEpoch||
        value.admission.version!==scope.legacyVersion||
        (config.canWrite?value.canWrite!==true:!(value.canWrite===false&&value.canObserve===true))||
        !record(value.source)||value.source.epoch!==scope.pilotEpoch||value.source.version!==scope.legacyVersion||
        value.source.sourceDigest!==scope.sourceDigest||JSON.stringify(value.source.document)!==document||
        JSON.stringify(value.source.importedInkIds)!==imported)throw Error("pilot_pdf_connection_denied");
      return value.attachmentGrant;
    },openPilotPdfPreview);
  return createPilotPreviewSlotResources(root,loader);
}
