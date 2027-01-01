"""Optional private formula-photo candidate adapter. Disabled by default.
No uploaded bytes/URLs, model execution or board mutations in this API.
The separately resource-isolated worker receives one authorized exact crop.
"""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import math
import os
import re
import stat
import struct
import warnings
from dataclasses import dataclass
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.requests import ClientDisconnect
from PIL import Image, ImageFile

MAX_ORIGINAL=20*1024*1024
MAX_DOC=2*1024*1024
MAX_INPUT=5*1024*1024
MAX_REPLY=65536
MAX_METADATA=4096
METADATA_TIMEOUT=5
MAX_SOURCE_PIXELS=20_000_000
MAX_FORMULA_PIXELS=3_000_000
MODELS={"S":"23dbffb631c0c2c2609b88f95a4edd1f00966e3f","U":"e8f55f72013d544cbd6c27c576946ac63da247ed"}
FORMATS={"image/png":"PNG","image/jpeg":"JPEG","image/webp":"WEBP"}
ID=re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
HEX=re.compile(r"^[0-9a-f]{64}$")
WARN=re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")

class StrictModel(BaseModel):
    model_config=ConfigDict(extra="forbid",strict=True,allow_inf_nan=False)
class Crop(StrictModel):
    x:float;y:float;width:float;height:float
class Geometry(StrictModel):
    x:float;y:float;width:float;height:float;rotation:float
class FormulaPhotoInput(StrictModel):
    requestNonce:str=Field(max_length=36)
    objectId:str=Field(max_length=128)
    assetId:str=Field(max_length=160)
    assetSha256:str=Field(max_length=64)
    sourceRevision:int=Field(ge=1,le=2**53-1)
    configuredCrop:Crop
    region:Crop
    sourceGeometry:Geometry

class Refuse(Exception):
    pass

def require(ok):
    if not ok:raise Refuse()
def number(v):return type(v) in (int,float) and math.isfinite(v) and abs(v)<=1e7

def crop_values(value):
    require(isinstance(value,dict) and set(value)=={"x","y","width","height"})
    x,y,w,h=(value[k] for k in ("x","y","width","height"))
    require(all(number(v) for v in (x,y,w,h)) and min(x,y)>=0 and min(w,h)>0 and x+w<=1.000000001 and y+h<=1.000000001)
    return x,y,w,h

def geometry(item):
    values={k:item.get(k,0 if k=="rotation" else None) for k in ("x","y","width","height","rotation")}
    require(all(number(v) for v in values.values()) and min(values["width"],values["height"])>0 and abs(values["rotation"])<=36000)
    return values

def bounds(item):
    g=geometry(item);x,y,w,h,angle=(g[k] for k in ("x","y","width","height","rotation"))
    instrument=item.get("kind")=="instrument"
    if instrument:
        sizes={"ruler":(410,88),"triangle":(340,260),"protractor":(360,205)}
        kind=item.get("instrumentType","ruler");scale=item.get("instrumentScale",1)
        require(kind in sizes and number(scale) and .25<=scale<=3)
        w,h=(v*scale for v in sizes[kind])
    a=math.radians(angle);rw=abs(math.cos(a))*w+abs(math.sin(a))*h;rh=abs(math.sin(a))*w+abs(math.cos(a))*h
    return x+(-rw/2 if instrument else (w-rw)/2),y+(-rh/2 if instrument else (h-rh)/2),rw,rh

def overlaps(a,b):
    x,y,w,h=a;u,v,r,s=b
    return x<u+r and x+w>u and y<v+s and y+h>v

def validate_request(data):
    try:nonce=str(UUID(data.requestNonce))
    except (ValueError,TypeError):raise Refuse() from None
    require(nonce==data.requestNonce and ID.fullmatch(data.objectId) and re.fullmatch(r"[A-Za-z0-9_-]{1,160}",data.assetId) and HEX.fullmatch(data.assetSha256))
    crop_values(data.configuredCrop.model_dump());crop_values(data.region.model_dump())
    geometry(data.sourceGeometry.model_dump())

