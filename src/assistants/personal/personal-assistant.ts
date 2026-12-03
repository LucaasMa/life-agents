import crypto from "node:crypto";
import {
  IntegrationError,
  type Clock,
  type ConfirmationCallback,
  type IncomingMessage,
  type LlmProvider,
  type MessageChannel,
  type ToolDefinition,
  type ToolResult,
  type ToolStep,
} from "../../core/ports.js";
import type { SqliteStore } from "../../core/sqlite.js";
import {
  addHoursPreservingOffset,
  formatLocalDateTime,
  formatLocalTime,
  getDayRangeIso,
  getLocalMinutesOfDay,
  parseTimeToMinutes,
} from "../../core/time.js";
import type {
  CalendarEvent,
  CalendarProvider,
  CreateEventInput,
  TasksProvider,
  UpdateEventInput,
} from "./ports.js";

export interface PersonalAssistantConfig {
  authorizedUserId: string;
  timezone: string;
  morningSummaryTime?: string;
  eveningPreviewTime?: string;
  missedRoutineWindowHours?: number;
  store: SqliteStore;
  channel: MessageChannel;
  calendar: CalendarProvider;
  tasks: TasksProvider;
  llm: LlmProvider;
  clock: Clock;
}

export interface PersonalAssistant {
  handleIncomingMessage(msg: IncomingMessage): Promise<void>;
  handleConfirmationCallback(cb: ConfirmationCallback): Promise<void>;
  runScheduledTick(): Promise<void>;
}

const CONFIRMATION_TTL_MS = 30 * 60 * 1000;

