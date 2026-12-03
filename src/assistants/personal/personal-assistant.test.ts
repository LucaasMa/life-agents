import { describe, it, expect, beforeEach } from "vitest";
import { createPersonalAssistant } from "./personal-assistant.js";
import { createSqliteStore } from "../../core/sqlite.js";
import {
  IntegrationError,
  type Clock,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type MessageChannel,
} from "../../core/ports.js";
import type {
  CalendarEvent,
  CalendarProvider,
  CreateEventInput,
  CreateTaskInput,
  TaskItem,
  TasksProvider,
  UpdateEventInput,
} from "./ports.js";

function createFakeChannel() {
  const sentTexts: Array<{ userId: string; text: string }> = [];
  const sentConfirmations: Array<{
    userId: string;
    text: string;
    confirmationId: string;
    messageId: string;
  }> = [];
  const editedMessages: Array<{
    userId: string;
    messageId: string;
    text: string;
  }> = [];

  let nextMsgId = 1;

  const channel: MessageChannel = {
    async sendText(userId, text) {
      sentTexts.push({ userId, text });
      return String(nextMsgId++);
    },
    async sendConfirmation(userId, text, confirmationId) {
      const messageId = String(nextMsgId++);
      sentConfirmations.push({ userId, text, confirmationId, messageId });
      return messageId;
    },
    async editMessage(userId, messageId, text) {
      editedMessages.push({ userId, messageId, text });
    },
  };

  return { channel, sentTexts, sentConfirmations, editedMessages };
}

function createFakeCalendar(initial: CalendarEvent[] = []) {
  const events: CalendarEvent[] = [...initial];
  let nextId = 1;

  const provider: CalendarProvider = {
    async listEvents(startIso, endIso) {
      const start = new Date(startIso).getTime();
      const end = new Date(endIso).getTime();
      return events.filter((e) => {
        const eStart = new Date(e.startIso).getTime();
        const eEnd = new Date(e.endIso).getTime();
        return eStart < end && eEnd > start;
      });
    },
    async createEvent(input: CreateEventInput) {
      const created: CalendarEvent = {
        id: `evt-${nextId++}`,
        title: input.title,
        startIso: input.startIso,
        endIso: input.endIso,
        description: input.description,
        attendees: input.attendees ?? [],
        calendarId: "primary",
      };
      events.push(created);
      return created;
    },
    async updateEvent(eventId: string, patch: UpdateEventInput) {
      const idx = events.findIndex((e) => e.id === eventId);
      if (idx === -1) throw new Error(`Event not found: ${eventId}`);
      const existing = events[idx]!;
      const updated: CalendarEvent = {
        ...existing,
        ...patch,
        attendees: patch.attendees ?? existing.attendees,
      };
      events[idx] = updated;
      return updated;
    },
    async deleteEvent(eventId: string) {
      const idx = events.findIndex((e) => e.id === eventId);
      if (idx === -1) throw new Error(`Event not found: ${eventId}`);
      events.splice(idx, 1);
    },
  };

  return { provider, events };
}

function createFakeTasks(initial: TaskItem[] = []) {
  const tasks: TaskItem[] = [...initial];
  let nextId = 1;

  const provider: TasksProvider = {
    async listTasks() {
      return tasks.filter((t) => !t.completed);
    },
    async createTask(input: CreateTaskInput) {
      const created: TaskItem = {
        id: `task-${nextId++}`,
        title: input.title,
        dueDate: input.dueDate,
        notes: input.notes,
        completed: false,
      };
      tasks.push(created);
      return created;
    },
    async completeTask(taskId: string) {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) throw new Error(`Task not found: ${taskId}`);
      task.completed = true;
      return task;
    },
  };

  return { provider, tasks };
}

function createScriptedLlm(responses: LlmResponse[]) {
  const calls: LlmRequest[] = [];
  let cursor = 0;

  const llm: LlmProvider = {
    async generate(request) {
      calls.push(request);
      const next = responses[cursor++];
      if (!next) {
        throw new Error(`Unexpected LLM call #${cursor}`);
      }
      return next;
    },
  };

  return { llm, calls };
}

