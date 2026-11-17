import type { Register, EngineInterface } from 'claude-code'

// The contract at the end of every generation. The agent closes a FINISHED task
// with -IM_END- as the very last thing of its answer (nothing after it); an
// answer ending without it is not finished, and the engine's Stop event brings
// this prompt back to the agent — the check re-runs at the end of each next
// generation, and when -IM_END- shows up the stop stands and the work ends.
const PROMPT =
  'auto-continue: если ты реально закончил поставленную задачу — напиши -IM_END- и ничего больше; ' +
  'если не закончил — закончи её. После конца твоей следующей генерации auto-continue проверит тебя ' +
  'тем же промптом, ожидая увидеть -IM_END-; увидев — прекратит свою работу.'

// -IM_END- as the last token: a code fence, quotes and trailing punctuation
// after it do not hide it.
const DONE = /(?:^|[\s`"'(.,)])[-_]IM_END-[\s`"'.,)]*$/i

// One runaway prompt sends at most this many continuations, then the agent's
// natural stop stands — the check keeps running for the next prompt.
const CAP = 30

const HELP =
  'auto-continue: on every generation end it checks the agent\'s last answer. Ends with -IM_END- → ' +
  'the task is done, the agent stops; without it the agent is sent back to finish the task, and the ' +
  'check repeats at each next generation end. · /autocontinue on|off|toggle · cap ' +
  CAP + ' continuations per prompt · state: ~/.claude-config/autocontinue.json'

// continuations sent for the prompt in flight; reset at every prompt.submit
let sent = 0

// The state file lives in ccfg's territory (~/.claude-config), not in the plugin
// copy: it survives reinstalls, and AUTOCONTINUE_FILE (env) points it elsewhere
// for tests.
const statePath = async ($: EngineInterface): Promise<string | null> => {
  const over = (await $.env.get('AUTOCONTINUE_FILE').catch(() => undefined)) as { value?: string } | string
  const ov = typeof over === 'string' ? over : over?.value
  if (ov) return ov
  let home = ''
  try {
    home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
  } catch {
    home = ''
  }
  return home ? `${home}/.claude-config/autocontinue.json` : null
}

// null = HOME unreachable: the plugin runs with its default (on), per session
const readOn = async ($: EngineInterface, path: string | null): Promise<boolean> => {
  if (path === null) return true
  try {
    const j = JSON.parse(await $.fs.read(path)) as { on?: boolean }
    return j.on !== false
  } catch {
    return true // no state file: a fresh install is on
  }
}

export const register: Register = (on) => {
  // /autocontinue [on|off|toggle] - the plugin's own command (commands/autocontinue.md
  // declares it); answering without next runs no command, so no model turn is spent.
  on('command.run', { command: 'autocontinue' }, async ($, e) => {
    const arg = (e.args ?? '').trim().toLowerCase()
    const path = await statePath($)
    if (arg === 'help' || arg === '-h') return { text: HELP }
    if (path === null) {
      return { text: 'auto-continue: HOME unreachable - running with its default (on)' }
    }
    const cur = await readOn($, path)
    const to = arg === 'on' ? true : arg === 'off' ? false : arg === '' || arg === 'toggle' ? !cur : null
    if (to === null) return { text: `auto-continue: now ${cur ? 'ON' : 'OFF'}. ${HELP}` }
    try {
      await $.fs.write(path, JSON.stringify({ on: to }, null, 2))
    } catch {
      return { text: `auto-continue: could not write ${path} - staying ${cur ? 'ON' : 'OFF'}` }
    }
    sent = 0
    try {
      $.ui.toast(`auto-continue: ${to ? 'ON' : 'OFF'}`)
    } catch {
      // the toast is a courtesy; the command's answer is the record
    }
    return {
      text: `auto-continue: ${to ? 'ON' : 'OFF'} — ${
        to
          ? 'every generation end is checked, the agent works until it writes -IM_END-'
          : 'the agent stops when it stops'
      }`,
    }
  })

  // A new prompt starts a new task: the cap counts per prompt, not per session.
  on('prompt.submit', async ($, e, next) => {
    if (!e.command) sent = 0
    return next(e)
  })

  // The check, at the engine's Stop (the end of a generation, main loop only -
  // a subagent's end is classic.SubagentStop, left alone).
  on('classic.Stop', async ($, e, next) => {
    const path = await statePath($)
    if (!(await readOn($, path))) return next(e) // /autocontinue off: pass the stop through
    // In-flight background work means the session is not ending, it is parked to
    // wake: sending the agent back over that would cut the wake.
    if ((e.background_tasks?.length ?? 0) > 0) return next(e)
    if (DONE.test((e.last_assistant_message ?? '').trim())) {
      sent = 0
      return next(e) // -IM_END- seen: the agent is done, the stop stands
    }
    if (sent >= CAP) {
      sent = 0
      return next(e) // the cap ends this prompt's continuations
    }
    sent++
    return { block: PROMPT } // not finished: the reason rides to the agent as its re-prompt
  })
}
