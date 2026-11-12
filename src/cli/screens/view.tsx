/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/view.tsx (read-only: current env.* and modelPicker) */

import { Box, Text, useInput } from "ink";
import { CONFIG_PATH, isOurApiKeyHelper, ourApiKeyHelperToken, type Env, type Json } from "../../config";
import { readPicker } from "../data/picker";
import { Hint } from "../ui/menu";
import { chromeFor, sliceRows, textRows, useChrome, useTerminal } from "../ui/terminal";
import { maskSecret } from "../ui/util";

export function ViewScreen({ cfg, onBack }: { cfg: Json; onBack: () => void }) {
  useInput(() => onBack());
  const { rows, columns } = useTerminal();
  const env: Env = cfg.env ?? {};
  const keys = Object.keys(env);
  const helperShown = cfg.apiKeyHelper !== undefined && cfg.apiKeyHelper !== null;
  /* both key paths at once is what Claude Code itself warns about on start-up - the screen
   * shows it so the user sees the state before the next launch even explains it */
  const bothPaths = helperShown && env.ANTHROPIC_AUTH_TOKEN !== undefined;
  const picker = readPicker(cfg);
  const head = useChrome() + 2; // the "env in …" title and the blank under it
  const { reserved, showHint } = chromeFor({ rows, columns, head, hint: "Any key - back" });

  const extraRows = (helperShown ? 1 : 0) + (bothPaths ? 1 : 0); // the helper + the warning line
  const room = Math.max(0, rows - reserved - extraRows);
  const envSpace = Math.min(room, Math.max(1, Math.ceil(room / 2)));
  const envFit = sliceRows(keys.length || 1, envSpace);
  const envMore = keys.length ? envFit.more : 0; // "(empty)" is one row, not a list
  const pickerSpace = Math.max(0, room - envSpace);
  const pickerBody = Math.max(0, pickerSpace - 2); // the blank above it + the title
  const pickerFit = sliceRows(picker.options.length, Math.max(0, pickerBody - 1)); // flag line

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        env in {CONFIG_PATH}
      </Text>
      <Box marginTop={1} flexDirection="column">
        {keys.length === 0
          ? envFit.show > 0 && <Text dimColor>(empty)</Text>
          : keys.slice(0, envFit.show).map((k) => (
              <Text key={k} wrap="truncate-end">
                <Text bold>{k}</Text>=
                {/TOKEN|KEY/.test(k) && env[k] ? maskSecret(String(env[k])) : JSON.stringify(env[k])}
              </Text>
            ))}
        {envMore > 0 && <Text dimColor>… +{envMore} more (use a taller terminal)</Text>}
        {helperShown && (
          <Text wrap="truncate-end">
            <Text bold>apiKeyHelper</Text>=
            {isOurApiKeyHelper(cfg.apiKeyHelper)
              ? `echo ${maskSecret(ourApiKeyHelperToken(cfg))}`
              : JSON.stringify(cfg.apiKeyHelper)}
          </Text>
        )}
        {bothPaths && (
          <Text bold wrap="truncate-end">
            ⚠ both ANTHROPIC_AUTH_TOKEN and apiKeyHelper set - fix it in ⚙ Settings (Hide “Not
            logged in” notice) or ⇄ Router, Claude Code warns about this on start-up
          </Text>
        )}
      </Box>
      {pickerBody > 0 && (
        <Box marginTop={1} flexDirection="column">
          <Text bold wrap="truncate-end">
            modelPicker
          </Text>
          {picker.options.length === 0 ? (
            <Text dimColor>(not set)</Text>
          ) : (
            <>
              <Text>replaceBuiltInOptions = {String(picker.replace)}</Text>
              {picker.options.slice(0, pickerFit.show).map((o, i) => (
                <Text key={i} wrap="truncate-end">
                  {i + 1}. {o.model}
                  {o.label ? <Text dimColor> - {o.label}</Text> : null}
                </Text>
              ))}
              {pickerFit.more > 0 && (
                <Text dimColor>… +{pickerFit.more} more (use a taller terminal)</Text>
              )}
            </>
          )}
        </Box>
      )}
      {showHint ? <Hint>Any key: back</Hint> : null}
    </Box>
  );
}