describe("Assistente Pessoal — núcleo conversacional", () => {
  const AUTHORIZED_USER = "123456";
  let clock: Clock;

  beforeEach(() => {
    clock = { now: () => new Date("2026-12-01T12:00:00-03:00") };
  });

  it("ignora silenciosamente mensagens de usuários não autorizados", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar();
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock,
    });

    await assistant.handleIncomingMessage({
      userId: "999999",
      text: "O que tenho hoje?",
    });

    expect(fakeLlm.calls).toHaveLength(0);
    expect(fakeChannel.sentTexts).toHaveLength(0);
    expect(fakeChannel.sentConfirmations).toHaveLength(0);
  });

  it("consulta Compromissos via ferramenta e responde ao usuário autorizado", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar([
      {
        id: "evt-1",
        title: "Dentista",
        startIso: "2026-12-01T15:00:00-03:00",
        endIso: "2026-12-01T16:00:00-03:00",
        attendees: [],
        calendarId: "primary",
      },
    ]);
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([
      {
        toolCalls: [
          {
            name: "list_events",
            args: {
              startIso: "2026-12-01T00:00:00-03:00",
              endIso: "2026-12-01T23:59:59-03:00",
            },
          },
        ],
      },
      {
        text: "Hoje você tem Dentista às 15:00.",
      },
    ]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock,
    });

    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "O que eu tenho hoje?",
    });

    expect(fakeLlm.calls).toHaveLength(2);
    expect(fakeChannel.sentTexts).toEqual([
      { userId: AUTHORIZED_USER, text: "Hoje você tem Dentista às 15:00." },
    ]);
  });

  it("cria Compromisso com duração padrão de 1h, resolve Contato Conhecido, avisa conflito e exige Confirmação antes de gravar", async () => {
    const store = createSqliteStore(":memory:");
    store.upsertKnownContact({
      alias: "noiva",
      name: "Maria",
      email: "maria@example.com",
    });

    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar([
      {
        id: "evt-existing",
        title: "Reunião de equipe",
        startIso: "2026-12-03T15:30:00-03:00",
        endIso: "2026-12-03T16:30:00-03:00",
        attendees: [],
        calendarId: "primary",
      },
    ]);
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([
      {
        toolCalls: [
          {
            name: "create_event",
            args: {
              title: "Dentista",
              startIso: "2026-12-03T15:00:00-03:00",
              attendees: ["noiva"],
            },
          },
        ],
      },
    ]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock,
    });

    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "Marca dentista quinta às 15h com minha noiva",
    });

    // Ainda não gravou no Google Calendar
    expect(fakeCalendar.events).toHaveLength(1);
    expect(fakeChannel.sentConfirmations).toHaveLength(1);

    const card = fakeChannel.sentConfirmations[0]!;
    expect(card.text).toContain("Dentista");
    expect(card.text).toContain("maria@example.com");
    expect(card.text).toContain("Reunião de equipe");

    // Usuário confirma
    await assistant.handleConfirmationCallback({
      userId: AUTHORIZED_USER,
      confirmationId: card.confirmationId,
      decision: "confirm",
      messageId: card.messageId,
    });

    expect(fakeCalendar.events).toHaveLength(2);
    const created = fakeCalendar.events[1]!;
    expect(created.title).toBe("Dentista");
    expect(created.startIso).toBe("2026-12-03T15:00:00-03:00");
    expect(created.endIso).toBe("2026-12-03T16:00:00-03:00");
    expect(created.attendees).toEqual(["maria@example.com"]);

    // Duplo clique no botão Confirmar não duplica evento
    await assistant.handleConfirmationCallback({
      userId: AUTHORIZED_USER,
      confirmationId: card.confirmationId,
      decision: "confirm",
      messageId: card.messageId,
    });
    expect(fakeCalendar.events).toHaveLength(2);
  });

  it("descarta criação de Compromisso quando usuário clica em Cancelar", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar();
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([
      {
        toolCalls: [
          {
            name: "create_event",
            args: {
              title: "Jantar",
              startIso: "2026-12-04T20:00:00-03:00",
            },
          },
        ],
      },
    ]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock,
    });

    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "Marca jantar sexta às 20h",
    });

    const card = fakeChannel.sentConfirmations[0]!;
    await assistant.handleConfirmationCallback({
      userId: AUTHORIZED_USER,
      confirmationId: card.confirmationId,
      decision: "cancel",
      messageId: card.messageId,
    });

    expect(fakeCalendar.events).toHaveLength(0);
    expect(fakeChannel.editedMessages[0]?.text).toContain("cancelada");
  });

  it("exige Confirmação para editar e cancelar Compromissos existentes", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar([
      {
        id: "evt-1",
        title: "Dentista",
        startIso: "2026-12-03T15:00:00-03:00",
        endIso: "2026-12-03T16:00:00-03:00",
        attendees: [],
        calendarId: "primary",
      },
    ]);
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([
      {
        toolCalls: [
          {
            name: "update_event",
            args: {
              eventId: "evt-1",
              title: "Dentista (remarcado)",
              startIso: "2026-12-03T17:00:00-03:00",
              endIso: "2026-12-03T18:00:00-03:00",
            },
          },
        ],
      },
      {
        toolCalls: [
          {
            name: "delete_event",
            args: {
              eventId: "evt-1",
              title: "Dentista (remarcado)",
            },
          },
        ],
      },
    ]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock,
    });

    // Editar
    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "Remarca o dentista para 17h",
    });
    expect(fakeCalendar.events[0]?.startIso).toBe("2026-12-03T15:00:00-03:00");

    const editCard = fakeChannel.sentConfirmations[0]!;
    await assistant.handleConfirmationCallback({
      userId: AUTHORIZED_USER,
      confirmationId: editCard.confirmationId,
      decision: "confirm",
      messageId: editCard.messageId,
    });
    expect(fakeCalendar.events[0]?.title).toBe("Dentista (remarcado)");
    expect(fakeCalendar.events[0]?.startIso).toBe("2026-12-03T17:00:00-03:00");

    // Cancelar
    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "Cancela o dentista",
    });
    expect(fakeCalendar.events).toHaveLength(1);

    const deleteCard = fakeChannel.sentConfirmations[1]!;
    await assistant.handleConfirmationCallback({
      userId: AUTHORIZED_USER,
      confirmationId: deleteCard.confirmationId,
      decision: "confirm",
      messageId: deleteCard.messageId,
    });
    expect(fakeCalendar.events).toHaveLength(0);
  });

  it("cria, lista e conclui Tarefas diretamente sem exigir Confirmação", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar();
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([
      {
        toolCalls: [
          {
            name: "create_task",
            args: { title: "Comprar café", dueDate: "2026-12-02" },
          },
        ],
      },
      { text: "Tarefa 'Comprar café' criada para 02/12." },
      {
        toolCalls: [{ name: "list_tasks", args: {} }],
      },
      { text: "Você tem 1 tarefa pendente: Comprar café." },
      {
        toolCalls: [{ name: "complete_task", args: { taskId: "task-1" } }],
      },
      { text: "Tarefa 'Comprar café' marcada como concluída!" },
    ]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock,
    });

    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "Adiciona tarefa comprar café para amanhã",
    });
    expect(fakeChannel.sentConfirmations).toHaveLength(0);
    expect(fakeTasks.tasks).toHaveLength(1);
    expect(fakeTasks.tasks[0]?.title).toBe("Comprar café");

    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "Quais tarefas eu tenho?",
    });
    expect(fakeChannel.sentTexts[1]?.text).toContain("Comprar café");

    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "Conclui comprar café",
    });
    expect(fakeTasks.tasks[0]?.completed).toBe(true);
  });

  it("executa ferramentas em múltiplas etapas (ex: list_tasks seguido de complete_task na mesma mensagem)", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar();
    const fakeTasks = createFakeTasks([
      {
        id: "task-beer",
        title: "Pegar a cerveja no Pão de Açúcar",
        dueDate: "2026-11-27",
        completed: false,
      },
    ]);
    const fakeLlm = createScriptedLlm([
      { toolCalls: [{ name: "list_tasks", args: {} }] },
      { toolCalls: [{ name: "complete_task", args: { taskId: "task-beer" } }] },
      { text: "Tarefa 'Pegar a cerveja no Pão de Açúcar' concluída!" },
    ]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock,
    });

    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      audio: { mimeType: "audio/ogg", data: new Uint8Array([1, 2, 3]) },
    });

    expect(fakeTasks.tasks[0]?.completed).toBe(true);
    expect(fakeChannel.sentTexts).toEqual([
      {
        userId: AUTHORIZED_USER,
        text: "Tarefa 'Pegar a cerveja no Pão de Açúcar' concluída!",
      },
    ]);
  });

  it("encaminha áudio nativamente ao Gemini e mantém histórico recente entre turnos", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar();
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([
      { text: "Entendi seu áudio! Você está livre quinta às 15h." },
      { text: "Perfeito, mantendo o contexto da nossa conversa anterior." },
    ]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock,
    });

    const audioBytes = new Uint8Array([1, 2, 3, 4]);
    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      audio: { mimeType: "audio/ogg", data: audioBytes },
    });

    expect(fakeLlm.calls[0]?.audio?.mimeType).toBe("audio/ogg");
    expect(fakeLlm.calls[0]?.audio?.data).toEqual(audioBytes);

    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "E sexta?",
    });

    expect(fakeLlm.calls[1]?.history).toHaveLength(2);
    expect(fakeLlm.calls[1]?.history[1]?.content).toContain("quinta às 15h");
  });

  it("envia alerta imediato no Telegram quando a integração do Google falha por autenticação", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const failingCalendar: CalendarProvider = {
      async listEvents() {
        throw new IntegrationError(
          "google_calendar",
          "auth_expired",
          "Refresh token revogado",
        );
      },
      async createEvent() {
        throw new Error("not used");
      },
      async updateEvent() {
        throw new Error("not used");
      },
      async deleteEvent() {
        throw new Error("not used");
      },
    };
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([
      {
        toolCalls: [
          {
            name: "list_events",
            args: {
              startIso: "2026-12-01T00:00:00-03:00",
              endIso: "2026-12-01T23:59:59-03:00",
            },
          },
        ],
      },
    ]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      store,
      channel: fakeChannel.channel,
      calendar: failingCalendar,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock,
    });

    await assistant.handleIncomingMessage({
      userId: AUTHORIZED_USER,
      text: "O que tenho hoje?",
    });

    expect(fakeChannel.sentTexts).toHaveLength(1);
    expect(fakeChannel.sentTexts[0]?.text).toContain("google_calendar");
    expect(fakeChannel.sentTexts[0]?.text).toContain("auth:google");
  });
});

