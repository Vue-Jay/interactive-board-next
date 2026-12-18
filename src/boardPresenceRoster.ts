import type { BoardPresenceUser } from "./boardPresence";

/** Roster polling must not invalidate the editor, cursor cleanup or the
 * participant-color map when the corresponding UI data has not changed. */
export function reconcileBoardPresence(previous: BoardPresenceUser[], next: BoardPresenceUser[]): BoardPresenceUser[] {
  return previous.length === next.length && previous.every((a, index) => {
    const b = next[index];
    return a.userId === b.userId && a.name === b.name && a.role === b.role &&
      a.participantRole === b.participantRole && a.onlineAt === b.onlineAt && a.color === b.color;
  }) ? previous : next;
}

/** Never repaint information returned for a socket that has since closed,
 * even if a new socket for the same board has already become online. */
export function stillCurrentBoardPresence(before: {state: string; connectionEpoch: number},
  after: {state: string; connectionEpoch: number}): boolean {
  return before.state === "online" && after.state === "online" && before.connectionEpoch === after.connectionEpoch;
}
