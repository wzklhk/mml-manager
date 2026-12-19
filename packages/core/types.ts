export type Scalar = string | number | boolean | null;
export type Value = Scalar | Scalar[];
export type Values = Record<string, Value>;
export type Command = { table: string; cmd_type: string; values: Values; decimals?: Set<string> };
export type Row = { values: Values; cmd_type: string; id: number };
export type TableInfo = { table_name: string; columns: string[]; column_types: Record<string, string> };
export type Table = TableInfo & { rows: Row[] };
export type Tables = Record<string, Table>;
export type Snapshot = { id: string; name: string; network_element: string; loaded_at: string; tables: Tables };
export type Project = {
  format: string;
  version?: number;
  schemaVersion?: number;
  appVersion?: string;
  active_id: string | null;
  nextId: number;
  snapshots: Snapshot[];
  models: ModelRecord[];
};
export type Query = {
  table_name: string;
  page?: number;
  page_size?: number;
  sort_by?: string | null;
  sort_order?: string | null;
  filters?: Record<string, string>;
};
export type Definition = Omit<TableInfo, "column_types"> & {
  column_types?: Record<string, string>;
  original_table_name?: string;
  column_mapping?: Record<string, string>;
};
export type Change = { table_name: string; id?: number; config_data: Values };
export type ExportOptions = { format: string; table_name?: string; ids?: number[]; snapshot_id?: string };
export type Issue = { sheet: string; column: string; message: string; row: number | null };
export type Sources = Record<string, { values: Record<string, unknown>; number: number }[]>;
type TextFields<K extends string> = Record<K, string>;
export type Info = TextFields<
  | "model_id"
  | "model_name"
  | "vendor"
  | "ne_type"
  | "product"
  | "software_min"
  | "software_max"
  | "model_version"
  | "description"
  | "status"
>;
export type Rule = TextFields<
  | "business_id"
  | "business_name"
  | "rule_id"
  | "rule_group"
  | "object_type"
  | "entity"
  | "attribute"
  | "relation"
  | "operator"
  | "description"
> & { value: Value; required: boolean; weight: number };
export type Attribute = TextFields<
  "entity_id" | "attribute_id" | "source_field" | "data_type" | "transform" | "enum_group" | "description"
> & { default: Value; required: boolean };
export type Model = {
  model_info: Info;
  entities: TextFields<"entity_id" | "entity_type" | "entity_name" | "key_field" | "description">[];
  attributes: Attribute[];
  relations: TextFields<
    | "relation_id"
    | "source_entity"
    | "source_attribute"
    | "target_entity"
    | "target_attribute"
    | "relation_type"
    | "cardinality"
    | "relation_entity"
    | "description"
  >[];
  command_mappings: TextFields<
    "entity_id" | "command_pattern" | "operation" | "parser_type" | "key_mapping" | "description"
  >[];
  enums: TextFields<"enum_group" | "raw_value" | "normalized_value" | "description">[];
  business_rules: Rule[];
};
export type ModelRecord = Info & { id: string; model: Model; created_at: string; updated_at: string };
export type Entity = {
  entity_type: string;
  entity_key: string;
  operation: string;
  attributes: Values;
  source_command: string;
};
export type AnalysisInput = { model_id: string; config_source?: string; snapshot_id?: string; config_type?: string };
export type InputFile = { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };
export type Recovery = { load(): Promise<unknown>; save(data: Project | null): Promise<unknown> };
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
