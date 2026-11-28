export interface ToolInfo {
  name: string;
  descChars: number;
  schemaChars: number;
}
export type ToolCatalog = Record<string, { descChars: number; schemaChars: number }>;
export interface ToolEntry {
  name: string;
  group: string;
  hint: string;
  /** rough size of the definition (description + schema, chars / 4); 0 = not seen yet */
  tokens: number;
  /** belongs to the "Disabling is not recommended" section: without it the model is stuck */
  noDisable?: boolean;
}
