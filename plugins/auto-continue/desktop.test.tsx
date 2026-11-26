import { expect, test } from 'claude-code/testing'

// The desktop shape (Claude Code Desktop): the Stop check fires, `$.ui.place` draws a
// real transcript row there (Placed is raised on every attached surface), so the verdict
// rides the row and never the toast, and the closing -IM_END- is stripped from the drawn
// reply the same way as on the terminal.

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

const mountRow = async ($: any, id: string) =>
  await $.ui.mount({
    plugin: 'auto-continue',
    component: 'Placed',
    requestId: `req-${id}`,
    surface: 'desktop',
    props: { plugin: 'auto-continue', id },
  })

test('the check blocks and releases on the desktop surface', async ($, on) => {
  const fs = mkFs()
  const status: (string | undefined)[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', (_: unknown, e: any) => {
    status.push(e?.text)
    return { value: undefined }
  })
  on('ui.place', () => ({ value: { isPlaced: true, requestId: 'req-check-0' } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const r = await $.classic.Stop({
    stop_hook_active: false,
    last_assistant_message: 'Проект изучен, приступаю к правкам:',
  })
  expect(typeof r.block).toBe('string')
  expect(r.block).toContain('-IM_END-')
  // the check pins the compact status line and clears it at its verdict
  expect(status).toEqual(['auto-continue: checking…', undefined])

  const done = await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'готово `-IM_END-`' })
  expect(done.block).toBeUndefined()
  expect(status).toEqual([
    'auto-continue: checking…',
    undefined,
    'auto-continue: checking…',
    undefined,
  ])
})

test('on desktop the verdict rides the transcript row, not the toast', async ($, on) => {
  const fs = mkFs()
  const toasts: string[] = []
  const placedIds: string[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: unknown, e: any) => {
    toasts.push(String(e?.text ?? ''))
    return { value: {} }
  })
  on('ui.place', (_: unknown, e: any) => {
    placedIds.push(e?.id ?? '')
    return { value: { isPlaced: true, requestId: `req-${e?.id}` } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'не закончил' })
  const row = await mountRow($, 'check-0')
  expect((await row.find({ type: 'Text' }))?.text).toBe('→ auto-continue validation (continue)')
  expect(placedIds).toEqual(['check-0'])
  expect(toasts).toEqual([])
  await row.unmount()
})

test('-IM_END- is stripped from the drawn reply on desktop too', async ($, on) => {
  const fs = mkFs()
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', envMock)
  on('fs.read', fs.read)
  on('fs.write', fs.write)
  on('classic.Stop', () => ({}))
  on('ui.status', () => ({ value: undefined }))
  on('ui.place', () => ({ value: { isPlaced: true, requestId: 'req-x' } }))
  on('ui.render', { component: 'AssistantMessage' }, ($h: any, e: any) => {
    const { Text } = $h.ui.resolve(e)
    return <Text>{(e.props as { text: string }).text}</Text>
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({
    plugin: 'auto-continue',
    component: 'AssistantMessage',
    requestId: 'm-d1',
    surface: 'desktop',
    props: { text: 'Готово.\n`-IM_END-`', isFirstOfReply: true },
  })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('Готово.')
  await ui.unmount()
})
