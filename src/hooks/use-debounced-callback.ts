"use client";

import { useEffect, useState } from "react";

export interface Debounced<A extends unknown[]> {
  (...args: A): void;
  /** Runs a pending call immediately (e.g. on blur/unmount). */
  flush(): void;
  setTarget(fn: (...args: A) => void): void;
}

function createDebounced<A extends unknown[]>(delay: number): Debounced<A> {
  let target: ((...args: A) => void) | null = null;
  let timer: number | undefined;
  let pending: A | null = null;

  const flush = () => {
    window.clearTimeout(timer);
    const args = pending;
    pending = null;
    if (args && target) target(...args);
  };
  const call = (...args: A) => {
    pending = args;
    window.clearTimeout(timer);
    timer = window.setTimeout(flush, delay);
  };
  return Object.assign(call, {
    flush,
    setTarget: (fn: (...args: A) => void) => {
      target = fn;
    },
  });
}

/** Debounces `fn` (always calling its latest version); pending calls flush on unmount. */
export function useDebouncedCallback<A extends unknown[]>(fn: (...args: A) => void, delay: number): Debounced<A> {
  const [debounced] = useState(() => createDebounced<A>(delay));
  useEffect(() => {
    debounced.setTarget(fn);
  });
  useEffect(() => () => debounced.flush(), [debounced]);
  return debounced;
}
