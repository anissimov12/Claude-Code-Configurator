/*   Copyright (C) 2026 myryafka     .
.  Please preserve the attribution   .
.      github.com/anissimov12       */

/* src/cli/screens/provider-form.tsx (direct provider: Base URL, key, model aliases) */

import { Form, type FieldDef } from "../ui/form";
import { ALIASES, type FormValues, type Provider } from "../data/providers";

export function ProviderForm({
  provider,
  initial,
  onSave,
  onCancel,
}: {
  provider: Provider;
  initial: FormValues;
  onSave: (v: FormValues) => void;
  onCancel: () => void;
}) {
  const official = provider.kind === "official";

  const fields: FieldDef[] = [
    ...(official
      ? []
      : [
          { key: "baseUrl", label: "Base URL" },
          { key: "apiKey", label: "API key", secret: true },
        ]),
    { key: "model", label: "Primary model (optional)" },
    ...ALIASES.map((a) => ({
      key: a.key as string,
      label: `Alias: ${a.name}`,
    })),
  ];

  const save = (v: Record<string, string>) => {
    const f = v as unknown as FormValues;
    if (!official) {
      if (!/^https?:\/\/\S+$/.test(f.baseUrl.trim()))
        return "Base URL must start with http:// or https://";
    }
    onSave(f);
  };

  return (
    <Form
      title={provider.name}
      menuKey={`form:${provider.id}`}
      fields={fields}
      initial={initial as unknown as Record<string, string>}
      onBack={onCancel}
      actions={[
        { label: "✔ Save", run: save },
        { label: "← Cancel", run: onCancel },
      ]}
      note={
        official
          ? "Empty = the alias points at the built-in model. All empty + Save = full reset."
          : "An empty alias stays built-in (claude-*), and a third-party server may not know that ID: set Sonnet/Opus/Haiku."
      }
    />
  );
}
