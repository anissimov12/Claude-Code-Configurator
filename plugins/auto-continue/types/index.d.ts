export type AutoContinueState = { on: boolean }

declare module 'claude-code' {
  interface PluginState {
    'auto-continue': { state: AutoContinueState | null }
  }
}
