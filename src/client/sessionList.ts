/**
 * Structural view of the rc.1 session list that this plugin's slot entries
 * read through their standard session props.
 *
 * The shell passes `sessionId` and `useSessions` to every list entry in a
 * `session`-scope slot; a component selects one session row's fields from that
 * hook. The types stay structural so this external package keeps no dependency
 * on the controller's internal declarations.
 */
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'

/** The fields of one session-list row this plugin reads. */
export interface SessionRowLike {
  /** Workspace directory the session runs in. */
  cwd?: string
  /** Whether the session log is still empty (no user or assistant turn). */
  blank?: boolean
}

/** The session-list state fields this plugin reads. */
export interface SessionListStateLike {
  byId: Record<string, SessionRowLike | undefined>
}

/** The `useSessions` selector hook carried by the standard session props. */
export type UseSessionsLike = <T>(selector: (state: SessionListStateLike) => T) => T

/** The standard props of a list entry in a `session`-scope slot. */
export interface SessionSlotProps {
  /** The session whose conversation hosts the entry. */
  sessionId: SessionId
  /** Selector hook over the session list. */
  useSessions: UseSessionsLike
}

/**
 * Read one session row from the list.
 * @param state - session-list state from the selector hook.
 * @param sessionId - id of the hosting session.
 * @returns the row, or undefined while the session list does not know it.
 */
export function sessionRowOf(
  state: SessionListStateLike,
  sessionId: SessionId | undefined,
): SessionRowLike | undefined {
  return sessionId === undefined ? undefined : state.byId[sessionId]
}