def source_item(document,data):
    require(isinstance(document,dict) and document.get("version")==1 and not document.get("ink"))
    items=document.get("items");require(isinstance(items,list) and len(items)<=2000)
    require(all(isinstance(i,dict) and isinstance(i.get("id"),str) for i in items))
    require(len({i['id'] for i in items})==len(items))
    found=[(n,i) for n,i in enumerate(items) if i['id']==data.objectId];require(len(found)==1)
    n,item=found[0]
    require(item.get("kind")=="image" and item.get("assetId")==data.assetId and not item.get("hidden") and not item.get("locked"))
    # Reject orientation ambiguity: rotated board objects are not standalone formula views.
    require(geometry(item)==data.sourceGeometry.model_dump() and geometry(item)["rotation"]==0)
    configured=item.get("imageCrop") if item.get("imageCrop") is not None else {"x":0,"y":0,"width":1,"height":1}
    require(crop_values(configured)==crop_values(data.configuredCrop.model_dump()))
    a=bounds(item)
    for i,other in enumerate(items):
        kind=other.get("kind")
        if i<=n and kind!="instrument":continue
        if kind!="instrument" and (other.get("hidden") or (kind=="cover" and other.get("coverOpen") is True)):continue
        require(not overlaps(a,bounds(other)))
    return item

@dataclass(frozen=True)
class Source:
    actor:str;role:str;participant:str;version:int;item_json:str;asset_id:str;storage_name:UUID;size:int;sha256:str;mime:str

async def authorize_teacher(conn,board_id,user,board_access,board_participant):
    require(user.get("guest_board_id") is None and user.get("account_role")=="teacher" and user.get("teacher_status")=="approved")
    board,role=await board_access(conn,board_id,user["id"],entry_protocol=True)
    participant=await board_participant(conn,board_id,user,role)
    require(role in ("owner","editor") and participant in ("owner","co_teacher") and not board["legacy_frozen"] and not board["native_ink"])
    require(not await conn.fetchval("SELECT billing_readonly($1)",board_id))
    return board,role,participant

async def preauthorize(pool,board_id,user,board_access,board_participant):
    # Reject nonmembers/students/viewers before global admission or body read.
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
        await authorize_teacher(conn,board_id,user,board_access,board_participant)

async def read_source(pool,board_id,user,data,board_access,board_participant):
    # Short fresh consistent snapshot, never held over worker inference.
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
        board,role,participant=await authorize_teacher(conn,board_id,user,board_access,board_participant)
        if board["has_ink_fence"] or board["has_ink_epoch"]:
            require(board["has_ink_fence"] and board["has_ink_epoch"])
            from ink_writer_admission import read_admission_on_connection
            admission=await read_admission_on_connection(conn,board_id,allow_empty_legacy=True)
            require(admission=={"state":"legacy","epoch":0,"version":data.sourceRevision})
        row=await conn.fetchrow("""SELECT version,CASE WHEN octet_length(doc::text)<=$2 THEN doc ELSE NULL END AS document
            FROM (SELECT version,lektrus_board_document(d) AS doc FROM board_documents d WHERE board_id=$1) src""",board_id,MAX_DOC)
        require(row is not None and row["version"]==data.sourceRevision and row["document"] is not None)
        doc=json.loads(row["document"]) if isinstance(row["document"],str) else row["document"]
        item=source_item(doc,data)
        asset=await conn.fetchrow("""SELECT asset_id,storage_name,content_type,size_bytes,sha256,
             coalesce((to_jsonb(a)->>'native_requires_approval')::boolean,false) AS requires_approval
             FROM board_assets a WHERE board_id=$1 AND asset_id=$2""",board_id,data.assetId)
        require(asset is not None and asset["asset_id"]==data.assetId and asset["sha256"]==data.assetSha256 and 0<asset["size_bytes"]<=MAX_ORIGINAL and asset["content_type"] in FORMATS)
        if asset["requires_approval"]:
            require(await conn.fetchval("SELECT approved FROM board_attachment_approvals WHERE board_id=$1 AND asset_id=$2",board_id,data.assetId) is True)
        return Source(str(user["id"]),role,participant,row["version"],json.dumps(item,sort_keys=True,separators=(",",":"),allow_nan=False),asset["asset_id"],asset["storage_name"],asset["size_bytes"],asset["sha256"],asset["content_type"])

