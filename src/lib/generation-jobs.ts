import { promoteImageUrlToObjectUrl } from "@/lib/image-memory";
import type { GenerationJob, KadaSettings } from "@/types/kada";
import type { GenerationBatchTask } from "@/store/kada-store";

/** Store identifiers and lightweight previews; full retry inputs live in the retry store. */
export function describeGenerationTask(task: GenerationBatchTask) {
  const preview = task.inputDataUrl || task.payload.sourceDataUrl || task.originFaceUrl;
  const reference = task.payload.referenceDataUrls?.[0] || task.payload.referenceDataUrl;
  return {
    sourceName: task.sourceName,
    sourceItemId: task.sourceItemId,
    originRawId: task.originRawId,
    targetDeliverableId: task.targetDeliverableId,
    previewUrl: promoteImageUrlToObjectUrl(preview) || undefined,
    referenceUrl: promoteImageUrlToObjectUrl(reference) || undefined,
  };
}

export function freezeGenerationTask(task: GenerationBatchTask, settings: KadaSettings): GenerationBatchTask {
  const input = task.payload;
  const ratio = input.ratio || settings.ratio;
  const modelId = input.modelId || settings.imageModelId;
  const resolution = input.resolution || settings.resolution;
  return { ...task, payload: {
    ...input, ratio, modelId, resolution,
    size: input.size || (ratio === settings.ratio && ratio !== "auto" && modelId === settings.imageModelId && resolution === settings.resolution
      ? settings.imageOutputSize : undefined),
  } };
}

export function unfinishedBatchJobs(jobs: GenerationJob[], workspace: GenerationJob["workspace"]) {
  const relevant = jobs.filter((job) => job.workspace === workspace);
  const unfinished = new Set(relevant.filter((job) => job.status !== "completed")
    .map((job) => job.batchId || job.id));
  return relevant.filter((job) => unfinished.has(job.batchId || job.id))
    .sort((a, b) => a.createdAt - b.createdAt || (a.batchIndex ?? 0) - (b.batchIndex ?? 0));
}
