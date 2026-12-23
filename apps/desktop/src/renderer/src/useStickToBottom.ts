import { useEffect, useLayoutEffect, useRef, type DependencyList } from "react";

/** Keeps a scrolling list pinned to its newest item, unless the user has scrolled up to read. */
export function useStickToBottom<T extends HTMLElement>(deps: DependencyList) {
  const ref = useRef<T>(null);
  const stick = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    };
    el.addEventListener("scroll", onScroll);
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, deps);

  return ref;
}
