import { expect, test } from 'claude-code/testing'

const HINT = {
  plugin: 'statusline',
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

const ROUTER_JSON = '/h/.ccfg/router.json'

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
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (60.2k/262.1k) | qwen')

  for await (const c of $.turn.step({ turnId: 't1', index: 1, model: 'local,qwen', messageCount: 3 })) void c
  // No newer record: no re-snap. The streamed 4000 chars ride the output
  // ratio the first step learned (the done record's 1180 actual over its
  // 1000 streamed estimate: 1.126) instead of raw chars/4: 61.3k.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (61.3k/262.1k) | qwen')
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
  // The engine priced a 9000-token system prompt (its own scale); the
  // 1000-token remainder rides the chars→tokens factor (1 fresh, the seed is
  // an engine estimate, not a router-scaled figure - never divided by k), and
  // our own estimate of the router's 2000-char custom text adds 500 tokens:
  // 1.5k, drawn on the model's real 262.1k window.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (1.5k/262.1k) | qwen')
  await ui.unmount()
})

// The background-haiku shape: a router with a designated haiku row of its own.
// A background call is a main-loop step naming `local,haiku`; the counter must
// pass it by, never consuming its record as the main window's fill.
const CFG_BG = JSON.stringify({
  enabled: true,
  scaleUsage: true,
  active: 'local',
  maxContext: 0,
  token: 'sk-r1',
  systemPrompt: { enabled: false },
  providers: [{ id: 'local', models: { model: 'qwen', haiku: 'hk' }, contexts: { qwen: '262144', hk: '65536' } }],
})
const REC = (seq: number, at: number, incoming: string, window: number, scale: number, estimate: number) =>
  JSON.stringify({
    ok: true,
    served: {
      at,
      seq,
      incoming,
      provider: 'local',
      model: incoming.split(',')[1] ?? '',
      window,
      scale,
      estimate,
      estimate_raw: estimate,
      usage: null,
      done: false,
    },
  })

test('a background haiku step passes the main counter by: its record never becomes the fill', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: {
      startedAt: Date.parse('2026-11-15T16:00:00.000Z'),
      context: { window: 200000, tokens: 50000, percent: 25 },
      rateLimits: [],
    },
  }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/h' : undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 256, mtimeMs: 2, isLink: false } }))
  on('fs.read', () => ({ value: CFG_BG }))
  let peeks = 0
  on('http.fetch', () => {
    peeks++
    return {
      value: {
        status: 200,
        ok: true,
        headers: {},
        text: REC(9, AT + 2000, 'local,qwen', 262144, 0.762939, 60000),
      },
    }
  })
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('turn.step', async function* (_: unknown, e: { turnId: string; index: number; model: string }) {
    yield { kind: 'text' as const, index: 0, text: 'x'.repeat(4000) }
    yield { kind: 'stop' as const, stopReason: 'end_turn' as const, usage: null }
    return { turnId: e.turnId, index: e.index, answer: 'x'.repeat(4000), toolUses: [], stopReason: 'end_turn' as const, usage: null }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  // the 50k Claude-scale seed rides back at k = 0.763 to 65.5k real, on the real 262.1k
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (65.5k/262.1k)')

  for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'local,haiku', messageCount: 2 })) void c
  // the haiku step passed by without asking the router for a record
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (65.5k/262.1k)')
  expect(peeks).toBe(0)

  for await (const c of $.turn.step({ turnId: 't1', index: 1, model: 'local,qwen', messageCount: 3 })) void c
  // only the main step peeks; its record snaps (60k) and its streamed body rides on
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (61k/262.1k) | qwen')
  expect(peeks).toBe(1)
  await ui.unmount()
})

test('a 1M riding the beta header (no [1m] in the name) scales by the record, not kOf', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: {
      startedAt: Date.parse('2026-11-15T16:00:00.000Z'),
      context: { window: 1000000, tokens: 40000, percent: 4 },
      rateLimits: [],
    },
  }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/h' : undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 256, mtimeMs: 3, isLink: false } }))
  on('fs.read', () => ({
    value: JSON.stringify({
      enabled: true,
      scaleUsage: true,
      active: 'local',
      maxContext: 0,
      token: 'sk-r1',
      systemPrompt: { enabled: false },
      providers: [{ id: 'local', contexts: { qwen: '325000' } }],
    }),
  }))
  on('http.fetch', () => ({
    // the in-flight record: the 1M the router serves at the beta-header scale,
    // k = 1000000/325000 = 3.076923; kOf - reading only the name - prices 200000
    // native (0.615), which would put every divided-back figure 5x off
    value: {
      status: 200,
      ok: true,
      headers: {},
      text: REC(15, AT + 5000, 'local,qwen', 325000, 3.076923, 13000),
    },
  }))
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('turn.step', async function* (_: unknown, e: { turnId: string; index: number }) {
    yield { kind: 'text' as const, index: 0, text: 'x'.repeat(4000) }
    yield {
      kind: 'stop' as const,
      stopReason: 'end_turn' as const,
      usage: {
        input_tokens: 40000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        output_tokens: 2000,
        model: 'local,qwen',
      },
    }
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'x'.repeat(4000),
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: {
        input_tokens: 40000,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        output_tokens: 2000,
        model: 'local,qwen',
      },
    }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  // kOf alone (no record seen yet) divides the 40k seed by 0.615: 65k on the 325k window
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (65k/325k)')

  for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'local,qwen', messageCount: 2 })) void c
  // the record's scale (3.077) replaces kOf's 0.615: the engine's stop figures ride
  // back at it - 42000/3.076923 = 13.7k. With kOf alone they would land at 68.3k.
  expect((await ui.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (13.7k/325k) | qwen')
  await ui.unmount()
})

test('the effort the person saved for the model is on the line at session start', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000, tokens: 1000, percent: 1, breakdown: undefined },
      rateLimits: [],
    },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/h' : undefined }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 256, mtimeMs: 7, isLink: false } }))
  on('fs.read', (_, e) => ({
    value: String(e.path).replace(/\\/g, '/').endsWith('/.claude/settings.json')
      ? JSON.stringify({
          effortLevel: 'low',
          modelSettings: { 'claude-opus-5-5': { effortLevel: 'xhigh' }, 'claude-sonnet-5-5': { effortLevel: 'high' } },
        })
      : '{}',
  }))
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }

    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...HINT, surface: 'terminal' })
  // no request has run: the level comes from the model's own row in modelSettings (not the top-level one)
  expect((await ui.find({ type: 'Text' }))?.text).toContain('◉ xHigh')
  await ui.unmount()
})
