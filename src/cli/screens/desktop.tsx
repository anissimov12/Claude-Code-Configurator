/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/desktop.tsx (Claude Desktop Router: fake claude-... model IDs for Claude Code Desktop) */

import { useEffect, useState } from "react";
import { Box, Text } from "ink";
import {
  fetchModelList,
  makeDesktopId,
  type DesktopAlias,
  type RouterConfig,
  type RouterProvider,
} from "../../router";
import { provLabel } from "../data/picker";
import { Form, type FieldDef } from "../ui/form";
import { Hint, Menu, type MenuItem } from "../ui/menu";
import { copyToClipboard } from "../ui/clipboard";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";

const DESKTOP_NOTE =
  "Claude Code Desktop only accepts model IDs of the form claude-..., so a model of another " +
  "provider cannot be picked there directly. Here the router hands out one fake ID per model: " +
  "put that ID into Claude Code Desktop as the model, and the router sends the request to the " +
  "real provider. The ID is the hash of the pair, so it stays the same.";

type Sub = "home" | "add" | "custom" | "model";

export function DesktopScreen({
  router,
  setRouter,
  notify,
  onBack,
}: {
  router: RouterConfig;
  setRouter: (next: RouterConfig) => boolean;
  notify: (ok: boolean, text: string) => void;
  onBack: () => void;
}) {
  const [sub, setSub] = useState<Sub>("home");
  const { rows, columns } = useTerminal();
  const hint = "↑↓ select · ←/→/Enter toggle/open · Esc back";
  const { reserved, showNote, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 2, // app frame, title, the blank under it
    hint,
    note: sub === "home" ? DESKTOP_NOTE : undefined,
  });

  const desktop = router.desktop;
  const providers = router.providers;
  const [open, setOpen] = useState<DesktopAlias | null>(null);

  const save = (aliases: DesktopAlias[], enabled: boolean, msg: string) => {
    if (setRouter({ ...router, desktop: { enabled, aliases } })) notify(true, msg);
  };

  const toggleEnable = () =>
    save(
      desktop.aliases,
      !desktop.enabled,
      `Claude Desktop Router: ${desktop.enabled ? "off" : "on"}`,
    );

  const add = (provider: RouterProvider, model: string) => {
    const id = makeDesktopId(provider.id, model);
    if (desktop.aliases.some((a) => a.id === id))
      return notify(false, `Already added: ${id}`);
    const aliases = [...desktop.aliases, { id, provider: provider.id, model }];
    save(aliases, true, `Added ${id} -> ${provider.name} · ${model}`);
    setSub("home");
  };

  const remove = (id: string) => {
    const aliases = desktop.aliases.filter((a) => a.id !== id);
    save(aliases, desktop.enabled, `Deleted ${id}`);
    setOpen(null);
    setSub("home");
  };

  const copyKey = async () => {
    if (!router.token) return notify(false, "The router has no token yet");
    const ok = await copyToClipboard(router.token);
    notify(ok, ok ? "API key copied to the clipboard" : "Could not copy");
  };

  if (sub === "model" && open) {
    const p = providers.find((x) => x.id === open.provider);
    const items: MenuItem[] = [
      {
        label: "Copy model ID",
        value: <Text dimColor>{open.id}</Text>,
        onSelect: async () => {
          const ok = await copyToClipboard(open.id);
          notify(ok, ok ? `Model ID copied: ${open.id}` : "Could not copy - the clipboard is not available");
        },
      },
      { label: "✖ Delete", onSelect: () => remove(open.id) },
      { label: "← Back", onSelect: () => setSub("home") },
    ];
    return (
      <Box flexDirection="column">
        <Text bold wrap="truncate-end">
          {open.id}
        </Text>
        <Text dimColor wrap="truncate-end">
          {p ? `${p.name} · ${open.model}` : `${open.provider} · ${open.model} (gone)`}
        </Text>
        <Box marginTop={1}>
          <Menu items={items} onBack={() => setSub("home")} cursorKey="desktop:model" reserved={reserved} />
        </Box>
        {showHint ? <Hint>{hint}</Hint> : null}
      </Box>
    );
  }
  if (sub === "add") {
    return (
      <AddModelsScreen
        router={router}
        onAdd={add}
        onCustom={() => setSub("custom")}
        onBack={() => setSub("home")}
      />
    );
  }

  if (sub === "custom") {
    const fields: FieldDef[] = [
      { key: "provider", label: "Provider", options: providers.map((p) => provLabel(p, providers)) },
      { key: "model", label: "Model ID (the real one of the provider)" },
    ];
    return (
      <Form
        title="Add a custom model"
        menuKey="desktop:custom"
        fields={fields}
        initial={{
          provider: providers[0] ? provLabel(providers[0], providers) : "",
          model: "",
        }}
        onBack={() => setSub("add")}
        actions={[
          {
            label: "✔ Add",
            run: (v) => {
              const model = (v.model ?? "").trim();
              if (!model) return "Enter the model ID";
              const p = providers.find((x) => provLabel(x, providers) === v.provider);
              if (!p) return "Pick a provider";
              add(p, model);
            },
          },
          { label: "← Back", run: () => setSub("add") },
        ]}
        note="The router will send the request to that provider with that model ID. The fake claude-... ID is derived from both."
      />
    );
  }

  const items: MenuItem[] = [
    {
      label: "Enable",
      flag: desktop.enabled,
      value: desktop.aliases.length ? <Text dimColor>{desktop.aliases.length} models</Text> : undefined,
      onSelect: toggleEnable,
      onLeft: toggleEnable,
      onRight: toggleEnable,
    },
    ...desktop.aliases.map((a): MenuItem => {
      const p = providers.find((x) => x.id === a.provider);
      return {
        label: a.id,
        value: <Text dimColor>{p ? `${p.name} · ${a.model}` : `${a.provider} · ${a.model} (gone)`}</Text>,
        onSelect: () => {
          setOpen(a);
          setSub("model");
        },
      };
    }),
    { label: "Copy API Key", value: <Text dimColor>the router token</Text>, onSelect: copyKey },
    { label: "+ Add model", onSelect: () => setSub("add") },
    { label: "← Back", onSelect: onBack },
  ];

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Claude Desktop Router
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} cursorKey="desktop" reserved={reserved} />
      </Box>
      {showNote ? <Hint>{DESKTOP_NOTE}</Hint> : null}
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}

