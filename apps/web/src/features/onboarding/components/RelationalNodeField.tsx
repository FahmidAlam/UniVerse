import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { useTheme } from "@/shared/theme/ThemeProvider";

interface NodeParticle3D {
  x: number;
  y: number;
  z: number; // Depth in [0.18, 1.0]
  vx: number;
  vy: number;
  vz: number;
  baseRadius: number;
  twinklePhase: number;
  tone: "muted" | "accent" | "teal";
}

interface RippleWave {
  x: number;
  y: number;
  startTime: number;
  maxRadius: number;
}

export interface RelationalNodeFieldProps {
  className?: string;
  count?: number;
  connectDistance?: number;
}

const MAX_DPR = 2;

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

/**
 * 3D (x, y, z) perspective-projected node constellation scoped strictly behind
 * the Act I Hero, layered cleanly over `.academic-grid-backdrop` with `.mask-radial-fade`.
 * Supports desktop cursor gravity (~0.95) and passive click/tap gravity ripples,
 * pauses off-screen via IntersectionObserver and on hidden tabs, caps DPR at 2,
 * and renders a calm static frame under `prefers-reduced-motion: reduce`.
 */
export function RelationalNodeField({
  className,
  count = 72,
  connectDistance = 132,
}: RelationalNodeFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const host = canvas.parentElement;
    let rafId: number | null = null;
    let isVisibleInViewport = true;
    let width = 0;
    let height = 0;
    let particles: NodeParticle3D[] = [];
    const ripples: RippleWave[] = [];
    const pointer = { x: 0, y: 0, active: false };

    const readPalette = () => {
      const styles = window.getComputedStyle(document.documentElement);
      const muted = styles.getPropertyValue("--ink-muted").trim() || "#64748b";
      const accent = styles.getPropertyValue("--accent-brand").trim() || "#1d9bf0";
      const teal = styles.getPropertyValue("--sem-lab-bar").trim() || "#0d9488";
      return { muted, accent, teal };
    };

    let palette = readPalette();

    const initParticles = (w: number, h: number) => {
      const targetCount = w < 640 ? Math.max(24, Math.round(count * 0.5)) : count;
      const rand = createSeededRandom(20261129);
      particles = Array.from({ length: targetCount }, (_, idx) => {
        const angle = rand() * Math.PI * 2;
        const speed = 0.16 + rand() * 0.24;
        const tone: NodeParticle3D["tone"] =
          idx % 7 === 0 ? "teal" : idx % 4 === 0 ? "accent" : "muted";
        return {
          x: rand() * w,
          y: rand() * h,
          z: 0.2 + rand() * 0.8,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          vz: (rand() - 0.5) * 0.0014,
          baseRadius: 1.1 + rand() * 0.7,
          twinklePhase: rand() * Math.PI * 2,
          tone,
        };
      });
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (particles.length === 0) {
        initParticles(width, height);
      }
    };

    const colorFor = (tone: NodeParticle3D["tone"]) =>
      tone === "accent"
        ? palette.accent
        : tone === "teal"
          ? palette.teal
          : palette.muted;

    const drawFrame = (timeMs: number, advance: boolean) => {
      ctx.clearRect(0, 0, width, height);
      const centerX = width * 0.5;
      const centerY = height * 0.48;
      const centerPull = 0.00045;
      const cursorGravity = 0.95;

      // Prune expired ripples
      for (let r = ripples.length - 1; r >= 0; r--) {
        const elapsed = timeMs - ripples[r]!.startTime;
        if (elapsed > 1400) {
          ripples.splice(r, 1);
        }
      }

      if (advance) {
        for (const p of particles) {
          // Gentle center meridian attraction
          p.vx += (centerX - p.x) * centerPull * 0.014;
          p.vy += (centerY - p.y) * centerPull * 0.014;

          // Responsive desktop pointer gravity
          if (pointer.active) {
            const dx = pointer.x - p.x;
            const dy = pointer.y - p.y;
            const distSq = dx * dx + dy * dy;
            if (distSq > 25 && distSq < 260 * 260) {
              const dist = Math.sqrt(distSq);
              const pull = (1 - dist / 260) * cursorGravity * 0.045 * (0.6 + p.z * 0.5);
              p.vx += (dx / dist) * pull;
              p.vy += (dy / dist) * pull;
            }
          }

          // Click/tap expanding ripple impulse
          for (const ripple of ripples) {
            const progress = Math.max(0, Math.min(1, (timeMs - ripple.startTime) / 1400));
            const radius = progress * ripple.maxRadius;
            const dx = p.x - ripple.x;
            const dy = p.y - ripple.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 1 && Math.abs(dist - radius) < 42) {
              const impulse = (1 - Math.abs(dist - radius) / 42) * 0.14;
              p.vx += (dx / dist) * impulse;
              p.vy += (dy / dist) * impulse;
            }
          }

          // Damping + velocity cap
          p.vx *= 0.986;
          p.vy *= 0.986;
          const speed = Math.hypot(p.vx, p.vy);
          if (speed > 2.2) {
            p.vx = (p.vx / speed) * 2.2;
            p.vy = (p.vy / speed) * 2.2;
          }

          p.x += p.vx;
          p.y += p.vy;
          p.z += p.vz;

          if (p.z < 0.18) {
            p.z = 0.18;
            p.vz = Math.abs(p.vz);
          } else if (p.z > 1) {
            p.z = 1;
            p.vz = -Math.abs(p.vz);
          }

          if (p.x < 0) {
            p.x = 0;
            p.vx = Math.abs(p.vx);
          } else if (p.x > width) {
            p.x = width;
            p.vx = -Math.abs(p.vx);
          }
          if (p.y < 0) {
            p.y = 0;
            p.vy = Math.abs(p.vy);
          } else if (p.y > height) {
            p.y = height;
            p.vy = -Math.abs(p.vy);
          }
        }
      }

      // Project 3D coordinates (x, y, z) onto 2D viewport with gentle cursor parallax
      const projected = particles.map((p) => {
        const perspective = 0.56 + p.z * 0.62;
        const parallaxX = pointer.active ? (pointer.x - centerX) * (p.z - 0.5) * 0.04 : 0;
        const parallaxY = pointer.active ? (pointer.y - centerY) * (p.z - 0.5) * 0.04 : 0;
        const sx = centerX + (p.x - centerX) * perspective + parallaxX;
        const sy = centerY + (p.y - centerY) * perspective + parallaxY;
        return {
          ...p,
          sx,
          sy,
          sr: p.baseRadius * (0.68 + p.z * 0.72),
        };
      });

      // Draw expanding click/tap gravity ripple wavefronts
      for (const ripple of ripples) {
        const progress = Math.max(0, Math.min(1, (timeMs - ripple.startTime) / 1400));
        const radius = Math.max(0, progress * ripple.maxRadius);
        if (radius <= 0) continue;
        ctx.globalAlpha = (1 - progress) * 0.38;
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(ripple.x, ripple.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Draw 3D depth-attenuated relational conduits
      ctx.lineWidth = 0.85;
      for (let i = 0; i < projected.length; i++) {
        const a = projected[i]!;
        for (let j = i + 1; j < projected.length; j++) {
          const b = projected[j]!;
          const dx = a.sx - b.sx;
          const dy = a.sy - b.sy;
          const dist = Math.hypot(dx, dy);
          if (dist <= connectDistance) {
            const strength = 1 - dist / connectDistance;
            const depthWeight = 0.45 + ((a.z + b.z) * 0.5) * 0.65;
            let waveBoost = 0;
            for (const ripple of ripples) {
              const radius = ((timeMs - ripple.startTime) / 1400) * ripple.maxRadius;
              const midDist = Math.hypot((a.sx + b.sx) * 0.5 - ripple.x, (a.sy + b.sy) * 0.5 - ripple.y);
              if (Math.abs(midDist - radius) < 48) {
                waveBoost = 0.25;
              }
            }
            const hasColor = a.tone !== "muted" || b.tone !== "muted";
            ctx.globalAlpha = Math.min(
              0.85,
              strength * depthWeight * (hasColor ? 0.42 : 0.24) + waveBoost,
            );
            ctx.strokeStyle =
              a.tone !== "muted"
                ? colorFor(a.tone)
                : b.tone !== "muted"
                  ? colorFor(b.tone)
                  : palette.muted;
            ctx.beginPath();
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
            ctx.stroke();
          }
        }
      }

      // Draw back-to-front 3D nodes
      projected.sort((a, b) => a.z - b.z);
      for (const p of projected) {
        const twinkle =
          1 - 0.16 * (0.5 + 0.5 * Math.sin(timeMs * 0.0015 + p.twinklePhase));
        const depthLum = 0.48 + p.z * 0.52;
        ctx.globalAlpha = (p.tone !== "muted" ? 0.92 : 0.68) * depthLum * twinkle;
        ctx.fillStyle = colorFor(p.tone);
        ctx.beginPath();
        ctx.arc(p.sx, p.sy, p.sr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const tick = (now: number) => {
      if (!isVisibleInViewport || document.visibilityState !== "visible") {
        rafId = null;
        return;
      }
      drawFrame(now, true);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (prefersReducedMotion) {
        drawFrame(0, false);
        return;
      }
      if (rafId === null && isVisibleInViewport && document.visibilityState === "visible") {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    resize();
    palette = readPalette();
    startLoop();

    const handlePointerMove = (event: PointerEvent) => {
      if (prefersReducedMotion || event.pointerType !== "mouse") return;
      const rect = canvas.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.active = true;
    };

    const handlePointerLeave = () => {
      pointer.active = false;
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (prefersReducedMotion) return;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (ripples.length >= 3) ripples.shift();
      ripples.push({
        x,
        y,
        startTime: performance.now(),
        maxRadius: Math.max(width, height) * 0.52,
      });
    };

    if (host) {
      host.addEventListener("pointermove", handlePointerMove, { passive: true });
      host.addEventListener("pointerleave", handlePointerLeave, { passive: true });
      host.addEventListener("pointerdown", handlePointerDown, { passive: true });
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        resize();
        if (prefersReducedMotion) drawFrame(0, false);
      });
      resizeObserver.observe(canvas);
    }

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          isVisibleInViewport = Boolean(entry?.isIntersecting);
          if (isVisibleInViewport) {
            startLoop();
          } else {
            stopLoop();
          }
        },
        { threshold: 0.01 },
      );
      intersectionObserver.observe(canvas);
    }

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        startLoop();
      } else {
        stopLoop();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      stopLoop();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      document.removeEventListener("visibilitychange", handleVisibility);
      if (host) {
        host.removeEventListener("pointermove", handlePointerMove);
        host.removeEventListener("pointerleave", handlePointerLeave);
        host.removeEventListener("pointerdown", handlePointerDown);
      }
    };
  }, [connectDistance, count, prefersReducedMotion, resolvedTheme]);

  return (
    <>
      <div
        aria-hidden="true"
        className="academic-grid-backdrop mask-radial-fade pointer-events-none absolute inset-0"
      />
      <canvas
        ref={canvasRef}
        data-testid="relational-node-field"
        aria-hidden="true"
        className={cn(
          "mask-radial-fade pointer-events-none absolute inset-0 h-full w-full",
          resolvedTheme === "dark" ? "opacity-[0.52]" : "opacity-[0.36]",
          className,
        )}
      />
    </>
  );
}
