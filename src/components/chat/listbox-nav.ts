import type { KeyboardEvent } from "react";

/**
 * Arrow-key navigation for the hand-rolled listboxes (model + note-scope pickers): ArrowUp/Down move focus
 * between the option buttons (wrapping), Home/End jump to the ends. Returns true when handled.
 */
export function moveOptionFocus(event: KeyboardEvent<HTMLElement>, list: HTMLElement | null): boolean {
  if (!list) return false;
  const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
  if (options.length === 0) return false;
  const current = options.indexOf(document.activeElement as HTMLElement);
  let next: number;
  switch (event.key) {
    case "ArrowDown":
      next = current < 0 ? 0 : (current + 1) % options.length;
      break;
    case "ArrowUp":
      next = current < 0 ? options.length - 1 : (current - 1 + options.length) % options.length;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = options.length - 1;
      break;
    default:
      return false;
  }
  event.preventDefault();
  options[next].focus();
  return true;
}

/** Focuses the selected option (or the first) once a listbox opens. */
export function focusInitialOption(list: HTMLElement | null): void {
  const target =
    list?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]') ?? list?.querySelector<HTMLElement>('[role="option"]');
  target?.focus();
}
