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
  await $.session.start(START)

  const r1 = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'I will keep going' })
  expect(typeof r1.block).toBe('string')
  expect(r1.block).toContain('-IM_END-')
  expect(r1.block).toContain('закончи')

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

test('/autocontinue off lets stops stand, toggle brings the check back', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('ui.toast', () => ({ value: {} }))
  on('classic.Stop', () => ({}))
  await $.session.start(START)

  const off = await $.command.run({ command: 'autocontinue', args: 'off' })
  expect(off.text).toContain('OFF')

  const s = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'unfinished' })
  expect(s.block).toBeUndefined()

  const onRes = await $.command.run({ command: 'autocontinue', args: 'toggle' })
  expect(onRes.text).toContain('ON')

  const s2 = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'unfinished' })
  expect(typeof s2.block).toBe('string')

  // bare /autocontinue is the switch itself: it flips the state (on -> off here)
  const bare = await $.command.run({ command: 'autocontinue', args: '' })
  expect(bare.text).toContain('OFF')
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
  await $.session.start(START)

  const r = await $.classic.Stop({
    stop_hook_active: false,
    last_assistant_message: 'a background test run is still going',
    background_tasks: [{ id: '1', type: 'shell', status: 'running', description: 'npm test' }],
  })
  expect(r.block).toBeUndefined()
})

test('no state file is on; a written one survives and is reread on every stop', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  await $.session.start(START)

  // no file yet: fresh install is on
  const s1 = await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'unfinished' })
  expect(typeof s1.block).toBe('string')

  // the file a /autocontinue off writes is the state the next stop rereads
  const off = await $.command.run({ command: 'autocontinue', args: 'off' })
  expect(off.text).toContain('OFF')
  const s2 = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'unfinished' })
  expect(s2.block).toBeUndefined()
})
