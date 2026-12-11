import type { Register, EngineInterface } from 'claude-code'

// The contract at the end of every generation. The agent closes a FINISHED task
// with -IM_END- as the very last thing of its answer (nothing after it); an
// answer ending without it is not finished, and the engine's Stop event brings
// this prompt back to the agent — the check re-runs at the end of each next
// generation, and when -IM_END- shows up the stop stands and the work ends.
// English on every surface: the contract must read the same for any model — local or cloud,
// any locale — the way the tools and system prompt of Claude Code always read English.
const PROMPT =
  'auto-continue: This message is NOT from the user. It is an automatic check from the auto-continue plugin, ' +
  'sent because your turn just ended without the closing marker. ' +
  "If you have fully completed the user's last request, reply with -IM_END- and nothing else. " +
  "If you have not finished, do not explain or ask - continue working on the user's last request right now " +
  '(call tools, write the code) and finish it. When your turn ends again, auto-continue will repeat this check ' +
  'and expect -IM_END- at the very end of your answer; once it sees it, the check stops.'

// -IM_END- as the last token: a code fence, quotes and trailing punctuation
// after it do not hide it.
const DONE = /(?:^|[\s`"'(.,)])[-_]IM_END-[\s`"'.,)]*$/i

// The agent's natural stop stands after this many continuations IN A ROW without a tool call between
// them (a model that only answers "continue" with more text is not getting anywhere) - the check keeps
// running for the next prompt. A tool call is progress and renews the count: a long autonomous run (an
// hour of edits, compactions in between) used to hit a flat per-prompt cap of 30 and be left stopped
// mid-task with no -IM_END-.
const CAP = 30
// The absolute bound on one prompt, progress or not - the guard against a loop that calls tools forever.
const TOTAL_CAP = 300

// The engine rule: a gating hook rides on(...).catch(handler); the handler runs when the hook
// throws, misreturns or overruns, with a replay-safe next. Failure here fails open: the stop
// stands, the prompt rides on, the command runs as the engine would run it.
const ONFAIL = (_: unknown, e: any, next: any): any => next(e)

// Each check answers in a chat row: `-> auto-continue validation (done)`. Rows live in a ring
// of RING slots (ids check-0..check-2): every check draws its OWN row (the old single-id row
// anchored at the first place: the engine re-answers a standing id, so a later check rewrote
// the history instead of answering the new message), and a fourth check rewrites the oldest
// slot - the last RING checks stay visible and the history never piles up. The row appears
// (checking), the verdict lands on the same row a beat later. $.state (the slot under the id)
// drives the drawing: the row's ui.render hook reads it, which subscribes the row, every write
// redraws it. The row is display only.
// A placed row never leaves the transcript (the API places, it does not unplace) - so the
// verdict rows are the person's own check rows, cleared at the next prompt: the slots draw
// empty and the ring rewinds, its rows answering the new prompt's checks from check-0. The
// verdict is heard while the check runs and after it (the row, the status line, the toast),
// then the chat is clean - the indicator is not a permanent fixture of the conversation.
// Where no surface draws chat rows (the VS Code extension answers $.ui.place with isPlaced
// false), the verdict lands as the notification-bar line the toast becomes there. The terminal
// and Claude Code Desktop both place the row (Placed is raised on every attached surface), so
// there the toast never runs. The compact
// notice: $.ui.status pins "auto-continue: checking…" under the prompt while the check runs,
// cleared at the verdict - on every surface, no canvas needed.
const RING = 3
const STATE = { plugin: "auto-continue", key: "verdict" } as const
// The row is drawn by the engine between the hook's awaits: sleep so (checking) lands in the
// chat on its own and the verdict rewrites the row a beat later. Only when the row really
// stands, so a session with no surface pays no wait.
const CHECK_MS = 600
let checkNo = 0

// The verdict of a slot, last written ("" once cleared: the row draws nothing).
// undefined - the slot never answered (a fresh session, a hot reload).
const verdictOf = async ($: EngineInterface, id: string): Promise<string | undefined> => {
  try {
    const { value } = await $.state.get({ plugin: "auto-continue", key: "verdict", id })
    return value
  } catch {
    return undefined
  }
}

const showChecking = async ($: EngineInterface): Promise<boolean> => {
  const id = `check-${checkNo++ % RING}`
  try {
    await $.state.set({ plugin: "auto-continue", key: "verdict", id }, "checking")
  } catch {}
  try {
    $.ui.status("auto-continue: checking…")
  } catch {}
  try {
    return (await $.ui.place({ id })).isPlaced
  } catch {
    return false
  }
}

const showVerdict = async ($: EngineInterface, label: string, placed: boolean): Promise<void> => {
  const id = `check-${(checkNo - 1) % RING}` // the slot showChecking drew for this check
  try {
    await $.state.set({ plugin: "auto-continue", key: "verdict", id }, label)
  } catch {}
  try {
    $.ui.status(undefined)
  } catch {}
  // On the terminal the row carries the verdict; where no surface draws rows (the extension)
  // the toast becomes one line on the notification bar there - the check is heard on both.
  if (!placed) {
    try {
      $.ui.toast(`→ auto-continue validation (${label})`)
    } catch {}
  }
}

// -IM_END- is the contract between the plugin and the agent, not a word of the answer: it is
// stripped from the drawn reply the way a thinking block is hidden (the stored message keeps it;
// ctrl+o shows the text as it was). The tail only - the marker is the end of an answer, and an
// answer that shows the marker as its subject (its code, its settings, a reply about this very
// plugin) keeps showing every occurrence that is not the closing one.
const stripIM = (t: string): string =>
  t
    .replace(/[ \t]*`+[-_]IM_END-`+[ \t]*$/gi, "")
    .replace(/[ \t]*[-_]IM_END-[ \t]*$/gi, "")
    .replace(/\s+$/, "")

const HELP =
  'auto-continue: on every generation end it checks the agent\'s last answer. Ends with -IM_END- → ' +
  'the task is done, the agent stops; without it the agent is sent back to finish the task, and the ' +
  'check repeats at each next generation end. · /autocontinue on|off|toggle — `off` silences the ' +
  'check for this session only (the setting is unchanged, the next session starts on); `on`/`toggle` ' +
  'write the standing state · cap ' +
  CAP + ' continuations in a row without a tool call (a tool call renews the count), ' + TOTAL_CAP + ' per prompt, ' +
  'renewed by the person\'s prompts only (a re-prompt, a task ' +
  'notification, a scheduled wake pass the stop by) · each check draws its own chat row (a ring of ' + RING +
  ': the current prompt\'s checks, cleared by your next prompt) and a compact status line while it runs · the continuation streams ' +
  'no thought text to the chat — its "Thought for Ns" row shows duration only, its text stays in the stored block (ctrl+o) · ' +
  'the closing -IM_END- never shows in a drawn reply (ctrl+o keeps it, as with the meta rows) · ' +
  'state: ~/.ccfg/autocontinue.json'

// continuations sent in a row (a main-loop tool call resets it) and in all for the prompt in flight;
// both reset at every prompt.submit
let sent = 0
let total = 0

// The step that answers a {block} (the continuation) streams its thinking pieces - what the person
// sees live of them is the "Thought for Ns" row. Dropping the pieces at the stream (between the
// {block} that ordered the continuation and that step's stop chunk) keeps the thought text out of
// the chat; the row itself is the engine's own - the bracket items the engine streams for the block
// are no pieces to drop and ride on, so on a live surface the row stays, duration only. The stored
// block keeps the thought text whole (ctrl+o shows it), as it keeps -IM_END-.
let dropThinking = false

// The state file lives in ccfg's territory (~/.ccfg), not in the plugin
// copy: it survives reinstalls, and AUTOCONTINUE_FILE (env) points it elsewhere
// for tests.
const statePath = async ($: EngineInterface): Promise<string | null> => {
  const over = (await $.env.get('AUTOCONTINUE_FILE').catch(() => undefined)) as { value?: string } | string
  const ov = typeof over === 'string' ? over : over?.value
  if (ov) return ov
  // CCFG_DATA_DIR is the data-folder override ccfg itself honours
  const dd = (await $.env.get('CCFG_DATA_DIR').catch(() => undefined)) as { value?: string } | string | undefined
  const ddv = (typeof dd === 'string' ? dd : dd?.value || '').trim()
  if (ddv) return `${ddv.replace(/\\/g, '/').replace(/\/+$/, '')}/autocontinue.json`
  let home = ''
  try {
    home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
  } catch {
    home = ''
  }
  return home ? `${home}/.ccfg/autocontinue.json` : null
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

// The session-local override: /autocontinue off with the state left ON silences the check for THIS
// session only - nothing is written to the file (the global state stays), so the next session starts
// on again. Set by the command below; read at every stop.
// A fresh session clears it (the session.start hook below): the process keeps its module state
// across a /clear or a resume, so without that hook the override would ride into the new session.
let sessionOff = false

export const register: Register = (on) => {
  // A fresh session clears the session-local override: the process keeps its module state across
  // a /clear or a resume, so without this hook the override would ride into the new session.
  on('session.start', async ($, e, next) => {
    sessionOff = false
    return next(e)
  }).catch(ONFAIL)

  // /autocontinue [on|off|toggle] - the plugin's own command (commands/autocontinue.md
  // declares it); answering without next runs no command, so no model turn is spent.
  // `off` is SESSION-local: the check is silenced for this session only, the file stays as it was,
  // and the next session starts on again. `on` / `toggle` / bare write the file (the standing state).
  on('command.run', { command: 'autocontinue' }, async ($, e) => {
    const arg = (e.args ?? '').trim().toLowerCase()
    const path = await statePath($)
    if (arg === 'help' || arg === '-h') return { text: HELP }
    if (path === null) {
      return { text: 'auto-continue: HOME unreachable - running with its default (on)' }
    }
    const cur = await readOn($, path)
    if (arg === 'off') {
      sessionOff = true
      sent = 0
      return {
        text: cur
          ? 'auto-continue: OFF for this session — the agent stops when it stops; the setting is unchanged for the next session'
          : 'auto-continue: already OFF',
      }
    }
    // a bare command reads the STANDING state without flipping it (the flip is `toggle`): after a
    // session-local `off` the file stays untouched, so a read never disturbs what the next
    // sessions inherit
    if (arg === '') return { text: `auto-continue: now ${cur ? 'ON' : 'OFF'}. ${HELP}` }
    const to = arg === 'on' ? true : arg === 'toggle' ? !cur : null
    if (to === null) return { text: `auto-continue: now ${cur ? 'ON' : 'OFF'}. ${HELP}` }
    try {
      await $.fs.write(path, JSON.stringify({ on: to }, null, 2))
    } catch {
      return { text: `auto-continue: could not write ${path} - staying ${cur ? 'ON' : 'OFF'}` }
    }
    sessionOff = false
    sent = 0
    return {
      text: `auto-continue: ${to ? 'ON' : 'OFF'} — ${
        to
          ? 'every generation end is checked, the agent works until it writes -IM_END-'
          : 'the agent stops when it stops'
      }`,
    }
  }).catch(ONFAIL)

  // A prompt the person sees as typed starts a new task: the cap counts per prompt,
  // not per session. The engine's isMeta flag is exactly "a prompt the person does
  // not see as typed": this plugin's own re-prompt (the {block} this Stop answers
  // with comes back as a meta user-side row), a background task's notification, a
  // peer's delivery, an idle notice, a schedule's injected text - all of them would
  // zero the cap they are bounded by and un-drop the thought row the in-flight
  // continuation is armed for. A scheduled firing (a loop wakeup) is not meta - its
  // prompt shows as typed work: the new iteration earns a fresh cap.
  on('prompt.submit', async ($, e, next) => {
    if (!e.command && e.isMeta !== true) {
      sent = 0
      total = 0
      dropThinking = false // a fresh submission ends any continuation stream's claim
      // The new prompt starts a clean chat: the ring rewinds (its checks answer from
      // check-0) and the last prompt's verdict rows clear - the placed rows cannot be
      // taken back, so clearing the slots is what keeps them from stacking through a
      // long conversation. Slots never written are left alone: nothing stands there.
      checkNo = 0
      for (let i = 0; i < RING; i++) {
        const id = `check-${i}`
        if ((await verdictOf($, id)) === undefined) continue
        await $.state.set({ plugin: "auto-continue", key: "verdict", id }, "").catch(() => {})
      }
    }
    return next(e)
  }).catch(ONFAIL)

  // The check, at the engine's Stop (the end of a generation, main loop only -
  // a subagent's end is classic.SubagentStop, left alone).
  on('classic.Stop', async ($, e, next) => {
    if (sessionOff) return next(e) // /autocontinue off: this session only, pass the stop through
    const path = await statePath($)
    if (!(await readOn($, path))) return next(e) // /autocontinue off: pass the stop through
    // The row goes up reading (checking); the verdict lands on the same row a beat later.
    const placed = await showChecking($)
    // The verdict of this stop, decided now and shown after the checking row had its moment.
    let label = "continue"
    let block: string | undefined = PROMPT
    if ((e.background_tasks?.length ?? 0) > 0) {
      // In-flight background work means the session is not ending, it is parked to wake:
      // sending the agent back over that would cut the wake.
      label = "background"
      block = undefined
    } else if ((e.session_crons?.length ?? 0) > 0) {
      // The same for a session parked on scheduled wakes (/loop, CronCreate, a wakeup
      // scheduled for later): nothing is in flight when this stop lands - the wake is
      // what ends the session. Sending the agent back now spends the turn the wake was
      // meant to schedule and keeps the session awake past its parking.
      label = "scheduled"
      block = undefined
    } else if (DONE.test((e.last_assistant_message ?? '').trim())) {
      // -IM_END- seen: the agent is done, the stop stands
      label = "done"
      block = undefined
      sent = 0
      total = 0
    } else if (sent >= CAP || total >= TOTAL_CAP) {
      // the cap ends this prompt's continuations
      label = "cap"
      block = undefined
      sent = 0
      total = 0
    } else {
      sent++
      total++
    }
    if (placed) {
      try {
        await $.clock.sleep(CHECK_MS)
      } catch {}
    }
    await showVerdict($, label, placed)
    if (block !== undefined) dropThinking = true // the continuation's thinking starts with its answer
    return block === undefined ? next(e) : { block }
  }).catch(ONFAIL)

  // The continuation step's thinking pieces: dropped one by one, so the thought text never reaches
  // the chat. Every other chunk - the engine's own bracket items included - rides on: the row's
  // bracket of the dropped block stands, so a live surface draws it duration only. Every other
  // step passes untouched; the flag closes at the step's stop.
  on('turn.step', async function* ($, e, next) {
    // A step of another loop - the engine's own fork that summarizes a compaction, a subagent - is not the
    // continuation this flag waits for: its stop chunk used to clear the flag (the continuation's thought
    // text then reached the chat), and its thinking was dropped for nothing.
    if (!dropThinking || e.agentId !== undefined) {
      yield* next(e)
      return
    }
    for await (const c of next(e)) {
      if (c.kind === 'thinking') continue
      yield c
      if (c.kind === 'stop') dropThinking = false
    }
  })

  // A main-loop tool call is progress: the in-a-row count starts over (a subagent's own calls are its own).
  on('tool.call', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) sent = 0
    return r
  })

  // The verdict rows: drawn for this plugin's own ring slots, passed for anyone else's.
  // The state get (on the row's own slot id) subscribes this instance: every write redraws.
  on('ui.render', { component: 'Placed' }, async ($, e, next) => {
    const p = e.props as { id?: string; plugin?: string }
    const id = p.plugin === 'auto-continue' && p.id && /^check-\d+$/.test(p.id) ? p.id : undefined
    if (id === undefined) return next(e)
    const value = await verdictOf($, id) // the same engine read, now guarded like every other state call here
    // a cleared slot (the person's next prompt took its verdict back): draws nothing
    if (value === "") return next(e)
    const { Box, Text } = $.ui.resolve(e)
    // marginTop: the blank row above the verdict - it never stacks tight under the reply
    return (
      <Box marginTop={1}>
        <Text dimColor>{`→ auto-continue validation (${value ?? 'checking'})`}</Text>
      </Box>
    )
  })

  // The marker is hidden from the drawn answer (a thinking block is hidden the same way).
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const props = e.props as { text: string }
    if (!/[-_]IM_END-/i.test(props.text)) return next(e)
    return next({ ...e, props: { ...e.props, text: stripIM(props.text) } })
  })
}
