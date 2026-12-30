import { atom, derive, read, update } from 'claude-code'
import type { Register, EngineInterface } from 'claude-code'
import type { Usage, Limit } from '../types'

const fmt = (n: number) =>
  n >= 1_000_000
    ? `${Math.round(n / 10_000) / 100}M`
    : n >= 1_000
    ? Math.round(n / 100) / 10 >= 1000
      ? '1M'
      : `${Math.round(n / 100) / 10}k`
    : `${n}`

const usageAtom = atom({ plugin: 'statusline', key: 'usage' } as const, null)
// the account's rate-limit windows (five_hour / seven_day): empty off an Anthropic subscription
const limitsAtom = atom({ plugin: 'statusline', key: 'limits' } as const, [] as Limit[])
// the current model's title (the router's model name, or a Claude id made readable)
const modelAtom = atom({ plugin: 'statusline', key: 'model' } as const, null as string | null)
// One value for the line: the drawing hooks read it (which subscribes them to all four atoms) and
// compose the text under the person's statusline.json choices.
// the reasoning effort of the last main-thread step (a level string), null for a model that takes none
const effortAtom = atom({ plugin: 'statusline', key: 'effort' } as const, null as string | null)
const viewValue = derive([usageAtom, limitsAtom, modelAtom, effortAtom], (usage, limits, model, effort) => ({ usage, limits, model, effort }))

// ~/.ccfg/statusline.json - written by ccfg's Extra → statusline screen, read here by
// mtime on every draw, so a change lands without restarting Claude Code. STATUSLINE_FILE (env)
// points it elsewhere for tests. A missing file / key means the default: everything on.
type WindowPick = 'five_hour' | 'seven_day' | 'both'
type Line = { context: boolean; usage: boolean; usageWindow: WindowPick; model: boolean; effort: boolean; hideHints: boolean }
const DEFAULT_LINE: Line = { context: true, usage: true, usageWindow: 'five_hour', model: true, effort: true, hideHints: false }
let line: Line = DEFAULT_LINE
let lineSeen = -1

// $.env.get takes a literal name (the engine lists the variables a module reads), so each one
// is spelled out at its call site; this only unwraps the answer.
const envVal = (v: string | { value?: string } | undefined): string => (typeof v === 'string' ? v : v?.value) || ''

// A draw happens on every keystroke / spinner tick, so a draw does NO file reads: the config (statusline.json,
// router.json, router.active, settings.json) is loaded once, and a 500 ms poll (`pollConfig`, below) re-reads
// what changed by mtime and asks for a redraw. A toggle in ccfg therefore lands within the poll period, with
// no keystroke needed, and the draw path stays free of host calls. Each loader below runs one at a time: a
// caller that arrives while it reads waits for that read. They are spelled out one by one: the engine follows
// `$` only into plain function declarations, so a generic wrapper that takes the reader is refused.
const POLL_MS = 500
// the home directory: HOME, else USERPROFILE (Windows). Either variable may be absent (the read then
// rejects), which must read as "not set", never as a failure of the whole load.
let homeDir: string | null = null
const homeOf = async ($: EngineInterface): Promise<string> => {
  if (homeDir) return homeDir
  const h =
    envVal(await $.env.get('HOME').catch(() => undefined)) ||
    envVal(await $.env.get('USERPROFILE').catch(() => undefined))
  if (h) homeDir = h
  return h
}

// ccfg's data folder: CCFG_DATA_DIR (the same override ccfg itself honours), else ~/.ccfg
let ccfgDirCache: string | null = null
const ccfgDir = async ($: EngineInterface): Promise<string> => {
  if (ccfgDirCache) return ccfgDirCache
  const o = envVal(await $.env.get('CCFG_DATA_DIR').catch(() => undefined)).trim()
  if (o) return (ccfgDirCache = o.replace(/\\/g, '/').replace(/\/+$/, ''))
  const h = await homeOf($)
  if (!h) return ''
  return (ccfgDirCache = `${h}/.ccfg`)
}

let linePath: string | null = null
const readLine = async ($: EngineInterface): Promise<Line> => {
  try {
    let path = linePath
    if (!path) {
      path = envVal(await $.env.get('STATUSLINE_FILE').catch(() => undefined))
      if (!path) {
        const dir = await ccfgDir($)
        if (!dir) return line
        path = `${dir}/statusline.json`
      }
      linePath = path
    }
    const st = await $.fs.stat(path)
    if (lineSeen === st.mtimeMs) return line
    lineSeen = st.mtimeMs
    const j = JSON.parse(await $.fs.read(path)) as Partial<Line>
    line = {
      context: j.context !== false,
      usage: j.usage !== false,
      usageWindow: j.usageWindow === 'seven_day' || j.usageWindow === 'both' ? j.usageWindow : 'five_hour',
      model: j.model !== false,
      effort: j.effort !== false,
      hideHints: j.hideHints === true,
    }
  } catch {
    line = DEFAULT_LINE // no file / unreadable: everything on
    lineSeen = -1
  }
  return line
}

let lineFlight: Promise<Line> | null = null
const loadLine = async ($: EngineInterface): Promise<Line> => {
  if (lineFlight) return lineFlight
  lineFlight = readLine($).finally(() => {
    lineFlight = null
  })
  return lineFlight
}

const WIN_LABEL: { [kind: string]: string } = { five_hour: '5h', seven_day: '7d' }
const usageText = (limits: Limit[], l: Line): string | null => {
  const want = l.usageWindow === 'both' ? ['five_hour', 'seven_day'] : [l.usageWindow]
  const parts: string[] = []
  for (const k of want) {
    const w = limits.find((x) => x.kind === k)
    // a window whose reset time has passed describes the last one: its figure is stale until the next reading
    const reset = w?.resetsAt ? Date.parse(w.resetsAt) : NaN
    if (w && !(reset <= Date.now())) parts.push(`${WIN_LABEL[k]} ${Math.round(w.percentUsed)}%`)
  }
  return parts.length ? parts.join(', ') : null
}

// The engine's key hints on the line (`esc to interrupt`, `ctrl+c to copy`, `shift+click to native select`,
// `? for shortcuts`, `(shift+tab to cycle)`) cut out of its text; the rest - the permission mode, a notice - stays.
const KEY = String.raw`(?:(?:shift|ctrl|alt|cmd|opt|meta)\+\S+|\S+\+click|esc|tab|enter|return|space|\?|[←→↑↓])`
const PAREN_HINT = new RegExp(String.raw`\s*\(\s*${KEY}\s[^()]*\)`, 'gi')
const SEG_HINT = new RegExp(String.raw`^${KEY}\s.*\b(?:to|for)\b`, 'i')
// The engine's clickable footer pills: `1 shell`, `2 shells`, `3 agents`, `1 task` ...
const PILL = /\b\d+\s+(?:local\s+)?(?:shells?|agents?|tasks?|bash|monitors?|teammates?|workflows?)\b/i
const stripHints = (hint: string): string =>
  hint
    .replace(PAREN_HINT, '')
    .split('·')
    .map((x) => x.trim())
    .filter((x) => x && !SEG_HINT.test(x))
    .join(' · ')

