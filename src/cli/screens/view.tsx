/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/view.tsx (read-only: current env.* and modelPicker) */

import { Box, Text, useInput } from "ink";
import { CONFIG_PATH, type Env, type Json } from "../../config";
import { readPicker } from "../data/picker";
import { Hint } from "../ui/menu";
import { chromeFor, sliceRows, textRows, useChrome, useTerminal } from "../ui/terminal";
import { maskSecret } from "../ui/util";

export function ViewScreen({ cfg, onBack }: { cfg: Json; onBack: () => void }) {
  useInput(() => onBack());
  const { rows, columns } = useTerminal();
  const env: Env = cfg.env ?? {};
  const keys = Object.keys(env);
  const picker = readPicker(cfg);
  const head = useChrome() + 2; // the "env in …" title and the blank under it
  const { reserved, showHint } = chromeFor({ rows, columns, head, hint: "Any key - back" });

  const room = Math.max(0, rows - reserved);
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
