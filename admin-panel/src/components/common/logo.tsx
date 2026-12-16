import { useId } from "react";

import { cn } from "@/lib/utils";

/**
 * The Game Night app icon: a die under a crescent moon on the red tile. Same
 * artwork as img/brand/icon.svg in the game. Size it with a `size-*` class.
 */
export function Logo({ className, title }: { className?: string; title?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg viewBox="0 0 512 512" className={cn("size-7 shrink-0", className)} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d23a4c" />
          <stop offset="1" stopColor="#8e1427" />
        </linearGradient>
        <radialGradient id={`${id}gl`} cx="0.5" cy="0.42" r="0.6">
          <stop offset="0" stopColor="#fff" stopOpacity=".18" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id={`${id}m`}>
          <rect x="-100" y="-100" width="800" height="800" fill="#fff" />
          <circle cx="376" cy="150" r="112" fill="#000" />
        </mask>
      </defs>
      <rect width="512" height="512" rx="112" fill={`url(#${id}bg)`} />
      <rect width="512" height="512" rx="112" fill={`url(#${id}gl)`} />
      <circle cx="318" cy="196" r="132" fill="#ffd35c" mask={`url(#${id}m)`} />
      <path d="M150 100 Q156.4 113.6 170 120 Q156.4 126.4 150 140 Q143.6 126.4 130 120 Q143.6 113.6 150 100Z" fill="#fffaf0" />
      <path d="M108 185 Q111.52 192.48 119 196 Q111.52 199.52 108 207 Q104.48 199.52 97 196 Q104.48 192.48 108 185Z" fill="#fffaf0" />
      <path d="M420 359 Q424.16 367.84 433 372 Q424.16 376.16 420 385 Q415.84 376.16 407 372 Q415.84 367.84 420 359Z" fill="#fffaf0" />
      <ellipse cx="236" cy="430" rx="118" ry="16" fill="#000" opacity=".22" />
      <g transform="rotate(-9 232 300)">
        <rect x="116" y="200.24" width="232" height="232" rx="51.04" fill="#e9d8c0" />
        <rect x="116" y="184" width="232" height="232" rx="51.04" fill="#fffaf0" />
        <circle cx="169.4" cy="237.4" r="19.72" fill="#2a1418" />
        <circle cx="294.6" cy="237.4" r="19.72" fill="#2a1418" />
        <circle cx="232" cy="300" r="19.72" fill="#c8283d" />
        <circle cx="169.4" cy="362.6" r="19.72" fill="#2a1418" />
        <circle cx="294.6" cy="362.6" r="19.72" fill="#2a1418" />
      </g>
    </svg>
  );
}
