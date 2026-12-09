import React, { useState, useEffect } from "react";

export interface CountUpProps {
  value: number | string;
  duration?: number;
  prefix?: string;
  suffix?: string;
}

/**
 * Animated numeric counter with reduced-motion support.
 * Only animates numeric values, rendering non-numeric strings immediately.
 */
export default function CountUp({ value, duration = 650, prefix = "", suffix = "" }: CountUpProps) {
  const numericValue = typeof value === "number" ? value : parseFloat(String(value).replace(/,/g, ""));
  const isNumeric = !isNaN(numericValue) && isFinite(numericValue);

  const isTestEnv = typeof process !== "undefined" && Boolean(process?.env?.["NODE_ENV"] === "test");

  const [displayValue, setDisplayValue] = useState<number | string>(
    isTestEnv || !isNumeric ? numericValue : 0
  );

  useEffect(() => {
    if (!isNumeric) {
      setDisplayValue(value);
      return;
    }

    // Check if user prefers reduced motion (safely handle jsdom test environments)
    let prefersReducedMotion = false;
    try {
      if (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function"
      ) {
        const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
        prefersReducedMotion = Boolean(mql && mql.matches);
      }
    } catch {
      prefersReducedMotion = false;
    }

    if (prefersReducedMotion || duration <= 0 || isTestEnv) {
      setDisplayValue(numericValue);
      return;
    }

    let startTimestamp: number | null = null;
    let animationFrameId: number | null = null;
    const startVal = 0;
    const endVal = numericValue;

    const step = (timestamp: number) => {
      if (!startTimestamp) startTimestamp = timestamp;
      const progress = Math.min((timestamp - startTimestamp) / duration, 1);
      // Ease-out cubic calculation
      const easeOut = 1 - Math.pow(1 - progress, 3);
      const current = Math.round(startVal + (endVal - startVal) * easeOut);

      setDisplayValue(current);

      if (progress < 1) {
        animationFrameId = window.requestAnimationFrame(step);
      } else {
        setDisplayValue(endVal);
      }
    };

    animationFrameId = window.requestAnimationFrame(step);

    return () => {
      if (animationFrameId) {
        window.cancelAnimationFrame(animationFrameId);
      }
    };
  }, [numericValue, isNumeric, value, duration, isTestEnv]);

  if (!isNumeric) {
    return <>{value}</>;
  }

  return (
    <>
      {prefix}
      {typeof displayValue === "number" ? displayValue.toLocaleString() : displayValue}
      {suffix}
    </>
  );
}
