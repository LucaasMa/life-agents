import { GoogleGenAI, Type, type Content, type FunctionDeclaration, type Part, type Schema } from "@google/genai";
import { IntegrationError, type LlmProvider, type LlmRequest, type LlmResponse } from "./ports.js";

function toGeminiSchema(raw: Record<string, unknown>): Schema {
  const rawType = String(raw.type ?? "object").toUpperCase();
  const typeMap: Record<string, Type> = {
    OBJECT: Type.OBJECT,
    STRING: Type.STRING,
    NUMBER: Type.NUMBER,
    INTEGER: Type.INTEGER,
    BOOLEAN: Type.BOOLEAN,
    ARRAY: Type.ARRAY,
  };

  const schema: Schema = {
    type: typeMap[rawType] ?? Type.OBJECT,
  };

  if (typeof raw.description === "string") {
    schema.description = raw.description;
  }

  if (raw.properties && typeof raw.properties === "object") {
    const props: Record<string, Schema> = {};
    for (const [k, v] of Object.entries(raw.properties as Record<string, Record<string, unknown>>)) {
      props[k] = toGeminiSchema(v);
    }
    schema.properties = props;
  }

  if (Array.isArray(raw.required)) {
    schema.required = raw.required.map(String);
  }

  if (raw.items && typeof raw.items === "object") {
    schema.items = toGeminiSchema(raw.items as Record<string, unknown>);
  }

  return schema;
}

export function createGeminiLlmProvider(options: {
  apiKey: string;
  model: string;
}): LlmProvider {
  const ai = new GoogleGenAI({ apiKey: options.apiKey });

  return {
    async generate(request: LlmRequest): Promise<LlmResponse> {
      try {
        const contents: Content[] = request.history.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        }));

        const userParts: Part[] = [];
        if (request.audio) {
          userParts.push({
            inlineData: {
              mimeType: request.audio.mimeType,
              data: Buffer.from(request.audio.data).toString("base64"),
            },
          });
        }
        if (request.userText) {
          userParts.push({ text: request.userText });
        } else if (request.audio) {
          userParts.push({
            text: "Ouça a mensagem de voz do usuário e execute ou responda ao pedido.",
          });
        }

        if (userParts.length > 0) {
          contents.push({ role: "user", parts: userParts });
        }

        if (request.previousToolCalls && request.previousToolCalls.length > 0) {
          contents.push({
            role: "model",
            parts: request.previousToolCalls.map((tc) => ({
              functionCall: {
                name: tc.name,
                args: tc.args,
              },
            })),
          });
        }

        if (request.toolResults && request.toolResults.length > 0) {
          contents.push({
            role: "user",
            parts: request.toolResults.map((tr) => ({
              functionResponse: {
                name: tr.name,
                response: { result: tr.result },
              },
            })),
          });
        }

        const functionDeclarations: FunctionDeclaration[] = request.tools.map(
          (t) => ({
            name: t.name,
            description: t.description,
            parameters: toGeminiSchema(t.parameters),
          }),
        );

        const result = await ai.models.generateContent({
          model: options.model,
          contents,
          config: {
            systemInstruction: request.systemInstruction,
            tools:
              functionDeclarations.length > 0
                ? [{ functionDeclarations }]
                : undefined,
          },
        });

        const toolCalls = (result.functionCalls ?? []).map((fc) => ({
          name: fc.name ?? "",
          args: (fc.args ?? {}) as Record<string, unknown>,
        }));

        return {
          text: result.text ?? undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const isAuth = /api key|401|403|permission_denied/i.test(message);
        throw new IntegrationError(
          "gemini",
          isAuth ? "auth_expired" : "api_error",
          message,
          error,
        );
      }
    },
  };
}
