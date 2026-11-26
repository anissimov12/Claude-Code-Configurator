/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/desktop.tsx (Claude Desktop Router: fake claude-... model IDs for Claude Code Desktop) */

import { useEffect, useState } from "react";
import { Box, Text } from "ink";
import TextInput from "ink-text-input";
import {
  fetchModelRows,
  makeDesktopId,
  routerUrl,
  type DesktopAlias,
  type RouterConfig,
  type RouterProvider,
} from "../../router";
import { provLabel } from "../data/picker";
import { Form, type FieldDef } from "../ui/form";
import { EDIT_HINT, Hint, Menu, type MenuItem } from "../ui/menu";
import { copyToClipboard } from "../ui/clipboard";
import { chromeFor, useChrome, useTerminal } from "../ui/terminal";

const DESKTOP_NOTE =
  "Claude Code Desktop only accepts model IDs of the form claude-..., so a model of another " +
  "provider cannot be picked there directly. Here the router hands out one fake ID per model: " +
  "put that ID into Claude Code Desktop as the model, and the router sends the request to the " +
  "real provider. The ID is the hash of the pair, so it stays the same. In Desktop's " +
  "Gateway base URL field goes the URL below EXACTLY as it is - no /v1 at the end: the app " +
  "appends /v1/messages itself, and a typed /v1 lands the request on /v1/v1/messages.";

type Sub = "home" | "add" | "custom" | "model";

export function DesktopScreen({
  router,
  setRouter,
  notify,
  editPort,
  setEditPort,
  applyPort,
  onBack,
}: {
  router: RouterConfig;
  setRouter: (next: RouterConfig) => boolean;
  notify: (ok: boolean, text: string) => void;
  /** the Router screen's port editor: one port, one restart path, both screens reach it */
  editPort: string | null;
  setEditPort: (next: string | null) => void;
  applyPort: (text: string) => void;
  onBack: () => void;
}) {
  const [sub, setSub] = useState<Sub>("home");
  const { rows, columns } = useTerminal();
  const hint = "↑↓ select · ←/→/Enter toggle/open · Esc back";
  const { reserved, showNote, showHint } = chromeFor({
    rows,
    columns,
    head: useChrome() + 3, // app frame, title, the URL/port line, the blank under it
    hint,
    note: sub === "home" ? DESKTOP_NOTE : undefined,
  });

  const desktop = router.desktop;
  const providers = router.providers;
  const [open, setOpen] = useState<DesktopAlias | null>(null);
  // provider preselected in "Add a custom model" (the row that offered it: a provider whose
  // /models refused or listed nothing)
  const [customPid, setCustomPid] = useState("");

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
        onCustom={(pid) => {
          setCustomPid(pid ?? "");
          setSub("custom");
        }}
        onBack={() => setSub("home")}
      />
    );
  }

  if (sub === "custom") {
    const fields: FieldDef[] = [
      { key: "provider", label: "Provider", options: providers.map((p) => provLabel(p, providers)) },
      { key: "model", label: "Model ID (the real one of the provider)" },
    ];
    // the provider the row pointed at (a provider whose /models refused or listed nothing),
    // else the first one; Form reads `initial` only on mount, hence the key
    const pre = providers.find((x) => x.id === customPid) ?? providers[0];
    return (
      <Form
        key={`custom:${customPid}`}
        title="Add a custom model"
        menuKey="desktop:custom"
        fields={fields}
        initial={{ provider: pre ? provLabel(pre, providers) : "", model: "" }}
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

  const copyLine = async (text: string, okMsg: string) => {
    const ok = await copyToClipboard(text);
    notify(ok, ok ? okMsg : "Could not copy - the clipboard is not available");
  };

  const items: MenuItem[] = [
    {
      label: "Enable",
      flag: desktop.enabled,
      value: desktop.aliases.length ? <Text dimColor>{desktop.aliases.length} models</Text> : undefined,
      onSelect: toggleEnable,
      onLeft: toggleEnable,
      onRight: toggleEnable,
    },
    {
      // what goes into Claude Code Desktop's "Gateway base URL" field, exactly as shown
      label: "Copy Gateway URL",
      value:
        editPort !== null ? (
          <TextInput
            value={editPort}
            onChange={(x) => setEditPort(x.replace(/\D/g, ""))}
            onSubmit={() => {
              const v = editPort;
              setEditPort(null);
              applyPort(v);
            }}
          />
        ) : (
          <Text dimColor>{`${routerUrl(router)} - this port`}</Text>
        ),
      onSelect: () => void copyLine(routerUrl(router), `Gateway URL copied: ${routerUrl(router)}`),
      onRight: () => setEditPort(String(router.port)),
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
      <Text dimColor wrap="truncate-end">
        {routerUrl(router)} · {desktop.enabled ? "on" : "off"} ·{" "}
        {editPort !== null ? "digits only, Enter applies" : "→ on the URL row changes the port"}
      </Text>
      <Box marginTop={1}>
        <Menu
          items={items}
          onBack={onBack}
          isActive={editPort === null}
          cursorKey="desktop"
          reserved={reserved}
        />
      </Box>
      {showNote ? <Hint>{DESKTOP_NOTE}</Hint> : null}
      {showHint ? <Hint>{editPort !== null ? EDIT_HINT : hint}</Hint> : null}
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
  onCustom: (pid?: string) => void;
  onBack: () => void;
}) {
  const providers = router.providers;
  // provider id -> its model IDs; null = the provider did not answer /models. Every provider
  // is asked at once and each list lands the moment it arrives: asking them one after another
  // made the whole screen wait for the slowest one, and the fast models looked "not loaded".
  const [lists, setLists] = useState<Record<string, string[] | null>>({});
  // what the lists depend on: the providers themselves. Saving an alias rebuilds the router
  // object but keeps the provider rows - the screen must not refetch everything on every save.
  const sig = providers.map((p) => `${p.id} ${p.baseUrl}`).join("\n");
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
    for (const p of providers) {
      void (async () => {
        const ids = await fetchModelRows(p);
        if (on) setLists((l) => ({ ...l, [p.id]: ids ? ids.map((m) => m.id) : null }));
      })();
    }
    return () => {
      on = false;
    };
  }, [sig]);

  const known = new Set(
    router.desktop.aliases.flatMap((a) => [a.id, ...(a.ids ?? [])]),
  );
  const settled = providers.filter((p) => lists[p.id] !== undefined).length;
  const loading = settled < providers.length;

  const items: MenuItem[] = [];
  for (const p of providers) {
    const models = lists[p.id];
    const title = `▸ ${provLabel(p, providers)}`;
    if (models === undefined) {
      // still loading
      items.push({ label: title, value: <Text dimColor>loading…</Text>, onSelect: () => {} });
      continue;
    }
    if (models === null || !models.length) {
      // it refused /models or lists nothing: offer the hand-typed row on the provider itself,
      // instead of hiding it - a hidden provider read as "its models never loaded"
      items.push({
        label: title,
        value: (
          <Text dimColor>
            {models === null ? "no answer from /models" : "lists no models"} - custom ID?
          </Text>
        ),
        onSelect: () => onCustom(p.id),
      });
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
        {loading
          ? `asking the providers for their models… ${settled}/${providers.length}`
          : "the list comes from the provider"}
      </Text>
      <Box marginTop={1}>
        <Menu items={items} onBack={onBack} cursorKey="desktop:add" reserved={reserved} />
      </Box>
      {showHint ? <Hint>{hint}</Hint> : null}
    </Box>
  );
}