// The effort level as drawn: a symbol, then the name (`◐ Medium`). A level outside the five is not drawn.
const EFFORT: { [level: string]: string } = {
  max: '◈ Max',
  xhigh: '◉ xHigh',
  high: '● High',
  medium: '◐ Medium',
  low: '○ Low',
}
const effortText = (v: View, l: Line): string | null => (l.effort && v.effort ? EFFORT[v.effort] ?? null : null)

type View = { usage: Usage | null; limits: Limit[]; model: string | null; effort: string | null }
// Terminal: `(12.3k/200k · 5h 23%) | Sonnet 5.5 · ◐ Medium` - context and usage share the brackets (· divider),
// the model title sits after them (| divider), the effort follows the title (· divider). Off parts drop out,
// an empty line is null.
const tailOf = (v: View, l: Line, routerOn: boolean): string | null => {
  const inner: string[] = []
  if (l.context && v.usage) inner.push(`${fmt(v.usage.used)}/${fmt(v.usage.window)}`)
  // a model that goes through the router talks to another provider: the Anthropic subscription is not in play
  const u = l.usage && !routerOn ? usageText(v.limits, l) : null
  if (u) inner.push(u)
  const parts: string[] = []
  if (inner.length) parts.push(`(${inner.join(' · ')})`)
  const tail = [l.model && v.model ? v.model : null, effortText(v, l)].filter((x): x is string => !!x)
  if (tail.length) parts.push(tail.join(' · '))
  return parts.length ? parts.join(' | ') : null
}
// Desktop: the footer's mode labels join bare words with ` & `, so each figure is its own label.
const labelsOf = (v: View, l: Line, routerOn: boolean): string[] => {
  const out: string[] = []
  if (l.context && v.usage) out.push(`context ${fmt(v.usage.used)}/${fmt(v.usage.window)}`)
  const u = l.usage && !routerOn ? usageText(v.limits, l) : null
  if (u) out.push(`usage ${u}`)
  if (l.model && v.model) out.push(v.model)
  const ef = effortText(v, l)
  if (ef) out.push(ef)
  return out
}

const MAX = 100_000
const est = (chars: number) => Math.ceil(chars / 4)
// Refresh gate step: 1k tokens, coarser than the displayed 0.1k, so mid-stream
// writes are rarer; snaps (seed, measure, stop chunk) stay exact.
const TICK = 1_000
const displayOf = (n: number) => Math.round(n / TICK)

type Provider = {
  id: string
  name?: string
  models?: { model?: string; sonnet?: string; opus?: string; fable?: string; haiku?: string }
  contexts?: { [model: string]: string }
  probed?: { [model: string]: string }
}
type RouterCfg = {
  enabled?: boolean
  port?: number
  token?: string
  scaleUsage?: boolean
  active?: string
  maxContext?: number
  systemPrompt?: { enabled?: boolean; useLean?: boolean; custom?: string }
  /** mixed mode: a bare Claude name goes to Anthropic on the user's login (the router's own rule, mirrored) */
  claudePassthrough?: boolean
  desktop?: { enabled?: boolean; aliases?: { id: string; ids?: string[]; provider: string; model: string }[] }
  providers?: Provider[]
}

const ctxKey = (m: string) => m.trim().replace(/\[1m\]$/i, '').toLowerCase()

const acwNum = (value: unknown): number => {
  if (typeof value === 'string') {
    const match = /^\s*(\d+(?:\.\d+)?)\s*([km])?\s*$/i.exec(value)
    if (!match) return 0
    value = Number(match[1]) * (/k/i.test(match[2] ?? '') ? 1e3 : /m/i.test(match[2] ?? '') ? 1e6 : 1)
  }
  const n = Number(value)
  return Number.isFinite(n) && n >= 100_000 ? Math.floor(n) : 0
}

// Fold a model name for tag matching: drop the provider prefix and the
// `[1m]` beta suffix the engine may have applied on either side.
const normModel = (m: string) => {
  const comma = m.indexOf(',')
  return ctxKey(comma >= 0 ? m.slice(comma + 1) : m)
}

// manual rows win, then the fold-insensitive row, then the provider's single
// agreed value (mirrors the router's manualContext); probed fills the rest.
const windowOf = (p: Provider, name: string): number => {
  const ctx = p.contexts ?? {}
  const exact = Number(ctx[name])
  if (exact > 0) return exact
  const want = ctxKey(name)
  let best = 0
  for (const [k, v] of Object.entries(ctx)) {
    if (ctxKey(k) === want && Number(v) > 0) best = Number(v)
  }
  if (best) return best
  const vals = [...new Set(Object.values(ctx).map(Number).filter((n) => n > 0))]
  if (vals.length === 1) best = vals[0] ?? 0
  if (best) return best
  const probed = p.probed ?? {}
  const pExact = Number(probed[name])
  if (pExact > 0) return pExact
  for (const [k, v] of Object.entries(probed)) if (ctxKey(k) === want && Number(v) > 0) return Number(v)
  return 0
}

const ALIASES = ['sonnet', 'opus', 'fable', 'haiku'] as const
const namesOf = (p: Provider): string[] => {
  const m = p.models ?? {}
  return [m.model, m.sonnet, m.opus, m.fable, m.haiku].filter((x): x is string => !!x)
}

const isBgCall = (c: RouterCfg | null, model: string): boolean => {
  if (!c || !c.enabled) return false
  if (c.claudePassthrough && normMain(model) === mainModel) return false
  const raw = model.trim().replace(/\[1m\]$/i, '')
  const comma = raw.indexOf(',')
  if (comma > 0) return raw.slice(comma + 1).trim().toLowerCase() === 'haiku'
  const lower = raw.toLowerCase()
  return lower === 'haiku' || (lower.startsWith('claude') && lower.includes('haiku'))
}

