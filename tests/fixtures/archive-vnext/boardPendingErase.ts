import type {InkPoint} from "./inkVNextStore";

/** Forward a browser's coalesced pointer samples as one ordered input group.
 * The session owns retention across durable acknowledgements. */
export function feedEraseSamples(session:{updateEraseSamples:(points:readonly InkPoint[])=>void},
  points:readonly InkPoint[]){
  if(points.length)session.updateEraseSamples(points);
}
