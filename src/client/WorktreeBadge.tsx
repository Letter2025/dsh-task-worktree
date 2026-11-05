/**
 * Conversation-header worktree badge: renders a branch icon next to the
 * session title when this conversation is in worktree mode — declared via
 * start-in-worktree-mode (store) or running inside a checkout (cwd). Marks
 * the conversation in the Qoder style without consuming a workspace entry.
 *
 * The hosting session arrives through the standard slot props: `sessionId`
 * identifies the conversation whose header hosts the badge, and `useSessions`
 * selects that row's cwd from the session list.
 */
import { useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import { IconBranchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { sessionRowOf } from './sessionList.ts'
import type { UseSessionsLike } from './sessionList.ts'
import { worktreeNameOfCwd } from './worktreeLedger.ts'
import type { WorktreeStore } from './worktreeStore.ts'
import css from './WorktreePanel.module.css'

/** Props: registrant inject plus the standard session slot props. */
export interface WorktreeBadgeProps {
  /** The conversation whose header hosts this badge. */
  sessionId: SessionId | undefined
  /** Selector hook over the session list (standard slot prop). */
  useSessions: UseSessionsLike
  /** The declared-worktree store. */
  store: WorktreeStore
  /** Locale string binder. */
  t(key: string): string
}

/** Minimal console/debug hook exposed for in-GUI diagnosis. */
declare global {
  interface Window {
    __dshTaskWorktreeDebug?: {
      sessionId: string | undefined
      declared: string | undefined
      declaredWorktree: boolean
      cwd: string | undefined
      label: string | undefined
    }
  }
}

/** Render the branch badge; nothing when the hosted conversation has no worktree. */
export function WorktreeBadge(props: WorktreeBadgeProps): ReactNode {
  const { sessionId, store, t } = props
  useSyncExternalStore(store.subscribe, store.getVersion)
  const cwd = props.useSessions(state => sessionRowOf(state, sessionId)?.cwd)
  const cwdName = worktreeNameOfCwd(cwd)
  const declared = store.stateOf(sessionId)
  // Badge switches on once worktree mode is selected/armed (or the session
  // runs inside a checkout); a declared mode with no name shows the fallback.
  const fallback = declared.worktree ? t('badgeFallback') : undefined
  const name = declared.name ?? cwdName ?? fallback

  window.__dshTaskWorktreeDebug = {
    sessionId,
    declared: declared.name,
    declaredWorktree: declared.worktree,
    cwd: cwdName,
    label: name,
  }

  if (name === undefined) return null
  return (
    <div
      className={css.badge}
      role="status"
      title={`${t('badgeTooltip')}: ${name}`}
      data-testid="worktree-badge"
      data-worktree={name}
    >
      <IconBranchOutlineRegular size={13} className={css.badgeIcon} />
      <span>{name}</span>
    </div>
  )
}
