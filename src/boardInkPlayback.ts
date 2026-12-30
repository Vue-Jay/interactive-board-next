// Feed a display-rate tip along confirmed segments, including the corners
// of coalesced packets. The intermediate coordinate exists only in the SVG.
// At most one packet is staged: the next arrival, a finish or a missed
// deadline drains the exact original samples before progressing.
type XY=readonly [number,number];
export function createInkPlayback(commit:(p:XY)=>void){
  let queue:XY[]=[],at=0,base:XY|undefined;
  let received:number|undefined,start=0,duration=0;
  function take(){base=queue[at++];commit(base)}
  function reset(){queue=[];at=0;base=undefined;received=undefined}
  function feed(points:XY[],time:number,smooth:boolean){
    while(at<queue.length)take();
    const gap=received===undefined?0:time-received;
    received=time;
    queue=points;at=0;start=time;
    // Allow roughly one frame of progress immediately. Never play back
    // a backlog after a stall, snapshot, tab switch or long pause.
    duration=smooth&&base&&gap>18&&gap<120?Math.min(32,gap-12):0;
  }
  function sample(time:number,finish=false):XY|undefined{
    if(!queue.length)return;
    const through=finish||!duration||time-start>=duration-1?queue.length:
      queue.length*(12+Math.max(0,time-start))/(12+duration);
    while(at<Math.floor(through))take();
    if(at===queue.length){queue=[];at=0;return}
    const a=base!,b=queue[at],t=through-at;
    return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  }
  return {feed,sample,reset,busy:()=>queue.length>0};
}