def load_asset(root,p,source):
    require(p.resolve(strict=True).is_relative_to(root))
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
    with os.fdopen(fd,"rb") as handle:
        st=os.fstat(handle.fileno());require(stat.S_ISREG(st.st_mode) and st.st_size==source.size)
        raw=handle.read(MAX_ORIGINAL+1)
    require(len(raw)==source.size and hashlib.sha256(raw).hexdigest()==source.sha256)
    return raw

def inside_rect(width,height,crop):
    x,y,w,h=crop_values(crop);left=math.ceil(x*width);top=math.ceil(y*height)
    right=math.floor(min(1,x+w)*width);bottom=math.floor(min(1,y+h)*height)
    require(0<=left<right<=width and 0<=top<bottom<=height)
    return left,top,right,bottom

def crop_formula(raw,source,data):
    require(len(raw)==source.size<=MAX_ORIGINAL and hashlib.sha256(raw).hexdigest()==source.sha256 and not ImageFile.LOAD_TRUNCATED_IMAGES)
    expected=FORMATS[source.mime]
    def inspect(im):
        w,h=im.size;require(im.format==expected and 1<=w<=8192 and 1<=h<=8192 and w*h<=MAX_SOURCE_PIXELS and not getattr(im,"is_animated",False) and getattr(im,"n_frames",1)==1)
    with warnings.catch_warnings():
        warnings.simplefilter("error",Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(raw),formats=[expected]) as probe:inspect(probe);probe.verify()
        with Image.open(io.BytesIO(raw),formats=[expected]) as im:
            inspect(im);im.load();require(im.getexif().get(274,1)==1);l,t,r,b=inside_rect(*im.size,data.configuredCrop.model_dump());a,c,d,e=inside_rect(r-l,b-t,data.region.model_dump())
            width,height=d-a,e-c;require(width<=2048 and height<=2048 and width*height<=MAX_FORMULA_PIXELS)
            # Crop before converting/compositing. No resampling, no hidden pixels.
            with im.crop((l+a,t+c,l+d,t+e)).convert("RGBA") as piece:
                white=Image.new("RGBA",piece.size,"white");white.alpha_composite(piece)
                with white.convert("RGB") as rgb:
                    out=io.BytesIO();rgb.save(out,format="PNG",compress_level=6);png=out.getvalue()
                white.close()
    require(0<len(png)<=MAX_INPUT)
    return png,width,height

def identity(board_id,data,png,width,height):
    return {"requestNonce":data.requestNonce,"boardId":str(board_id),"objectId":data.objectId,"assetSha256":data.assetSha256,"sourceRevision":data.sourceRevision,"cropSha256":hashlib.sha256(png).hexdigest(),"byteLength":len(png),"width":width,"height":height}

def strict_json(raw):
    def pairs(xs):
        obj={}
        for k,v in xs:
            if k in obj:raise Refuse()
            obj[k]=v
        return obj
    return json.loads(raw.decode("utf-8","strict"),object_pairs_hook=pairs,parse_constant=lambda _:(_ for _ in ()).throw(Refuse()))

def check_warnings(values):
    require(isinstance(values,list) and len(values)<=8 and all(isinstance(v,str) and WARN.fullmatch(v) for v in values))

