"use client";

import { useEffect, useState } from "react";

/**
 * Coarse device-tier check: narrow (phone-width) viewports and machines
 * reporting few logical cores are flagged as low-power. The marketing hero
 * no longer branches on this -- it renders one galaxy scene, tuned to the
 * cheaper end of its settings, for every device. The auth screens'
 * background swarm (see AuthBackdrop) is the remaining consumer: it still
 * drops pricier material settings (clearcoat, DoubleSide) on weaker devices.
 *
 * Lives in its own module so that one remaining consumer doesn't pull in
 * the marketing hero's heavier module graph just for this one boolean.
 */
export function useIsLowPowerDevice(): boolean {
  const [isLowPower, setIsLowPower] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const cores = navigator.hardwareConcurrency ?? 8;
    const update = () => setIsLowPower(query.matches || cores <= 4);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return isLowPower;
}
