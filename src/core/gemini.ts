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
  fallbackModels?: string[];
}): LlmProvider {
  const ai = new GoogleGenAI({ apiKey: options.apiKey });
  const fallbackModels = options.fallbackModels ?? [
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
  ];

  async function generateWithRetry(
    params: Parameters<typeof ai.models.generateContent>[0],
  ) {
    const modelsToTry = [...new Set([params.model, ...fallbackModels])];
    const delaysMs = [800, 2000];
    let lastError: unknown;

    for (const model of modelsToTry) {
      for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
        try {
          return await ai.models.generateContent({ ...params, model });
        } catch (error) {
          lastError = error;
          const message =
            error instanceof Error ? error.message : String(error);
          const isTransient =
            /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand/i.test(message);
          if (!isTransient) {
            throw error;
          }
          if (attempt < delaysMs.length) {
            await new Promise((resolve) =>
              setTimeout(resolve, delaysMs[attempt]),
            );
          }
        }
      }
    }

    throw lastError;
  }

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

        if (request.toolSteps && request.toolSteps.length > 0) {
          for (const step of request.toolSteps) {
            if (step.rawModelContent) {
              contents.push(step.rawModelContent as Content);
            } else if (step.toolCalls.length > 0) {
              contents.push({
                role: "model",
                parts: step.toolCalls.map((tc) => ({
                  functionCall: {
                    name: tc.name,
                    args: tc.args,
                  },
                })),
              });
            }

            if (step.toolResults.length > 0) {
              contents.push({
                role: "user",
                parts: step.toolResults.map((tr) => ({
                  functionResponse: {
                    name: tr.name,
                    response: { result: tr.result },
                  },
                })),
              });
            }
          }
        }

        const functionDeclarations: FunctionDeclaration[] = request.tools.map(
          (t) => ({
            name: t.name,
            description: t.description,
            parameters: toGeminiSchema(t.parameters),
          }),
        );

        const result = await generateWithRetry({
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
          rawModelContent: result.candidates?.[0]?.content,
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
