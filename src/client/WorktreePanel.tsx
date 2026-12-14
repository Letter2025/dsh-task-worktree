/**
 * Compact local/worktree mode selector mounted above the composer.
 *
 * Selecting Worktree mode arms the host (the creation instruction rides the
 * next user message); the revealed strip optionally takes a name (Enter to
 * apply). Selecting Local mode disarms. Management commands (/worktree
 * list/status/...) stay available from the composer directly.
 *
 * On a blank conversation the selector reflects the configured default mode
 * (this bundle's volatile settings config): with the default set to worktree
 * the strip is pre-armed and the host injects the creation instruction with
 * the first message. Picking a mode is always an explicit answer for THIS
 * conversation, and — when "remember the last choice" is on — it also updates
 * the default.
 *
 * The hosting session arrives through the standard slot props: `sessionId`
 * identifies the conversation and `useSessions` selects its row (cwd and the
 * host-computed blank bit) from the session list.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import {
  // dsh-client-ui-primitives 0.1.7 renamed the icon sizes: Regular (1px
  // stroke) replaces the numbered 14/16 artwork words.
  IconBranchOutlineRegular,
  IconChevronDownOutlineRegular,
  IconFolderOpenOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { WorktreeKey } from './locales.ts'
import { sessionRowOf } from './sessionList.ts'
import type { UseSessionsLike } from './sessionList.ts'
import type { WorktreePrefsStore } from './worktreePrefs.ts'
import type { WorktreeStore } from './worktreeStore.ts'
import css from './WorktreePanel.module.css'

const WORKTREE_PATH = /[\\/]\.dsh-worktrees[\\/]worktree[\\/]/u

/** Minimal console/debug hook exposed for in-GUI diagnosis. */
declare global {
  interface Window {
    __dshTaskWorktreePanelDebug?: {
      sessionId: string | undefined
      mode: string
      hero: boolean
      declaredWorktree: boolean
      defaultMode: string
      explicit: boolean
    }
  }
}

/** Injected callbacks (from the plugin apply closure — components never see ctx). */
export interface WorktreePanelInjected {
  /** Open a fresh session in the local workspace that owns the current worktree (legacy checkout sessions). */
  openLocalWorkspace(sessionId: SessionId): Promise<void>
  /** Arm worktree mode: the host injects the creation instruction with the next user message (optional name). */
  armWorktreeMode(sessionId: SessionId, name: string | undefined): Promise<void>
  /** Disarm worktree mode. */
  disarmWorktreeMode(sessionId: SessionId): Promise<void>
}

export interface WorktreePanelProps extends WorktreePanelInjected {
  /** The conversation hosting this dock entry. */
  sessionId: SessionId | undefined
  /** Selector hook over the session list (standard slot prop). */
  useSessions: UseSessionsLike
  /** Locale-bound strings for the action labels. */
  t: (key: keyof WorktreeKey) => string
  /** The declared-worktree store. */
  store: WorktreeStore
  /** The durable preferences store (default mode + last-choice memory). */
  prefs: WorktreePrefsStore
}

