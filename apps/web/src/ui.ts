import type { Repository } from "@mml/core/session";
import type { ExportOptions, TableInfo, Values } from "@mml/core/types";
export type Response<K extends keyof Repository> = Awaited<ReturnType<Repository[K]>>;
export type Summary = Response<"listSnapshots">["snapshots"][number];
export type Config = Response<"getConfig">;
export type TableSummary = TableInfo & { count: number; created_at?: string };
export type ModelSummary = Response<"listModels">["models"][number];
export type Sort = { prop: string | null; order: string | null };
export type Preview = {
  count: number;
  format: string;
  scope: string;
  payload: Omit<ExportOptions, "format">;
  rows: Config[];
  columns: string[];
  tables: TableSummary[];
};
export function failure(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
export type Edit = Values;
