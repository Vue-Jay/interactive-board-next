import type { BoardCommentThread } from "./commentThreadsStore";

/** An unchanged optional chat response must not re-render the board. The
 * complete ordered view still changes for edits, resolution and authors. */
export function reconcileBoardDiscussionRows(previous: BoardCommentThread[], next: BoardCommentThread[]): BoardCommentThread[] {
  return previous.length===next.length&&previous.every((a,index)=>{
    const b=next[index];
    return a.id===b.id&&a.board_id===b.board_id&&a.author_id===b.author_id&&
      a.author_name===b.author_name&&a.parent_id===b.parent_id&&a.body===b.body&&
      a.resolved===b.resolved&&a.created_at===b.created_at&&a.updated_at===b.updated_at;
  })?previous:next;
}
