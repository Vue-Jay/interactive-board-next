// Isolated parity prototype: no source read/worker integration or production code.
// Tables extracted from pinned cv2 4.10.0, empirically verified separable filters.
import kernels from './aiBoardIlluminationKernels.json' with {type:'json'};
const clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
function morphology(src,w,h,radii,max){
 const dest=new Uint8Array(src.length);if(!max)dest.fill(255);
 const neutral=max?0:255,better=max?(a,b)=>a>=b:(a,b)=>a<=b;
 const byRadius=new Map(),c=radii.length>>1;
 for(let t=0;t<radii.length;t++){const radius=radii[t];if(!byRadius.has(radius))byRadius.set(radius,[]);byRadius.get(radius).push(t-c)}
 const plane=new Uint8Array(src.length),deque=new Int32Array(w);
 for(const [r,offsets] of byRadius){
  for(let y=0;y<h;y++){const base=y*w;let lo=0,hi=0,next=0;for(let x=0;x<w;x++){while(next<w&&next<=x+r){while(hi>lo&&better(src[base+next],src[base+deque[hi-1]]))hi--;deque[hi++]=next++;}while(lo<hi&&deque[lo]<x-r)lo++;plane[base+x]=hi>lo?src[base+deque[lo]]:neutral;}}
  for(const dy of offsets){const from=Math.max(0,-dy),to=Math.min(h,h-dy);for(let y=from;y<to;y++){let dst=y*w,sc=(y+dy)*w;for(let x=0;x<w;x++,dst++,sc++){const v=plane[sc];if(max?v>dest[dst]:v<dest[dst])dest[dst]=v;}}}
 }
 return dest;
}
function reflect(x,n){while(x<0||x>=n)x=x<0?-x:2*n-x-2;return x}
function gaussian(src,w,h,coeff){const c=coeff.length>>1,n=src.length,hor=new Uint16Array(n),out=new Uint8Array(n),taps=coeff.map((v,i)=>[i-c,v]).filter(([,v])=>v);for(let y=0;y<h;y++){let base=y*w;for(let x=0;x<w;x++){let acc=0;for(const [d,v] of taps)acc+=v*src[base+reflect(x+d,w)];hor[base+x]=acc;}}for(let y=0;y<h;y++){let base=y*w;for(let x=0;x<w;x++){let acc=0;for(const [d,v] of taps)acc+=v*hor[reflect(y+d,h)*w+x];out[base+x]=(acc+32768)>>16;}}return out;}
function percentile(hist,n,q){const rank=(n-1)*q,lo=Math.floor(rank),hi=Math.ceil(rank);let count=0,x=-1,y=-1;for(let i=0;i<hist.length;i++){count+=hist[i];if(x<0&&count>lo)x=i;if(count>hi){y=i;break;}}return x+(y-x)*(rank-lo);}
function tiesEven(x){const n=Math.floor(x),f=x-n;return f===.5?(n%2?n+1:n):Math.round(x);}
export function suggestRGB(rgb,w,h){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w<160||h<160||w>2048||h>2048||w*h>3e6||rgb.length!==w*h*3)return null;
 const n=w*h,k=clamp(2*Math.floor(Math.floor(Math.min(w,h)/14)/2)+1,25,81),{coeff,radii}=kernels[k];let saturated=0;
 const gray=new Uint8Array(n);for(let i=0,j=0;i<n;i++,j+=3){const v=(rgb[j]*9798+rgb[j+1]*19235+rgb[j+2]*3735+16384)>>15;gray[i]=v;if(v>=250)saturated++;}
 const bg=gaussian(morphology(morphology(gray,w,h,radii,true),w,h,radii,false),w,h,coeff),hist=new Uint32Array(256),contrastHist=new Uint32Array(256);let ink=0;for(let i=0;i<n;i++){hist[bg[i]]++;const diff=Math.max(0,bg[i]-gray[i]);contrastHist[diff]++;if(diff>=10)ink++;}
 const lo=percentile(hist,n,.1),med=percentile(hist,n,.5),hi=percentile(hist,n,.9);
 if(lo<38||med<60||(med>155&&hi-lo<55)||(saturated/n>.025&&med<185)||ink/n<.003||ink/n>.35||percentile(contrastHist,n,.99)<13)return null;
 const normalized=new Uint8Array(n);for(let i=0;i<n;i++)normalized[i]=tiesEven(clamp(Math.fround((235*gray[i])/Math.max(bg[i],38)),0,255));return normalized;
}
