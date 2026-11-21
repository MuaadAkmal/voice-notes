import { selectRange } from '../folders';

/** Ctrl-click, or a click while selecting: one reel in or out. */
export function toggle(sel: Set<string>, id: string): Set<string> {
  const next = new Set(sel);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Shift-click: adds every reel shown between the anchor and this one (just this one when the anchor isn't shown). */
export function rangeSelect(order: string[], anchor: string | null, id: string, sel: Set<string>): Set<string> {
  return new Set([...sel, ...(anchor ? selectRange(order, anchor, id) : [id])]);
}