const targetOf = (c: RouterCfg | null, model: string): { p: Provider; name: string } | null => {
  if (!c || !c.enabled) return null
  const ps = c.providers ?? []
  const raw = model.trim().replace(/\[1m\]$/i, '')
  const comma = raw.indexOf(',')
  // `provider,`: its provider decides the target - never the last chosen one (actId). Before the
  // pick lands (the first draw after a switch) actId still names the old provider, and a fallback
  // there priced the fill against the wrong window. A name the provider has no row of yet resolves
  // to its first listed model (the router resolves it the same way), keeping the picked provider.
  if (comma > 0) {
    const pid = raw.slice(0, comma).trim().toLowerCase()
    const p = ps.find((x) => x.id.toLowerCase() === pid || (x.name ?? '').toLowerCase() === pid)
    if (p) return { p, name: raw.slice(comma + 1).trim() || namesOf(p)[0] || '' }
  }
  const lower = raw.toLowerCase()
  const al = c.desktop?.aliases?.find((a) =>
    [a.id ?? '', ...(Array.isArray(a.ids) ? a.ids : [])].some((id) =>
      (id ?? '').trim().replace(/\[1m\]$/i, '').toLowerCase() === lower,
    ),
  )
  if (al && al.model.trim()) {
    const ap = ps.find((x) => x.id === al.provider)
    if (ap) return { p: ap, name: al.model.trim() }
  }
  // mixed mode: the router passes a bare Claude name to Anthropic untouched - no provider, no scaling,
  // no real window of ours; a background haiku does so only while the last chosen model was a Claude one
  if (c.claudePassthrough && !raw.includes(',') && (lower.startsWith('claude') || ALIASES.some((k) => lower === k))) {
    if (!lower.includes('haiku') || actId === '' || actId === '@anthropic' || lower === mainModel) return null
  }
  const fb = ps.find((x) => x.id === actId) ?? ps.find((x) => x.id === c.active) ?? ps[0]
  if (!fb) return null
  const isClaude = lower.startsWith('claude') || ALIASES.some((k) => lower === k)
  if (!isClaude && lower) {
    const owners = ps.filter((x) => namesOf(x).includes(raw))
    return { p: owners.find((x) => x.id === fb.id) ?? owners[0] ?? fb, name: raw }
  }
  const fm = fb.models ?? {}
  const fam = ALIASES.find((k) => lower.includes(k))
  return { p: fb, name: (fam ? fm[fam] : '') || namesOf(fb)[0] || raw }
}

// The session's own model (what /model picked), lowercased and without the [1m] suffix: a Haiku that is
// the main model is not a background call, in the router's passthrough rule and in isBgCall below.
let mainModel = ''
const normMain = (m: string) => m.trim().replace(/\[1m\]$/i, '').toLowerCase()

let cfg: RouterCfg | null = null
let cfgSeen = -1
let actId = ''
let actSeen = -1
type ProbedData = Record<string, Record<string, string>>
let probedData: ProbedData = {}
let probedSeen = -1

const readProbed = async ($: EngineInterface, dir: string): Promise<void> => {
  const path = `${dir}/data/probed.json`
  let st: { mtimeMs: number }
  try {
    st = await $.fs.stat(path)
  } catch {
    // A missing probe file means there are no learned windows; do not keep stale ones.
    probedSeen = -1
    probedData = {}
    return
  }
  if (probedSeen === st.mtimeMs) return
  try {
    const parsed = JSON.parse(await $.fs.read(path))
    const next: ProbedData = {}
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [id, rows] of Object.entries(parsed)) {
        if (!rows || typeof rows !== 'object' || Array.isArray(rows)) continue
        const clean: Record<string, string> = {}
        for (const [model, value] of Object.entries(rows as Record<string, unknown>)) {
          const n = Number(value)
          if (model && Number.isFinite(n) && n > 0) clean[model] = String(Math.floor(n))
        }
        if (Object.keys(clean).length) next[id] = clean
      }
    }
    probedData = next
    probedSeen = st.mtimeMs
  } catch {
    // Keep the last good probe data during a transient read/parse failure.
    probedSeen = -1
  }
}

const withProbed = (base: RouterCfg | null): RouterCfg | null => {
  if (!base) return base
  return {
    ...base,
    providers: (base.providers ?? []).map((p) => ({
      ...p,
      // The separate probe file wins, just as it does in the router's loadRouter().
      probed: probedData[p.id] ?? p.probed,
    })),
  }
}

const readRouter = async ($: EngineInterface): Promise<RouterCfg | null> => {
  try {
    const dir = await ccfgDir($)
    if (!dir) return cfg
    try {
      const act = `${dir}/data/router.active`
      const ast = await $.fs.stat(act)
      if (actSeen !== ast.mtimeMs) {
        actSeen = ast.mtimeMs
        actId = (await $.fs.read(act)).trim()
      }
    } catch {
      actSeen = -1
      actId = ''
    }
    await readProbed($, dir)
    const path = `${dir}/router.json`
    const st = await $.fs.stat(path)
    if (cfgSeen !== st.mtimeMs) {
      cfgSeen = st.mtimeMs
      cfg = JSON.parse(await $.fs.read(path)) as RouterCfg
    }
    return withProbed(cfg)
  } catch {
    // A read that fails (ccfg replacing the file just now: the rename briefly hides it on Windows, or a
    // half-written copy) is not "the router is gone": keep the last good config, or the title would
    // drop to the raw model id until the next read. Looked at again on the next draw.
    cfgSeen = -1
    return withProbed(cfg)
  }
}
let routerFlight: Promise<RouterCfg | null> | null = null
const loadRouter = async ($: EngineInterface): Promise<RouterCfg | null> => {
  if (routerFlight) return routerFlight
  routerFlight = readRouter($).finally(() => {
    routerFlight = null
  })
  return routerFlight
}

// Mixed mode: this model goes to Anthropic untouched, so none of the router's figures (record, window,
// scale) describe it - the engine's own window and usage are the truth.
const passing = (c: RouterCfg | null, model: string): boolean =>
  !!c && c.enabled === true && c.claudePassthrough === true && model.trim() !== '' && targetOf(c, model) === null

const compactFor = (model: string, t: { p: Provider; name: string }): number => {
  for (const name of [model, `${t.p.id},${t.name}`]) {
    const n = compactModels[ctxKey(name)]
    if (n) return n
  }
  return compactGlobal
}

const kOf = (c: RouterCfg | null, model: string): number => {
  if (!c || !c.enabled || !c.scaleUsage) return 1
  const t = targetOf(c, model)
  if (!t) return 1
  const raw = windowOf(t.p, t.name)
  const cap = c.maxContext ?? 0
  const w = cap > 0 ? (raw > 0 ? Math.min(raw, cap) : cap) : raw
  if (w <= 0) return 1
  // Our reading of the native window Claude Code assumed: the [1m] suffix in the
  // name. A 1M arriving as the context-1m beta header (no suffix) reads 200k here -
  // the /v1/context record carries the scale the router really applied and wins
  // over this (turn.step takes curK off it), so this is the no-record fallback.
  const native = /\[1m\]\s*$/i.test(model) ? 1_000_000 : 200_000
  const compact = compactFor(model, t)
  // Keep the fallback identical to the router's scaleFor(), including auto-compact.
  return compact > 0 && compact < native ? compact / Math.min(compact, w) : native / w
}

