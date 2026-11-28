/** what Claude Code 2.1.x announces; shown in the UI even before the first request */
export const KNOWN_TOOLS: Record<string, { group: string; hint: string; noDisable?: boolean }> = {
  Bash: { group: "Core", hint: "run shell commands" },
  Read: { group: "Core", hint: "read files, images, PDFs" },
  Edit: { group: "Core", hint: "exact string replacement in a file" },
  Write: { group: "Core", hint: "create or overwrite a file" },
  Glob: { group: "Core", hint: "find files by pattern" },
  Grep: { group: "Core", hint: "search file contents (ripgrep)" },
  WebFetch: { group: "Web", hint: "fetch a URL and answer a prompt about it" },
  WebSearch: { group: "Web", hint: "web search (Anthropic-side tool)" },
  EnterPlanMode: { group: "Planning", hint: "switch to plan mode" },
  ExitPlanMode: { group: "Planning", hint: "submit the plan for approval" },
  AskUserQuestion: { group: "Planning", hint: "ask the user to pick an option" },
  TaskCreate: { group: "Tasks", hint: "task list: create" },
  TaskGet: { group: "Tasks", hint: "task list: read one" },
  TaskList: { group: "Tasks", hint: "task list: list all" },
  TaskUpdate: { group: "Tasks", hint: "task list: update or delete" },
  TaskStop: { group: "Tasks", hint: "stop a background task" },
  TaskOutput: { group: "Tasks", hint: "deprecated: read background output" },
  Agent: { group: "Agents", hint: "launch a subagent" },
  SendMessage: { group: "Agents", hint: "message another agent (teams)" },
  ListAgents: { group: "Agents", hint: "list agents available for SendMessage" }, // new
  Skill: { group: "Agents", hint: "invoke a skill" },
  Workflow: { group: "Agents", hint: "multi-agent workflow scripts" },
  ToolSearch: {
    group: "Agents",
    hint: "load deferred tool schemas - without it the model cannot call any listed-but-unloaded tool",
    noDisable: true,
  },
  CronCreate: { group: "Schedule", hint: "schedule a prompt" },
  CronDelete: { group: "Schedule", hint: "cancel a scheduled prompt" },
  CronList: { group: "Schedule", hint: "list scheduled prompts" },
  ScheduleWakeup: { group: "Schedule", hint: "/loop self-pacing" },
  EnterWorktree: { group: "Git", hint: "work in a git worktree" },
  ExitWorktree: { group: "Git", hint: "leave the worktree" },
  NotebookEdit: { group: "Other", hint: "edit Jupyter cells" },
  ReportFindings: { group: "Other", hint: "code-review reports" },
  DeferredToolPlaceholder: {
    group: "Other",
    hint: "keeps deferred-tool loading active - the model never calls it",
  },
};

export const LEAN_DISABLED = [
  "Workflow",           // very hight by tokens tool
  "ScheduleWakeup",     // doens't nedeed
  "CronCreate",         // is rarely used
  "CronDelete",         // is rarely used
  "CronList",           // is rarely used
  "EnterWorktree",      // is rarely used
  "ExitWorktree",       // is rarely used
  "ReportFindings",     // in Custom API useless
  "SendMessage",        // is rarely used
  "ListAgents",         // Used SendMessage, when 'SendMessage' disabled by LEAN_DISABLED (is rarely used)
  "TaskOutput",         // is rarely used
  "NotebookEdit",       // is rarely used
  "AskUserQuestion",    // it’s a questionable tool, if you use Planning, enable it (is rarely used)
  // "EnterPlanMode",   // needed for Agent
  // "ExitPlanMode",    // this too
  // "WebSearch",       // Add WebSearch Hook, without /mcp, for token economy
];