const TOOLS: ToolDefinition[] = [
  {
    name: "list_events",
    description:
      "Lista Compromissos do Google Calendar em um intervalo de data/hora ISO.",
    parameters: {
      type: "object",
      properties: {
        startIso: { type: "string" },
        endIso: { type: "string" },
      },
      required: ["startIso", "endIso"],
    },
  },
  {
    name: "create_event",
    description:
      "Propõe a criação de um Compromisso no Google Calendar (exige Confirmação do usuário). Se endIso for omitido, aplica duração padrão de 1 hora.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        startIso: { type: "string" },
        endIso: { type: "string" },
        description: { type: "string" },
        attendees: { type: "array", items: { type: "string" } },
      },
      required: ["title", "startIso"],
    },
  },
  {
    name: "update_event",
    description:
      "Propõe a edição/remarcação de um Compromisso existente no Google Calendar (exige Confirmação do usuário).",
    parameters: {
      type: "object",
      properties: {
        eventId: { type: "string" },
        title: { type: "string" },
        startIso: { type: "string" },
        endIso: { type: "string" },
        description: { type: "string" },
        attendees: { type: "array", items: { type: "string" } },
      },
      required: ["eventId"],
    },
  },
  {
    name: "delete_event",
    description:
      "Propõe o cancelamento de um Compromisso existente no Google Calendar (exige Confirmação do usuário).",
    parameters: {
      type: "object",
      properties: {
        eventId: { type: "string" },
        title: { type: "string" },
      },
      required: ["eventId"],
    },
  },
  {
    name: "list_tasks",
    description: "Lista todas as Tarefas pendentes na lista padrão do Google Tasks.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "create_task",
    description:
      "Cria uma nova Tarefa na lista padrão do Google Tasks diretamente.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        dueDate: { type: "string" },
        notes: { type: "string" },
      },
      required: ["title"],
    },
  },
  {
    name: "complete_task",
    description: "Marca uma Tarefa pendente como concluída no Google Tasks.",
    parameters: {
      type: "object",
      properties: {
        taskId: { type: "string" },
      },
      required: ["taskId"],
    },
  },
];

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function createPersonalAssistant(
  config: PersonalAssistantConfig,
): PersonalAssistant {
  const {
    authorizedUserId,
    timezone,
    morningSummaryTime = "07:30",
    eveningPreviewTime = "20:00",
    missedRoutineWindowHours = 3,
    store,
    channel,
    calendar,
    tasks,
    llm,
    clock,
  } = config;

  function formatIntegrationAlert(error: unknown): string {
    if (error instanceof IntegrationError) {
      if (error.code === "auth_expired") {
        return `🚨 Falha de autenticação em ${error.service}: ${error.message}\nRode \`npm run auth:google\` para reautenticar.`;
      }
      return `🚨 Falha de integração em ${error.service}: ${error.message}`;
    }
    const msg = error instanceof Error ? error.message : String(error);
    return `🚨 Erro inesperado no Assistente Pessoal: ${msg}`;
  }

  function resolveAttendees(rawAttendees?: unknown): {
    emails: string[];
    unresolved: string[];
  } {
    if (!Array.isArray(rawAttendees)) {
      return { emails: [], unresolved: [] };
    }
    const emails: string[] = [];
    const unresolved: string[] = [];

    for (const entry of rawAttendees) {
      const value = String(entry).trim();
      if (!value) continue;
      if (isEmail(value)) {
        emails.push(value);
        continue;
      }
      const contact = store.findKnownContact(value);
      if (contact) {
        emails.push(contact.email);
      } else {
        unresolved.push(value);
      }
    }

    return { emails: [...new Set(emails)], unresolved };
  }

  function formatConflictWarning(conflicts: CalendarEvent[]): string {
    if (conflicts.length === 0) return "";
    const lines = conflicts.map(
      (c) =>
        `  - ${c.title} (${formatLocalTime(c.startIso, timezone)}–${formatLocalTime(c.endIso, timezone)})`,
    );
    return `\n⚠️ Conflito de horário detectado:\n${lines.join("\n")}`;
  }

  return {
    async handleIncomingMessage(msg) {
      if (msg.userId !== authorizedUserId) {
        return;
      }

      try {
        const now = clock.now();
        const history = store.getRecentMessages(now);
        const userContent = msg.text ?? (msg.audio ? "[mensagem de voz]" : "");

        const knownContacts = store.listKnownContacts();
        const contactsHint =
          knownContacts.length > 0
            ? `Contatos Conhecidos: ${knownContacts.map((c) => `${c.alias} (${c.name} <${c.email}>)`).join(", ")}.`
            : "";

        const systemInstruction = [
          `Você é o Assistente Pessoal do usuário. Fuso horário: ${timezone}. Data/hora atual: ${now.toISOString()}.`,
          contactsHint,
          `Responda sempre em português de forma clara e objetiva, em texto puro (sem usar asteriscos Markdown como **).`,
        ]
          .filter(Boolean)
          .join(" ");

        const toolSteps: ToolStep[] = [];
        let response = await llm.generate({
          systemInstruction,
          history,
          userText: msg.text,
          audio: msg.audio,
          tools: TOOLS,
        });

        const MAX_TOOL_STEPS = 5;
        for (
          let step = 0;
          step < MAX_TOOL_STEPS &&
          response.toolCalls &&
          response.toolCalls.length > 0;
          step++
        ) {
          const readResults: ToolResult[] = [];
          let confirmationSent = false;

          for (const call of response.toolCalls) {
            if (call.name === "list_events") {
              const events = await calendar.listEvents(
                String(call.args.startIso),
                String(call.args.endIso),
              );
              readResults.push({ name: call.name, result: events });
            } else if (call.name === "list_tasks") {
              const pendingTasks = await tasks.listTasks();
              readResults.push({ name: call.name, result: pendingTasks });
            } else if (call.name === "create_task") {
              const created = await tasks.createTask({
                title: String(call.args.title),
                dueDate: call.args.dueDate
                  ? String(call.args.dueDate)
                  : undefined,
                notes: call.args.notes ? String(call.args.notes) : undefined,
              });
              readResults.push({ name: call.name, result: created });
            } else if (call.name === "complete_task") {
              const completed = await tasks.completeTask(
                String(call.args.taskId),
              );
              readResults.push({ name: call.name, result: completed });
            } else if (call.name === "create_event") {
              const title = String(call.args.title);
              const startIso = String(call.args.startIso);
              const endIso = call.args.endIso
                ? String(call.args.endIso)
                : addHoursPreservingOffset(startIso, 1);
              const description = call.args.description
                ? String(call.args.description)
                : undefined;

              const { emails, unresolved } = resolveAttendees(
                call.args.attendees,
              );

              if (unresolved.length > 0) {
                const askEmail = `Não encontrei o e-mail para: ${unresolved.join(", ")}. Pode me informar o e-mail para incluir como Convidado?`;
                store.addMessage("user", userContent, now);
                store.addMessage("assistant", askEmail, clock.now());
                await channel.sendText(authorizedUserId, askEmail);
                return;
              }

              const conflicts = await calendar.listEvents(startIso, endIso);
              const payload: CreateEventInput = {
                title,
                startIso,
                endIso,
                description,
                attendees: emails,
              };

              const confirmationId = crypto.randomUUID();
              const attendeesLine =
                emails.length > 0 ? `\n👥 Convidados: ${emails.join(", ")}` : "";
              const cardText = [
                `📅 Confirmar criação de Compromisso:`,
                `• Título: ${title}`,
                `• Início: ${formatLocalDateTime(startIso, timezone)}`,
                `• Fim: ${formatLocalDateTime(endIso, timezone)}`,
                attendeesLine,
                formatConflictWarning(conflicts),
              ]
                .filter(Boolean)
                .join("\n");

              const messageId = await channel.sendConfirmation(
                authorizedUserId,
                cardText,
                confirmationId,
              );

              store.savePendingConfirmation({
                id: confirmationId,
                actionType: "create_event",
                payload: payload as unknown as Record<string, unknown>,
                status: "pending",
                messageId,
                createdAt: now.toISOString(),
                expiresAt: new Date(
                  now.getTime() + CONFIRMATION_TTL_MS,
                ).toISOString(),
              });

              store.addMessage("user", userContent, now);
              store.addMessage(
                "assistant",
                `Solicitei Confirmação para criar o Compromisso "${title}".`,
                clock.now(),
              );
              confirmationSent = true;
            } else if (call.name === "update_event") {
              const eventId = String(call.args.eventId);
              const { emails, unresolved } = resolveAttendees(
                call.args.attendees,
              );
              if (unresolved.length > 0) {
                const askEmail = `Não encontrei o e-mail para: ${unresolved.join(", ")}. Pode me informar o e-mail?`;
                store.addMessage("user", userContent, now);
                store.addMessage("assistant", askEmail, clock.now());
                await channel.sendText(authorizedUserId, askEmail);
                return;
              }

              const patch: UpdateEventInput = {};
              if (call.args.title !== undefined)
                patch.title = String(call.args.title);
              if (call.args.startIso !== undefined)
                patch.startIso = String(call.args.startIso);
              if (call.args.endIso !== undefined)
                patch.endIso = String(call.args.endIso);
              if (call.args.description !== undefined)
                patch.description = String(call.args.description);
              if (call.args.attendees !== undefined) patch.attendees = emails;

              let conflicts: CalendarEvent[] = [];
              if (patch.startIso) {
                const checkEnd =
                  patch.endIso ?? addHoursPreservingOffset(patch.startIso, 1);
                conflicts = (
                  await calendar.listEvents(patch.startIso, checkEnd)
                ).filter((e) => e.id !== eventId);
              }

              const confirmationId = crypto.randomUUID();
              const cardText = [
                `✏️ Confirmar edição de Compromisso (${eventId}):`,
                patch.title ? `• Título: ${patch.title}` : "",
                patch.startIso
                  ? `• Novo início: ${formatLocalDateTime(patch.startIso, timezone)}`
                  : "",
                patch.endIso
                  ? `• Novo fim: ${formatLocalDateTime(patch.endIso, timezone)}`
                  : "",
                patch.attendees && patch.attendees.length > 0
                  ? `• Convidados: ${patch.attendees.join(", ")}`
                  : "",
                formatConflictWarning(conflicts),
              ]
                .filter(Boolean)
                .join("\n");

              const messageId = await channel.sendConfirmation(
                authorizedUserId,
                cardText,
                confirmationId,
              );

              store.savePendingConfirmation({
                id: confirmationId,
                actionType: "update_event",
                payload: { eventId, patch },
                status: "pending",
                messageId,
                createdAt: now.toISOString(),
                expiresAt: new Date(
                  now.getTime() + CONFIRMATION_TTL_MS,
                ).toISOString(),
              });

              store.addMessage("user", userContent, now);
              store.addMessage(
                "assistant",
                `Solicitei Confirmação para editar o Compromisso ${eventId}.`,
                clock.now(),
              );
              confirmationSent = true;
            } else if (call.name === "delete_event") {
              const eventId = String(call.args.eventId);
              const title = call.args.title ? String(call.args.title) : eventId;

              const confirmationId = crypto.randomUUID();
              const cardText = `🗑️ Confirmar cancelamento do Compromisso:\n• ${title}`;

              const messageId = await channel.sendConfirmation(
                authorizedUserId,
                cardText,
                confirmationId,
              );

              store.savePendingConfirmation({
                id: confirmationId,
                actionType: "delete_event",
                payload: { eventId, title },
                status: "pending",
                messageId,
                createdAt: now.toISOString(),
                expiresAt: new Date(
                  now.getTime() + CONFIRMATION_TTL_MS,
                ).toISOString(),
              });

              store.addMessage("user", userContent, now);
              store.addMessage(
                "assistant",
                `Solicitei Confirmação para cancelar o Compromisso "${title}".`,
                clock.now(),
              );
              confirmationSent = true;
            }
          }

          if (confirmationSent && readResults.length === 0) {
            return;
          }

          if (readResults.length === 0) {
            break;
          }

          toolSteps.push({
            toolCalls: response.toolCalls,
            rawModelContent: response.rawModelContent,
            toolResults: readResults,
          });

          response = await llm.generate({
            systemInstruction,
            history,
            userText: msg.text,
            audio: msg.audio,
            tools: TOOLS,
            toolSteps,
          });
        }

        const replyText = response.text ?? "Pronto!";
        store.addMessage("user", userContent, now);
        store.addMessage("assistant", replyText, clock.now());
        await channel.sendText(authorizedUserId, replyText);
      } catch (error) {
        await channel.sendText(authorizedUserId, formatIntegrationAlert(error));
      }
    },

    async handleConfirmationCallback(cb) {
      if (cb.userId !== authorizedUserId) {
        return;
      }

      const existing = store.getPendingConfirmation(cb.confirmationId);
      if (!existing || existing.status !== "pending") {
        return;
      }

      if (new Date(existing.expiresAt).getTime() < clock.now().getTime()) {
        store.claimConfirmation(cb.confirmationId, "expired");
        if (cb.messageId ?? existing.messageId) {
          await channel.editMessage(
            authorizedUserId,
            (cb.messageId ?? existing.messageId)!,
            "⏰ Esta Confirmação expirou. Envie o pedido novamente se ainda precisar.",
          );
        }
        return;
      }

      const targetStatus = cb.decision === "confirm" ? "confirmed" : "cancelled";
      const claimed = store.claimConfirmation(cb.confirmationId, targetStatus);
      if (!claimed) {
        return;
      }

      const targetMsgId = cb.messageId ?? claimed.messageId;

      if (cb.decision === "cancel") {
        if (targetMsgId) {
          await channel.editMessage(
            authorizedUserId,
            targetMsgId,
            "❌ Ação cancelada. Nenhuma alteração foi feita na agenda.",
          );
        }
        return;
      }

      try {
        if (claimed.actionType === "create_event") {
          const input = claimed.payload as unknown as CreateEventInput;
          const created = await calendar.createEvent(input);
          const successText = `✅ Compromisso "${created.title}" criado em ${formatLocalDateTime(created.startIso, timezone)}.`;
          if (targetMsgId) {
            await channel.editMessage(authorizedUserId, targetMsgId, successText);
          } else {
            await channel.sendText(authorizedUserId, successText);
          }
        } else if (claimed.actionType === "update_event") {
          const { eventId, patch } = claimed.payload as {
            eventId: string;
            patch: UpdateEventInput;
          };
          const updated = await calendar.updateEvent(eventId, patch);
          const successText = `✅ Compromisso "${updated.title}" atualizado com sucesso.`;
          if (targetMsgId) {
            await channel.editMessage(authorizedUserId, targetMsgId, successText);
          } else {
            await channel.sendText(authorizedUserId, successText);
          }
        } else if (claimed.actionType === "delete_event") {
          const { eventId, title } = claimed.payload as {
            eventId: string;
            title: string;
          };
          await calendar.deleteEvent(eventId);
          const successText = `✅ Compromisso "${title}" cancelado da agenda.`;
          if (targetMsgId) {
            await channel.editMessage(authorizedUserId, targetMsgId, successText);
          } else {
            await channel.sendText(authorizedUserId, successText);
          }
        }
      } catch (error) {
        await channel.sendText(authorizedUserId, formatIntegrationAlert(error));
      }
    },

    async runScheduledTick() {
      const now = clock.now();
      const nowMinutes = getLocalMinutesOfDay(now, timezone);
      const windowMinutes = missedRoutineWindowHours * 60;
      const todayRange = getDayRangeIso(now, 0, timezone);

      const morningTarget = parseTimeToMinutes(morningSummaryTime);
      const shouldRunMorning =
        nowMinutes >= morningTarget &&
        nowMinutes <= morningTarget + windowMinutes &&
        !store.hasRoutineRun("morning_summary", todayRange.localDate);

      if (shouldRunMorning) {
        try {
          const [events, pendingTasks] = await Promise.all([
            calendar.listEvents(todayRange.startIso, todayRange.endIso),
            tasks.listTasks(),
          ]);

          const eventsSection =
            events.length === 0
              ? "• Nenhum Compromisso agendado para hoje."
              : events
                  .map((e) => {
                    const time = `${formatLocalTime(e.startIso, timezone)}–${formatLocalTime(e.endIso, timezone)}`;
                    const guests =
                      e.attendees.length > 0
                        ? ` 👥 (${e.attendees.join(", ")})`
                        : "";
                    return `• ${time} — ${e.title}${guests}`;
                  })
                  .join("\n");

          const tasksSection =
            pendingTasks.length === 0
              ? "• Nenhuma Tarefa pendente."
              : pendingTasks
                  .slice(0, 15)
                  .map((t) =>
                    t.dueDate ? `• ${t.title} (prazo: ${t.dueDate})` : `• ${t.title}`,
                  )
                  .join("\n");

          const text = [
            `☀️ Resumo Matinal (${todayRange.localDate})`,
            "",
            "📅 Compromissos de hoje:",
            eventsSection,
            "",
            "✅ Tarefas pendentes:",
            tasksSection,
          ].join("\n");

          await channel.sendText(authorizedUserId, text);
          store.recordRoutineRun("morning_summary", todayRange.localDate, now);
        } catch (error) {
          await channel.sendText(authorizedUserId, formatIntegrationAlert(error));
        }
      }

      const eveningTarget = parseTimeToMinutes(eveningPreviewTime);
      const shouldRunEvening =
        nowMinutes >= eveningTarget &&
        nowMinutes <= eveningTarget + windowMinutes &&
        !store.hasRoutineRun("evening_preview", todayRange.localDate);

      if (shouldRunEvening) {
        try {
          const tomorrowRange = getDayRangeIso(now, 1, timezone);
          const tomorrowEvents = await calendar.listEvents(
            tomorrowRange.startIso,
            tomorrowRange.endIso,
          );

          const eventsSection =
            tomorrowEvents.length === 0
              ? "• Nenhum Compromisso agendado para amanhã."
              : tomorrowEvents
                  .map((e) => {
                    const time = `${formatLocalTime(e.startIso, timezone)}–${formatLocalTime(e.endIso, timezone)}`;
                    const highlight = e.attendees.length > 0 ? "⭐ " : "";
                    const guests =
                      e.attendees.length > 0
                        ? ` 👥 (${e.attendees.join(", ")})`
                        : "";
                    return `• ${highlight}${time} — ${e.title}${guests}`;
                  })
                  .join("\n");

          const text = [
            `🌙 Prévia da Véspera — Amanhã (${tomorrowRange.localDate})`,
            "",
            "📅 Compromissos de amanhã:",
            eventsSection,
          ].join("\n");

          await channel.sendText(authorizedUserId, text);
          store.recordRoutineRun("evening_preview", todayRange.localDate, now);
        } catch (error) {
          await channel.sendText(authorizedUserId, formatIntegrationAlert(error));
        }
      }
    },
  };
}
