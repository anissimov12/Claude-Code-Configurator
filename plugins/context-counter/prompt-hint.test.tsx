import { expect, test } from 'claude-code/testing'

const HINT = {
  plugin: 'context-counter',
  component: 'PromptHint',
  requestId: 'hint',
  props: { isDraft: false, isWorking: false, hint: 'ctrl+c to copy' },
} as const

test('the tail is there at once, before any response', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: undefined }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: {
        window: 200000,
        breakdown: {
          categories: [
            { name: 'System prompt', tokens: 9_000, color: 'promptBorder', isDeferred: false, kind: 'used' },
            { name: 'Messages', tokens: 1_000, color: 'inactive', isDeferred: false, kind: 'used' },
            { name: 'Free space', tokens: 180_000, color: 'promptBorder', isDeferred: false, kind: 'free' },
          ],
          totalTokens: 10_000,
          maxTokens: 200_000,
          rawMaxTokens: 200_000,
          autocompactSource: 'auto',
        },
      },
      rateLimits: [],
    },
  }))
  on('session.messages', () => ({
    value: [
      {
        role: 'user',
        text: 'x'.repeat(400),
        toolUses: [],
      },
    ],
  }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  // The breakdown's totalTokens stand as the seed before any measure.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (10k/200k)')
  await ui.unmount()
})

test('a measure snaps the estimate to the exact figures', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: undefined }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, tokens: 45231, percent: 23 },
      rateLimits: [],
    },
  }))
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (45.2k/200k)')

  await $.session.measure({
    context: { window: 200000, tokens: 98765, percent: 49 },
    rateLimits: [],
    changed: ['context'],
  })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (98.8k/200k)')
  await ui.unmount()
})

test('a draft keeps the counter on the line while the engine owns the tail slot', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: undefined }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, tokens: 45_231, percent: 23 },
      rateLimits: [],
    },
  }))
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({
    ...HINT,
    props: { isDraft: true, isWorking: true, hint: 'esc to interrupt' },
    surface: 'terminal',
  })
  // A draft over a running turn: the engine's own draft hint would take the
  // tail slot, so the counter rides the line as a rewritten hint instead.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('esc to interrupt (45.2k/200k)')
  await ui.unmount()
})

test('a subagent loop leaves the counter alone', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: undefined }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, tokens: 45231, percent: 23 },
      rateLimits: [],
    },
  }))
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('turn.step', async function* ($, e) {
    yield { kind: 'text', index: 0, text: 'x'.repeat(20_000) }
    yield {
      kind: 'stop',
      stopReason: 'end_turn',
      usage: {
        model: 'sonnet',
        input_tokens: 500,
        output_tokens: 5_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    }

    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'x'.repeat(20_000),
      toolUses: [],
      stopReason: 'end_turn',
      usage: {
        model: 'sonnet',
        input_tokens: 500,
        output_tokens: 5_000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    }
  })
  on('tool.call', () => ({ result: 'ok' }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (45.2k/200k)')

  for await (const c of $.turn.step({
    turnId: 't1',
    index: 0,
    model: 'sonnet',
    messageCount: 2,
    agentId: 'a1',
  })) {
    void c
  }
  // The subagent streamed 20k chars into its own loop: the main fill stands.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (45.2k/200k)')

  await $.tool.call({ tool: 'Read', file_path: 'a.md', agentId: 'a1' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (45.2k/200k)')
  await ui.unmount()
})

test('a big tool result moves the tail between measures', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: undefined }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, tokens: 45231, percent: 23 },
      rateLimits: [],
    },
  }))
  on('tool.call', () => ({ result: { stdout: 'y'.repeat(10000) } }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (45.2k/200k)')

  await $.tool.call({ tool: 'Bash', command: 'cat big' })
  // ~2.5k more tokens of result: shown between measures, no measure fired.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (47.7k/200k)')
  await ui.unmount()
})

const ROUTER_JSON = '/h/.claude-config/router.json'

