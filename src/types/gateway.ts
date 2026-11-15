export interface GatewayModel {
  id: string;
  name?: string;
  suggestedUse?: "image" | "agent";
  contextWindow?: number;
  maxInputTokens?: number;
  maxOutputTokens?: number;
  inputModalities?: string[];
  outputModalities?: string[];
  sizes?: string[];
  endpoints?: string[];
  parameters?: string[];
}
