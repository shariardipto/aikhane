import { useEffect, useState } from "react";

/**
 * Touch-first device (phone or tablet): its main pointer is a finger. Decided by input, not screen width,
 * so a narrow laptop window still counts as a computer (it has no camera to open) and a big tablet as touch.
 * Updates live, e.g. when a tablet gets a trackpad or the browser's device mode is switched.
 */
const QUERY = "(pointer: coarse)";

export function useTouchDevice(): boolean {
  const [touch, setTouch] = useState(() => typeof window !== "undefined" && window.matchMedia(QUERY).matches);
  useEffect(() => {
    const media = window.matchMedia(QUERY);
    const update = () => setTouch(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return touch;
}
