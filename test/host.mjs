/**
 * Host-half test for dsh-task-worktree (no harness boot).
 *
 * Mounts the real plugin `apply()` on a minimal fake cordis context and
 * asserts the two things the settings feature depends on:
 *  - the module `Config` schema carries the expected defaults, and the plugin
 *    suppresses the auto-generated settings page (its card lives on the
 *    Plugins page);
 *  - the worktree-creation instruction is injected with the first genuine user
 *    message of a conversation that starts under the worktree default, and NOT
 *    when the user answered "local" for that conversation.
 *
 * Run: node test/host.mjs
 */
import { apply, Config, SETTINGS_NS } from '../lib/index.js'

let failed = 0
function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok  ${label}`)
  } else {
    failed += 1
    console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

/** Minimal cordis-like context that records what the plugin registers. */
function fakeContext() {
  const handlers = new Map()
  /** Live resolved config values; the volatile wrappers below read them. */
  const resolved = { dirName: '.dsh-worktrees', defaultMode: 'local', rememberLastChoice: false }
  const registrations = { tools: [], commands: [], policies: [], effects: [] }
  const ctx = {
    registrations,
    resolved,
    fiber: { id: 'plugin-fiber' },
    __handlers: handlers,
    get(name) {
      if (name === 'subprocess') return { spawn: () => { throw new Error('not used in this test') } }
      return undefined
    },
    on(event, handler) {
      const list = handlers.get(event) ?? []
      list.push(handler)
      handlers.set(event, list)
      return () => {}
    },
    effect(callback) {
      registrations.effects.push(callback)
      const dispose = callback()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    inject(services, callback) {
      if (Array.isArray(services) && services.includes('settings')) callback(ctx)
    },
    tools: { register: (tool) => { registrations.tools.push(tool) } },
    commands: { register: (command) => { registrations.commands.push(command) } },
    settings: {
      configure(presentation, owner) {
        registrations.policies.push({ presentation, owner })
        return () => {}
      },
    },
  }
  return ctx
}

/** Config as the cordis loader hands it to `apply`: volatile fields are live references. */
function liveConfig(resolved) {
  return {
    dirName: resolved.dirName,
    defaultMode: { get: () => resolved.defaultMode },
    rememberLastChoice: { get: () => resolved.rememberLastChoice },
  }
}

/** Mount the real plugin on a fake context with live config. */
function mount(ctx) {
  apply(ctx, liveConfig(ctx.resolved))
}

/** Fire one harness event at the mounted plugin. */
function emit(ctx, event, payload) {
  for (const handler of ctx.__handlers.get(event) ?? []) handler(payload)
}

/** A fake agent: records injected messages. */
function agentWith(id, seq = 0) {
  const injected = []
  return { id, session: { seq }, injected, inject: (message) => { injected.push(message) } }
}

const textOf = (message) => message?.content?.[0]?.text ?? ''

console.log('settings config and page policy')
{
  const ctx = fakeContext()
  mount(ctx)
  const policy = ctx.registrations.policies[0]
  check('the generated settings page is suppressed', ctx.registrations.policies.length === 1 && policy?.presentation?.auto === false, JSON.stringify(ctx.registrations.policies))
  check('the policy is owned by the plugin fiber', policy?.owner === ctx.fiber)
  const defaults = Config({})
  check('schema defaults to local, without remembering', defaults.defaultMode.get() === 'local' && defaults.rememberLastChoice.get() === false)
  check('dirName stays ordinary profile config', defaults.dirName === '.dsh-worktrees')
  check('schema accepts worktree', Config({ defaultMode: 'worktree' }).defaultMode.get() === 'worktree')
  let rejected = false
  try { Config({ defaultMode: 'nonsense' }) } catch { rejected = true }
  check('schema rejects an unknown mode', rejected)
}

console.log('tools and command still mount')
{
  const ctx = fakeContext()
  mount(ctx)
  const toolNames = ctx.registrations.tools.map((tool) => tool.name)
  check('three model tools registered', toolNames.length === 3 && toolNames.includes('worktree_create'), JSON.stringify(toolNames))
  check('the /worktree command is registered', ctx.registrations.commands.some((command) => command.name === 'worktree'))
}

console.log('default worktree: first message of a blank conversation')
{
  const ctx = fakeContext()
  ctx.resolved.defaultMode = 'worktree'
  mount(ctx)
  const agent = agentWith('s1')
  emit(ctx, 'agent/created', { agent, source: 'startup' })
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  check('exactly one instruction injected', agent.injected.length === 1, String(agent.injected.length))
  check('the instruction asks for worktree_create', textOf(agent.injected[0]).includes('worktree_create'))
  check('it is a plugin-sourced instruction block', agent.injected[0]?.source?.kind === 'plugin:dsh-task-worktree' && agent.injected[0]?.source?.form === 'instructions')
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  check('the next message adds nothing', agent.injected.length === 1)
}

console.log('default worktree: a resumed conversation is left alone')
{
  const ctx = fakeContext()
  ctx.resolved.defaultMode = 'worktree'
  mount(ctx)
  const agent = agentWith('s1', 12)
  emit(ctx, 'agent/created', { agent, source: 'resume' })
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  check('no injection on resume', agent.injected.length === 0)
}

console.log('default worktree: a late session-start beacon cannot double-inject')
{
  const ctx = fakeContext()
  ctx.resolved.defaultMode = 'worktree'
  mount(ctx)
  // The message is observed before the lifecycle beacon (an agent created by
  // the send): the seq===0 fallback decides, and the late beacon must not
  // re-add the session as a fresh candidate.
  const agent = agentWith('s1', 0)
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  emit(ctx, 'agent/created', { agent, source: 'startup' })
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  check('exactly one injection', agent.injected.length === 1, String(agent.injected.length))
}

console.log('default worktree: a default switched before the first message is honoured')
{
  const ctx = fakeContext()
  ctx.resolved.defaultMode = 'worktree'
  mount(ctx)
  const agent = agentWith('s1')
  emit(ctx, 'agent/created', { agent, source: 'startup' })
  ctx.resolved.defaultMode = 'local'
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  check('nothing is injected', agent.injected.length === 0)
}

console.log('plugin-produced messages never ride an injection')
{
  const ctx = fakeContext()
  ctx.resolved.defaultMode = 'worktree'
  mount(ctx)
  const agent = agentWith('s1')
  emit(ctx, 'agent/created', { agent, source: 'startup' })
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'plugin', plugin: 'other' } } })
  check('a plugin message is ignored', agent.injected.length === 0)
}

console.log('default worktree: explicit local mode wins')
{
  const ctx = fakeContext()
  ctx.resolved.defaultMode = 'worktree'
  mount(ctx)
  const agent = agentWith('s1')
  emit(ctx, 'agent/created', { agent, source: 'startup' })
  const command = ctx.registrations.commands.find((candidate) => candidate.name === 'worktree')
  // The browser selector runs `/worktree mode-off` through the command service.
  const invocation = { rawInput: 'mode-off', agent: { session: { id: 's1' } } }
  await command.handler(invocation)
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  check('mode-off suppresses the configured default', agent.injected.length === 0)
}

console.log('mode-on after an explicit local choice')
{
  const ctx = fakeContext()
  ctx.resolved.defaultMode = 'worktree'
  mount(ctx)
  const agent = agentWith('s1')
  emit(ctx, 'agent/created', { agent, source: 'startup' })
  const command = ctx.registrations.commands.find((candidate) => candidate.name === 'worktree')
  const invocation = (rawInput) => ({ rawInput, agent: { session: { id: 's1' } } })
  await command.handler(invocation('mode-off'))
  await command.handler(invocation('mode-on worktree/login'))
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  check('the armed name is injected', agent.injected.length === 1 && textOf(agent.injected[0]).includes('worktree/login'), JSON.stringify(agent.injected.map(textOf)))
}

console.log('an explicit mode-on needs no history and no default')
{
  const ctx = fakeContext()
  mount(ctx)
  // seq > 0: a conversation already under way, as `/worktree mode-on` allows.
  const agent = agentWith('s1', 7)
  const command = ctx.registrations.commands.find((candidate) => candidate.name === 'worktree')
  await command.handler({ rawInput: 'mode-on', agent: { session: { id: 's1' } } })
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  check('the instruction rides the next message', agent.injected.length === 1 && !textOf(agent.injected[0]).includes('分支名为'))
}

console.log('disposal forgets the session, so a reused id starts clean')
{
  const ctx = fakeContext()
  ctx.resolved.defaultMode = 'worktree'
  mount(ctx)
  const first = agentWith('s1')
  emit(ctx, 'agent/created', { agent: first, source: 'startup' })
  const command = ctx.registrations.commands.find((candidate) => candidate.name === 'worktree')
  await command.handler({ rawInput: 'mode-off', agent: { session: { id: 's1' } } })
  emit(ctx, 'agent/disposed', { agent: first })
  const second = agentWith('s1')
  emit(ctx, 'agent/created', { agent: second, source: 'startup' })
  emit(ctx, 'agent/inbox/inserted', { agent: second, message: { source: { kind: 'user' } } })
  check('the old suppression is gone', second.injected.length === 1)
  check('the first agent was never injected', first.injected.length === 0)
}

console.log('default local: nothing is injected')
{
  const ctx = fakeContext()
  mount(ctx)
  const agent = agentWith('s1')
  emit(ctx, 'agent/created', { agent, source: 'startup' })
  emit(ctx, 'agent/inbox/inserted', { agent, message: { source: { kind: 'user' } } })
  check('no injection', agent.injected.length === 0)
}

console.log('manifest keys stay aligned with the browser half')
{
  check('SETTINGS_NS is the profile entry id', SETTINGS_NS === 'dsh-task-worktree')
  check('Config is a rehydratable schema', typeof Config === 'function' && Config({}).defaultMode.get() === 'local')
}

console.log(failed === 0 ? '\nHOST OK — all checks passed' : `\nHOST FAILED — ${failed} check(s) failed`)
process.exit(failed === 0 ? 0 : 1)
