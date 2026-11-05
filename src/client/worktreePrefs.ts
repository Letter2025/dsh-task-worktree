/**
 * Durable preferences of dsh-task-worktree, read and written through the rc.1
 * client config form (`ctx.configForms.get(SETTINGS_NS)`, provided by
 * `@deepseek-ai/dsh-client-ui-settings`).
 *
 * The host half exports a volatile `Config`; its profile entry id
 * (`dsh-task-worktree`) is the settings namespace this store binds to. The
 * store keeps a plain observable snapshot so slot components can read it
 * through `useSyncExternalStore`, and it routes every user choice through the
 * form's revision-fenced writes.
 *
 * The form is reached structurally rather than by importing its types: this
 * external package must stay free of monorepo-internal type dependencies, and
 * a host without the service simply never binds (the store then reports
 * `available: false` and the controls render disabled).
 */

/**
 * Settings namespace of the host half: the bundle patch profile entry id.
 * Keep in sync with `lib/index.js`.
 */
export const SETTINGS_NS = 'dsh-task-worktree'

/** Mode a conversation can start in. */
export type DefaultMode = 'local' | 'worktree'

/**
 * The choice a user makes in the settings panel.
 *
 * Three states, because there are only three: pin local, pin worktree, or let
 * the composer decide and remember it. The first two map to
 * `{ defaultMode, rememberLastChoice: false }`, the third to
 * `rememberLastChoice: true` with `defaultMode` holding whatever was picked
 * last.
 */
export type NewConversationChoice = DefaultMode | 'last'

/** The user-editable section of the settings namespace. */
export interface WorktreePreferences {
  /** Mode a blank conversation starts in (the remembered pick under `last`). */
  defaultMode: DefaultMode
  /** Composer choices write `defaultMode` back, so the next conversation matches. */
  rememberLastChoice: boolean
}

/** Read the three-way panel choice out of a resolved section. */
export function choiceOf(prefs: Pick<WorktreePreferences, 'defaultMode' | 'rememberLastChoice'>): NewConversationChoice {
  return prefs.rememberLastChoice ? 'last' : prefs.defaultMode
}

/** Snapshot the components subscribe to. */
export interface WorktreePrefsSnapshot extends WorktreePreferences {
  /** Sync state of the settings transport (`loading` until the first answer). */
  status: 'loading' | 'ready' | 'unavailable'
  /** Whether a writable settings scope is bound (false: edits cannot persist). */
  available: boolean
}

/** One ordered write inside the settings namespace section. */
export interface SettingsFieldOp {
  op: 'set' | 'unset'
  path: string[]
  value?: unknown
}

/** The subset of the rc.1 client config form (`ctx.configForms.get`) this plugin touches. */
export interface WorktreeConfigForm {
  getSnapshot(): {
    status: 'loading' | 'ready' | 'unavailable'
    value: unknown
    writable: boolean
  }
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<boolean>
  /** Atomic multi-field write; resolves to the host's acceptance. */
  mutate(ops: readonly SettingsFieldOp[], expectedRevision?: number): Promise<boolean>
}

/** Observable preference store consumed by the panel and the settings card. */
export interface WorktreePrefsStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): WorktreePrefsSnapshot
  /** Bind the durable config form; returns the unsubscribe function (an effect body). */
  bind(form: WorktreeConfigForm): () => void
  /** Write the mode a conversation just started with (composer "remember" path). */
  setDefaultMode(mode: DefaultMode): Promise<boolean>
  /** Write the panel's three-way choice, atomically. */
  setNewConversationChoice(choice: NewConversationChoice): Promise<boolean>
}

/** Snapshot used before any settings service answers (the schema defaults). */
export const PREFS_FALLBACK: WorktreePrefsSnapshot = Object.freeze({
  defaultMode: 'local' as DefaultMode,
  rememberLastChoice: false,
  status: 'loading' as const,
  available: false,
})

/**
 * Narrow one wire section to the section this plugin owns.
 *
 * The host resolves the schema before the value reaches the browser, so this
 * stays defensive rather than validating: an unexpected section keeps the last
 * accepted value (returning undefined). Both fields fall back to the schema
 * default (local, no remembering) rather than to a truthy guess.
 */
function decode(section: unknown): WorktreePreferences | undefined {
  if (typeof section !== 'object' || section === null || Array.isArray(section)) return undefined
  const raw = section as { defaultMode?: unknown; rememberLastChoice?: unknown }
  return {
    defaultMode: raw.defaultMode === 'worktree' ? 'worktree' : 'local',
    rememberLastChoice: raw.rememberLastChoice === true,
  }
}

export function createPrefsStore(): WorktreePrefsStore {
  let snapshot: WorktreePrefsSnapshot = PREFS_FALLBACK
  let form: WorktreeConfigForm | undefined
  const listeners = new Set<() => void>()

  const publish = (next: WorktreePrefsSnapshot): void => {
    if (
      snapshot.defaultMode === next.defaultMode
      && snapshot.rememberLastChoice === next.rememberLastChoice
      && snapshot.status === next.status
      && snapshot.available === next.available
    ) return
    snapshot = next
    for (const listener of listeners) listener()
  }

  /** Fold the form's latest accepted section into the local snapshot. */
  const adopt = (): void => {
    if (form === undefined) return
    const current = form.getSnapshot()
    const value = decode(current.value) ?? PREFS_FALLBACK
    publish({
      defaultMode: value.defaultMode,
      rememberLastChoice: value.rememberLastChoice,
      status: current.status,
      available: current.status === 'ready' && current.writable,
    })
  }

  /**
   * Apply ordered writes and report the host's acceptance.
   *
   * `mutate` resolves to a boolean: true when the host accepted the edits and
   * false when it refused them or discarded a racing write (a transport
   * failure rejects instead, which is caught here).
   */
  const apply = async (ops: readonly SettingsFieldOp[]): Promise<boolean> => {
    if (form === undefined) return false
    try {
      const accepted = await form.mutate(ops)
      // Fold what the host accepted into our own snapshot now, rather than
      // waiting for the form's change notification.
      adopt()
      return accepted
    } catch (error) {
      console.warn(`[dsh-task-worktree] settings write failed: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot() {
      return snapshot
    },
    bind(next) {
      form = next
      adopt()
      return next.subscribe(adopt)
    },
    setDefaultMode(mode) {
      return apply([{ op: 'set', path: ['defaultMode'], value: mode }])
    },
    setNewConversationChoice(choice) {
      if (choice === 'last') {
        return apply([{ op: 'set', path: ['rememberLastChoice'], value: true }])
      }
      return apply([
        { op: 'set', path: ['defaultMode'], value: choice },
        { op: 'set', path: ['rememberLastChoice'], value: false },
      ])
    },
  }
}
