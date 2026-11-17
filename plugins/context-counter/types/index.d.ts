export type Usage = { window: number; used: number }

declare module 'claude-code' {
  interface PluginState {
    'context-counter': { usage: Usage | null }
  }
}
