"use client";

import { imageRatio, parseImageSize, sizesForRatio } from "@/lib/image-output";
import { useKadaStore } from "@/store/kada-store";
import type { AspectRatioOption } from "@/types/kada";
import { DccSelect } from "./dcc-primitives";

export function ImageOutputControls() {
  const { managedModels, settings, updateSettings } = useKadaStore();
  const model = managedModels.find(({ kind, modelId }) => kind === "image" && modelId === settings.imageModelId);
  const sizes = model?.outputSizes ?? [];
  const exactRatios = new Set<AspectRatioOption>();
  for (const size of sizes) {
    const dimensions = parseImageSize(size);
    if (dimensions) exactRatios.add(imageRatio(dimensions.width, dimensions.height));
  }
  const ratioOptions = [
    { value: "auto", label: "自动（由模型决定）" } as const,
    ...[...exactRatios].map((value) => ({ value, label: value })),
  ];
  const ratio = exactRatios.has(settings.ratio) ? settings.ratio : "auto";
  const outputs = sizesForRatio(sizes, ratio);
  const currentSize = settings.imageOutputSize && outputs.includes(settings.imageOutputSize)
    ? settings.imageOutputSize
    : outputs[0];

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <span className="block text-[11px] text-[#B4B4BC]">输出画幅比例</span>
        <DccSelect<AspectRatioOption>
          ariaLabel="输出画幅比例"
          value={ratio}
          disabled={!model}
          onChange={(ratio) => updateSettings({ ratio, imageOutputSize: undefined })}
          options={ratioOptions}
          className="w-full"
        />
      </div>
      {outputs.length > 1 && (
        <div className="space-y-1">
          <span className="block text-[11px] text-[#B4B4BC]">输出像素尺寸</span>
          <DccSelect
            ariaLabel="输出像素尺寸"
            value={currentSize}
            onChange={(imageOutputSize) => updateSettings({ imageOutputSize })}
            options={outputs.map((value) => ({ value, label: value.replace("x", " × ") }))}
            className="w-full"
          />
        </div>
      )}
      {outputs.length === 1 && (
        <p className="dcc-mono text-[11px] text-[var(--kada-text-secondary)]">{currentSize.replace("x", " × ")} px</p>
      )}
      {model && !sizes.length && (
        <p className="text-[11px] text-[var(--kada-text-secondary)]">网关未提供此模型的尺寸列表。</p>
      )}
    </div>
  );
}