type Served = {
  seq: number
  at: number
  incoming: string
  provider: string
  model: string
  window: number
  scale: number
  estimate: number
  estimate_raw?: number
  usage: { input_tokens: number; output_tokens: number } | null
  done: boolean
}

const contextPeek = async ($: EngineInterface, c: RouterCfg | null): Promise<Served | null> => {
  if (!c || !c.enabled || !c.token) return null
  try {
    const r = await $.http.fetch(
      `http://127.0.0.1:${c.port || 3456}/v1/context`,
      { headers: { authorization: `Bearer ${c.token}` } },
    )
    if (!r.ok) return null
    return (JSON.parse(r.text) as { served: Served | null }).served ?? null
  } catch {
    return null
  }
}

const realWin = (c: RouterCfg | null, model: string): number => {
  const t = targetOf(c, model)
  if (!t || !c) return 0
  const raw = windowOf(t.p, t.name)
  const cap = c.maxContext ?? 0
  return cap > 0 ? (raw > 0 ? Math.min(raw, cap) : cap) : raw
}

const sizeOf = (v: unknown, left: number): number => {
  if (left <= 0) return 0
  if (typeof v === 'string') return Math.min(v.length + 2, left)
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return Math.min(String(v).length, left)
  if (typeof v !== 'object') return 0
  const items = Array.isArray(v) ? v : Object.values(v)
  const names: string[] | null = Array.isArray(v) ? null : Object.keys(v)
  let sum = 2
  for (let i = 0; i < items.length; i++) {
    if (i) sum += 1
    if (names) sum += (names[i]?.length ?? 0) + 3
    sum += sizeOf(items[i], left - sum)
  }
  return Math.min(sum, left)
}

const ratioIn = new Map<string, number>()
const ratioOut = new Map<string, number>()
const learn = (m: Map<string, number>, key: string, est: number, real: number) => {
  if (!key || !(est > 100) || !(real > 0)) return
  const obs = Math.min(5, Math.max(0.02, real / est)) // floor 0.02: see the router's learnFactor
  m.set(key, obs * 0.7 + (m.get(key) ?? 1) * 0.3)
}

let win = 0
let base = 0
// The fill added since the last snap, split by where it is bound to join the
// model's context: streamed response text rides the output ratio, prompts and
// tool results the input ratio (they land in the next request's input).
let accIn = 0
let accOut = 0
let curRin = 1
let curRout = 1
let shown = -1
// The router's scale for the session's current model: what the router multiplies
// real tokens by to land its figures on Claude Code's meter. Every figure that
// arrives on Claude Code's scale (the stop chunk, session.measure) is divided back
// by curK, our own char estimates ride the learned factors above — everything
// in `base`, in `accIn`/`accOut` after the factors, and everything drawn, rides real units.
let curK = 1
// Epoch of the last /v1/context record consumed by a snap.
let seenAt = 0
// Its arrival sequence: (at, seq) together are a total order, Date.now() alone
// can tie on the millisecond and then a newer record looks older than consumed.
let seenSeq = 0
// The model the last step named, so a measure can price the real window without
// one.
let lastModel = ""

// The /model list's own names: ccfg writes each router row into settings.json's modelPicker with a label
// (`{ model: "local,qwen3.8-flash-next", label: "qwen4exp" }`), and that label is the model's title.
let pickLabels: { [model: string]: string } = {}
// the same labels by the model's own name (no provider), where that name is unambiguous: the name the
// session/step reports does not always carry the `provider,` prefix of the /model row
let bareLabels: { [name: string]: string } = {}
let pickSeen = -1
// The effort the person saved per model (settings.json `modelSettings[model].effortLevel`, what /effort
// writes) and the top-level `effortLevel`: the line shows it from the first draw of a session, long before
// any request tells the effort it really asked for. Keys are folded like ctxKey (no [1m], lower case).
let effortModels: { [model: string]: string } = {}
let effortTop = ''
let compactModels: Record<string, number> = {}
let compactGlobal = 0
const readPickLabels = async ($: EngineInterface): Promise<void> => {
  try {
    const h = await homeOf($)
    if (!h) return
    const path = `${h}/.claude/settings.json`
    const st = await $.fs.stat(path)
    if (pickSeen === st.mtimeMs) return
    pickSeen = st.mtimeMs
    const j = JSON.parse(await $.fs.read(path)) as {
      modelPicker?: { options?: { model?: string; label?: string }[] }
      modelSettings?: {
        [model: string]: { effortLevel?: unknown; autoCompactWindow?: unknown } | null
      }
      effortLevel?: unknown
      autoCompactWindow?: unknown
      env?: { CLAUDE_CODE_AUTO_COMPACT_WINDOW?: unknown }
    }
    const ef: { [model: string]: string } = {}
    for (const [k, v] of Object.entries(j.modelSettings ?? {})) {
      const lv = typeof v?.effortLevel === 'string' ? v.effortLevel.trim().toLowerCase() : ''
      if (lv in EFFORT) ef[ctxKey(k)] = lv
    }
    effortModels = ef
    const top = typeof j.effortLevel === 'string' ? j.effortLevel.trim().toLowerCase() : ''
    effortTop = top in EFFORT ? top : ''
    const compact: Record<string, number> = {}
    for (const [k, v] of Object.entries(j.modelSettings ?? {})) {
      const n = acwNum(v?.autoCompactWindow)
      if (n) compact[ctxKey(k)] = n
    }
    compactModels = compact
    compactGlobal = acwNum(j.autoCompactWindow) || acwNum(j.env?.CLAUDE_CODE_AUTO_COMPACT_WINDOW)
    const next: { [model: string]: string } = {}
    const bare: { [name: string]: string | null } = {}
    for (const o of j.modelPicker?.options ?? []) {
      if (o && typeof o.model === 'string' && typeof o.label === 'string' && o.label.trim()) {
        const key = o.model.trim().replace(/\[1m\]$/i, '').toLowerCase()
        next[key] = o.label.trim()
        const b = normModel(key)
        bare[b] = b in bare && bare[b] !== o.label.trim() ? null : o.label.trim()
      }
    }
    pickLabels = next
    bareLabels = {}
    for (const [k, v] of Object.entries(bare)) if (v) bareLabels[k] = v
  } catch {
    // unreadable right now (mid-write): keep the labels we have
    pickSeen = -1
  }
}

let pickFlight: Promise<void> | null = null
const loadPickLabels = async ($: EngineInterface): Promise<void> => {
  if (pickFlight) return pickFlight
  pickFlight = readPickLabels($).finally(() => {
    pickFlight = null
  })
  return pickFlight
}

