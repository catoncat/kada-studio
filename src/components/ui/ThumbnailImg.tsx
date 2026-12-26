"use client";

import React, { useState } from "react";
import { useThumbnailUrl } from "@/lib/image-memory";

interface ThumbnailImgProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  maxSide?: number;
  fallback?: React.ReactNode;
}

/**
 * Renders a lightweight downscaled thumbnail (<= 360px JPEG ObjectURL) for large
 * 4K blob/data images so filmstrips and grids stay smooth without GPU OOM crashes.
 */
export function ThumbnailImg({
  src,
  maxSide = 360,
  alt = "",
  className = "",
  fallback,
  onError,
  ...rest
}: ThumbnailImgProps): React.JSX.Element | null {
  const thumbSrc = useThumbnailUrl(src, maxSide);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src) return null;
  if (!thumbSrc) {
    return (
      <div
        aria-label={alt}
        className={`animate-pulse bg-[#1B1B1F] ${className}`}
      />
    );
  }
  if (failedSrc === thumbSrc) {
    return fallback ? (
      <>{fallback}</>
    ) : (
      <div
        role="img"
        aria-label={alt}
        className={`bg-[#1B1B1F] ${className}`}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={thumbSrc}
      alt={alt}
      decoding="async"
      className={className}
      onError={(e) => {
        setFailedSrc(thumbSrc);
        onError?.(e);
      }}
      {...rest}
    />
  );
}
