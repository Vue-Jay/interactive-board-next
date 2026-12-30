/** Same swept-disk geometry as server/ink_clipping.py. Predictions are
 * never submitted as points: server recomputes and supplies final geometry. */
import type {InkPoint} from "./inkVNextStore";
type Interval=readonly [number,number];
// Two-dimensional norm with compensated squared products and a correction
// to the square root. Native Math.hypot can round differently from the
// server's accurately rounded math.hypot at grazing endpoints.
function norm(x:number,y:number):number{
  const max=Math.max(Math.abs(x),Math.abs(y));
  if(!max)return 0;
  const scale=2**Math.floor(Math.log2(max));
  const a=Math.abs(x/scale),b=Math.abs(y/scale);
  function squareError(v:number,sq:number){
    const t=134217729*v,hi=t-(t-v),lo=v-hi;
    return ((hi*hi-sq)+2*hi*lo)+lo*lo;
  }
  const aa=a*a,bb=b*b,sum=aa+bb;
  const residual=(aa>=bb?bb-(sum-aa):aa-(sum-bb))+squareError(a,aa)+squareError(b,bb);
  const h=Math.sqrt(sum),hh=h*h;
  return (h+((sum-hh)+residual-squareError(h,hh))/(2*h))*scale;
}
function circle(a:InkPoint,u:InkPoint,length:number,center:InkPoint,r:number):Interval|null{
  const vx=center[0]-a[0],vy=center[1]-a[1];
  const along=vx*u[0]+vy*u[1],perpendicular=vx*u[1]-vy*u[0];
  const margin=r*r-perpendicular*perpendicular;
  if(margin<=0)return null;
  const span=Math.sqrt(margin),lo=Math.max(0,along-span),hi=Math.min(length,along+span);
  return hi>lo?[lo,hi]:null;
}
function strip(a:InkPoint,u:InkPoint,length:number,start:InkPoint,axis:InkPoint,axisLen:number,r:number):Interval|null{
  const [ex,ey]=axis,vx=a[0]-start[0],vy=a[1]-start[1];
  let lo=0,hi=length;
  for(const [value,slope,lower,upper] of [
    [vx*ex+vy*ey,u[0]*ex+u[1]*ey,0,axisLen],
    [-vx*ey+vy*ex,-u[0]*ey+u[1]*ex,-r,r],
  ]){
    if(slope===0){
      if(value<lower||value>upper||(lower<0&&(value===lower||value===upper)))return null;
      continue;
    }
    const x=(lower-value)/slope,y=(upper-value)/slope;
    lo=Math.max(lo,Math.min(x,y));hi=Math.min(hi,Math.max(x,y));
    if(hi<=lo)return null;
  }
  return [lo,hi];
}
export function clipInkSweep(points:readonly InkPoint[],start:InkPoint,end:InkPoint,radius:number):InkPoint[][]|null{
  if(!points.length||!Number.isFinite(radius)||radius<=0)throw new Error("invalid_cut_geometry");
  const dx=end[0]-start[0],dy=end[1]-start[1],axisLen=norm(dx,dy);
  const axis:InkPoint=axisLen?[dx/axisLen,dy/axisLen]:[0,0];
  const inside=(p:InkPoint)=>{
    const vx=p[0]-start[0],vy=p[1]-start[1];
    const along=Math.max(0,Math.min(axisLen,vx*axis[0]+vy*axis[1]));
    return (vx-along*axis[0])**2+(vy-along*axis[1])**2<radius*radius;
  };
  if(points.length===1)return inside(points[0])?[]:null;
  const runs:InkPoint[][]=[];
  let run:InkPoint[]=[],changed=false,count=0;
  function add(p:InkPoint){
    const previous=run.at(-1);
    if(!previous||previous[0]!==p[0]||previous[1]!==p[1]){
      run.push(p);
      if(++count>500_000)throw new Error("cut_point_capacity");
    }
  }
  function flush(){
    if(!run.length)return;
    runs.push(run);run=[];
    if(runs.length>32)throw new Error("cut_fragment_capacity");
  }
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],x=b[0]-a[0],y=b[1]-a[1],length=norm(x,y);
    if(!length){if(inside(a)){changed=true;flush()}else add(a);continue}
    const unit:InkPoint=[x/length,y/length];
    const intervals:Interval[]=[];
    const first=circle(a,unit,length,start,radius);
    if(first)intervals.push(first);
    if(axisLen){
      const last=circle(a,unit,length,end,radius),middle=strip(a,unit,length,start,axis,axisLen,radius);
      if(last)intervals.push(last);
      if(middle)intervals.push(middle);
    }
    if(!intervals.length){add(a);add(b);continue}
    const lo=Math.min(...intervals.map(p=>p[0])),hi=Math.max(...intervals.map(p=>p[1]));
    changed=true;
    if(lo>0){add(a);add([a[0]+unit[0]*lo,a[1]+unit[1]*lo])}
    flush();
    if(hi<length){add([a[0]+unit[0]*hi,a[1]+unit[1]*hi]);add(b)}
  }
  flush();
  return changed?runs:null;
}


/** Strict swept-disk hit without fragments or normalized directions.
 * Identical double operations to server/ink_clipping.py; exact tangent
 * endpoints do not become hits due to hypot/sqrt rounding differences. */
export function hitsInkSweep(points:readonly InkPoint[],start:InkPoint,end:InkPoint,radius:number):boolean{
  if(!points.length||!Number.isFinite(radius)||radius<=0)throw new Error("invalid_cut_geometry");
  const rr=radius*radius;
  function near(p:InkPoint,a:InkPoint,b:InkPoint){
    const dx=b[0]-a[0],dy=b[1]-a[1],vx=p[0]-a[0],vy=p[1]-a[1];
    const length=dx*dx+dy*dy,along=vx*dx+vy*dy;
    if(along<=0)return vx*vx+vy*vy<rr;
    if(along>=length){const x=p[0]-b[0],y=p[1]-b[1];return x*x+y*y<rr}
    const cross=vx*dy-vy*dx;
    return cross*cross<rr*length;
  }
  const side=(a:InkPoint,b:InkPoint,p:InkPoint)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
  const opposite=(a:number,b:number)=>(a<0&&b>0)||(b<0&&a>0);
  let a=points[0];
  if(near(a,start,end))return true;
  for(let i=1;i<points.length;i++){
    const b=points[i];
    if(near(b,start,end)||near(start,a,b)||near(end,a,b))return true;
    if(opposite(side(a,b,start),side(a,b,end))&&opposite(side(start,end,a),side(start,end,b)))return true;
    a=b;
  }
  return false;
}



/** Inner centreline removal is only permitted where the eraser covers the
 * entire circular cross-section. Each surviving stroke is subsequently
 * painted with the exact swept mask, retaining any narrow side sliver. */
export function clipInkArea(points:readonly InkPoint[],start:InkPoint,end:InkPoint,radius:number,weight:number):InkPoint[][]|null{
  if(!hitsInkSweep(points,start,end,radius+weight/2))return null;
  const inner=radius-weight/2;
  return (inner>0?clipInkSweep(points,start,end,inner):null)??[[...points]];
}
