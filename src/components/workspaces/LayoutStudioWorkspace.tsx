"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Grid2x2 } from "lucide-react";
import { toast } from "sonner";
import { useKadaStore } from "@/store/kada-store";
import type { TaskScope } from "@/types/kada";
import {
  BUILTIN_LAYOUT_BLUEPRINTS,
  LAYOUT_TEMPLATE_CATEGORIES,
  rasterizeTemplateForApi,
  type LayoutTemplateCategory,
  type LayoutTemplateItem,
} from "@/data/layout-templates";
import {
  clearCustomLayoutTemplates,
  deleteCustomLayoutTemplate,
  importCustomLayoutTemplates,
  loadCustomLayoutTemplates,
  saveDeliverableIdentityRefs,
} from "@/lib/layout-studio-idb";
import {
  buildSpecialLayoutPrompt,
  type LayoutPoseDensity,
  type LayoutTransferKind,
} from "@/lib/layout-studio-prompts";
import { unlockNotifyAudio } from "@/lib/workbench-notify";
import { sessionFetch } from "@/lib/authenticated-fetch";
import {
  createKadaId,
  fileToDataUrl,
  loadToolOutputPrefs,
  saveToolOutputPrefs,
} from "@/lib/idb";
import {
  imageRatio,
  parseImageSize,
  resolutionTierForSize,
} from "@/lib/image-output";
import { resolveImageModelForSpec } from "@/lib/model-routing";
import { DccButton } from "@/components/ui/dcc-primitives";
import type { ImageOutputValue } from "@/components/ui/ImageOutputControls";
import {
  DeliverablePickerModal,
  type PickedDeliverableItem,
} from "@/components/ui/DeliverablePickerModal";
import {
  StudioReviewStage,
  type StagePreviewOverride,
} from "@/components/canvas/StudioReviewStage";
import { LayoutTemplateSidebar } from "./layout-studio/LayoutTemplateSidebar";
import {
  LayoutControlSidebar,
  type ChildPhotoSlot,
  type TransferRefSlot,
} from "./layout-studio/LayoutControlSidebar";
import { LayoutTemplateGalleryModal } from "./layout-studio/LayoutTemplateGalleryModal";
import { LayoutRawPickerModal } from "./layout-studio/LayoutRawPickerModal";

const MAX_CHILD_PHOTOS = 5;
const ACCEPTED_IMAGE_RE = /^image\/(jpeg|png|webp)$/i;

