"use client";

import React from "react";
import { useThumbnailUrl } from "@/lib/image-memory";

interface ThumbnailImgProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  maxSide?: number;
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
  ...rest
}: ThumbnailImgProps): React.JSX.Element | null {
  const thumbSrc = useThumbnailUrl(src, maxSide);
  if (!src) return null;
  if (!thumbSrc) {
    return (
      <div
        aria-label={alt}
        className={`animate-pulse bg-[#1B1B1F] ${className}`}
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
      {...rest}
    />
  );
}