// The draw path's entry: everything loaded once (concurrent first draws share the one load), then only the
// module variables are read. The poll keeps them current.
let configReady: Promise<void> | null = null
const ensureConfig = async ($: EngineInterface): Promise<void> => {
  if (!configReady) {
    configReady = (async () => {
      await loadLine($)
      await loadRouter($)
      await loadPickLabels($)
    })().catch(() => {
      configReady = null // try again on the next draw
    })
  }
  return configReady
}

// What the poll compares: a changed key means a file changed.
const configKey = () => `${lineSeen}|${cfgSeen}|${pickSeen}|${actSeen}|${probedSeen}`
let polling = false
const pollConfig = async ($: EngineInterface): Promise<void> => {
  if (polling || !configReady) return
  polling = true
  try {
    const before = configKey()
    await loadLine($)
    await loadRouter($)
    await loadPickLabels($)
    // the engine reuses a drawn answer until its props change: ask for the redraw ourselves
    if (configKey() !== before) $.ui.invalidate('ui.render')
  } catch {
    // the next period tries again
  } finally {
    polling = false
  }
}
let pollTimer: { cancel: () => void } | null = null

const FAMILY: { [k: string]: string } = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable' }
// A Claude id made readable: `claude-sonnet-5-5` / `claude-opus-4-1-20250805` / `claude-3-5-sonnet-20241022`
// / `sonnet` -> `Sonnet 5.5` / `Opus 4.1` / `Sonnet 3.5` / `Sonnet`. The engine hands a plugin no display
// name for a model, so this is derived from the id; an id it cannot read is shown as it is.
const claudeTitle = (raw: string): string => {
  const id = raw.trim().toLowerCase().replace(/^(?:[a-z]+\.)?anthropic\./, '')
  const fam = FAMILY[id]
  if (fam) return fam
  if (id === 'opusplan') return 'Opus Plan'
  let m = /^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:-v\d+(?::\d+)?)?$/.exec(id)
  if (m) return `${FAMILY[m[1] as string]} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
  m = /^claude-(\d+)(?:-(\d{1,2}))?-(opus|sonnet|haiku|fable)(?:-\d{8})?$/.exec(id)
  if (m) return `${FAMILY[m[3] as string]} ${m[1]}${m[2] ? `.${m[2]}` : ''}`
  return raw.trim()
}

// The title of the model a session names: through the router, the model the router resolves it
// to (its own name, no provider prefix); otherwise the Claude id made readable (+ the 1M suffix).
const titleOf = (c: RouterCfg | null, model: string): string | null => {
  if (!model.trim()) return null
  const t = c && c.enabled ? targetOf(c, model) : null
  // the /model row's label first: by the pair the router resolves to, by the name asked for, then by
  // the model's own name. Only ccfg's router rows carry labels, so a hit is right even when the
  // router config could not be read this draw.
  const label =
    (t && t.name ? pickLabels[`${t.p.id},${t.name}`.toLowerCase()] : undefined) ??
    pickLabels[normMain(model)] ??
    bareLabels[normModel(model)] ??
    (t && t.name ? bareLabels[ctxKey(t.name)] : undefined)
  if (label) return label
  if (t && t.name) return t.name
  const big = /\[1m\]\s*$/i.test(model) ? ' (1M)' : ''
  return claudeTitle(model.replace(/\[1m\]\s*$/i, '')) + big
}

const LIMIT_KINDS = ['five_hour', 'seven_day']
let limitsKey = '[]'
// Only the subscription's windows count (a gateway's spend_limit is not the Anthropic plan).
// An unchanged reading writes nothing, so the line is not redrawn for it.
const setLimits = async ($: EngineInterface, rl: readonly Limit[] | undefined) => {
  const next = (Array.isArray(rl) ? rl : []).filter((x) => LIMIT_KINDS.includes(x.kind))
  const key = JSON.stringify(next.map((x) => [x.kind, x.percentUsed]))
  if (key === limitsKey) return
  limitsKey = key
  await update($, limitsAtom, () => next)
}

let modelKey: string | null = null
// The model the session names now: whether it goes THROUGH the router decides if the Anthropic
// subscription's usage means anything (a Claude model in mixed mode does not go through it).
let curModel = ''
const isRouted = (c: RouterCfg | null, model = curModel): boolean => !!c && c.enabled === true && model !== '' && targetOf(c, model) !== null
const setModel = async ($: EngineInterface, c: RouterCfg | null, model: string) => {
  curModel = model
  await loadPickLabels($)
  const title = titleOf(c, model)
  if (title === modelKey) return
  modelKey = title
  await update($, modelAtom, () => title)
}

// Only a level string is drawn: a number (a raw budget) or no effort at all (a model that takes none) clears it.
let effortKey: string | null = null
const setEffort = async ($: EngineInterface, effort: string | number | undefined) => {
  const next = typeof effort === 'string' && effort in EFFORT ? effort : null
  if (next === effortKey) return
  effortKey = next
  await update($, effortAtom, () => next)
}
// The engine keeps the session's active effort level in CLAUDE_EFFORT, exposed to every hook. The atom
// is written at each step (turn.step carries the level the request really asked for); a draw reads the
// env too, so a change between turns lands on the line before its first request runs. `auto` / `unset`
// (the engine sends no effort) read as none: the atom keeps the step's word until one says otherwise.
let effortSeen: string | null = null
const effortFromEnv = async ($: EngineInterface): Promise<string | null> => {
  try {
    const v = await $.env.get('CLAUDE_EFFORT').catch(() => undefined)
    const s = envVal(v).trim().toLowerCase() || ''
    if (s === effortSeen) return effortKey
    effortSeen = s
    if (!s || !(s in EFFORT)) return effortKey
    await setEffort($, s)
    return effortKey
  } catch {
    return effortKey // no reading: the last level stands
  }
}

// The level the person saved for this model, before any step has run: the model's own row in
// `modelSettings`, a bare family alias (`sonnet`) read as the one Claude row of that family, else the
// top-level `effortLevel`. CLAUDE_CODE_EFFORT_LEVEL (env / settings env) is the person's override and
// wins; `auto` / `unset` mean the engine sends none, which reads as no level. null = nothing saved.
const savedEffort = (model: string): string | null => {
  const key = ctxKey(model)
  if (effortModels[key]) return effortModels[key] as string
  const fam = FAMILY[key]
  if (fam) {
    const hits = Object.keys(effortModels).filter((k) => k.startsWith(`claude-${key}-`)).sort()
    if (hits.length) return effortModels[hits[hits.length - 1] as string] as string
  }
  return effortTop || null
}
const startEffort = async ($: EngineInterface, model: string): Promise<string | null> => {
  try {
    const v = envVal(await $.env.get('CLAUDE_CODE_EFFORT_LEVEL').catch(() => undefined)).trim().toLowerCase()
    if (v === 'auto' || v === 'unset') return null
    if (v in EFFORT) return v
  } catch {
    // no reading of the override: the saved level stands
  }
  return savedEffort(model)
}

// The engine's own estimate over every category (system prompt, tool schemas, memory files, skills, messages)
// as the fill, on Claude Code's scale and never through the router's - so it is not divided by k, only turned into the
// provider's real tokens by the learned chars→tokens factor. Used at the session's start and right after a compaction.
type Breakdown = { totalTokens: number; categories: readonly { name: string; kind: string; tokens: number }[] }
const breakdownBase = (c: RouterCfg | null, bd: Breakdown): number => {
  let out = Math.round(bd.totalTokens * curRin)
  // The router replaces the system prompt with its own text, so the engine's System prompt category prices a
  // prompt the provider never sees. Swap it for our estimate of the router's text, in real units — Lean is covered
  // too: applying Lean stores its text into custom, and promptToSend sends custom (useLean only labels it), so the
  // condition is "enabled and a saved text".
  const sp = c?.systemPrompt
  const spCustom = (sp?.custom ?? '').trim()
  if (c && c.enabled && sp?.enabled && spCustom) {
    const sysRow = bd.categories.find((r) => /system prompt/i.test(r.name) && r.kind === 'used')
    out = Math.round((bd.totalTokens - (sysRow?.tokens ?? 0)) * curRin) + Math.round(est(spCustom.length) * curRin)
  }
  return out
}

const writeNow = ($: EngineInterface, snap: boolean) => {
  const used = base + Math.round(accOut * curRout + accIn * curRin)
  if (!snap && displayOf(used) === displayOf(shown)) {
    return undefined
  }
  shown = used
  // A fill never reads past its window: an estimate that overshoots (before the step's own figures land,
  // or while a compaction is running) would draw `294.5k/200k` of a model that is at 97%.
  const drawn = win > 0 ? Math.min(used, win) : used
  return update($, usageAtom, () => ({ window: win, used: drawn }))
}

// The /model pick (or Alt+P) lands in the session at once, but no step runs until the next prompt. The
// drawing hooks ask the session for its model on every draw and show the pick right there: its title and
// the window the fill is measured against. Drawing is pure - state (the atoms) cannot be written from a
// render hook - so this only computes; the next step writes the atoms as usual. Plain module variables
// (the model the figures follow, the window, the scale) are not state and follow the pick at once.
type Live = { model: string; title: string | null; window: number }
// the answer for the last pick, kept while nothing it was computed from has changed: every draw asks
let liveKey = ''
let liveCache: Live | null = null
const liveModel = async ($: EngineInterface, c: RouterCfg | null): Promise<Live | null> => {
  const m = await $.session.model().catch(() => '')
  if (!m || m === curModel) return null
  const key = `${m}|${cfgSeen}|${pickSeen}|${actId}`
  if (key === liveKey && liveCache) return liveCache
  mainModel = normMain(m)
  lastModel = m
  const pass = passing(c, m)
  const w = pass ? await $.session.usage().then((x) => x.context.window).catch(() => 0) : realWin(c, m)
  if (w > 0) {
    win = w
    curK = pass ? 1 : kOf(c, m)
  }
  // the learned chars→tokens factors for the picked model's target: a measure that lands before the
  // next step prices its fill with these (the old model's factors left over would price it wrong)
  const tgt = targetOf(c, m)
  const tkey = tgt ? `${tgt.p.id},${ctxKey(tgt.name)}` : ''
  curRin = tkey ? ratioIn.get(tkey) ?? 1 : 1
  curRout = tkey ? ratioOut.get(tkey) ?? 1 : 1
  liveKey = key
  liveCache = { model: m, title: titleOf(c, m), window: w }
  return liveCache
}

// the view the line draws: the atoms' figures, with the model and window of a pick no step has seen yet
const viewOf = async ($: EngineInterface, c: RouterCfg | null) => {
  const v = await read($, viewValue)
  const live = await liveModel($, c).catch(() => null)
  // the effort: the atom carries the step's level; between turns a change lands from the engine's
  // own reading of the session (CLAUDE_EFFORT) before the next step runs
  const effort = (await effortFromEnv($)) ?? v.effort
  const base = { ...v, effort }
  if (!live) return { view: base, model: curModel }
  // a pick no step has seen yet: the level saved for it (the next step's own word replaces it)
  const picked = savedEffort(live.model)
  return {
    view: {
      ...base,
      effort: picked ?? base.effort,
      model: live.title,
      usage: v.usage && live.window > 0 ? { ...v.usage, window: live.window } : v.usage,
    },
    model: live.model,
  }
}

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await ensureConfig($)
    if (!pollTimer) {
      try {
        pollTimer = $.clock.every(POLL_MS, () => pollConfig($))
      } catch {
        // no clock: the config is read at each step instead
      }
    }
    try {
      const known = await $.session.usage({ breakdown: 'summary' })
      const c0 = await loadRouter($)
      await setLimits($, known.rateLimits)
      const m0 = known.context.breakdown?.model || (await $.session.model().catch(() => ''))
      mainModel = normMain(m0)
      await setModel($, c0, m0)
      await setEffort($, (await startEffort($, m0)) ?? undefined).catch(() => {}) // shown from the first draw, before any request
      lastModel = m0 // a measure before the first step prices this model, not the router's fallback
      const rw0 = realWin(c0, m0)
      win = rw0 > 0 ? rw0 : known.context.window
      // The engine's fill figures ride whatever scale the router put on them
      // (the meter's numbers are the router's Claude-scale output); back out
      // by k so base counts real tokens.
      curK = kOf(c0, m0)
      // The learned chars→tokens factors for the session's model (a fresh
      // process starts them at 1; seeds of engine figures are real units
      // already, only estimate seeds ride a ratio).
      const stgt = targetOf(c0, m0)
      const skey = stgt ? `${stgt.p.id},${ctxKey(stgt.name)}` : ''
      curRin = skey ? ratioIn.get(skey) ?? 1 : 1
      curRout = skey ? ratioOut.get(skey) ?? 1 : 1
      // A step may snap only to a /v1/context record written while this session
      // runs; records from an earlier one (the same model, another conversation)
      // must not seed a snap before this session's first request lands.
      seenAt = known.startedAt
      if (known.context.tokens !== undefined) {
        base = Math.round(known.context.tokens / curK)
      } else if (known.context.breakdown) {
        // The engine's own estimate over every category — the system prompt,
        // tool schemas, memory files, skills, messages — the true fill, not
        // just what the transcript holds. `summary` computes it locally, on
        // Claude Code's scale.
        //
        // It never rode the router's scale (it is not an API figure), so it is
        // not divided back by k: dividing it is what put a 393216-window model's
        // fresh session at 412k of 393k (k = 200000/393216 = 0.509, and
        // totalTokens/0.509 inflates the seed past the window it prices).
        // Claude-tokenizer units become the provider's real tokens through the
        // learned chars→tokens factor (1 until a step teaches it) — the same
        // conversion the transcript seed and the streaming estimates ride.
        base = breakdownBase(c0, known.context.breakdown)
        // A fresh session has sent nothing: the breakdown prices Claude Code's own
        // prompt and tool schemas against a context the model does not hold yet, and
        // the first step's snap only replaces this seed once the step's request has
        // reached the router. An empty transcript means an empty model context —
        // show 0, not the engine's estimate of a request that was never built.
        try {
          const msgs = await $.session.messages({})
          if (Array.isArray(msgs) && msgs.length === 0) base = 0
        } catch {
          // No message view: keep the breakdown seed (a resumed session's context).
        }
      } else {
        // No breakdown: fall back to a transcript estimate. Each answered
        // call's result rides its `toolUses` entry (the text paired by
        // `tool_use_id`); a user message's `toolResults` repeat that same
        // text, so only a result whose call the return cut out (past its
        // newest-4096 boundary) is a real addition.
        const priced = new Set<string>()
        let chars = 0
        const rows = await $.session.messages({})
        // The view can answer { deny } instead of rows — not iterable, so weigh nothing.
        if (Array.isArray(rows))
          for (const m of rows) {
            chars += m.text.length
            for (const t of m.toolUses) {
              chars += sizeOf(t.input, MAX)
              chars += t.text?.length ?? 0
              priced.add(t.tool_use_id)
            }
            for (const r of m.toolResults ?? []) {
              if (!priced.has(r.tool_use_id)) chars += r.text.length
            }
          }
        base = Math.round(est(chars) * curRin)
      }
      accIn = 0
      accOut = 0
      await writeNow($, true)
    } catch {
      // No figures this session will report: the measure hook seeds later.
    }
    return started
  })

  // A compaction replaces the history with its summary, but the engine's fill figure stays the last RESPONSE's -
  // the one that was about to overflow the window - until the next response of the main thread reports (the
  // measure fires after a turn, and a compaction is not one). The fork that summarizes runs as a step of its own
  // (agentId set: turn.step passes it by), so nothing else would move the line: it stood at the old figure, past the
  // window, for as long as the summary took and a step after. Seed it from the engine's breakdown the moment the
  // compaction lands; the next step's own figures snap it exact. Only the main conversation's installed compaction:
  // a subagent's own, a precompute (installs nothing) and a skip leave the line alone.
  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && r.messages) {
      try {
        const bd = (await $.session.usage({ breakdown: 'summary' })).context.breakdown
        if (bd) {
          base = breakdownBase(await loadRouter($), bd)
          accIn = 0
          accOut = 0
          await writeNow($, true)
        }
      } catch {
        // No breakdown: the next step's figures set the line.
      }
    }
    return r
  })

  on('session.end', async ($, e, next) => {
    pollTimer?.cancel()
    pollTimer = null
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    // The engine's measure figures ride the router's Claude Code scale when one
    // is in reach; back them out to real tokens. The window is the model's
    // real one off router.json (the measure's own window is Claude Code's
    // assumption, which a router replaces).
    const rw = realWin(cfg, lastModel)
    if (passing(cfg, lastModel)) {
      // a Claude model on the subscription: Claude Code's window is the window
      if (e.context.window > 0) win = e.context.window
    } else if (rw > 0) win = rw
    if (e.context.tokens !== undefined) {
      base = Math.round(e.context.tokens / curK)
      accIn = 0
      accOut = 0
    }
    await writeNow($, e.context.tokens !== undefined)
    await setLimits($, e.rateLimits).catch(() => {})

    return next(e)
  })

  // Streaming growth: while a response streams, the output it writes so far
  // will sit in the next request's context, so add it as an estimate chunk by
  // chunk; the stop chunk snaps to the exact figures the API reported. A
  // subagent's loop steps past all this: its fill is the subagent's own, and
  // what it leaves in the main thread's context is the Agent call's result,
  // which the main loop's `tool.call` counts in full.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) {
      for await (const chunk of next(e)) {
        yield chunk
      }
      return
    }
    const c = await loadRouter($)
    // the session's own model first: whether a Haiku step is the main one or a background call hangs on it
    if (c && c.claudePassthrough) mainModel = normMain(await $.session.model().catch(() => mainModel))
    // A background haiku call (title generation, WebSearch's summarizer) is a step
    // naming the provider's designated background row: `provider,haiku` binding, a
    // bare `haiku` alias, a claude-haiku id - all of them the router folds onto the
    // provider's `haiku` model. Its request is a standalone prompt: its fill is its
    // own, never the main thread's context, and its record on the router's one slot
    // is not the main window's fill. Snapping base to it made the meter blink down
    // to the haiku call's figure mid-turn. A session whose MAIN model is bound to
    // that row pays the other side of this tradeoff: its steps ride the
    // pass-through too, so its counter stands at the last main-loop figure.
    if (isBgCall(c, e.model)) {
      for await (const chunk of next(e)) {
        yield chunk
      }
      return
    }
    // The engine's figures and our own char/4 estimates drift against what
    // the provider is actually sent when a router (C:\claude-scli) sits under
    // the session: it replaces the system prompt with a shorter one, filters
    // tools, and scales every usage number it hands Claude Code by k = window
    // Claude assumes / the model's real one, so the figures riding the stop
    // chunk and session.measure come back on Claude Code's scale. Everything
    // we keep (base, accIn/accOut after the learned factors, win) rides real units: the genuine figures come
    // straight off the router's GET /v1/context — its record names the request,
    // the model's REAL capped window, and the fill (estimate while in flight,
    // actual provider tokens once it ended, all real). Where no record matches
    // (no router, off, or it is down), divide the engine's figures back by k;
    // our char/4 estimates already count real tokens. No router: k = 1 and
    // nothing changes — the old behavior.
    lastModel = e.model
    await setModel($, c, e.model).catch(() => {})
    await setEffort($, e.effort).catch(() => {})
    const pass = passing(c, e.model)
    curK = pass ? 1 : kOf(c, e.model)
    const rw = realWin(c, e.model)
    if (pass) {
      // no router record, no router scale: the engine's window and figures, unscaled
      const w = await $.session.usage().then((x) => x.context.window).catch(() => 0)
      if (w > 0) win = w
    } else if (rw > 0) win = rw
    // The learned chars→tokens factors for this step's model (the pair the
    // router resolves it to): raw estimates ride them until this step's done
    // record teaches it better.
    const tgt = targetOf(c, e.model)
    const tkey = tgt ? `${tgt.p.id},${ctxKey(tgt.name)}` : ''
    curRin = tkey ? ratioIn.get(tkey) ?? 1 : 1
    curRout = tkey ? ratioOut.get(tkey) ?? 1 : 1
    let snapped = false
    for await (const chunk of next(e)) {
      // The request reached the router the moment `next(e)` started: its
      // /v1/context record is there by the first chunk, before any body
      // streamed. Take it once per step, and only while it is newer than
      // the last record consumed (this is this step's request) and names
      // this step's model (a background haiku call is not).
      if (!snapped) {
        snapped = true
        // a passthrough step has no record: an older one (the provider model before it) is not this step's
        const s = pass ? null : await contextPeek($, c)
        // (at, seq) orders records totally: a fast pair of requests can land in one
        // millisecond and Date.now() alone would then let an older record re-snap.
        if (s && (s.at > seenAt || (s.at === seenAt && s.seq > seenSeq)) &&
          normModel(s.incoming) === normModel(e.model) &&
          (!tgt || (s.provider === tgt.p.id && normModel(s.model ?? '') === normModel(tgt.name)))) {
          seenAt = s.at
          seenSeq = s.seq
          if (s.window > 0) win = s.window
          // The router's own scale for this request wins over kOf's reading of the
          // name: 1M arriving as the context-1m beta header carries no [1m] suffix,
          // where kOf would price 200k native and put every divided figure 5x off.
          if (s.scale > 0) curK = s.scale
          base = s.usage
            ? s.usage.input_tokens + s.usage.output_tokens
            : s.estimate // the router publishes it calibrated to its own tokenizer, so it is real units as-is
          accIn = 0
          accOut = 0
          await writeNow($, true)
        }
      }
      if (chunk.kind === 'text' || chunk.kind === 'thinking') {
        accOut += est(chunk.text.length)
      } else if (chunk.kind === 'input') {
        accOut += est(chunk.json.length)
      } else if (chunk.kind === 'stop') {
        // The request ended. When its record is back (same epoch, now done)
        // its REAL figures are the exact word, and the pair they form with
        // the estimates they closed (the record's own body estimate, our own
        // chars/4 of the streamed response) teaches this model's tokenizer
        // factors — the next step's line rides them and lands where this
        // step's stop lands, instead of jumping to meet it. Otherwise the
        // engine's stop usage came through the router on Claude Code's
        // scale - divide it back by k; its output side is a real pair too
        // (our streamed estimate over it), so learning rides that path when
        // the record was replaced by a parallel call. No usage at all (the
        // test mocks, a provider that never answers usage): keep the
        // estimate line's base.
        const u = chunk.usage
        if (u) {
          const s = pass ? null : await contextPeek($, c)
          if (s && s.done && s.usage && s.at === seenAt && s.seq === seenSeq) {
            // ratioIn converts OUR char/4 figures to real tokens, so it learns against
            // the record's un-calibrated chars/4 (the same unit), never against its
            // already-corrected estimate (that would teach a factor of ~1 and drift).
            learn(ratioIn, tkey, s.estimate_raw ?? s.estimate, s.usage.input_tokens)
            learn(ratioOut, tkey, accOut, s.usage.output_tokens)
            base = s.usage.input_tokens + s.usage.output_tokens
          } else {
            learn(ratioOut, tkey, accOut, Math.round(u.output_tokens / curK))
            base = Math.round(
              (u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens + u.output_tokens) / curK,
            )
          }
          curRin = tkey ? ratioIn.get(tkey) ?? 1 : 1
          curRout = tkey ? ratioOut.get(tkey) ?? 1 : 1
          accIn = 0
          accOut = 0
          await writeNow($, true)
        } else if (seenAt > 0) {
          // no engine figures: the in-flight record already holds the truth
          await writeNow($, true)
        }
        yield chunk
        continue
      }
      await writeNow($, false)
      yield chunk
    }
  })

  // A tool's result enters the next request's context too — but only a
  // main-loop call's: a subagent's result feeds that agent's own loop, and
  // what reaches the main thread at all is the Agent call's record, which its
  // own main-loop `tool.call` weighs here.
  on('tool.call', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) {
      try {
        accIn += est(sizeOf(r.result ?? r.deny ?? '', MAX))
        await writeNow($, false)
      } catch {
        // Observation only: whatever the tool did, it keeps.
      }
    }

    return r
  })

  on('prompt.submit', async ($, e, next) => {
    try {
      accIn += est(e.text.length)
      await writeNow($, false)
    } catch {
      // Observation only: the prompt keeps its text.
    }

    return next(e)
  })

  // The desktop app draws no `tail` on the hint line (the terminal keeps it alone), so
  // there the figures ride the footer's mode labels instead - `SessionMode` is raised
  // on terminal and desktop, and the terminal already has its tail, so only desktop
  // takes the labels. A rewrite of `modes` carries every label the engine drew.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    if (e.surface !== 'desktop') {
      return next(e)
    }

    await ensureConfig($)
    const l = line
    const rc = cfg
    const { view, model } = await viewOf($, rc)
    const labels = labelsOf(view, l, isRouted(rc, model))

    const modes = e.props as { modes: readonly string[] }
    const add = labels.filter((x) => !modes.modes.includes(x))
    if (add.length === 0) {
      return next(e)
    }

    return next({ ...e, props: { ...e.props, modes: [...modes.modes, ...add] } })
  })

  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    if (e.surface !== 'terminal') {
      return next(e)
    }

    await ensureConfig($)
    const l = line
    const rc = cfg
    const { view, model } = await viewOf($, rc)
    const tail = tailOf(view, l, isRouted(rc, model))
    const props = e.props as { hint: string; isDraft: boolean; isWorking: boolean }

    // A rewritten `hint` replaces the engine's line, its pills (`1 shell`, `2 agents`) with it: they
    // stop being clickable / highlightable. While the line carries a pill it is left untouched
    // (hints stay visible, our figures ride `tail`).
    const hasPill = PILL.test(props.hint)

    // Hints hidden: the line is rewritten (and `tail` too - so our figures ride the rewritten text).
    if (l.hideHints && !hasPill) {
      const hint = [stripHints(props.hint), tail].filter(Boolean).join(' ')
      if (hint === props.hint) return next(e)
      return next({ ...e, props: { ...e.props, hint } })
    }

    if (tail === null) {
      return next(e)
    }

    // While a turn runs and the person starts typing a draft, the engine's
    // own draft hint (`enter joins the running turn`) rewrites the tail
    // slot, which displaces our line from it. In exactly that
    // state ride it on the line instead: a rewritten `hint` draws with the
    // line, and nothing else touches it.
    if (props.isDraft && props.isWorking && !hasPill) {
      return next({
        ...e,
        props: {
          ...e.props,
          hint: `${props.hint} ${tail}`,
        },
      })
    }

    return next({
      ...e,
      props: {
        ...e.props,
        tail,
      },
    })
  })
}
