"use client";

import React, { useId } from "react";
import Image from "next/image";
import { cn } from "cn";

interface MarkProps {
  className?: string;
}

/**
 * Geometric interlocking EX monogram faithful to the EMPIRE X brand mark.
 */
export function EmpireXMark({ className }: MarkProps) {
  const uid = useId().replace(/:/g, "");
  const gradId = `ex-blue-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <defs>
        <linearGradient
          id={gradId}
          x1="6"
          y1="10"
          x2="58"
          y2="54"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#06B6FF" />
          <stop offset="52%" stopColor="#0E5BFF" />
          <stop offset="100%" stopColor="#0720BF" />
        </linearGradient>
      </defs>

      {/* Left interlocking E + left arms of X */}
      <path
        d="M5 10 H33 L39 19 L33.5 27 L27.5 18.5 H14 V27.5 H25 L28.5 32 L25 36.5 H14 V45.5 H27.5 L33.5 37 L39 45 L33 54 H5 Z"
        fill={`url(#${gradId})`}
      />
      {/* Lower-left facet shading */}
      <path
        d="M22 54 L27.5 45.5 L33.5 37 L39 45 L33 54 Z"
        fill="#04137A"
        fillOpacity="0.22"
      />

      {/* Right chevron arm of X */}
      <path
        d="M49.5 10 H59 L45 32 L59 54 H49.5 L35.5 32 Z"
        fill={`url(#${gradId})`}
      />
      {/* Lower-right facet shading */}
      <path
        d="M35.5 32 L45 32 L59 54 H49.5 Z"
        fill="#04137A"
        fillOpacity="0.24"
      />
    </svg>
  );
}

/**
 * Six-fold interwoven geometric GPT rosette knot.
 */
export function GptMark({ className }: MarkProps) {
  const angles = [0, 60, 120, 180, 240, 300];

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      <g
        stroke="currentColor"
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {angles.map((angle) => (
          <path
            key={angle}
            d="M 21.9 14.5 A 11.5 11.5 0 1 1 41.96 25.75 L 35.18 37.5"
            transform={angle === 0 ? undefined : `rotate(${angle} 32 32)`}
          />
        ))}
      </g>
    </svg>
  );
}

interface BrandMarkProps {
  compact?: boolean;
  className?: string;
}

/**
 * Icon-only EMPIRE X × GPT collaboration web logo (theme-adaptive Light/Dark).
 */
export function BrandMark({ compact = false, className }: BrandMarkProps) {
  const heightClass = compact ? "h-6 w-auto" : "h-8 w-auto";

  return (
    <span className={cn("inline-flex items-center select-none", className)}>
      <Image
        src="/brand/empirex-gpt-web-light.png"
        alt="EMPIRE X × GPT"
        width={391}
        height={160}
        unoptimized
        loading="eager"
        decoding="async"
        className={cn(heightClass, "object-contain dark:hidden")}
      />
      <Image
        src="/brand/empirex-gpt-web-dark.png"
        alt="EMPIRE X × GPT"
        width={391}
        height={160}
        unoptimized
        loading="eager"
        decoding="async"
        className={cn("hidden", heightClass, "object-contain dark:block")}
      />
    </span>
  );
}
