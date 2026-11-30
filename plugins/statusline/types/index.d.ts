export type Usage = { window: number; used: number }
/** one rate-limit window of an Anthropic subscription (`five_hour`, `seven_day`) */
export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

declare module 'claude-code' {
  interface PluginState {
    statusline: { usage: Usage | null; limits: Limit[]; model: string | null; effort: string | null }
  }
}