describe("Assistente Pessoal — rotinas proativas (Resumo Matinal e Prévia da Véspera)", () => {
  const AUTHORIZED_USER = "123456";

  it("dispara Resumo Matinal às 07:30 com Compromissos de hoje e Tarefas pendentes, sem duplicar no mesmo dia", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar([
      {
        id: "evt-today",
        title: "Consulta médica",
        startIso: "2026-12-01T10:00:00-03:00",
        endIso: "2026-12-01T11:00:00-03:00",
        attendees: ["maria@example.com"],
        calendarId: "primary",
      },
    ]);
    const fakeTasks = createFakeTasks([
      {
        id: "t-1",
        title: "Pagar conta de luz",
        dueDate: "2026-12-01",
        completed: false,
      },
    ]);
    const fakeLlm = createScriptedLlm([]);
    let now = new Date("2026-12-01T07:30:00-03:00");

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      morningSummaryTime: "07:30",
      eveningPreviewTime: "20:00",
      missedRoutineWindowHours: 3,
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock: { now: () => now },
    });

    await assistant.runScheduledTick();
    expect(fakeChannel.sentTexts).toHaveLength(1);
    expect(fakeChannel.sentTexts[0]?.text).toContain("Resumo Matinal");
    expect(fakeChannel.sentTexts[0]?.text).toContain("Consulta médica");
    expect(fakeChannel.sentTexts[0]?.text).toContain("Pagar conta de luz");

    // Segundo tick no mesmo dia não duplica
    now = new Date("2026-12-01T07:35:00-03:00");
    await assistant.runScheduledTick();
    expect(fakeChannel.sentTexts).toHaveLength(1);
  });

  it("recupera Resumo Matinal perdido dentro da janela de 3h, mas ignora se passar de 3h", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar();
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([]);

    // 09:30 -> 2h depois de 07:30 (dentro da janela de 3h) -> deve recuperar
    const assistantWithinWindow = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      morningSummaryTime: "07:30",
      eveningPreviewTime: "20:00",
      missedRoutineWindowHours: 3,
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock: { now: () => new Date("2026-12-01T09:30:00-03:00") },
    });

    await assistantWithinWindow.runScheduledTick();
    expect(fakeChannel.sentTexts).toHaveLength(1);

    // Dia seguinte às 11:00 -> 3h30 depois de 07:30 (fora da janela de 3h) -> não dispara
    const assistantOutsideWindow = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      morningSummaryTime: "07:30",
      eveningPreviewTime: "20:00",
      missedRoutineWindowHours: 3,
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock: { now: () => new Date("2026-12-02T11:00:00-03:00") },
    });

    await assistantOutsideWindow.runScheduledTick();
    expect(fakeChannel.sentTexts).toHaveLength(1);
  });

  it("dispara Prévia da Véspera às 20:00 listando Compromissos de amanhã e destacando Convidados", async () => {
    const store = createSqliteStore(":memory:");
    const fakeChannel = createFakeChannel();
    const fakeCalendar = createFakeCalendar([
      {
        id: "evt-tomorrow",
        title: "Jantar de aniversário",
        startIso: "2026-12-02T20:00:00-03:00",
        endIso: "2026-12-02T22:00:00-03:00",
        attendees: ["maria@example.com"],
        calendarId: "primary",
      },
    ]);
    const fakeTasks = createFakeTasks();
    const fakeLlm = createScriptedLlm([]);

    const assistant = createPersonalAssistant({
      authorizedUserId: AUTHORIZED_USER,
      timezone: "America/Sao_Paulo",
      morningSummaryTime: "07:30",
      eveningPreviewTime: "20:00",
      missedRoutineWindowHours: 3,
      store,
      channel: fakeChannel.channel,
      calendar: fakeCalendar.provider,
      tasks: fakeTasks.provider,
      llm: fakeLlm.llm,
      clock: { now: () => new Date("2026-12-01T20:00:00-03:00") },
    });

    await assistant.runScheduledTick();
    expect(fakeChannel.sentTexts).toHaveLength(1);
    expect(fakeChannel.sentTexts[0]?.text).toContain("Prévia da Véspera");
    expect(fakeChannel.sentTexts[0]?.text).toContain("Jantar de aniversário");
    expect(fakeChannel.sentTexts[0]?.text).toContain("maria@example.com");
  });
});
