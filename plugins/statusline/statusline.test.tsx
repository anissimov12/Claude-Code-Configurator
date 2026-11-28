import { expect, test } from 'claude-code/testing'

// The statusline's two added figures: the subscription's usage (inside the brackets, after the
// context, `·` divider) and the model title (after the brackets, `|` divider), both switched by
// ~/.claude-config/statusline.json (STATUSLINE_FILE here).
const HINT = {
  plugin: 'statusline',
  component: 'PromptHint',
  requestId: 'hint',
  props: { isDraft: false, isWorking: false, hint: 'ctrl+c to copy' },
} as const

const MODE = {
  plugin: 'statusline',
  component: 'SessionMode',
  requestId: 'modes',
  props: { modes: ['focus'] },
} as const

const LIMITS = [
  { kind: 'five_hour', percentUsed: 23.2 },
  { kind: 'seven_day', percentUsed: 41 },
]

const seed = (on: any, o: { limits?: any[]; model?: string; file?: object } = {}) => {
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, tokens: 45231, percent: 23 },
      rateLimits: o.limits ?? [],
    },
  }))
  on('session.model', () => ({ value: o.model ?? 'claude-sonnet-5-5' }))
  on('env.get', (_: unknown, e: any) => ({ value: o.file && e.name === 'STATUSLINE_FILE' ? '/s.json' : undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 64, mtimeMs: 1, isLink: false } }))
  on('fs.read', () => ({ value: JSON.stringify(o.file ?? {}) }))
  on('session.measure', (_: unknown, e: any) => ({ changed: e.changed }))
  on('ui.render', { component: 'PromptHint' }, ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }
    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })
}

const text = async (ui: any) => (await ui.find({ type: 'Text' }))?.text

test('a subscription: usage joins the brackets, the model title follows them', async ($, on) => {
  seed(on, { limits: LIMITS })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await text(ui)).toBe('ctrl+c to copy (45.2k/200k · 5h 23%) | Sonnet 5.5')
  await ui.unmount()
})

test('no subscription (no rate-limit windows): no usage part, nothing empty left behind', async ($, on) => {
  seed(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await text(ui)).toBe('ctrl+c to copy (45.2k/200k) | Sonnet 5.5')
  await ui.unmount()
})

test('a measure moves the usage figure', async ($, on) => {
  seed(on, { limits: LIMITS })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  await $.session.measure({
    context: { window: 200000, tokens: 45231, percent: 23 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 57 }],
    changed: ['rateLimits'],
  })
  expect(await text(ui)).toBe('ctrl+c to copy (45.2k/200k · 5h 57%) | Sonnet 5.5')
  await ui.unmount()
})

test('statusline.json picks both windows and drops the model', async ($, on) => {
  seed(on, { limits: LIMITS, file: { usageWindow: 'both', model: false } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await text(ui)).toBe('ctrl+c to copy (45.2k/200k · 5h 23%, 7d 41%)')
  await ui.unmount()
})

test('statusline.json: seven_day alone', async ($, on) => {
  seed(on, { limits: LIMITS, file: { usageWindow: 'seven_day' } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await text(ui)).toBe('ctrl+c to copy (45.2k/200k · 7d 41%) | Sonnet 5.5')
  await ui.unmount()
})

test('context and usage off: the model title stands alone, without brackets', async ($, on) => {
  seed(on, { limits: LIMITS, file: { context: false, usage: false } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await text(ui)).toBe('ctrl+c to copy Sonnet 5.5')
  await ui.unmount()
})

test('everything off: the engine\'s line is untouched', async ($, on) => {
  seed(on, { limits: LIMITS, file: { context: false, usage: false, model: false } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await text(ui)).toBe('ctrl+c to copy')
  await ui.unmount()
})

test('Claude ids are made readable', async ($, on) => {
  seed(on, { model: 'claude-opus-4-1-20250805[1m]' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await text(ui)).toBe('ctrl+c to copy (45.2k/200k) | Opus 4.1 (1M)')
  await ui.unmount()
})

test('on desktop each figure is its own footer label', async ($, on) => {
  seed(on, { limits: LIMITS })
  on('ui.render', { component: 'SessionMode' }, ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{(e.props as { modes: readonly string[] }).modes.join(' & ')}</Text>
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...MODE, surface: 'desktop' })
  expect(await text(ui)).toBe('focus & context 45.2k/200k & usage 5h 23% & Sonnet 5.5')
  await ui.unmount()
})

// Mixed mode: the router passes a bare Claude name to Anthropic untouched (claudePassthrough), so the
// subscription's usage stays visible and nothing is scaled; a `provider,model` row still goes through
// the router, where the usage means nothing.
const MIXED = JSON.stringify({
  enabled: true,
  port: 3456,
  scaleUsage: true,
  active: 'local',
  claudePassthrough: true,
  token: 'sk-r1',
  providers: [{ id: 'local', models: { model: 'qwen' }, contexts: { qwen: '262144' } }],
})
const seedMixed = (on: any, model: string) => {
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000, tokens: 45231, percent: 23 }, rateLimits: LIMITS },
  }))
  on('session.model', () => ({ value: model }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'HOME' ? '/h' : undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 64, mtimeMs: 1, isLink: false } }))
  on('fs.read', (_: unknown, e: any) => ({ value: String(e.path ?? '').endsWith('router.json') ? MIXED : '' }))
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: '{"served":null}' } }))
  on('session.measure', (_: unknown, e: any) => ({ changed: e.changed }))
  on('ui.render', { component: 'PromptHint' }, ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }
    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })
}

