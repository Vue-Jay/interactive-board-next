/** Explicit server rejections, not ordinary network interruptions.
 * Bound repeated failed FIFO attempts without dropping or rewriting work.
 */
export const MAX_AUTOMATIC_REJECTION_RETRIES=5;
export type RetryableInkRejection="room_busy"|"checkpoint_required";
export function isRetryableInkRejection(reason:string):reason is RetryableInkRejection{
  return reason==="room_busy"||reason==="checkpoint_required";
}
export function createInkRejectionBudget(){
  let consecutive=0;
  return {
    reject(reason:RetryableInkRejection):{delayMs:number;blockedReason:null}|{delayMs:null;blockedReason:string}{
      consecutive=Math.min(consecutive+1,MAX_AUTOMATIC_REJECTION_RETRIES+1);
      if(consecutive>MAX_AUTOMATIC_REJECTION_RETRIES)
        return {delayMs:null,blockedReason:"retry_exhausted_"+reason};
      return {delayMs:500*2**(consecutive-1),blockedReason:null};
    },
    progress(){consecutive=0},
    count:()=>consecutive,
  };
}