function AddModelsScreen({
  router,
  onAdd,
  onCustom,
  onBack,
}: {
  router: RouterConfig;
  onAdd: (provider: RouterProvider, model: string) => void;
  onCustom: () => void;
  onBack: () => void;
}) {
  const providers = router.providers;
  const [lists, setLists] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const { rows, columns } = useTerminal();
  const hint = "↑↓ select · Enter add · Esc back";
  const { reserved, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 3, // app frame, title, the status line, the blank under it
    hint,
  });

  useEffect(() => {
    let on = true;
    void (async () => {
      const out: Record<string, string[]> = {};
      for (const p of providers) {
        const ids = await fetchModelList(p);
        out[p.id] = ids;
        if (!on) return;
      }
      if (on) {
        setLists(out);
        setLoading(false);
      }
    })();
    return () => {
      on = false;
    };
  }, [providers]);

  const known = new Set(router.desktop.aliases.map((a) => a.id));

  const items: MenuItem[] = [];
  for (const p of providers) {
    const models = lists[p.id];
    if (models && !models.length) continue; // the provider does not offer models
    const title = `▸ ${provLabel(p, providers)}`;
    if (!models) {
      // still loading
      items.push({ label: title, value: <Text dimColor>loading…</Text>, onSelect: () => {} });
      continue;
    }
    items.push({ label: title, value: <Text dimColor>{models.length} models</Text>, onSelect: () => {} });
    for (const m of models) {
      const id = makeDesktopId(p.id, m);
      const added = known.has(id);
      items.push({
        label: `  ${m}`,
        value: added ? <Text dimColor>{id} · added</Text> : <Text dimColor>{id}</Text>,
        onSelect: () => onAdd(p, m),
      });
    }
  }
  if (!loading) {
    items.push({ label: "✎ Custom model ID…", onSelect: onCustom });
  }
  items.push({ label: "← Back", onSelect: onBack });

  return (
    <Box flexDirection="column">
      <Text bold wrap="truncate-end">
        Add model - the fake ID is shown next to it
      </Text>
      <Text dimColor wrap="truncate-end">
        {loading ? "asking the providers for their models…" : "the list comes from the provider"}
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} cursorKey="desktop:add" reserved={reserved} />
      </Box>
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