test('mixed mode: a Claude model keeps its usage and its own window, nothing scaled', async ($, on) => {
  seedMixed(on, 'claude-sonnet-5-5')
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect(await text(ui)).toBe('ctrl+c to copy (45.2k/200k · 5h 23%) | Sonnet 5.5')
  await ui.unmount()
})

test('mixed mode: a provider,model row goes through the router - no usage, its model name', async ($, on) => {
  seedMixed(on, 'local,qwen')
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  const t = await text(ui)
  expect(t?.includes('5h')).toBe(false)
  expect(t?.endsWith('| qwen')).toBe(true)
  await ui.unmount()
})

// Switching from a provider model (qwen, 262k) to a Claude one in mixed mode: the window and the fill are
// the engine's own - the router's record of the qwen step must not leak into the Claude step.
const ROUTER_MIXED = JSON.stringify({
  enabled: true, port: 3456, scaleUsage: true, active: 'local', claudePassthrough: true, token: 'sk-r1',
  providers: [{ id: 'local', models: { model: 'qwen3.8-flash-next' }, contexts: { 'qwen3.8-flash-next': '262144' } }],
})
const SETTINGS = JSON.stringify({
  modelPicker: { options: [{ model: 'local,qwen3.8-flash-next', label: 'qwen4exp', description: 'local · 262k' }] },
})
const STALE = JSON.stringify({
  ok: true,
  served: {
    at: Date.parse('2026-11-15T16:30:00.000Z'), seq: 7, incoming: 'local,qwen3.8-flash-next', provider: 'local',
    model: 'qwen3.8-flash-next', window: 262144, scale: 0.762939, estimate: 57671, estimate_raw: 53000,
    usage: { input_tokens: 58982, output_tokens: 1180 }, done: true,
  },
})

const seedSwitch = (on: any, model: () => string, window: () => number) => {
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: { startedAt: Date.parse('2026-11-15T16:00:00.000Z'), context: { window: window(), tokens: 30000, percent: 3 }, rateLimits: LIMITS },
  }))
  on('session.model', () => ({ value: model() }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'HOME' ? '/h' : undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 64, mtimeMs: 1, isLink: false } }))
  on('fs.read', (_: unknown, e: any) => ({ value: String(e.path ?? '').endsWith('router.json') ? ROUTER_MIXED : SETTINGS }))
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: STALE } }))
  on('session.measure', (_: unknown, e: any) => ({ changed: e.changed }))
  on('turn.step', async function* (_: unknown, e: any) {
    yield { kind: 'text', index: 0, text: 'x'.repeat(400) }
    yield { kind: 'stop', stopReason: 'end_turn', usage: { input_tokens: 41000, output_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }
    return { turnId: e.turnId, index: e.index, answer: 'x', toolUses: [], stopReason: 'end_turn' }
  })
  on('ui.render', { component: 'PromptHint' }, ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }
    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })
}

test('a provider row shows its /model label as the title', async ($, on) => {
  seedSwitch(on, () => 'local,qwen3.8-flash-next', () => 200000)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect((await text(ui))?.endsWith('| qwen4exp')).toBe(true)
  await ui.unmount()
})

test('switching qwen -> Claude: the window follows the engine (1M), the stale router record is ignored', async ($, on) => {
  let model = 'local,qwen3.8-flash-next'
  let window = 200000
  seedSwitch(on, () => model, () => window)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'local,qwen3.8-flash-next', messageCount: 2 })) void c
  expect((await text(ui))?.includes('/262.1k')).toBe(true)

  model = 'claude-sonnet-5-5[1m]'
  window = 1_000_000
  for await (const c of $.turn.step({ turnId: 't2', index: 0, model, messageCount: 4 })) void c
  const t = await text(ui)
  expect(t?.includes('/1M')).toBe(true) // not 262.1k
  expect(t?.includes('5h 23%')).toBe(true)
  expect(t?.endsWith('| Sonnet 5.5 (1M)')).toBe(true)
  expect(t?.includes('(42k/1M')).toBe(true) // the engine's own figures (41000 + 1000), not the qwen record's 60.2k
  await ui.unmount()
})

test('a Haiku that is the main model counts as the main model, not as a background call', async ($, on) => {
  seedSwitch(on, () => 'haiku', () => 200000)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'haiku', messageCount: 2 })) void c
  const t = await text(ui)
  expect(t?.includes('(42k/200k')).toBe(true)
  expect(t?.endsWith('| Haiku')).toBe(true)
  await ui.unmount()
})

test('a /model pick changes the title and the window at the next draw, with no step in between', async ($, on) => {
  let model = 'local,qwen3.8-flash-next'
  let window = 200000
  seedSwitch(on, () => model, () => window)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  let ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect((await text(ui))?.endsWith('| qwen4exp')).toBe(true)
  expect((await text(ui))?.includes('/262.1k')).toBe(true)
  await ui.unmount()

  model = 'claude-sonnet-5-5[1m]'
  window = 1_000_000
  ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  const t = await text(ui)
  expect(t?.endsWith('| Sonnet 5.5 (1M)')).toBe(true)
  expect(t?.includes('/1M')).toBe(true)
  await ui.unmount()

  model = 'haiku'
  window = 200000
  ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect((await text(ui))?.endsWith('| Haiku')).toBe(true)
  await ui.unmount()
})
