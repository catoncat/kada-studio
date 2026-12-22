import { isCreativeFaceLockEnabled, promptExplicitlyRequestsColorShift } from "@/lib/creative-guardrails";
import { resolutionTierForSize } from "@/lib/image-output";
import { imageInputToBlob } from "@/lib/direct-assets";
import { buildOpenAiImagesEditPrompt, type ChatCompletionMessage, type CompileGenerationRequest } from "@/lib/prompt-compiler";
import type { ImageCall } from "@/lib/direct-generate";
export const UNSUPPORTED_INPUT_FIDELITY_RE =
  /input_fidelity.*(?:unknown|unrecognized|unsupported|not\s+supported|invalid|unexpected|extra\s+inputs)|(?:unknown|unrecognized|unsupported|invalid|unexpected)\s+(?:parameter|field|argument)[^.\n]*input_fidelity/i;
export const UNSUPPORTED_QUALITY_RE =
  /quality.*(?:unknown|unrecognized|unsupported|not\s+supported|invalid|unexpected|extra\s+inputs)|(?:unknown|unrecognized|unsupported|invalid|unexpected)\s+(?:parameter|field|argument)[^.\n]*quality/i;

export interface GptImageQualityFlags {
  quality: boolean;
  inputFidelity: boolean;
}

function fallbackGptCutoutSize(ratio?: string): string {
  const m = /^(\d+):(\d+)$/.exec((ratio || "").trim());
  if (!m) return "1024x1536";
  const r = Number(m[1]) / Math.max(1, Number(m[2]));
  if (r >= 1.15) return "1536x1024";
  if (r >= 0.85) return "1024x1024";
  return "1024x1536";
}

function resolveGptImageQuality(compileInput: CompileGenerationRequest): "high" | "medium" {
  const faceLockEnabled = isCreativeFaceLockEnabled(
    compileInput.creativeGuardrails,
    compileInput.keepFaceFidelity,
  );
  if (
    compileInput.mode === "text-edit" ||
    (Boolean(compileInput.sourceDataUrl) && faceLockEnabled)
  ) {
    return "high";
  }
  const tier = resolutionTierForSize(compileInput.size) ?? compileInput.resolution;
  return tier === "1K" ? "medium" : "high";
}

