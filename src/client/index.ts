/**
 * dsh-task-worktree browser half.
 *
 * Mounts a compact worktree action bar into `conversation.input.dock`, a
 * worktree recognition badge into `conversation.session.header.actions`, and
 * a "start in worktree mode" strip on blank conversations.
 *
 * Workspace discipline: creating a worktree NEVER registers a workspace and
 * NEVER switches the conversation — work continues in-place.
 *
 * Data channels: rc.1 passes every entry in a session-scope slot the standard
 * props `sessionId` and `useSessions`, so the strip's blank-hero detection and
 * the badge's cwd recognition read the hosting session's row through that
 * hook. The settings card is a bundle-config entry on the Plugins page, bound
 * through `ctx.configForms` to this bundle's profile entry id.
 *
 * Built by tsdown into the __ModuleLoader__ factory bundle at
 * client/client.js; the only externals are the loader module table's react
 * entries.
 */
import { createElement as h } from 'react'
// dsh 0.1.2 removed `@deepseek-ai/dsh-client-runtime`; the browser faces now
// live on the API-controller/client packages (type-only imports — erased from
// the tsdown bundle, so nothing here needs a module-table entry).
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { IWorkspaces } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import { en, zh } from './locales.ts'
import type { SessionSlotProps } from './sessionList.ts'
import { WorktreeBadge } from './WorktreeBadge.tsx'
import { WorktreePanel } from './WorktreePanel.tsx'
import { createWorktreeStore } from './worktreeStore.ts'
import { createPrefsStore, SETTINGS_NS } from './worktreePrefs.ts'
import type { WorktreeConfigForm } from './worktreePrefs.ts'
import { WorktreeSettingsCard } from './WorktreeSettingsCard.tsx'

const NS = 'dsh-task-worktree'

/** Bundle package name: keys the bundle-config entry on the Plugins page. */
const BUNDLE_NAME = 'dsh-task-worktree'

/** The rc.1 client config-form service (`ctx.configForms`), structural subset. */
interface ConfigFormsService {
  get(namespace: string): WorktreeConfigForm
  whileServed(
    namespaces: readonly string[],
    register: (served: ReadonlySet<string>) => () => void,
  ): () => void
}

/** The subset of the slots service this plugin touches (structural typing keeps
 * this external package free of monorepo-internal type dependencies). */
interface SlotsService {
  /** Wait until the slot declaration is composed, then run the registration. */
  inject(slot: string, register: () => unknown): () => void
  register(meta: Record<string, unknown>, component: (props: never) => unknown): unknown
}

/** The subset of the locale service this plugin touches. */
interface LocaleService {
  register(namespace: string, dicts: { zh: Record<string, string>; en: Record<string, string> }): unknown
  bind(namespace: string): (key: string) => string
}

/** The client cordis context shape this plugin relies on. */
interface WorktreeClientContext {
  effect(callback: () => unknown, label?: string): void
  locale: LocaleService
  slots: SlotsService
  sessions: ISessions
  workspaces: IWorkspaces
  /** Nested service injection (mounts the settings surface only where served). */
  inject(services: string[], callback: (scoped: WorktreeClientContext & { configForms: ConfigFormsService }) => void): void
}

export const name = 'dsh-task-worktree'
export const inject = ['slots', 'locale', 'sessions', 'workspaces']

export function apply(ctx: WorktreeClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${NS}: dictionaries`)

  const t = (key: string): string => ctx.locale.bind(NS)(key)

  /** Reactive store for worktree-mode declarations. */
  const store = createWorktreeStore()

  /** Durable preferences: default mode for new conversations + last-choice memory. */
  const prefs = createPrefsStore()

  // The settings card and the form that feeds it are registered through a
  // NESTED inject: naming `configForms` in the module-level `inject` would keep
  // this whole plugin unmounted on a host without the settings service, losing
  // the composer selector to gain a card such a host cannot render.
  ctx.inject(['configForms'], (scoped) => {
    const form = scoped.configForms.get(SETTINGS_NS)
    scoped.effect(() => prefs.bind(form), `${NS}: settings form`)
    // The bundle's Plugins page draws this entry between the bundle
    // description and its rows, and passes no form owner: the card's controls
    // read and write the config form above directly.
    scoped.effect(() => scoped.configForms.whileServed([SETTINGS_NS], () => scoped.slots.inject('plugins.bundle.config', () => scoped.slots.register({
      name: 'plugins.bundle.config',
      key: BUNDLE_NAME,
      locale: NS,
    }, () => h(WorktreeSettingsCard, { prefs, t })))), `${NS}: settings card`)
  })

  /** Open the local workspace that owns the hosting worktree checkout. */
  const openLocalWorkspace = async (sessionId: SessionId): Promise<void> => {
    const cwd = ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd
    if (typeof cwd !== 'string' || cwd === '') {
      throw new Error('无法确定当前工作区路径')
    }
    const marker = /[\\/]\.dsh-worktrees[\\/]worktree[\\/]/u.exec(cwd)
    const localPath = marker !== null ? cwd.slice(0, marker.index) : cwd
    // dsh 0.1.7: client-owned current-session selection moved to the view
    // owners; `ISessions.open` is gone. The capability keeps its guarantees:
    // the host registers (or adopts) the workspace and catalogues a session
    // inside it — the new session then appears in the session list.
    const workspace = await ctx.workspaces.create({ path: localPath })
    await ctx.sessions.create({ workspaceId: workspace.workspaceId })
  }

  /**
   * Arm one conversation for worktree mode: the host injects the creation
   * instruction with the NEXT genuine user message (no separate prompt, no
   * workspace registration). Name from the caller when given, otherwise the
   * model proposes one. On success the session is declared worktree-mode in
   * the store (the badge switches on immediately).
   */
  const armWorktreeMode = async (sessionId: SessionId, rawName: string | undefined): Promise<void> => {
    const session = ctx.sessions.binding(sessionId)?.session
    if (session === undefined) throw new Error('当前没有可注入的对话')
    // Branch convention: every managed branch starts with "worktree/".
    const trimmed = rawName?.trim() ?? ''
    const name = trimmed === '' ? undefined : (trimmed.startsWith('worktree/') ? trimmed : `worktree/${trimmed}`)
    const line = name !== undefined ? `/worktree mode-on ${name}` : '/worktree mode-on'
    const result = await session.command(line)
    if (!result.ok || result.value.matched !== true) throw new Error('指令未执行成功')
    store.declare(sessionId, name)
  }

  /** Disarm worktree mode for one conversation. */
  const disarmWorktreeMode = async (sessionId: SessionId): Promise<void> => {
    const session = ctx.sessions.binding(sessionId)?.session
    if (session === undefined) throw new Error('当前没有可注入的对话')
    const result = await session.command('/worktree mode-off')
    if (!result.ok || result.value.matched !== true) throw new Error('指令未执行成功')
    store.clear(sessionId)
  }

  // ── Slots ──────────────────────────────────────────────────────────────
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'worktree',
    order: 10,
    locale: NS,
  }, (props: SessionSlotProps) => h(WorktreePanel, {
    sessionId: props.sessionId,
    useSessions: props.useSessions,
    openLocalWorkspace,
    armWorktreeMode,
    disarmWorktreeMode,
    store,
    prefs,
    t,
  })))

  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions',
    id: 'worktree-badge',
    // Negative order: static session context precedes interactive actions.
    order: -30,
    locale: NS,
  }, (props: SessionSlotProps) => h(WorktreeBadge, {
    sessionId: props.sessionId,
    useSessions: props.useSessions,
    store,
    t,
  })))
}
