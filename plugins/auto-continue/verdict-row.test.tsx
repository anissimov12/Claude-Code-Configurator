import { expect, test } from 'claude-code/testing'

const envMock = (_: unknown, e: { name: string }) => ({
  value: e.name === 'AUTOCONTINUE_FILE' ? 'ac-state.json' : undefined,
})

const mkFs = () => {
  const store: Record<string, string> = {}
  const pathOf = (e: unknown): string | undefined =>
    typeof e === 'string' ? e : (e as { path?: string }).path
  return {
    read: (_: unknown, e: unknown) => {
      const p = pathOf(e)
      return p !== undefined && p in store ? { value: store[p] } : { deny: 'ENOENT' }
    },
    write: (_: unknown, e: unknown) => {
      const o = e as { path?: string; text?: string }
      const p = pathOf(e)
      if (p !== undefined) store[p] = o?.text ?? ''
      return { value: {} }
    },
  }
}

// no surface attached: the row has no canvas (the extension shape), the plugin takes the
// notification path and skips the checking sleep - fast for the suite
const noSurface = () => ({ value: { isPlaced: false, reason: "no surface is attached" } })

const mountRow = async ($: any, id: string) =>
  await $.ui.mount({
    plugin: 'auto-continue',
    component: 'Placed',
    requestId: `req-${id}`,
    surface: 'terminal',
    props: { plugin: 'auto-continue', id },
  })

test('each check draws its own row from the ring: check-0..check-2, a fourth reuses the oldest slot', async ($, on) => {
  const fs = mkFs()
  const placedIds: string[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('ui.place', (_, e) => {
    placedIds.push((e as { id?: string }).id ?? '')
    return noSurface()
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'не закончил' })
  await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'сделал `-IM_END-`' })
  await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'снова не закончил' })
  expect(placedIds).toEqual(['check-0', 'check-1', 'check-2'])

  const r0 = await mountRow($, 'check-0')
  expect((await r0.find({ type: 'Text' }))?.text).toBe('→ auto-continue validation (continue)')
  const r1 = await mountRow($, 'check-1')
  expect((await r1.find({ type: 'Text' }))?.text).toBe('→ auto-continue validation (done)')
  const r2 = await mountRow($, 'check-2')
  expect((await r2.find({ type: 'Text' }))?.text).toBe('→ auto-continue validation (continue)')

  // the fourth check lands on the ring's oldest slot (check-0): its row redraws to the new verdict
  await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'готово `-IM_END-`' })
  expect(placedIds).toEqual(['check-0', 'check-1', 'check-2', 'check-0'])
  expect((await r0.find({ type: 'Text' }))?.text).toBe('→ auto-continue validation (done)')
  await r0.unmount()
  await r1.unmount()
  await r2.unmount()
})

test('the person\'s next prompt clears the verdict rows and rewinds the ring: the check rows are the prompt\'s own', async ($, on) => {
  const fs = mkFs()
  const placedIds: string[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  on('ui.place', (_, e) => {
    placedIds.push((e as { id?: string }).id ?? '')
    return { value: { isPlaced: true, requestId: `req-${(e as { id?: string }).id}` } }
  })
  // beneath the plugin: the engine's own drawing of a Placed row the plugin passes
  on('ui.render', ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const p = e.props as { plugin?: string }
    if (p.plugin === 'auto-continue') return <Box />
    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'не закончил' })
  const r0 = await mountRow($, 'check-0')
  expect((await r0.find({ type: 'Text' }))?.text).toBe('→ auto-continue validation (continue)')

  // a meta prompt (the re-prompt, a notification) is not the next task: rows stand
  await $.prompt.submit({ text: 'task notification', isMeta: true } as never)
  expect((await r0.find({ type: 'Text' }))?.text).toBe('→ auto-continue validation (continue)')

  // the person's prompt takes the check rows back: the slot draws nothing (the row is
  // placed for good, so the cleared slot is the clearing the API has), and the ring
  // rewinds: this prompt's checks answer from check-0 again
  await $.prompt.submit({ text: 'new task' })
  expect((await r0.find({ type: 'Text' }))?.text).not.toBe('→ auto-continue validation (continue)')

  await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'готово `-IM_END-`' })
  expect(placedIds).toEqual(['check-0', 'check-0'])
  expect((await r0.find({ type: 'Text' }))?.text).toBe('→ auto-continue validation (done)')
  await r0.unmount()
})

test('where no surface draws rows (the extension), every verdict lands as the notification-bar line', async ($, on) => {
  const fs = mkFs()
  const toasts: string[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: string }).text ?? ''))
    return { value: {} }
  })
  on('ui.place', noSurface)
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })

  const a = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'не закончил' })
  expect(typeof a.block).toBe('string')
  const b = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'готово `-IM_END-`' })
  expect(b.block).toBeUndefined()
  expect(toasts).toEqual([
    '→ auto-continue validation (continue)',
    '→ auto-continue validation (done)',
  ])
})

test('a check with /autocontinue off: no row, no place, no toast', async ($, on) => {
  const fs = mkFs()
  const calls: string[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => {
    calls.push('toast')
    return { value: {} }
  })
  on('ui.place', () => {
    calls.push('place')
    return noSurface()
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'autocontinue', args: 'off' })
  const s = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'unfinished' })
  expect(s.block).toBeUndefined()
  expect(calls).toEqual([])
})

test('the continuation step streams no thinking pieces: they never reach the chat', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('ui.place', noSurface)
  // the bottom of the chain: the model's answer to the check prompt, thinking included
  on('turn.step', async function* (_: unknown, e: { turnId: string; index: number }) {
    yield { kind: 'thinking' as const, index: 0, text: 'so it wants -IM_END- from me…' }
    yield { kind: 'text' as const, index: 0, text: 'Понял, задача закрыта.' }
    yield { kind: 'stop' as const, stopReason: 'end_turn' as const, usage: null }
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'Понял, задача закрыта.',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: null,
    }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  // a no-marker stop arms the continuation (the {block} orders the next step)
  const r = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'не закончил' })
  expect(typeof r.block).toBe('string')
  // the {block} is delivered to the agent as the continuation's user-side input row
  await $.session.append({ role: 'user', content: [{ type: 'text', text: r.block! }], isMeta: true })

  const step1: string[] = []
  for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'test-model', messageCount: 1 }))
    step1.push(c.kind)
  // the continuation's thinking is dropped at the stream; text and stop ride on
  expect(step1).toEqual(['text', 'stop'])

  // the step's stop closed the claim: an ordinary step streams thinking as usual
  const step2: string[] = []
  for await (const c of $.turn.step({ turnId: 't1', index: 1, model: 'test-model', messageCount: 2 }))
    step2.push(c.kind)
  expect(step2).toEqual(['thinking', 'text', 'stop'])
})