export function LayoutStudioWorkspace(): React.JSX.Element {
  const {
    accountId,
    orderSessionId,
    outputDirHandle,
    resolveRawFullUrl,
    rawPool,
    identityCard,
    deliverables,
    managedModels,
    settings,
    setStageSourceMode,
    enqueueGenerationBatch,
  } = useKadaStore();

  const [assignScratchToOrder, setAssignScratchToOrder] = useState(false);

  const [customTemplates, setCustomTemplates] = useState<LayoutTemplateItem[]>([]);
  const [serverTemplates, setServerTemplates] = useState<LayoutTemplateItem[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    BUILTIN_LAYOUT_BLUEPRINTS[0]?.id ?? ""
  );
  const [activeCategory, setActiveCategory] = useState<
    LayoutTemplateCategory | "all"
  >("all");
  const [importCategory, setImportCategory] =
    useState<LayoutTemplateCategory>("门店自建");
  const [searchKeyword, setSearchKeyword] = useState("");
  const [galleryOpen, setGalleryOpen] = useState(false);

  const [childPhotos, setChildPhotos] = useState<ChildPhotoSlot[]>([]);
  const [prevSessionId, setPrevSessionId] = useState(orderSessionId);
  if (prevSessionId !== orderSessionId) {
    setPrevSessionId(orderSessionId);
    setAssignScratchToOrder(false);
    setChildPhotos((prev) => prev.filter((item) => item.sourceKind === "external"));
  }
  const [rawPickerMode, setRawPickerMode] = useState<"child" | "transfer" | null>(
    null
  );
  const [transferRef, setTransferRef] = useState<TransferRefSlot | null>(null);
  const [transferKinds, setTransferKinds] = useState<LayoutTransferKind[]>([
    "clothing",
    "styling",
    "lighting",
    "background",
  ]);
  const [deliverablePickerOpen, setDeliverablePickerOpen] = useState(false);

  const [poseDensity, setPoseDensity] = useState<LayoutPoseDensity>("6-8");
  const [headline, setHeadline] = useState("");
  const [subline, setSubline] = useState("");
  const [extraNotes, setExtraNotes] = useState("");

  const [outputSpec, setOutputSpecState] = useState<ImageOutputValue>(() =>
    loadToolOutputPrefs<ImageOutputValue>(accountId, "layout-studio", {
      ratio: "2:1",
      resolution: settings.resolution || "4K",
    })
  );
  const updateOutputSpec = useCallback(
    (next: ImageOutputValue) => {
      setOutputSpecState(next);
      saveToolOutputPrefs(accountId, "layout-studio", next);
    },
    [accountId]
  );

  const [submitting, setSubmitting] = useState(false);

  const customUrlsRef = useRef<string[]>([]);
  const tplFilesInputRef = useRef<HTMLInputElement>(null);
  const tplFolderInputRef = useRef<HTMLInputElement>(null);
  const childInputRef = useRef<HTMLInputElement>(null);
  const transferInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void loadCustomLayoutTemplates(accountId).then((stored) => {
      if (cancelled) {
        stored.forEach((s) => URL.revokeObjectURL(s.imageUrl));
        return;
      }
      customUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      customUrlsRef.current = stored.map((s) => s.imageUrl);
      const mapped: LayoutTemplateItem[] = stored.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        source: "custom",
        imageUrl: s.imageUrl,
        width: s.width,
        height: s.height,
        subtitle: s.width && s.height ? `${s.width}×${s.height}` : undefined,
      }));
      setCustomTemplates(mapped);
      if (mapped.length > 0) {
        setSelectedTemplateId((prev) =>
          prev.startsWith("bp-") ? mapped[0].id : prev
        );
      }
    });

    void sessionFetch("/api/layout-refs", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            items?: Array<{
              id: string;
              name: string;
              category?: string;
              imageUrl: string;
              width?: number;
              height?: number;
            }>;
          } | null
        ) => {
          if (cancelled || !Array.isArray(data?.items)) return;
          const catSet = new Set<string>(LAYOUT_TEMPLATE_CATEGORIES);
          const mapped: LayoutTemplateItem[] = data.items.map((item) => {
            const cat =
              item.category && catSet.has(item.category)
                ? (item.category as LayoutTemplateCategory)
                : "门店自建";
            const w = Number(item.width) || 0;
            const h = Number(item.height) || 0;
            return {
              id: item.id,
              name: item.name,
              category: cat,
              source: "server-ref",
              imageUrl: item.imageUrl,
              width: w,
              height: h,
              subtitle: w && h ? `全店共享 · ${w}×${h}` : "全店共享模板",
            };
          });
          setServerTemplates(mapped);
          if (mapped.length > 0) {
            setSelectedTemplateId((prev) =>
              prev.startsWith("bp-") ? mapped[0].id : prev
            );
          }
        }
      )
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [accountId]);

  useEffect(() => {
    return () => {
      customUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      customUrlsRef.current = [];
    };
  }, []);

  const allTemplates = useMemo(
    () => [...serverTemplates, ...customTemplates, ...BUILTIN_LAYOUT_BLUEPRINTS],
    [customTemplates, serverTemplates]
  );

  const selectedTemplate = useMemo(
    () =>
      allTemplates.find((t) => t.id === selectedTemplateId) ??
      allTemplates[0] ??
      null,
    [allTemplates, selectedTemplateId]
  );

  const filteredTemplates = useMemo(() => {
    const q = searchKeyword.trim().toLowerCase();
    return allTemplates.filter((item) => {
      if (activeCategory !== "all" && item.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.subtitle ?? "").toLowerCase().includes(q)
      );
    });
  }, [allTemplates, activeCategory, searchKeyword]);

  const activeModel = useMemo(
    () =>
      resolveImageModelForSpec({
        requestedModelId: settings.imageModelId,
        resolution: settings.resolution,
        ratio: "2:1",
        models: managedModels,
      }),
    [managedModels, settings.imageModelId, settings.resolution]
  );

  const modelSupportsExact2to1 = useMemo(() => {
    const sizes = activeModel?.outputSizes ?? [];
    return sizes.some((s) => {
      const dims = parseImageSize(s);
      return dims && imageRatio(dims.width, dims.height) === "2:1";
    });
  }, [activeModel]);

  const handleImportTemplateFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      if (list.length === 0) return;
      try {
        const added = await importCustomLayoutTemplates(
          accountId,
          list,
          importCategory
        );
        if (added.length === 0) {
          toast.warning("未找到可导入的 JPG / PNG / WebP 图片（单张 ≤ 30 MB）");
          return;
        }
        customUrlsRef.current.push(...added.map((s) => s.imageUrl));
        const mapped: LayoutTemplateItem[] = added.map((s) => ({
          id: s.id,
          name: s.name,
          category: s.category,
          source: "custom",
          imageUrl: s.imageUrl,
          width: s.width,
          height: s.height,
          subtitle: s.width && s.height ? `${s.width}×${s.height}` : undefined,
        }));
        setCustomTemplates((prev) =>
          [...mapped, ...prev].sort((a, b) =>
            a.name.localeCompare(b.name, "zh-CN", { numeric: true })
          )
        );
        setSelectedTemplateId(mapped[0].id);
        setStageSourceMode("preview");
        toast.success(
          `已导入 ${mapped.length} 款特色版参考图至「${importCategory}」`
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "导入版式失败");
      }
    },
    [accountId, importCategory, setStageSourceMode]
  );

  const handleDeleteCustomTemplate = useCallback(
    async (id: string) => {
      try {
        await deleteCustomLayoutTemplate(accountId, id);
        setCustomTemplates((prev) => {
          const target = prev.find((t) => t.id === id);
          if (target) {
            URL.revokeObjectURL(target.imageUrl);
            customUrlsRef.current = customUrlsRef.current.filter(
              (u) => u !== target.imageUrl
            );
          }
          return prev.filter((t) => t.id !== id);
        });
        toast.success("已删除该自建款式");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "删除失败");
      }
    },
    [accountId]
  );

  const handleClearCustomTemplates = useCallback(async () => {
    try {
      await clearCustomLayoutTemplates(accountId);
      customUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      customUrlsRef.current = [];
      setCustomTemplates([]);
      setSelectedTemplateId(
        serverTemplates[0]?.id ?? BUILTIN_LAYOUT_BLUEPRINTS[0]?.id ?? ""
      );
      toast.success("已清空门店自建款式");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "清空失败");
    }
  }, [accountId, serverTemplates]);

  const appendChildFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => ACCEPTED_IMAGE_RE.test(f.type));
    if (list.length === 0) {
      toast.warning("请上传 JPG、PNG 或 WebP 格式的孩子照片");
      return;
    }
    const items: ChildPhotoSlot[] = [];
    for (const file of list) {
      if (file.size > 25 * 1024 * 1024) {
        toast.warning(`${file.name} 超过 25 MB，已跳过`);
        continue;
      }
      const dataUrl = await fileToDataUrl(file);
      items.push({
        id: createKadaId("child"),
        name: file.name,
        dataUrl,
        sourceKind: "external",
      });
    }
    if (items.length === 0) return;
    setChildPhotos((prev) => {
      const merged = [...prev, ...items].slice(0, MAX_CHILD_PHOTOS);
      if (prev.length + items.length > MAX_CHILD_PHOTOS) {
        toast.info(
          `最多使用 ${MAX_CHILD_PHOTOS} 张孩子照片，已保留前 ${MAX_CHILD_PHOTOS} 张`
        );
      }
      return merged;
    });
  }, []);

  const handleFillFromIdentityCard = useCallback(() => {
    const slots = [
      identityCard.face,
      identityCard.full,
      identityCard.side,
    ].filter((item): item is NonNullable<typeof item> => Boolean(item?.dataUrl));
    if (slots.length === 0) {
      toast.warning("当前客单尚未设置三视图身份卡，可直接从客片池选取或上传");
      return;
    }
    setChildPhotos((prev) => {
      const seen = new Set(prev.map((p) => p.dataUrl));
      const fresh: ChildPhotoSlot[] = slots
        .filter((s) => !seen.has(s.dataUrl))
        .map((s) => ({
          id: createKadaId("child"),
          name: s.name,
          dataUrl: s.dataUrl,
          rawId: s.id,
          sourceKind: s.sourceKind ?? "external",
        }));
      return [...prev, ...fresh].slice(0, MAX_CHILD_PHOTOS);
    });
    toast.success(`已带入三视图身份卡（${slots.length} 张）`);
  }, [identityCard]);

  const handleSetTransferFile = useCallback(async (file?: File | null) => {
    if (!file) return;
    if (!ACCEPTED_IMAGE_RE.test(file.type)) {
      toast.warning("迁移参考图仅支持 JPG、PNG 或 WebP");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      toast.warning("迁移参考图需小于 25 MB");
      return;
    }
    const dataUrl = await fileToDataUrl(file);
    setTransferRef({ name: file.name, dataUrl });
  }, []);

  const toggleTransferKind = useCallback((kind: LayoutTransferKind) => {
    setTransferKinds((prev) =>
      prev.includes(kind) ? prev.filter((k) => k !== kind) : [...prev, kind]
    );
  }, []);

  const handlePickTransferDeliverable = useCallback(
    (picked: PickedDeliverableItem[]) => {
      const first = picked[0];
      if (!first) return;
      setTransferRef({
        name: first.card.title,
        dataUrl: first.revision.dataUrl,
      });
      toast.success(`已设「${first.card.title}」为迁移参考图`);
    },
    []
  );

  const identitySlotCount =
    (identityCard.face ? 1 : 0) +
    (identityCard.full ? 1 : 0) +
    (identityCard.side ? 1 : 0);

  const hasOrderChild = useMemo(
    () => childPhotos.some((p) => p.sourceKind === "order"),
    [childPhotos]
  );

  const layoutTaskScope: TaskScope =
    outputDirHandle && (hasOrderChild || assignScratchToOrder)
      ? "order"
      : "scratch";

  const handleGenerate = useCallback(async () => {
    if (!selectedTemplate) {
      toast.warning("请先在左栏选择一个特色版参考款式");
      return;
    }
    if (childPhotos.length === 0) {
      toast.warning("请先在右栏添加 1–5 张同一个孩子的照片");
      return;
    }
    if (!activeModel) {
      toast.warning("暂无可用生图模型，请先在偏好设置选择或联系管理员配置");
      return;
    }

    unlockNotifyAudio();
    setSubmitting(true);
    try {
      const layoutSourceUrl = await rasterizeTemplateForApi(selectedTemplate);
      const useTransfer = Boolean(transferRef && transferKinds.length > 0);
      const childUrls = await Promise.all(
        childPhotos
          .slice(0, MAX_CHILD_PHOTOS)
          .map((p) => resolveRawFullUrl(p.rawId, p.dataUrl))
      );
      const referenceDataUrls = useTransfer
        ? [...childUrls, transferRef!.dataUrl]
        : childUrls;

      const compiledPrompt = buildSpecialLayoutPrompt({
        childCount: childUrls.length,
        hasTransfer: useTransfer,
        transferKinds,
        poseDensity,
        headline,
        subline,
        extraNotes,
      });

      const effectiveRatio =
        outputSpec.ratio === "2:1" && !modelSupportsExact2to1
          ? "auto"
          : outputSpec.ratio;
      const effectiveSize =
        effectiveRatio !== "auto" ? outputSpec.imageOutputSize : undefined;
      const effectiveResolution =
        resolutionTierForSize(effectiveSize) ??
        outputSpec.resolution ??
        settings.resolution;

      const produced = await enqueueGenerationBatch([
        {
          title: `特色版 · ${selectedTemplate.name}`,
          sourceName: `${selectedTemplate.name}.png`,
          workspace: "layout-studio",
          mode: "special-layout",
          scope: layoutTaskScope,
          originRawId: childPhotos[0].rawId,
          // 真脸安全红线：F 擦回真脸严格取孩子首张身份照，绝不取版面参考图原模特
          originFaceUrl: childUrls[0],
          compareBaseUrl: layoutSourceUrl,
          inputDataUrl: layoutSourceUrl,
          stage: "e1-gen",
          revisionLabel: "特色版初稿",
          recipe: {
            workspace: "layout-studio",
            mode: "special-layout",
            modelId: settings.imageModelId,
            prompt: compiledPrompt,
            ratio: effectiveRatio,
            resolution: effectiveResolution,
            referenceUrl: layoutSourceUrl,
          },
          payload: {
            mode: "special-layout",
            sourceDataUrl: layoutSourceUrl,
            referenceDataUrls,
            prompt: compiledPrompt,
            ratio: effectiveRatio,
            size: effectiveSize,
            resolution: effectiveResolution,
            modelId: settings.imageModelId,
          },
        },
      ]);

      if (produced.length > 0) {
        await Promise.all(
          produced.map((card) =>
            saveDeliverableIdentityRefs(accountId, card.id, childUrls)
          )
        );
        toast.success(
          "特色版已生成！可在画布顶栏点「改文案」「调配色」或按 F 擦回真脸"
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "特色版生成异常");
    } finally {
      setSubmitting(false);
    }
  }, [
    accountId,
    activeModel,
    childPhotos,
    enqueueGenerationBatch,
    extraNotes,
    headline,
    layoutTaskScope,
    modelSupportsExact2to1,
    outputSpec.imageOutputSize,
    outputSpec.ratio,
    outputSpec.resolution,
    poseDensity,
    resolveRawFullUrl,
    selectedTemplate,
    settings.imageModelId,
    settings.resolution,
    subline,
    transferKinds,
    transferRef,
  ]);

  const stagePreviewOverride: StagePreviewOverride | null = useMemo(() => {
    if (!selectedTemplate) return null;
    const isBlueprint = selectedTemplate.source === "builtin-blueprint";
    return {
      url: selectedTemplate.imageUrl,
      title: selectedTemplate.name,
      subtitle: isBlueprint
        ? "内置 2:1 构图样板 · 建议在左栏批量导入门店实拍跨页样册效果更佳"
        : selectedTemplate.subtitle ||
          `${selectedTemplate.category} · 2:1 跨页参考款式`,
      badge: isBlueprint ? "构图样板 · 2:1" : "参考款式 · 2:1",
      tabLabel: "参考款式",
    };
  }, [selectedTemplate]);

  return (
    <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden bg-[#131315]">
      <input
        ref={tplFilesInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files) void handleImportTemplateFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={tplFolderInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        {...({
          webkitdirectory: "",
          directory: "",
        } as React.InputHTMLAttributes<HTMLInputElement>)}
        className="sr-only"
        onChange={(e) => {
          if (e.target.files) void handleImportTemplateFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={childInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files) void appendChildFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={transferInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        onChange={(e) => {
          void handleSetTransferFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      <LayoutTemplateSidebar
        allTemplates={allTemplates}
        filteredTemplates={filteredTemplates}
        selectedTemplateId={selectedTemplate?.id ?? ""}
        hasRealStudioRefs={
          customTemplates.length > 0 || serverTemplates.length > 0
        }
        activeCategory={activeCategory}
        onCategoryChange={setActiveCategory}
        importCategory={importCategory}
        onImportCategoryChange={setImportCategory}
        searchKeyword={searchKeyword}
        onSearchChange={setSearchKeyword}
        onSelectTemplate={(item) => {
          setSelectedTemplateId(item.id);
          setStageSourceMode("preview");
        }}
        onOpenGallery={() => setGalleryOpen(true)}
        onTriggerImportFiles={() => tplFilesInputRef.current?.click()}
        onTriggerImportFolder={() => tplFolderInputRef.current?.click()}
        onDropFiles={(files) => void handleImportTemplateFiles(files)}
        onDeleteCustom={(id) => void handleDeleteCustomTemplate(id)}
      />

      <div className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
        <StudioReviewStage
          stagePreviewOverride={stagePreviewOverride}
          emptyHint="在左栏挑选 2:1 跨页参考款式，右栏添加 1–5 张孩子多角度照片，即可一键生成特色版。"
          splitDropZones={{
            left: {
              label: "加入孩子照片 (1–5 张)",
              hint: "拖入同一娃多角度客片",
              onDrop: async (files) => {
                await appendChildFiles(files);
              },
            },
            right: {
              label: "导入排版参考款式",
              hint: "作为 2:1 跨页版式参考图",
              onDrop: async (files) => {
                await handleImportTemplateFiles(files);
              },
            },
          }}
          extraToolbarRight={
            <DccButton
              variant="ghost"
              size="xs"
              icon={<Grid2x2 className="h-3 w-3" />}
              onClick={() => setGalleryOpen(true)}
              title="大屏网格浏览全部特色版款式"
            >
              全部款式 ({allTemplates.length})
            </DccButton>
          }
        />
      </div>

      <LayoutControlSidebar
        selectedTemplate={selectedTemplate}
        onOpenGallery={() => setGalleryOpen(true)}
        childPhotos={childPhotos}
        maxChildPhotos={MAX_CHILD_PHOTOS}
        rawPoolCount={rawPool.length}
        deliverablesCount={deliverables.length}
        identitySlotCount={identitySlotCount}
        onTriggerChildUpload={() => childInputRef.current?.click()}
        onDropChildFiles={(files) => void appendChildFiles(files)}
        onOpenChildRawPicker={() => setRawPickerMode("child")}
        onFillFromIdentityCard={handleFillFromIdentityCard}
        onRemoveChildPhoto={(id) =>
          setChildPhotos((prev) => prev.filter((p) => p.id !== id))
        }
        onClearChildPhotos={() => setChildPhotos([])}
        transferRef={transferRef}
        transferKinds={transferKinds}
        onTriggerTransferUpload={() => transferInputRef.current?.click()}
        onRemoveTransferRef={() => setTransferRef(null)}
        onOpenTransferDeliverablePicker={() => setDeliverablePickerOpen(true)}
        onOpenTransferRawPicker={() => setRawPickerMode("transfer")}
        onToggleTransferKind={toggleTransferKind}
        poseDensity={poseDensity}
        onPoseDensityChange={setPoseDensity}
        headline={headline}
        onHeadlineChange={setHeadline}
        subline={subline}
        onSublineChange={setSubline}
        extraNotes={extraNotes}
        onExtraNotesChange={setExtraNotes}
        outputSpec={outputSpec}
        onOutputSpecChange={updateOutputSpec}
        hasActiveModel={Boolean(activeModel)}
        modelSupportsExact2to1={modelSupportsExact2to1}
        submitting={submitting}
        onGenerate={() => void handleGenerate()}
        taskScope={layoutTaskScope}
        assignToOrder={assignScratchToOrder}
        onToggleAssignToOrder={
          outputDirHandle && !hasOrderChild
            ? () => setAssignScratchToOrder((v) => !v)
            : undefined
        }
      />

      <LayoutTemplateGalleryModal
        open={galleryOpen}
        onClose={() => setGalleryOpen(false)}
        templates={allTemplates}
        selectedId={selectedTemplate?.id ?? ""}
        onSelect={(tpl) => {
          setSelectedTemplateId(tpl.id);
          setStageSourceMode("preview");
        }}
        onTriggerImportFiles={() => tplFilesInputRef.current?.click()}
        onTriggerImportFolder={() => tplFolderInputRef.current?.click()}
        onDeleteCustom={(id) => void handleDeleteCustomTemplate(id)}
        onClearCustom={() => void handleClearCustomTemplates()}
        customCount={customTemplates.length}
      />

      <LayoutRawPickerModal
        open={rawPickerMode === "child"}
        onClose={() => setRawPickerMode(null)}
        title="从客片池选取孩子照片"
        subtitle={`建议选同一娃不同角度（最多 ${MAX_CHILD_PHOTOS} 张）`}
        rawPool={rawPool}
        multiple
        maxSelect={MAX_CHILD_PHOTOS}
        initialSelectedUrls={childPhotos.map((p) => p.dataUrl)}
        onConfirm={(picked) =>
          setChildPhotos(
            picked.map((r) => ({
              id: createKadaId("child"),
              name: r.name,
              dataUrl: r.dataUrl,
              rawId: r.id,
              sourceKind: r.sourceKind ?? "external",
            }))
          )
        }
      />

      <LayoutRawPickerModal
        open={rawPickerMode === "transfer"}
        onClose={() => setRawPickerMode(null)}
        title="从客片池选取迁移参考图"
        subtitle="仅用于迁移所选服装 / 造型 / 光影 / 背景"
        rawPool={rawPool}
        multiple={false}
        onConfirm={(picked) => {
          const first = picked[0];
          if (first) setTransferRef({ name: first.name, dataUrl: first.dataUrl });
        }}
      />

      <DeliverablePickerModal
        open={deliverablePickerOpen}
        onClose={() => setDeliverablePickerOpen(false)}
        title="从成片墙选取迁移参考图"
        subtitle="可将已修好的主题成片直接作为服装 / 光影 / 背景迁移参考"
        multiple={false}
        confirmLabel="设为迁移参考"
        onConfirm={handlePickTransferDeliverable}
      />
    </div>
  );
}