def required_operand(text,start):
    n=len(text)
    while start<n and text[start].isspace():start+=1
    if start>=n:return None
    if text[start]=='{':
        level=1;i=start+1
        while i<n and level:
            if text[i]=='{':level+=1
            elif text[i]=='}':level-=1
            i+=1
        if level or not re.sub(r'[{}\s]','',text[start+1:i-1]):return None
        return i
    if text[start]=='\\':
        m=re.match(r'\\(?:[A-Za-z]+|[^\s\\])',text[start:])
        return start+len(m.group()) if m else None
    return start+1 if text[start] not in '}=,+-*/<>_^[]' else None

def require_formula_operands(text):
    for match in re.finditer(r'\\(?:frac|cfrac|dfrac|tfrac|sqrt)(?![A-Za-z])',text):
        i=match.end()
        while i<len(text) and text[i].isspace():i+=1
        sqrt=match.group()=='\\sqrt'
        if sqrt and i<len(text) and text[i]=='[':
            end=text.find(']',i+1);require(end>i+1 and bool(text[i+1:end].strip()));i=end+1
        first=required_operand(text,i);require(first is not None)
        if not sqrt:require(required_operand(text,first) is not None)
    for i,c in enumerate(text):
        if c in '^_' and (i==0 or text[i-1]!='\\'):require(required_operand(text,i+1) is not None)

def _formula_require(ok,_code):
    require(ok)

def valid_formula_text(s):
 _formula_require(isinstance(s,str) and 0<len(s.encode('utf-8'))<=8192 and bool(s.strip()),'empty-or-large')
 _formula_require(not re.search(r'<[^>]*(?:unk|TRUNCATED|\|sn\|)[^>]*>|\ufffd|\uffff|<\||<\/?(?:fragments|work|s|pad)>|\[(?:START_[A-Z_]+|END_[A-Z_]+|IMAGE)\]',s,re.I),'unknown-token')
 _formula_require(not any(ord(c)<32 and c not in '\n\t\r' for c in s),'control-character')
 _formula_require(not re.search(r'\\(?:write|input|include|includegraphics|href|url|html\w*|def|gdef|edef|xdef|newcommand|renewcommand|catcode|csname|openout|read|special|usepackage)(?![A-Za-z])',s,re.I),'unsupported-command')
 level=0
 for c in s:
  if c=='{':level+=1
  if c=='}':level-=1
  _formula_require(level>=0 and level<=64,'malformed-braces')
 _formula_require(level==0,'malformed-braces')
 stack=[]
 for m in re.finditer(r'\\(begin|end)\{([^{}]+)\}',s):
  if m.group(1)=='begin':stack.append(m.group(2))
  else:
   _formula_require(bool(stack) and stack.pop()==m.group(2),'malformed-environment')
 _formula_require(not stack,'malformed-environment')
 _formula_require(len(re.findall(r'\\(?:begin|end)(?![A-Za-z])',s))==len(re.findall(r'\\(?:begin|end)\{[^{}]+\}',s)),'malformed-environment')
 depth=0
 for m in re.finditer(r'\\(left|right)(?![A-Za-z])',s):
  depth+=1 if m.group(1)=='left' else -1
  _formula_require(depth>=0,'malformed-delimiter')
 _formula_require(depth==0,'malformed-delimiter')
 _formula_require(not s.rstrip().endswith(('\\','_','^')),'malformed-ending')
 require_formula_operands(s)

def structural_agreement_key(s):
 s=re.sub(r'\\(?:cfrac|dfrac|tfrac)(?![A-Za-z])',r'\\frac',s)
 s=re.sub(r'\\(?:left|right)(?![A-Za-z])','',s)
 s=s.replace('{,}',',').replace('~','')
 s=re.sub(r'\s+','',s)
 # skip one balanced font-wrapper's braces; retain nested braces and all contents.
 pattern=re.compile(r'\\(?:mathrm|mathsf|mathbf|mathit|mathnormal|mathop|operatorname)\{')
 while True:
  m=pattern.search(s)
  if not m:break
  i=m.end(); level=1
  while i<len(s) and level:
   if s[i]=='{':level+=1
   elif s[i]=='}':level-=1
   i+=1
  if level: break
  s=s[:m.start()]+s[m.end():i-1]+s[i:]
 return s