export function buildOpenAiImagesRequest(
  options: ImageCall,
  qualityFlags: GptImageQualityFlags,
): { endpoint: string; headers: Record<string, string>; body: FormData | string } {
  const { model, resolvedSource, resolvedRefs, compiled, compileInput } = options;
  const { modelId, apiKey } = model;
  const inputs = [resolvedSource, ...resolvedRefs].filter(Boolean);
  const isGptImageModel = /(?:^|\/)gpt-image-/i.test(modelId);
  const requestedQuality = resolveGptImageQuality(compileInput);
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` };

  if (inputs.length > 0) {
    const fd = new FormData();
    fd.append("model", modelId);
    fd.append("n", "1");
    if (compileInput.mode === "region-crop-edit") {
      fd.set("background", "opaque");
      fd.set("output_format", "png");
    } else if (compileInput.mode === "shiguang-cutout") {
      fd.set("background", "transparent");
      fd.set("output_format", "png");
    }
    if (compileInput.size) {
      fd.append("size", compileInput.size);
    } else if (compileInput.mode === "shiguang-cutout" && isGptImageModel) {
      fd.append("size", fallbackGptCutoutSize(compileInput.ratio));
    }
    if (isGptImageModel) {
      fd.set("output_format", "png");
      if (qualityFlags.quality) {
        fd.set("quality", requestedQuality);
      }
      if (qualityFlags.inputFidelity) {
        fd.set("input_fidelity", "high");
      }
    }
    const hasExplicitGuardrails = Array.isArray(compileInput.creativeGuardrails);
    const faceLockEnabled = isCreativeFaceLockEnabled(
      compileInput.creativeGuardrails,
      compileInput.keepFaceFidelity,
    );
    const lockColor =
      !promptExplicitlyRequestsColorShift(compileInput.prompt) &&
      (hasExplicitGuardrails
        ? compileInput.creativeGuardrails!.includes("lock-color")
        : compileInput.mode === "text-edit");
    fd.append("prompt", buildOpenAiImagesEditPrompt({
      finalPrompt: compiled.finalPrompt,
      hasSource: Boolean(resolvedSource),
      refCount: resolvedRefs.length,
      mode: compileInput.mode,
      isLocalEdit: compileInput.isLocalEdit,
      keepFaceFidelity: faceLockEnabled,
      lockColor,
    }));
    // OpenAI-compatible gateways distinguish single-image and multi-image fields.
    const fieldName = inputs.length === 1 ? "image" : "image[]";
    for (let idx = 0; idx < inputs.length; idx++) {
      const { blob, ext } = imageInputToBlob(inputs[idx]);
      fd.append(fieldName, blob, `input_${idx}.${ext}`);
    }
    return { endpoint: "/images/edits", headers, body: fd };
  }

  headers["Content-Type"] = "application/json";
  const body = JSON.stringify({
    model: modelId,
    prompt: compiled.finalPrompt,
    size:
      compileInput.size ??
      (compileInput.mode === "shiguang-cutout" && isGptImageModel
        ? fallbackGptCutoutSize(compileInput.ratio)
        : undefined),
    ...(isGptImageModel
      ? {
          output_format: "png",
          ...(compileInput.mode === "shiguang-cutout" ? { background: "transparent" } : {}),
          ...(qualityFlags.quality ? { quality: requestedQuality } : {}),
        }
      : {}),
    n: 1,
  });
  return { endpoint: "/images/generations", headers, body };
}


export function isGeminiImageModel(modelId: string): boolean {
  return /gemini|nano-?banana|imagen/i.test(modelId);
}

export function geminiGenerateContentEndpoint(modelId: string): string {
  return `/v1beta/models/${encodeURIComponent(modelId.trim())}:generateContent`;
}

export function shouldFallbackGeminiNativeToChat(status: number, errorText: string): boolean {
  if (status === 404 || status === 405) return true;
  if (status === 400 && /not supported on|unknown endpoint|unsupported path/i.test(errorText || "")) {
    return true;
  }
  return false;
}

function resolveGeminiImageSize(modelId: string, resolution?: string): "1K" | "2K" | "4K" {
  const rawResolution = (resolution || "").toUpperCase();
  if (rawResolution === "1K" || rawResolution === "2K" || rawResolution === "4K") {
    return rawResolution;
  }
  const prefers4k = /nano-?banana-?(?:2\.?1|3|pro)|gemini-3/i.test(modelId);
  return prefers4k ? "4K" : "1K";
}

export function buildGeminiGenerateContentBody(
  modelId: string,
  messages: ChatCompletionMessage[],
  compileInput: ImageCall["compileInput"],
): Record<string, unknown> {
  const parts: Array<Record<string, unknown>> = [];
  for (const msg of messages) {
    if (typeof msg.content === "string") {
      if (msg.content.trim()) parts.push({ text: msg.content });
      continue;
    }
    if (!Array.isArray(msg.content)) continue;
    for (const part of msg.content) {
      if (part.type === "text") {
        if (part.text.trim()) parts.push({ text: part.text });
      } else if (part.type === "image_url") {
        const url = part.image_url?.url || "";
        const match = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(url);
        if (match) {
          parts.push({
            inline_data: {
              mime_type: match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase(),
              data: match[2].replace(/\s+/g, ""),
            },
          });
        }
      }
    }
  }

  const imageSize = resolveGeminiImageSize(modelId, compileInput.resolution);
  const imageConfig: Record<string, string> = { imageSize };
  const ratio = (compileInput.ratio || "").trim();
  if (ratio && ratio !== "auto") imageConfig.aspectRatio = ratio;

  return {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig,
    },
  };
}

export function buildChatCompletionBody(
  modelId: string,
  messages: unknown,
  compileInput: ImageCall["compileInput"],
): Record<string, unknown> {
  const body: Record<string, unknown> = { model: modelId, messages };
  if (!isGeminiImageModel(modelId)) return body;
  const imageSize = resolveGeminiImageSize(modelId, compileInput.resolution);
  const imageConfig: Record<string, string> = { image_size: imageSize };
  const ratio = (compileInput.ratio || "").trim();
  if (ratio && ratio !== "auto") imageConfig.aspect_ratio = ratio;
  body.extra_body = { google: { image_config: imageConfig } };
  return body;
}