// A router (ccfg) under the session: its 262144-token model answers a 200k
// Claude window at k = 0.763, and GET /v1/context answers the live record —
// its figures ride real units, the engine's ride Claude Code's scale.
const CFG = JSON.stringify({
  enabled: true,
  scaleUsage: true,
  active: 'local',
  maxContext: 0,
  token: 'sk-r1',
  systemPrompt: { enabled: true, useLean: false, custom: 'p'.repeat(2000) },
  providers: [{ id: 'local', contexts: { qwen: '262144' } }],
})
const AT = Date.parse('2026-11-15T16:30:00.000Z')
// This session's first step's request: in flight - its estimate, already calibrated
// by the router to its tokenizer (estimate_raw is the raw chars/4 behind it, the
// unit the counter learns its own ratios against), then done with the provider's
// actual figures (real units too).
const SERVED = (done: boolean) =>
  JSON.stringify({
    ok: true,
    served: {
      at: AT,
      seq: 7,
      incoming: 'local,qwen',
      provider: 'local',
      model: 'qwen',
      window: 262144,
      scale: 0.762939,
      estimate: 57671,
      estimate_raw: 53000,
      usage: done ? { input_tokens: 58982, output_tokens: 1180 } : null,
      done,
    },
  })

test('a router snaps the fill to its own figures at the first step', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: {
      startedAt: Date.parse('2026-11-15T16:00:00.000Z'),
      context: { window: 200000, tokens: 50000, percent: 25 },
      rateLimits: [],
    },
  }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/h' : undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 256, mtimeMs: 1, isLink: false } }))
  on('fs.read', (_, e) => ({ value: CFG }))
  // The plugin peeks twice per step: the in-flight record at the first
  // chunk, the done one at the stop chunk. Step 2's step sees the same
  // (older) epoch — no re-snap.
  let peeks = 0
  on('http.fetch', (_, e) => {
    peeks++
    const served = peeks === 2 ? SERVED(true) : SERVED(false)
    return { value: { status: 200, ok: true, headers: {}, text: served } }
  })
  on('session.measure', ($, e) => ({ changed: e.changed }))

  // Step 1 streams a 4000-char body and stops on figures the router already
  // scaled; step 2 streams the same body but stops on no figures.
  on('turn.step', async function* ($, e) {
    yield { kind: 'text', index: 0, text: 'x'.repeat(4000) }
    if (e.index === 0) {
      yield { kind: 'stop', stopReason: 'end_turn', usage: { input_tokens: 45000, output_tokens: 900, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }
    }

    return { turnId: e.turnId, index: e.index, answer: 'x'.repeat(4000), toolUses: [], stopReason: 'end_turn' }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  // The engine's 50k Claude-scale seed rides back to 65.5k real tokens; the
  // window is the model's real one, 262.1k.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (65.5k/262.1k)')

  for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'local,qwen', messageCount: 2 })) void c
  // The record's epoch (16:30, this session's) replaces the seed at the
  // first chunk with its real-unit estimate (57.7k); the stop chunk's done
  // record then stands exact at 60.2k.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (60.2k/262.1k)')

  for await (const c of $.turn.step({ turnId: 't1', index: 1, model: 'local,qwen', messageCount: 3 })) void c
  // No newer record: no re-snap. The streamed 4000 chars ride the output
  // ratio the first step learned (the done record's 1180 actual over its
  // 1000 streamed estimate: 1.126) instead of raw chars/4: 61.3k.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (61.3k/262.1k)')
  await ui.unmount()
})

test('the seed prices the prompt the router replaces, not the engine\'s', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: {
      startedAt: Date.parse('2026-11-15T16:00:00.000Z'),
      context: {
        window: 200000,
        breakdown: {
          categories: [
            { name: 'System prompt', tokens: 9000, color: 'promptBorder', isDeferred: false, kind: 'used' },
            { name: 'Messages', tokens: 1000, color: 'inactive', isDeferred: false, kind: 'used' },
            { name: 'Free space', tokens: 180000, color: 'promptBorder', isDeferred: false, kind: 'free' },
          ],
          totalTokens: 10000,
          maxTokens: 200000,
          rawMaxTokens: 200000,
          autocompactSource: 'auto',
          model: 'local,qwen',
        },
      },
      rateLimits: [],
    },
  }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/h' : undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 256, mtimeMs: 1, isLink: false } }))
  on('fs.read', (_, e) => ({ value: CFG }))
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  // The engine priced a 9000-token system prompt (Claude scale); the
  // 1000-token remainder rides back at k = 0.763 to 1311 real, and our
  // own estimate of the router's 2000-char custom text adds 500 real
  // tokens: 1.8k, drawn on the model's real 262.1k window.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (1.8k/262.1k)')
  await ui.unmount()
})
