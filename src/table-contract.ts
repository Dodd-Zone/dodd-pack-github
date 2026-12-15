/** Provider-owned JSON table shape. Kept local so the package can build against older cores. */
export interface DashboardCell {
  text: string;
  kind?: "text" | "link" | "chip" | "age";
  href?: string;
  tone?: "ok" | "warn" | "danger";
  quiet?: boolean;
}

export interface DashboardTable {
  version: 1;
  columns: { header: string; fill?: boolean; mono?: boolean; numeric?: boolean;
    dim?: boolean; optional?: boolean; hideWhenConstant?: boolean }[];
  filters: { id: string; label: string }[];
  empty: string;
  items: Record<string, { group: string; sort: string; filters: string[]; cells: DashboardCell[][] }>;
}
