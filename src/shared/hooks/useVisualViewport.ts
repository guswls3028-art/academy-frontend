import { useLayoutEffect, type RefObject } from "react";

/** On iOS the keyboard can both shrink and pan the visible part of the layout viewport. */
export function useVisualViewport(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  useLayoutEffect(() => {
    const node = ref.current;
    const viewport = window.visualViewport;
    if (!enabled || !node || !viewport) return;
    const update = () => {
      node.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
      node.style.setProperty("--visible-height", `${viewport.height}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      node.style.removeProperty("--visible-top");
      node.style.removeProperty("--visible-height");
    };
  }, [enabled, ref]);
}