def validate_reply(reply,expected):
    require(isinstance(reply,dict) and set(reply)=={"v","status","identity","models","candidates","agreement","requiresReview","automaticAccept","warnings"})
    require(type(reply["v"]) is int and reply["v"]==1 and isinstance(reply["identity"],dict) and set(reply["identity"])==set(expected) and all(type(reply["identity"][k]) is type(v) and reply["identity"][k]==v for k,v in expected.items()) and reply["models"]==MODELS and reply["requiresReview"] is True and reply["automaticAccept"] is False)
    require(reply["status"] in ("ok","blocked") and reply["agreement"] in ("agreement","disagreement","blocked"))
    check_warnings(reply["warnings"]);cs=reply["candidates"];require(isinstance(cs,dict) and set(cs)=={"S","U"})
    valid=[]
    for key in ("S","U"):
        c=cs[key];require(isinstance(c,dict) and set(c)=={"status","raw","actual","eos","warnings"});check_warnings(c["warnings"])
        if c["status"]=="candidate":
            require(c["eos"] is True);valid_formula_text(c["raw"]);valid_formula_text(c["actual"]);valid.append(c)
        else:require(c["status"]=="blocked" and c["raw"] is None and c["actual"] is None and (c["eos"] is None or type(c["eos"]) is bool))
    require((reply["status"]=="ok")==bool(valid))
    expected_agreement=("agreement" if structural_agreement_key(valid[0]["actual"])==structural_agreement_key(valid[1]["actual"]) else "disagreement") if len(valid)==2 else "blocked"
    require(reply["agreement"]==expected_agreement)
    # Worker reports its own agreement; expose exact raw discrepancy separately.
    return {**reply,"rawDisagreement":len(valid)==2 and valid[0]["raw"]!=valid[1]["raw"]}

def worker_socket():
    if os.environ.get("LEKTRUS_ENABLE_FORMULA_OCR")!="true":return None
    p=Path(os.environ.get("LEKTRUS_FORMULA_OCR_SOCKET",""))
    if not p.is_absolute() or not p.name.endswith(".sock"):return None
    try:
        st=p.lstat();parent=p.parent.stat()
        if p.resolve(strict=True)!=p or not stat.S_ISDIR(parent.st_mode) or parent.st_mode&0o022 or parent.st_uid!=st.st_uid:return None
        if not stat.S_ISSOCK(st.st_mode) or st.st_mode&0o007:return None
    except OSError:return None
    return str(p)

async def worker_call(path,expected,png):
    reader=writer=None
    try:
        async with asyncio.timeout(90):
            reader,writer=await asyncio.open_unix_connection(path)
            header=json.dumps({"v":1,**expected},separators=(",",":"),ensure_ascii=True).encode("utf-8");require(len(header)<=2048)
            writer.write(struct.pack(">I",len(header))+header+png);await writer.drain();writer.write_eof()
            n=struct.unpack(">I",await reader.readexactly(4))[0];require(0<n<=MAX_REPLY)
            raw=await reader.readexactly(n);require(await reader.read(1)==b"")
            return validate_reply(strict_json(raw),expected)
    finally:
        if writer is not None:
            writer.close()
            try:await asyncio.wait_for(writer.wait_closed(),1)
            except (OSError,TimeoutError):pass

async def read_metadata(request):
    # Do not let FastAPI eagerly buffer arbitrary image/URL payloads. Disabled
    # or unauthorized requests never reach this bounded metadata reader.
    if request.headers.get("content-type","").split(";",1)[0].strip().lower()!="application/json":
        raise HTTPException(415,"Требуются только метаданные JSON.")
    length=request.headers.get("content-length")
    if length is not None:
        try:require(0<int(length)<=MAX_METADATA)
        except (ValueError,Refuse):raise HTTPException(413,"Метаданные слишком велики.") from None
    body=bytearray()
    try:
        async with asyncio.timeout(METADATA_TIMEOUT):
            async for part in request.stream():
                if len(body)+len(part)>MAX_METADATA:raise HTTPException(413,"Метаданные слишком велики.")
                body.extend(part)
        return FormulaPhotoInput.model_validate(strict_json(bytes(body)))
    except TimeoutError:raise HTTPException(408,"Время передачи метаданных истекло.") from None
    except (ValueError,Refuse,ValidationError,ClientDisconnect,RecursionError):
        raise HTTPException(422,"Недопустимые метаданные формулы.") from None

