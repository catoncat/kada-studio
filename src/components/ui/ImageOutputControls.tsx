"use client";

import {
  formatImageSizeLabel,
  imageRatio,
  parseImageSize,
  pickSizeForTier,
  resolutionTierForSize,
  sizesForRatio,
} from "@/lib/image-output";
import { resolveImageModelForSpec } from "@/lib/model-routing";
import { useKadaStore } from "@/store/kada-store";
import {
  ASPECT_RATIO_OPTIONS,
  type AspectRatioOption,
  type OutputFormatOption,
  type ResolutionOption,
} from "@/types/kada";
import { DccSelect, SegmentedControl } from "./dcc-primitives";

export interface ImageOutputValue {
  ratio: AspectRatioOption;
  imageOutputSize?: string;
  resolution?: ResolutionOption;
}

interface ImageOutputControlsProps {
  value?: ImageOutputValue;
  onChange?: (next: ImageOutputValue) => void;
}

const TIER_ORDER: ResolutionOption[] = ["4K", "2K", "1K"];

export function ImageOutputControls({ value, onChange }: ImageOutputControlsProps = {}) {
  const { managedModels, settings, updateSettings } = useKadaStore();
  const activeRatio = value ? value.ratio : settings.ratio;
  const activeSize = value ? value.imageOutputSize : settings.imageOutputSize;
  const activeResolution: ResolutionOption =
    (value ? value.resolution : settings.resolution) ?? "4K";
  const model = resolveImageModelForSpec({
    requestedModelId: settings.imageModelId,
    resolution: activeResolution,
    ratio: activeRatio,
    models: managedModels,
  });
  const sizes = model?.outputSizes ?? [];
  const exactRatios = new Set<AspectRatioOption>();
  const availableTiers = new Set<ResolutionOption>();
  for (const size of sizes) {
    const dimensions = parseImageSize(size);
    if (dimensions) exactRatios.add(imageRatio(dimensions.width, dimensions.height));
    const tier = resolutionTierForSize(size);
    if (tier) availableTiers.add(tier);
  }
  const tierOptions = sizes.length > 0
    ? TIER_ORDER.filter((tier) => availableTiers.has(tier))
    : TIER_ORDER;
  const fallbackRatios = new Set<AspectRatioOption>(
    ASPECT_RATIO_OPTIONS.filter((item) => item.value !== "auto").map((item) => item.value)
  );
  const ratioOptions = sizes.length > 0
    ? [
        { value: "auto", label: "自动（按输入原比例）" } as const,
        ...[...exactRatios].map((item) => ({ value: item, label: item })),
      ]
    : [
        { value: "auto", label: "自动（按输入原比例）" } as const,
        ...ASPECT_RATIO_OPTIONS.filter((item) => item.value !== "auto"),
      ];
  const commit = (next: ImageOutputValue) => {
    if (onChange) onChange(next);
    else updateSettings(next);
  };

  const ratio = sizes.length > 0
    ? (exactRatios.has(activeRatio) ? activeRatio : "auto")
    : (fallbackRatios.has(activeRatio) ? activeRatio : "auto");
  const outputs = sizesForRatio(sizes, ratio);
  const currentSize = activeSize && outputs.includes(activeSize)
    ? activeSize
    : pickSizeForTier(outputs, activeResolution) ?? outputs[0];
  const currentTier = tierOptions.includes(activeResolution)
    ? activeResolution
    : tierOptions[0] ?? activeResolution;

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <span className="block text-[11px] text-[#B4B4BC]">输出画幅比例</span>
        <DccSelect<AspectRatioOption>
          ariaLabel="输出画幅比例"
          value={ratio}
          disabled={!model}
          onChange={(nextRatio) => {
            if (nextRatio === "auto") {
              commit({
                ratio: "auto",
                imageOutputSize: undefined,
                resolution: activeResolution,
              });
              return;
            }
            const nextOutputs = sizesForRatio(sizes, nextRatio);
            const nextSize = pickSizeForTier(nextOutputs, activeResolution);
            commit({
              ratio: nextRatio,
              imageOutputSize: nextSize,
              resolution: resolutionTierForSize(nextSize) ?? activeResolution,
            });
          }}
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
            onChange={(imageOutputSize) =>
              commit({
                ratio,
                imageOutputSize,
                resolution: resolutionTierForSize(imageOutputSize) ?? activeResolution,
              })
            }
            options={outputs.map((item) => ({ value: item, label: formatImageSizeLabel(item) }))}
            className="w-full"
          />
        </div>
      )}
      {outputs.length === 1 && currentSize && (
        <p className="dcc-mono text-[11px] text-[var(--kada-text-secondary)]">{formatImageSizeLabel(currentSize)}</p>
      )}
      {model && ((sizes.length > 0 && ratio === "auto") || !sizes.length) && (
        <div className="space-y-1.5">
          {tierOptions.length > 1 && (
            <div className="space-y-1">
              <span className="block text-[11px] text-[#B4B4BC]">输出清晰度</span>
              <SegmentedControl<ResolutionOption>
                fullWidth
                size="xs"
                value={currentTier}
                onChange={(resolution) =>
                  commit({
                    ratio: sizes.length > 0 ? "auto" : ratio,
                    imageOutputSize: undefined,
                    resolution,
                  })
                }
                options={tierOptions.map((tier) => ({
                  value: tier,
                  label: tier === "4K" ? "4K 超清" : tier === "2K" ? "2K 高清" : "1K 小样",
                }))}
              />
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-[var(--kada-text-secondary)]">
            {ratio === "auto"
              ? `按输入原图比例自动匹配 ${currentTier}（无原图时按 1:1 ${currentTier}）。`
              : `按 ${ratio} 画幅输出 ${currentTier}。`}
          </p>
        </div>
      )}
      {!onChange && (
        <div className="space-y-1 pt-0.5">
          <span className="block text-[11px] text-[#B4B4BC]">导出格式</span>
          <SegmentedControl<OutputFormatOption>
            fullWidth
            size="xs"
            value={settings.outputFormat}
            onChange={(outputFormat) => updateSettings({ outputFormat })}
            options={[
              { value: "jpg", label: "JPG 高清" },
              { value: "png", label: "PNG 无损" },
              { value: "webp", label: "WebP" },
            ]}
          />
          {settings.outputFormat === "jpg" && (
            <p className="text-[11px] leading-relaxed text-[var(--kada-text-secondary)]">
              最高画质 JPG 导出（纯色背景成片体积较小属正常）；需零压缩放大精修可选 PNG 无损。
            </p>
          )}
        </div>
      )}
    </div>
  );
}
