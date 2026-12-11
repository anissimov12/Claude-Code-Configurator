import { expect, test } from 'claude-code/testing'

const mkFs = () => {
  const store: Record<string, string> = {}
  // the harness passes the call's arguments; accept the path from either shape
  const pathOf = (e: unknown): string | undefined => {
    if (typeof e === 'string') return e
    const o = e as { path?: string }
    return o?.path
  }
  return {
    store,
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

const envMock = (_: unknown, e: { name: string }) => ({
  value: e.name === 'AUTOCONTINUE_FILE' ? 'ac-state.json' : undefined,
})

const START = { cwd: '/', surface: 'terminal' as const, isInteractive: true }

test('an answer without -IM_END- is blocked with the check prompt; -IM_END- lets the stop stand', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  await $.session.start(START)

  const r1 = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'I will keep going' })
  expect(typeof r1.block).toBe('string')
  expect(r1.block).toContain('-IM_END-')
  expect(r1.block).toContain('finish it')

  // -IM_END- as the last token: a code fence and trailing spaces after it do not hide it
  const r2 = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'All done.\n`-IM_END-`   ' })
  expect(r2.block).toBeUndefined()
})

test('the cap ends a runaway prompt at 30 continuations, and a new prompt renews it', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  await $.session.start(START)

  let blocks = 0
  for (let i = 0; i < 31; i++) {
    const r = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'still working' })
    if (r.block) blocks++
  }
  expect(blocks).toBe(30)

  await $.prompt.submit({ text: 'next task' })
  const r = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'still working' })
  expect(typeof r.block).toBe('string')
})

test('the cap is spent only by the person\'s prompts: the re-prompt and injected meta prompts never renew it', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  await $.session.start(START)

  let blocks = 0
  for (let i = 0; i < 15; i++) {
    const r = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'still working' })
    if (r.block) blocks++
    // the Stop's {block} comes back as the continuation's meta user-side prompt, and
    // background tasks deliver their notifications as meta prompts too: none of them
    // is new work, none may renew the cap it is bounded by
    await $.prompt.submit({ text: `meta ${i}`, isMeta: true, origin: { kind: 'task-notification' } } as never)
  }
  expect(blocks).toBe(15)

  // the cap stands through them: 15 more spend the rest, then the stop stands
  for (let i = 0; i < 16; i++) {
    const r = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'still working' })
    if (r.block) blocks++
  }
  expect(blocks).toBe(30)

  // the person's own prompt is new work: it renews the cap
  await $.prompt.submit({ text: 'new task from the composer' })
  const r = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'still working' })
  expect(typeof r.block).toBe('string')
})

test('a meta prompt landing mid-continuation keeps the continuation armed; the person\'s prompt closes it', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('ui.place', () => ({ value: { isPlaced: false, reason: 'no surface is attached' } }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  // the bottom of the chain: every step streams thinking + text + stop
  on('turn.step', async function* (_: unknown, e: { turnId: string; index: number }) {
    yield { kind: 'thinking' as const, index: 0, text: 'the check again…' }
    yield { kind: 'text' as const, index: 0, text: 'working on it' }
    yield { kind: 'stop' as const, stopReason: 'end_turn' as const, usage: null }
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'working on it',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: null,
    }
  })
  await $.session.start(START)

  const r = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'не закончил' })
  expect(typeof r.block).toBe('string') // the continuation is armed

  // a background task's notification lands before the continuation's step runs
  await $.prompt.submit({ text: 'task finished', isMeta: true, origin: { kind: 'task-notification' } } as never)

  const step1: string[] = []
  for await (const c of $.turn.step({ turnId: 't1', index: 0, model: 'test-model', messageCount: 1 }))
    step1.push(c.kind)
  // the claim survived the injection: the continuation's thought row stays dropped
  expect(step1).toEqual(['text', 'stop'])

  // the step's stop closed the claim as usual: the next step streams thinking
  const step2: string[] = []
  for await (const c of $.turn.step({ turnId: 't1', index: 1, model: 'test-model', messageCount: 2 }))
    step2.push(c.kind)
  expect(step2).toEqual(['thinking', 'text', 'stop'])
})

test('a session parked on scheduled wakes (a /loop, a cron) is passed - the wake ends it, not a generation', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  await $.session.start(START)

  // nothing in flight when this stop lands - only the wake is scheduled
  const r = await $.classic.Stop({
    stop_hook_active: false,
    last_assistant_message: 'иду дальше',
    session_crons: [{ id: 'w1', schedule: '*/10 * * * *', recurring: true, prompt: 'check the CI' }],
  })
  expect(r.block).toBeUndefined()

  // the wake's firing is the person-scale work: without crons the check runs
  const s = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'иду дальше' })
  expect(typeof s.block).toBe('string')
})

