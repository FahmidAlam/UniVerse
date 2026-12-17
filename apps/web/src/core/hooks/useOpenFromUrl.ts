import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * Opens one record from a link such as `?edit=CSE-2222`, so a "fix this" button
 * lands on the exact row instead of a long list. Runs once per link.
 */
export function useOpenFromUrl<T>(
  records: readonly T[],
  keyOf: (record: T) => string,
  open: (record: T) => void,
): void {
  const [params] = useSearchParams();
  const wanted = params.get("edit")?.trim().toUpperCase() ?? "";
  const opened = useRef("");

  useEffect(() => {
    if (!wanted || opened.current === wanted) return;
    const record = records.find((r) => keyOf(r).trim().toUpperCase() === wanted);
    if (!record) return;
    opened.current = wanted;
    open(record);
  }, [keyOf, open, records, wanted]);
}

/**
 * Opens an empty form filled in from a link such as `?new=CSE-2222&credit=3`, or
 * the existing record when there is one by now. Nothing is saved until the person
 * presses Save. `ready` is false while the records are still loading.
 */
export function useNewFromUrl<T>(
  ready: boolean,
  records: readonly T[],
  keyOf: (record: T) => string,
  open: (record: T) => void,
  openNew: (params: URLSearchParams) => void,
): void {
  const [params] = useSearchParams();
  const wanted = params.get("new")?.trim().toUpperCase() ?? "";
  const opened = useRef("");

  useEffect(() => {
    if (!ready || !wanted || opened.current === wanted) return;
    opened.current = wanted;
    const record = records.find((r) => keyOf(r).trim().toUpperCase() === wanted);
    if (record) open(record);
    else openNew(params);
  }, [keyOf, open, openNew, params, ready, records, wanted]);
}
