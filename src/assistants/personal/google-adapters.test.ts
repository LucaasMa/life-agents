import { describe, it, expect } from "vitest";
import {
  createGoogleCalendarAdapter,
  createGoogleTasksAdapter,
  type GoogleCalendarClientLike,
  type GoogleTasksClientLike,
} from "./google-adapters.js";
import { IntegrationError } from "../../core/ports.js";

describe("Adaptadores Google (Calendar e Tasks)", () => {
  it("agrega agenda principal e secundárias na leitura e ordena por horário", async () => {
    const requestedCalendars: string[] = [];
    const fakeClient: GoogleCalendarClientLike = {
      events: {
        async list(params) {
          requestedCalendars.push(params.calendarId);
          if (params.calendarId === "primary") {
            return {
              data: {
                items: [
                  {
                    id: "evt-2",
                    summary: "Dentista",
                    start: { dateTime: "2026-12-01T15:00:00-03:00" },
                    end: { dateTime: "2026-12-01T16:00:00-03:00" },
                    attendees: [{ email: "maria@example.com" }],
                  },
                ],
              },
            };
          }
          return {
            data: {
              items: [
                {
                  id: "evt-1",
                  summary: "Daily",
                  start: { dateTime: "2026-12-01T10:00:00-03:00" },
                  end: { dateTime: "2026-12-01T10:30:00-03:00" },
                },
              ],
            },
          };
        },
        async insert() {
          throw new Error("not used");
        },
        async patch() {
          throw new Error("not used");
        },
        async delete() {
          throw new Error("not used");
        },
      },
    };

    const adapter = createGoogleCalendarAdapter(fakeClient, {
      timezone: "America/Sao_Paulo",
      secondaryCalendarIds: ["work@group.calendar.google.com"],
    });

    const events = await adapter.listEvents(
      "2026-12-01T00:00:00-03:00",
      "2026-12-01T23:59:59-03:00",
    );

    expect(requestedCalendars).toEqual([
      "primary",
      "work@group.calendar.google.com",
    ]);
    expect(events.map((e) => e.title)).toEqual(["Daily", "Dentista"]);
    expect(events[1]?.attendees).toEqual(["maria@example.com"]);
  });

  it("cria Compromisso na agenda primary com Convidados, timezone e lembretes padrão", async () => {
    let insertedArgs: Parameters<GoogleCalendarClientLike["events"]["insert"]>[0] | undefined;

    const fakeClient: GoogleCalendarClientLike = {
      events: {
        async list() {
          return { data: { items: [] } };
        },
        async insert(params) {
          insertedArgs = params;
          return {
            data: {
              id: "evt-created",
              summary: params.requestBody.summary,
              start: params.requestBody.start,
              end: params.requestBody.end,
              attendees: params.requestBody.attendees,
            },
          };
        },
        async patch() {
          throw new Error("not used");
        },
        async delete() {
          throw new Error("not used");
        },
      },
    };

    const adapter = createGoogleCalendarAdapter(fakeClient, {
      timezone: "America/Sao_Paulo",
      secondaryCalendarIds: [],
    });

    const created = await adapter.createEvent({
      title: "Jantar",
      startIso: "2026-12-04T20:00:00-03:00",
      endIso: "2026-12-04T21:00:00-03:00",
      attendees: ["maria@example.com"],
    });

    expect(created.id).toBe("evt-created");
    expect(insertedArgs?.calendarId).toBe("primary");
    expect(insertedArgs?.sendUpdates).toBe("all");
    expect(insertedArgs?.requestBody.start?.timeZone).toBe("America/Sao_Paulo");
    expect(insertedArgs?.requestBody.attendees).toEqual([
      { email: "maria@example.com" },
    ]);
    expect(insertedArgs?.requestBody.reminders).toEqual({ useDefault: true });
  });

  it("traduz erro invalid_grant do Google Calendar em IntegrationError auth_expired", async () => {
    const fakeClient: GoogleCalendarClientLike = {
      events: {
        async list() {
          throw new Error("invalid_grant: Token has been expired or revoked.");
        },
        async insert() {
          throw new Error("not used");
        },
        async patch() {
          throw new Error("not used");
        },
        async delete() {
          throw new Error("not used");
        },
      },
    };

    const adapter = createGoogleCalendarAdapter(fakeClient, {
      timezone: "America/Sao_Paulo",
      secondaryCalendarIds: [],
    });

    await expect(
      adapter.listEvents(
        "2026-12-01T00:00:00-03:00",
        "2026-12-01T23:59:59-03:00",
      ),
    ).rejects.toMatchObject({
      name: "IntegrationError",
      service: "google_calendar",
      code: "auth_expired",
    });
  });

  it("lista, cria e conclui Tarefas na lista @default e traduz erro 401 em auth_expired", async () => {
    const fakeTasksClient: GoogleTasksClientLike = {
      tasks: {
        async list() {
          return {
            data: {
              items: [
                {
                  id: "t-1",
                  title: "Comprar café",
                  due: "2026-12-02T00:00:00.000Z",
                  status: "needsAction",
                },
              ],
            },
          };
        },
        async insert(params) {
          return {
            data: {
              id: "t-2",
              title: params.requestBody.title,
              due: params.requestBody.due,
              status: "needsAction",
            },
          };
        },
        async patch(params) {
          return {
            data: {
              id: params.task,
              title: "Comprar café",
              status: "completed",
            },
          };
        },
      },
    };

    const adapter = createGoogleTasksAdapter(fakeTasksClient);
    const list = await adapter.listTasks();
    expect(list).toHaveLength(1);
    expect(list[0]?.dueDate).toBe("2026-12-02");

    const created = await adapter.createTask({
      title: "Pagar internet",
      dueDate: "2026-12-05",
    });
    expect(created.id).toBe("t-2");

    const done = await adapter.completeTask("t-1");
    expect(done.completed).toBe(true);

    const failingTasks = createGoogleTasksAdapter({
      tasks: {
        async list() {
          throw Object.assign(new Error("Unauthorized"), { code: 401 });
        },
        async insert() {
          throw new Error("not used");
        },
        async patch() {
          throw new Error("not used");
        },
      },
    });

    await expect(failingTasks.listTasks()).rejects.toBeInstanceOf(
      IntegrationError,
    );
    await expect(failingTasks.listTasks()).rejects.toMatchObject({
      service: "google_tasks",
      code: "auth_expired",
    });
  });
});
