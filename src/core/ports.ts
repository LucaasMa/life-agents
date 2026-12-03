export interface Clock {
  now(): Date;
}

export interface AudioAttachment {
  mimeType: string;
  data: Uint8Array;
}

export interface IncomingMessage {
  userId: string;
  text?: string;
  audio?: AudioAttachment;
}

export interface ConfirmationCallback {
  userId: string;
  confirmationId: string;
  decision: "confirm" | "cancel";
  messageId?: string;
}

export interface MessageChannel {
  sendText(userId: string, text: string): Promise<string>;
  sendConfirmation(
    userId: string,
    text: string,
    confirmationId: string,
  ): Promise<string>;
  editMessage(userId: string, messageId: string, text: string): Promise<void>;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult {
  name: string;
  result: unknown;
}

export interface ToolStep {
  toolCalls: ToolCall[];
  rawModelContent?: unknown;
  toolResults: ToolResult[];
}

export interface LlmRequest {
  systemInstruction: string;
  history: ConversationMessage[];
  userText?: string;
  audio?: AudioAttachment;
  tools: ToolDefinition[];
  toolSteps?: ToolStep[];
}

export interface LlmResponse {
  text?: string;
  toolCalls?: ToolCall[];
  rawModelContent?: unknown;
}

export interface LlmProvider {
  generate(request: LlmRequest): Promise<LlmResponse>;
}

export interface KnownContact {
  alias: string;
  name: string;
  email: string;
}

export type ConfirmationStatus = "pending" | "confirmed" | "cancelled" | "expired";

export interface PendingConfirmation {
  id: string;
  actionType: "create_event" | "update_event" | "delete_event";
  payload: Record<string, unknown>;
  status: ConfirmationStatus;
  messageId?: string;
  createdAt: string;
  expiresAt: string;
}

export type RoutineType = "morning_summary" | "evening_preview";

export class IntegrationError extends Error {
  readonly service: "google_calendar" | "google_tasks" | "gemini" | "telegram";
  readonly code: "auth_expired" | "api_error";

  constructor(
    service: IntegrationError["service"],
    code: IntegrationError["code"],
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = "IntegrationError";
    this.service = service;
    this.code = code;
  }
}
