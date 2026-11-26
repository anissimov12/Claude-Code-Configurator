export type AutoContinueState = { on: boolean }
// a family of values, one per id (the shape the engine's StateFamily declares): each ring slot
// (check-0..check-2) of the verdict row is one member, addressed by its id
export type AutoContinueFamily<T> = { readonly byId: T }

declare module 'claude-code' {
  interface PluginState {
    'auto-continue': {
      state: AutoContinueState | null
      /** the verdict label of each ring slot (check-0..check-2), by slot id */
      verdict: AutoContinueFamily<string>
    }
  }
}
