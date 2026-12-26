export type BillingOwner = "provider" | "customer";
export type DeliveryMode = "proxy" | "direct";
export type ServiceKey = "jev" | "multimodal";
export type ServiceCategory = "image" | "jev" | "multimodal" | "agent";
export type UsageDeliveryMode = "proxy" | "direct" | "server";
export type ServiceConfigSource = "db" | "env" | "unconfigured";
export type ReasoningEffortOption = "" | "none" | "low" | "medium" | "high";

export interface ManagedServiceConfig {
  serviceKey: ServiceKey;
  enabled: boolean;
  source: ServiceConfigSource;
  baseUrl: string;
  hasApiKey: boolean;
  modelId: string;
  fallbackModels: string[];
  reasoningEffort: ReasoningEffortOption;
  billingOwner: BillingOwner;
  priceInputPerMMicroCny: number | null;
  priceOutputPerMMicroCny: number | null;
  pricePerCallMicroCny: number | null;
  updatedAt: number | null;
}

export const BILLING_OWNER_LABELS: Readonly<Record<BillingOwner, string>> = {
  provider: "我方接口",
  customer: "客户自备",
};

export const DELIVERY_MODE_LABELS: Readonly<Record<DeliveryMode, string>> = {
  proxy: "服务端代发",
  direct: "浏览器直连",
};

export const USAGE_DELIVERY_MODE_LABELS: Readonly<Record<UsageDeliveryMode, string>> = {
  proxy: "服务端代发",
  direct: "浏览器直连",
  server: "服务端调用",
};

export const SERVICE_CATEGORY_LABELS: Readonly<Record<ServiceCategory, string>> = {
  image: "生图",
  jev: "JEV 识别",
  multimodal: "多模态选墙",
  agent: "提示词助手",
};

export interface BillingBucketSummary {
  key: string;
  label: string;
  calls: number;
  succeeded: number;
  failed: number;
  images: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costMicroCny: number;
  unpricedCount: number;
}

export interface BillingModelSummary {
  modelId: string;
  modelName: string;
  serviceCategory: ServiceCategory;
  billingOwner: BillingOwner;
  calls: number;
  succeeded: number;
  failed: number;
  images: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costMicroCny: number;
  unpricedCount: number;
}

export interface BillingSummary {
  totals: {
    totalCostMicroCny: number;
    providerCostMicroCny: number;
    customerCostMicroCny: number;
    unpricedCount: number;
    imageCount: number;
    imageCalls: number;
    imageFailed: number;
    aiCalls: number;
    aiFailed: number;
    totalTokens: number;
  };
  byCategory: BillingBucketSummary[];
  byAccount: BillingBucketSummary[];
  byModel: BillingModelSummary[];
}

export interface BillingFilterParams {
  from: number;
  until: number;
  userId?: string;
  billingOwner?: BillingOwner | "";
  serviceCategory?: ServiceCategory | "";
}
