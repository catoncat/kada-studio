"use client";

import { formatImageSizeLabel, imageRatio, parseImageSize, sizesForRatio } from "@/lib/image-output";
import { useKadaStore } from "@/store/kada-store";
import type { AspectRatioOption } from "@/types/kada";
import { DccSelect } from "./dcc-primitives";

export interface ImageOutputValue {
  ratio: AspectRatioOption;
  imageOutputSize?: string;
}

interface ImageOutputControlsProps {
  value?: ImageOutputValue;
  onChange?: (next: ImageOutputValue) => void;
}

export function ImageOutputControls({ value, onChange }: ImageOutputControlsProps = {}) {
  const { managedModels, settings, updateSettings } = useKadaStore();
  const model = managedModels.find(({ kind, modelId }) => kind === "image" && modelId === settings.imageModelId);
  const sizes = model?.outputSizes ?? [];
  const exactRatios = new Set<AspectRatioOption>();
  for (const size of sizes) {
    const dimensions = parseImageSize(size);
    if (dimensions) exactRatios.add(imageRatio(dimensions.width, dimensions.height));
  }
  const ratioOptions = [
    { value: "auto", label: "自动（按输入原比例）" } as const,
    ...[...exactRatios].map((item) => ({ value: item, label: item })),
  ];
  const activeRatio = value ? value.ratio : settings.ratio;
  const activeSize = value ? value.imageOutputSize : settings.imageOutputSize;
  const commit = (next: ImageOutputValue) => {
    if (onChange) onChange(next);
    else updateSettings(next);
  };

  const ratio = exactRatios.has(activeRatio) ? activeRatio : "auto";
  const outputs = sizesForRatio(sizes, ratio);
  const currentSize = activeSize && outputs.includes(activeSize)
    ? activeSize
    : outputs[0];

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <span className="block text-[11px] text-[#B4B4BC]">输出画幅比例</span>
        <DccSelect<AspectRatioOption>
          ariaLabel="输出画幅比例"
          value={ratio}
          disabled={!model}
          onChange={(nextRatio) => commit({ ratio: nextRatio, imageOutputSize: undefined })}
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
            onChange={(imageOutputSize) => commit({ ratio, imageOutputSize })}
            options={outputs.map((item) => ({ value: item, label: formatImageSizeLabel(item) }))}
            className="w-full"
          />
        </div>
      )}
      {outputs.length === 1 && currentSize && (
        <p className="dcc-mono text-[11px] text-[var(--kada-text-secondary)]">{formatImageSizeLabel(currentSize)}</p>
      )}
      {model && sizes.length > 0 && ratio === "auto" && (
        <p className="text-[11px] leading-relaxed text-[var(--kada-text-secondary)]">
          当前保持输入原比例；如需指定 2K / 4K 像素尺寸，请先选择具体画幅比例。
        </p>
      )}
      {model && !sizes.length && (
        <p className="text-[11px] text-[var(--kada-text-secondary)]">网关未提供此模型的尺寸列表。</p>
      )}
    </div>
  );
}
