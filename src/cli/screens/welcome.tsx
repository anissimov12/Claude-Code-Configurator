/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/welcome.tsx (welcome startup screen) */

import { useState, type ReactNode } from "react";
import { Box, Text } from "ink";
import { Hint, Menu, NAV_HINT, type MenuItem } from "../ui/menu";
import { ChromeContext, chromeFor, textRows, useChrome, useTerminal } from "../ui/terminal";

export type WelcomeStep = "intro" | "provider" | "features" | "models" | "settings";

/** what a step screen gets: the previous / next step and the Esc that asks to leave */
export interface StepNav {
  onBack: () => void;
  onNext: () => void;
  onEscape: () => void;
}

const TITLES: Record<WelcomeStep, string> = {
  intro: "Welcome",
  provider: "First provider",
  features: "Router features",
  models: "Models",
  settings: "Settings",
};

/** how Claude Code connects: through the router only, Claude + Router (mixed), or as it is */
export type SetupMode = "router" | "mixed" | "direct";

export function WelcomeScreen({
  resumeMode,
  checkMixed,
  models,
  renderRouter,
  renderPicker,
  renderSettings,
  onDone,
}: {
  /** a resumed setup keeps the mode its saved router.json shows */
  resumeMode: SetupMode;
  /** mixed mode needs the Claude subscription login: false (with a notice) when there is none */
  checkMixed: () => boolean;
  /** rows in /model right now */
  models: number;
  renderRouter: (entry: "providers" | "features", nav: StepNav, mixed: boolean) => ReactNode;
  renderPicker: (onBack: () => void) => ReactNode;
  renderSettings: (nav: StepNav & { onFinish: () => void }) => ReactNode;
  /** the setup is over (finished, or left with Esc -> Yes) */
  onDone: () => void;
}) {
  const [mode, setMode] = useState<SetupMode>(resumeMode);
  const useRouter = mode !== "direct";
  const [step, setStep] = useState<WelcomeStep>("intro");
  const [asking, setAsking] = useState(false);
  const [picking, setPicking] = useState(false);
  const { rows, columns } = useTerminal();
  const chrome = useChrome();

  const steps: WelcomeStep[] = useRouter
    ? ["intro", "provider", "features", "models", "settings"]
    : ["intro", "models", "settings"];
  const at = Math.max(0, steps.indexOf(step));
  const go = (d: 1 | -1) => setStep(steps[Math.min(steps.length - 1, Math.max(0, at + d))]!);
  const nav: StepNav = { onBack: () => go(-1), onNext: () => go(1), onEscape: () => setAsking(true) };

  // "Step 2/5 · First provider" plus the trail of the steps, the current one bold
  const header = (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Setup · step {at + 1}/{steps.length} · {TITLES[step]}
      </Text>
      <Text wrap="truncate-end">
        {steps.map((s, i) => (
          <Text key={s} bold={i === at} dimColor={i !== at}>
            {i ? " › " : ""}
            {TITLES[s]}
          </Text>
        ))}
      </Text>
    </Box>
  );
  const HEAD = 3; // header (2 rows) + the blank under it

  if (asking) {
    const note = "Everything set so far is already saved; the setup will not open again. All of it stays in the main menu.";
    const hint = "↑↓ select · Enter choose · Esc continue the setup";
    const { reserved, showNote, showHint } = chromeFor({ rows, columns, head: chrome + HEAD + 2, hint, note });
    return (
      <Box flexDirection="column">
        {header}
        <Box marginTop={1} flexDirection="column">
          <Text bold>Leave the setup?</Text>
          <Box marginTop={1}>
            <Menu
              items={[
                { label: "Yes, leave", onSelect: onDone },
                { label: "No, continue", onSelect: () => setAsking(false) },
              ]}
              onBack={() => setAsking(false)}
              reserved={reserved}
            />
          </Box>
        </Box>
        {showNote ? <Hint>{note}</Hint> : null}
        {showHint ? <Hint>{hint}</Hint> : null}
      </Box>
    );
  }

  let body: ReactNode;
  if (step === "provider" || step === "features") {
    body = renderRouter(step === "provider" ? "providers" : "features", nav, mode === "mixed");
  } else if (step === "models" && picking) {
    body = renderPicker(() => setPicking(false));
  } else if (step === "settings") {
    body = renderSettings({ ...nav, onFinish: onDone });
  } else {
    // the two steps that are only a choice: the intro and the models step
    let items: MenuItem[];
    let note: string;
    if (step === "intro") {
      note =
        "ccfg configures Claude Code. The Router lets it use any OpenAI-compatible provider (OpenRouter, DeepSeek, " +
        "Ollama...) through a local proxy; Claude + Router keeps the Claude models on your Pro/Max subscription " +
        "next to them. A short setup follows; every step can be skipped and changed later.";
      const pick = (m: SetupMode) => {
        if (m === "mixed" && !checkMixed()) return;
        setMode(m);
        setStep(m === "direct" ? "models" : "provider");
      };
      items = [
        { label: "Set up the Router", value: <Text dimColor>every model goes to an OpenAI-compatible provider</Text>, onSelect: () => pick("router") },
        { label: "Claude + Router", value: <Text dimColor>Claude on your subscription, other models via providers</Text>, onSelect: () => pick("mixed") },
        { label: "Skip the Router", value: <Text dimColor>keep Claude Code's own connection</Text>, onSelect: () => pick("direct") },
      ];
    } else {
      note =
        "Add the first model, or several at once: each becomes a row of Claude Code's /model list" +
        (useRouter ? ", bound to its provider." : ".") +
        (mode === "mixed" ? " Claude's own models (sonnet/opus/haiku) stay in /model and keep using your subscription." : "") +
        " The list stays in the main menu -> Models.";
      items = [
        { label: "+ Add models", value: <Text dimColor>{models} in /model</Text>, onSelect: () => setPicking(true) },
        { label: "→ Next", onSelect: nav.onNext, onRight: nav.onNext },
        { label: "← Back", onSelect: nav.onBack },
      ];
    }
    const hint = `${NAV_HINT.replace(" · ←/Esc back", step === "intro" ? "" : " · ← previous step")} · Esc leave the setup`;
    const { reserved, showHint } = chromeFor({
      rows,
      columns,
      head: chrome + HEAD + 1 + textRows(note, columns),
      hint,
    });
    body = (
      <Box flexDirection="column">
        <Text dimColor wrap="wrap">
          {note}
        </Text>
        <Box marginTop={1}>
          <Menu
            items={items}
            onBack={step === "intro" ? undefined : nav.onBack}
            onEscape={nav.onEscape}
            cursorKey={`welcome:${step}`}
            reserved={reserved}
          />
        </Box>
        {showHint ? <Hint>{hint}</Hint> : null}
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      {header}
      {/* keyed by step: the Router screen of "provider" must not carry its state into "features" */}
      <Box key={step} marginTop={1} flexDirection="column">
        <ChromeContext.Provider value={chrome + HEAD}>{body}</ChromeContext.Provider>
      </Box>
    </Box>
  );
}
