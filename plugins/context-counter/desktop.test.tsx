import { expect, test } from 'claude-code/testing'

// The desktop shape: no `tail` on the hint line (the terminal draws it alone), so the
// counter rides the footer's mode labels there; the terminal keeps its tail and no label.
const MODE = {
  plugin: 'context-counter',
  component: 'SessionMode',
  requestId: 'modes',
  props: { modes: ['focus'] },
} as const

const HINT = {
  plugin: 'context-counter',
  component: 'PromptHint',
  requestId: 'hint',
  props: { isDraft: false, isWorking: false, hint: 'ctrl+c to copy' },
} as const

const seed = (on: any) => {
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: undefined }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000, tokens: 45231, percent: 23 }, rateLimits: [] },
  }))
  on('session.measure', (_: unknown, e: any) => ({ changed: e.changed }))
}

// beneath the plugin: the engine's own drawing of the footer labels
const drawModes = ($: any, e: any) => {
  const { Text } = $.ui.resolve(e)
  const props = e.props as { modes: readonly string[] }
  return <Text>{props.modes.join(' & ')}</Text>
}

test('on desktop the counter lands as a footer mode label, beside the engine\'s own', async ($, on) => {
  seed(on)
  on('ui.render', { component: 'SessionMode' }, drawModes)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...MODE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('focus & context 45.2k/200k')
  await ui.unmount()
})

test('a measure moves the desktop label with the figures', async ($, on) => {
  seed(on)
  on('ui.render', { component: 'SessionMode' }, drawModes)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...MODE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('focus & context 45.2k/200k')

  await $.session.measure({ context: { window: 200000, tokens: 98765, percent: 49 }, rateLimits: [], changed: ['context'] })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('focus & context 98.8k/200k')
  await ui.unmount()
})

test('the terminal keeps the hint tail and adds no mode label', async ($, on) => {
  seed(on)
  on('ui.render', { component: 'SessionMode' }, drawModes)
  on('ui.render', { component: 'PromptHint' }, ($h: any, e: any) => {
    const { Text } = $h.ui.resolve(e)
    const props = e.props as { hint: string; tail?: string }
    return <Text>{[props.hint, props.tail].filter(Boolean).join(' ')}</Text>
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const hint = await $.ui.mount({ ...HINT, surface: 'terminal' })
  expect((await hint.find({ type: 'Text' }))?.text).toBe('ctrl+c to copy (45.2k/200k)')
  await hint.unmount()

  const modes = await $.ui.mount({ ...MODE, surface: 'terminal' })
  expect((await modes.find({ type: 'Text' }))?.text).toBe('focus')
  await modes.unmount()
})