test('/autocontinue off is session-only; the standing state is untouched', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('ui.toast', () => ({ value: {} }))
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  await $.session.start(START)

  // off silences the check for THIS session only: no file is written, the state stays ON
  const off = await $.command.run({ command: 'autocontinue', args: 'off' })
  expect(off.text).toContain('OFF')
  expect(fs.store['ac-state.json']).toBeUndefined()

  const s = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'unfinished' })
  expect(s.block).toBeUndefined()

  // the standing state was never touched: on/toggle still read it as ON - the toggle writes it
  // off (the file is the proof: it appears with on: false, untouched by the session off)
  const onRes = await $.command.run({ command: 'autocontinue', args: 'toggle' })
  expect(onRes.text).toContain('OFF') // the standing state was ON: the toggle writes it off
  expect(fs.store['ac-state.json']).toContain('"on": false')

  // the written state off decides the stops: they stand
  const s3 = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'unfinished' })
  expect(s3.block).toBeUndefined()
})

test('a stop parked on background work is passed - the session waits, it is not done', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  await $.session.start(START)

  const r = await $.classic.Stop({
    stop_hook_active: false,
    last_assistant_message: 'a background test run is still going',
    background_tasks: [{ id: '1', type: 'shell', status: 'running', description: 'npm test' }],
  })
  expect(r.block).toBeUndefined()
})

test('the check runs the same way on the vscode surface (Claude Code extension)', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  // no ui.toast hook here: the extension's surface answers it as the engine draws it
  await $.session.start({ cwd: '/', surface: 'vscode', isInteractive: true })

  const r = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'Проект изучен, приступаю к правкам:' })
  expect(typeof r.block).toBe('string')
  expect(r.block).toContain('-IM_END-')

  const done = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'готово `-IM_END-`' })
  expect(done.block).toBeUndefined()
})

test('-IM_END- is stripped from the drawn reply, and clean replies pass untouched', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  // below the plugin's rewrite: draw what the transcript ends up with
  on('ui.render', { component: 'AssistantMessage' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    const props = e.props as { text: string }
    return <Text>{props.text}</Text>
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const u1 = await $.ui.mount({
    plugin: 'auto-continue',
    component: 'AssistantMessage',
    requestId: 'm-1',
    surface: 'terminal',
    props: { text: 'Всё сделал.\n`-IM_END-`', isFirstOfReply: true },
  })
  expect((await u1.find({ type: 'Text' }))?.text).toBe('Всё сделал.')
  await u1.unmount()

  const u2 = await $.ui.mount({
    plugin: 'auto-continue',
    component: 'AssistantMessage',
    requestId: 'm-2',
    surface: 'terminal',
    props: { text: 'plain reply, nothing to strip', isFirstOfReply: true },
  })
  expect((await u2.find({ type: 'Text' }))?.text).toBe('plain reply, nothing to strip')
  await u2.unmount()

  // the tail only: an answer that shows the marker as its subject (code about this
  // very plugin) keeps every occurrence that is not the closing one
  const u3 = await $.ui.mount({
    plugin: 'auto-continue',
    component: 'AssistantMessage',
    requestId: 'm-3',
    surface: 'terminal',
    props: { text: 'the contract: end with `-IM_END-` and nothing after\nDone.', isFirstOfReply: true },
  })
  expect((await u3.find({ type: 'Text' }))?.text).toBe('the contract: end with `-IM_END-` and nothing after\nDone.')
  await u3.unmount()
})

test('no state file is on; a written one survives and is reread on every stop', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  await $.session.start(START)

  // no file yet: fresh install is on
  const s1 = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'unfinished' })
  expect(typeof s1.block).toBe('string')

  // the file a /autocontinue toggle writes is the state the next stop rereads
  const toggle = await $.command.run({ command: 'autocontinue', args: 'toggle' })
  expect(toggle.text).toContain('OFF') // the standing state was on (no file): the toggle writes it off
  const s2 = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'unfinished' })
  expect(s2.block).toBeUndefined()

  // a fresh session reads the written state: still off
  await $.session.start(START)
  const s3 = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'unfinished' })
  expect(s3.block).toBeUndefined()
})