export function WorktreePanel(props: WorktreePanelProps): ReactNode {
  const { t, store, sessionId } = props
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const nameTimer = useRef<number | undefined>(undefined)
  /** Last raw name actually sent to the host (dedup guard for re-arms). */
  const lastAppliedRef = useRef<string>('')
  useSyncExternalStore(store.subscribe, store.getVersion)
  const prefs = useSyncExternalStore(props.prefs.subscribe, props.prefs.getSnapshot)
  const declared = store.stateOf(sessionId)
  // Blank-hero bit still tracked for layout/debugging; the strip itself is
  // driven purely by the mode dropdown selection.
  const hero = props.useSessions(state => sessionRowOf(state, sessionId)?.blank === true)
  /** The hosting session's workspace directory (immutable per session). */
  const cwd = props.useSessions(state => sessionRowOf(state, sessionId)?.cwd)
  // The configured default governs a blank conversation the user has not
  // answered for yet; the host arms it when the first message arrives.
  const defaultWorktree = hero && !declared.explicit && prefs.defaultMode === 'worktree'
  const preArmed = defaultWorktree && !declared.worktree
  // A conversation declared (or running inside) a worktree shows worktree mode.
  const mode = declared.worktree || defaultWorktree || (typeof cwd === 'string' && WORKTREE_PATH.test(cwd)) ? 'worktree' : 'local'

  // Keep the name input in sync with the committed worktree name.
  useEffect(() => {
    setName(declared.name ?? '')
  }, [declared.name])

  // Clear the pending name-apply timer on unmount.
  useEffect(() => () => {
    if (nameTimer.current !== undefined) window.clearTimeout(nameTimer.current)
  }, [])

  window.__dshTaskWorktreePanelDebug = {
    sessionId,
    mode,
    hero,
    declaredWorktree: declared.worktree,
    defaultMode: prefs.defaultMode,
    explicit: declared.explicit,
  }

  useLayoutEffect(() => {
    const root = rootRef.current
    // List slots wrap every entry in a `[data-slot-item]` node, so the panel's
    // direct parent is no longer the slot outlet; anchor on the outlet instead.
    const heroRow = root?.closest('[data-slot="conversation.input.dock"]')?.previousElementSibling
    if (root === null || root === undefined || !(heroRow instanceof HTMLElement) || root.closest('[data-phase="hero"]') === null) {
      root?.style.removeProperty('--worktree-hero-inset')
      return
    }

    const updateInset = (): void => {
      const rootRect = root.getBoundingClientRect()
      const rightEdge = Array.from(heroRow.querySelectorAll<HTMLElement>('*')).reduce((right, element) => {
        const rect = element.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 ? Math.max(right, rect.right) : right
      }, rootRect.left)
      const inset = Math.max(0, Math.ceil(rightEdge - rootRect.left + 6))
      root.style.setProperty('--worktree-hero-inset', `${inset}px`)
    }

    updateInset()
    const resizeObserver = new ResizeObserver(updateInset)
    const mutationObserver = new MutationObserver(updateInset)
    resizeObserver.observe(heroRow)
    mutationObserver.observe(heroRow, { childList: true, subtree: true, characterData: true })
    window.addEventListener('resize', updateInset)
    return () => {
      resizeObserver.disconnect()
      mutationObserver.disconnect()
      window.removeEventListener('resize', updateInset)
    }
  }, [])

  const closeMenu = (): void => {
    setOpen(false)
    setName('')
  }

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current?.contains(event.target as Node) !== true) closeMenu()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeMenu()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const showFailure = (): void => {
    setNotice(t('fail'))
    window.setTimeout(() => setNotice(null), 1800)
  }

  /** Persist a mode the user picked as the default for future conversations. */
  const remember = (choice: 'local' | 'worktree'): void => {
    if (prefs.rememberLastChoice) void props.prefs.setDefaultMode(choice)
  }

  /** Legacy: leave a session actually running inside a worktree checkout. */
  const switchLocal = (): void => {
    if (busy !== null) return
    if (mode === 'local') {
      closeMenu()
      return
    }
    if (sessionId === undefined) {
      showFailure()
      return
    }
    setBusy('local')
    void props.openLocalWorkspace(sessionId).then(() => {
      closeMenu()
    }).catch(() => {
      showFailure()
    }).finally(() => {
      setBusy(null)
    })
  }

  const toggleMenu = (): void => {
    setOpen(value => !value)
  }

  /** 本地模式 radio: disarm the declared worktree mode, or leave a legacy checkout session. */
  const selectLocal = (): void => {
    if (busy !== null) return
    if (declared.worktree || preArmed) {
      // An explicit local answer for this conversation: disarm the host, which
      // also suppresses the configured default for it.
      remember('local')
      disarmMode()
      closeMenu()
      return
    }
    if (mode === 'worktree') {
      switchLocal()
      return
    }
    closeMenu()
  }

  /** Commit the typed worktree name: re-arms the host with that name (mode-on
 * is idempotent; the pending name simply updates). Debounced at 900ms and
 * deduplicated against the previously applied value — a single typing run
 * produces at most ONE command row in the conversation, not one per pause. */
  const applyName = (value: string): void => {
    setName(value)
    const trimmed = value.trim()
    if (trimmed === lastAppliedRef.current) return
    if (nameTimer.current !== undefined) window.clearTimeout(nameTimer.current)
    nameTimer.current = window.setTimeout(() => {
      nameTimer.current = undefined
      if (busy !== null) return
      lastAppliedRef.current = trimmed
      if (sessionId === undefined) {
        lastAppliedRef.current = ''
        showFailure()
        return
      }
      void props.armWorktreeMode(sessionId, trimmed === '' ? undefined : trimmed).catch(() => {
        lastAppliedRef.current = ''
        showFailure()
      })
    }, 900)
  }

  const disarmMode = (): void => {
    if (busy !== null) return
    if (sessionId === undefined) {
      showFailure()
      return
    }
    setBusy('disarmMode')
    void props.disarmWorktreeMode(sessionId).catch(() => {
      showFailure()
    }).finally(() => {
      setBusy(null)
    })
  }

  // The mode selector only matters before the conversation starts; after the
  // first message the header badge carries the mode indication instead.
  if (!hero) return null

  return (
    <div
      ref={rootRef}
      className={css.root}
      data-testid="worktree-panel"
      data-mode={mode}
      aria-label={t('panelTitle')}
    >
      <button
        type="button"
        className={css.trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggleMenu}
      >
        {mode === 'worktree'
          ? <IconBranchOutlineRegular size={14} className={css.icon} />
          : <IconFolderOpenOutlineRegular size={14} className={css.icon} />}
        <span>{mode === 'worktree' ? t('worktreeMode') : t('localMode')}</span>
        <IconChevronDownOutlineRegular
          size={12}
          className={`${css.chevron} ${open ? css.chevronOpen : ''}`}
        />
      </button>

      {(declared.worktree || preArmed) && (
        <div className={css.heroStart} data-testid="worktree-mode-start">
          <IconBranchOutlineRegular size={14} className={css.icon} />
          <span className={css.heroStartLabel}>{t('heroStartLabel')}</span>
          <input
            className={css.heroStartInput}
            value={name}
            onChange={event => applyName(event.target.value)}
            placeholder={t('heroStartPlaceholder')}
            aria-label={t('heroStartPlaceholder')}
            disabled={busy !== null}
          />
        </div>
      )}

      {open && (
        <div className={css.popover} role="menu" data-testid="worktree-mode-menu">
          <button
            type="button"
            role="menuitemradio"
            aria-checked={mode === 'local'}
            className={`${css.menuItem} ${mode === 'local' ? css.selected : ''}`}
            disabled={busy !== null}
            onClick={selectLocal}
          >
            <IconFolderOpenOutlineRegular size={14} className={css.icon} />
            <span>{busy === 'local' ? t('switching') : t('localMode')}</span>
          </button>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={mode === 'worktree'}
            className={`${css.menuItem} ${mode === 'worktree' ? css.selected : ''}`}
            disabled={busy !== null}
            onClick={() => {
              // Selecting worktree mode arms the host immediately (the
              // creation instruction rides the next message); the strip
              // lets you set a name with Enter. It is also an explicit
              // answer, so it can be remembered as the new default.
              remember('worktree')
              if (!declared.worktree && sessionId !== undefined) {
                void props.armWorktreeMode(sessionId, undefined).catch(() => showFailure())
              }
              closeMenu()
            }}
          >
            <IconBranchOutlineRegular size={14} className={css.icon} />
            <span>{t('worktreeMode')}</span>
          </button>
        </div>
      )}

      {notice !== null && <span className={css.notice} role="status">{notice}</span>}
    </div>
  )
}