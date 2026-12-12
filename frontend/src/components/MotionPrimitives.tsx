import React, { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";

interface AnimatedCounterProps {
  value: number;
  decimals?: number;
  suffix?: string;
  prefix?: string;
  durationMs?: number;
  className?: string;
}

export const AnimatedCounter: React.FC<AnimatedCounterProps> = ({
  value,
  decimals = 0,
  suffix = "",
  prefix = "",
  durationMs = 700,
  className = "",
}) => {
  const prefersReduced = useReducedMotion();
  const [display, setDisplay] = useState<number>(prefersReduced ? value : 0);

  useEffect(() => {
    if (prefersReduced) {
      setDisplay(value);
      return;
    }
    let rafId = 0;
    const startVal = display;
    const diff = value - startVal;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / durationMs, 1);
      // Ease out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(startVal + diff * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        setDisplay(value);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, prefersReduced, durationMs]);

  const formatted =
    decimals > 0 ? display.toFixed(decimals) : Math.round(display).toLocaleString();

  return (
    <span className={className}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
};

interface MotionSectionProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}

export const MotionSection: React.FC<MotionSectionProps> = ({
  children,
  className = "",
  delay = 0,
}) => {
  const prefersReduced = useReducedMotion();
  if (prefersReduced) {
    return <div className={className}>{children}</div>;
  }
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
};

export const StaggerGrid: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = "",
}) => {
  const prefersReduced = useReducedMotion();
  if (prefersReduced) {
    return <div className={className}>{children}</div>;
  }
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: 0.05,
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
};

export const StaggerItem: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = "",
}) => {
  const prefersReduced = useReducedMotion();
  if (prefersReduced) {
    return <div className={className}>{children}</div>;
  }
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 8 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.25, ease: "easeOut" } },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
};

export type AiOrbState = "idle" | "listening" | "processing" | "speaking" | "thinking";

interface AiOrbProps {
  state?: AiOrbState;
  size?: "sm" | "md" | "lg";
  audioLevel?: number; // 0..1
  className?: string;
}

export const AiOrb: React.FC<AiOrbProps> = ({
  state = "idle",
  size = "md",
  audioLevel = 0,
  className = "",
}) => {
  const prefersReduced = useReducedMotion();
  const dim = size === "sm" ? 40 : size === "lg" ? 112 : 72;
  const clampedAudio = Math.min(Math.max(audioLevel, 0), 1);

  const coreColor =
    state === "listening"
      ? "from-cyan-400 via-blue-600 to-indigo-800"
      : state === "processing" || state === "thinking"
        ? "from-indigo-400 via-blue-600 to-slate-900"
        : state === "speaking"
          ? "from-sky-300 via-blue-500 to-blue-800"
          : "from-blue-400 via-blue-600 to-navy-900";

  const scaleFactor =
    prefersReduced
      ? 1
      : state === "listening"
        ? 1 + clampedAudio * 0.16
        : state === "speaking"
          ? 1.06
          : 1;

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${className}`}
      style={{ width: dim, height: dim }}
      aria-label={`AI Assistant ${state}`}
    >
      {/* Outer rotating orbital ring */}
      {!prefersReduced && (
        <motion.div
          animate={{
            rotate: 360,
            scale: state === "listening" ? 1 + clampedAudio * 0.18 : state === "processing" ? [1, 1.08, 1] : 1,
          }}
          transition={{
            rotate: {
              repeat: Infinity,
              duration: state === "processing" || state === "thinking" ? 3.2 : state === "listening" ? 4.5 : 9,
              ease: "linear",
            },
            scale: { duration: 0.25 },
          }}
          className="absolute inset-0 rounded-full border border-cyan-400/40"
          style={{
            borderTopColor: "rgba(37, 99, 235, 0.85)",
            borderRightColor: "rgba(6, 182, 212, 0.55)",
          }}
        />
      )}

      {/* Second counter-rotating ring */}
      {!prefersReduced && size !== "sm" && (
        <motion.div
          animate={{ rotate: -360 }}
          transition={{
            repeat: Infinity,
            duration: state === "processing" ? 4.5 : 14,
            ease: "linear",
          }}
          className="absolute inset-1.5 rounded-full border border-dashed border-blue-400/35"
        />
      )}

      {/* Subtle ambient glow */}
      <div
        className={`absolute inset-2 rounded-full blur-md transition-opacity duration-300 ${
          state === "idle" ? "opacity-35 bg-blue-500/30" : "opacity-65 bg-cyan-400/40"
        }`}
      />

      {/* 3D Core Sphere */}
      <motion.div
        animate={
          prefersReduced
            ? {}
            : {
                scale:
                  state === "idle"
                    ? [1, 1.04, 1]
                    : state === "processing" || state === "thinking"
                      ? [0.96, 1.07, 0.96]
                      : scaleFactor,
              }
        }
        transition={
          state === "idle" || state === "processing" || state === "thinking"
            ? { repeat: Infinity, duration: state === "idle" ? 3.2 : 1.4, ease: "easeInOut" }
            : { type: "spring", stiffness: 260, damping: 18 }
        }
        className={`relative rounded-full bg-gradient-to-br ${coreColor} shadow-inner border border-white/25 overflow-hidden`}
        style={{
          width: dim * 0.66,
          height: dim * 0.66,
          boxShadow:
            "inset -6px -6px 14px rgba(15, 31, 56, 0.65), inset 4px 4px 10px rgba(255, 255, 255, 0.35), 0 6px 18px rgba(37, 99, 235, 0.28)",
        }}
      >
        {/* Specular highlight */}
        <div
          className="absolute top-1.5 left-2 rounded-full bg-white/40 blur-[1px]"
          style={{ width: dim * 0.2, height: dim * 0.12, transform: "rotate(-25deg)" }}
        />
      </motion.div>
    </div>
  );
};
