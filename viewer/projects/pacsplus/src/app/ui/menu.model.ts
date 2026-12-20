export interface MenuItem {
  id?: string;
  label?: string;
  /** Shown right-aligned, e.g. "Ctrl+D". Display only: shortcuts are bound by the owning screen. */
  shortcut?: string;
  /** true/false renders a check column; undefined/null renders none. */
  checked?: boolean | null;
  disabled?: boolean;
  separator?: boolean;
  children?: MenuItem[];
  icon?: string;
  /** Tooltip, used to explain a disabled entry. */
  hint?: string;
  run?: () => void;
}

export const SEP: MenuItem = { separator: true };
