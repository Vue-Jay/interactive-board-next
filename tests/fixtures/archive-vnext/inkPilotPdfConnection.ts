/** Explicit loopback active PDF connection. Never used by the normal entry. */
import {controlledAdmissionUrl} from "./controlledWriterEntry";
import {createPilotMixedAssets} from "./inkPilotMixedAssets";
import {createPilotPreviewSlotResources} from "./inkPilotPreviewSlotResources";
import {openPilotPdfPreview} from "../../../src/pdfPagination";
type PdfConnectionConfig={board:string;author:string;url:string;applicationOrigin?:string;legacyVersion:number;legacyDocument:unknown;importedInkIds?:readonly string[];sourceDigest?:string;rasterGrant?:unknown;pdfAttachmentGrant?:unknown;pilotEpoch:number;canWrite:boolean;objectMotion?:boolean};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
// Preserve array order, but do not depend on JSON object key order across the wire.
const canonicalJson=(v:unknown)=>JSON.stringify(v,(_key,value)=>record(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value);
export function createPilotPdfConnection(config:PdfConnectionConfig,root:SVGGElement,pageHost:string){
  const endpoint=new URL(controlledAdmissionUrl(config.url,pageHost,config.board,config.applicationOrigin));
  if(config.applicationOrigin===undefined)endpoint.pathname="/test/pdf-active";
  if(!config.sourceDigest||config.pdfAttachmentGrant===undefined||config.rasterGrant!==undefined)throw Error("pilot_pdf_connection_scope");
  const scope={board:config.board,author:config.author,pilotEpoch:config.pilotEpoch,legacyVersion:config.legacyVersion,
    sourceDigest:config.sourceDigest,url:config.url,applicationOrigin:config.applicationOrigin};
  if(config.applicationOrigin===undefined){
    endpoint.searchParams.set("epoch",String(scope.pilotEpoch));
    endpoint.searchParams.set("version",String(scope.legacyVersion));
    endpoint.searchParams.set("digest",scope.sourceDigest);
  }
  const document=canonicalJson(config.legacyDocument),imported=JSON.stringify(config.importedInkIds??[]),canWrite=config.canWrite;
  const loader=createPilotMixedAssets(scope,pageHost,config.legacyDocument,config.pdfAttachmentGrant,
    async(_scope,secret,signal)=>{
      const response=await fetch(endpoint.href,{headers:{Authorization:"Bearer "+secret},credentials:"omit",
        redirect:"error",cache:"no-store",signal});
      if(signal.aborted||!response.ok)throw Error("pilot_pdf_connection_denied");
      const value:unknown=await response.json();
      if(signal.aborted||!record(value)||value.protocol!==1||value.board!==scope.board||value.account!==scope.author||
        !record(value.admission)||value.admission.state!=="pilot"||value.admission.epoch!==scope.pilotEpoch||
        value.admission.version!==scope.legacyVersion||
        (canWrite?value.canWrite!==true:!(value.canWrite===false&&value.canObserve===true))||
        (value.objectMotion!==undefined&&value.objectMotion!==true)||
        (value.objectMotion===true)!==(config.objectMotion===true)||
        !record(value.source)||value.source.epoch!==scope.pilotEpoch||value.source.version!==scope.legacyVersion||
        value.source.sourceDigest!==scope.sourceDigest||canonicalJson(value.source.document)!==document||
        JSON.stringify(value.source.importedInkIds)!==imported)throw Error("pilot_pdf_connection_denied");
      return value.attachmentGrant;
    },openPilotPdfPreview);
  return createPilotPreviewSlotResources(root,loader);
}