async def bounded_thread(fn,*args):
    task=asyncio.create_task(asyncio.to_thread(fn,*args))
    try:return await asyncio.shield(task)
    except asyncio.CancelledError:
        # A Python decoder cannot be interrupted mid-call. Keep the one-job
        # admission slot until this bounded decode/read actually terminates.
        await asyncio.gather(task,return_exceptions=True);raise

def make_formula_ocr_router(current_user,board_access,board_participant,assets_root,file_path):
    router=APIRouter();active=asyncio.Lock()
    @router.post("/api/v1/boards/{board_id}/formula-ocr")
    async def formula_photo(board_id:UUID,request:Request,user=Depends(current_user),authorization:str|None=Header(default=None)):
        path=worker_socket()
        if path is None:raise HTTPException(404,"Распознавание формул отключено.")
        pool=request.app.state.pool
        try:
            async with asyncio.timeout(10):await preauthorize(pool,board_id,user,board_access,board_participant)
        except (Refuse,HTTPException,TimeoutError):raise HTTPException(403,"Недостаточно прав для распознавания формулы.") from None
        if active.locked():raise HTTPException(429,"Распознавание формулы уже выполняется.")
        async with active:
            data=await read_metadata(request)
            try:
                validate_request(data)
                async with asyncio.timeout(10):source=await read_source(pool,board_id,user,data,board_access,board_participant)
                root=assets_root();asset_path=file_path(root,board_id,source.storage_name);raw=await bounded_thread(load_asset,root,asset_path,source)
                png,w,h=await bounded_thread(crop_formula,raw,source,data);del raw
                expected=identity(board_id,data,png,w,h);require(not await request.is_disconnected())
                # Re-authorize after decoding too, before sending any bytes to worker.
                async with asyncio.timeout(10):
                    fresh=await current_user(request,authorization)
                    require(str(fresh["id"])==source.actor and await read_source(pool,board_id,fresh,data,board_access,board_participant)==source)
                require(worker_socket()==path and not await request.is_disconnected())
                # Watch client disconnect; worker's own deadline owns termination.
                task=asyncio.create_task(worker_call(path,expected,png))
                try:
                    while not task.done():
                        if await request.is_disconnected():raise Refuse()
                        await asyncio.wait({task},timeout=.25)
                    result=await task
                finally:
                    if not task.done():task.cancel();await asyncio.gather(task,return_exceptions=True)
                # Recheck physical bytes before the final fresh authorization.
                await bounded_thread(load_asset,root,asset_path,source)
                # Fresh auth/session and separate repeatable-read snapshot after inference.
                async with asyncio.timeout(10):
                    fresh=await current_user(request,authorization)
                    require(str(fresh["id"])==source.actor and await read_source(pool,board_id,fresh,data,board_access,board_participant)==source)
                require(worker_socket()==path)
                require(not await request.is_disconnected())
                return JSONResponse(result,headers={"Cache-Control":"no-store","Vary":"Authorization"})
            except HTTPException:
                raise HTTPException(409,"Источник или доступ изменился; результат не выдан.") from None
            except (Refuse,ValueError,OSError,TimeoutError,EOFError,asyncio.IncompleteReadError,RecursionError,SyntaxError,Image.DecompressionBombError,Image.DecompressionBombWarning):
                raise HTTPException(409,"Не удалось подтвердить источник или распознать формулу. Результат не выдан.") from None
    return router
