/** Browser input time and handler time are distinct: a busy board can
 * receive genuinely quick consecutive taps hundreds of milliseconds late.
 * Compare physical input timestamps when available, retaining a monotonic
 * handler clock for old WebViews that supply invalid/inconsistent times.
 */
export type TouchTapClock={eventTime:number|null;handledTime:number};
export function captureTouchTapClock(event:{timeStamp:number},handledTime=performance.now()):TouchTapClock{
  return {eventTime:Number.isFinite(event.timeStamp)&&event.timeStamp>0?event.timeStamp:null,handledTime};
}
export function touchTapWithin(previous:TouchTapClock,current:TouchTapClock,maxMs:number):boolean{
  const elapsed=previous.eventTime!==null&&current.eventTime!==null&&current.eventTime>previous.eventTime
    ?current.eventTime-previous.eventTime
    :current.handledTime-previous.handledTime;
  return elapsed>=0&&elapsed<maxMs;
}
