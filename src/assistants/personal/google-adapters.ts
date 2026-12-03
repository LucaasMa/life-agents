import { IntegrationError } from "../../core/ports.js";
import type {
  CalendarEvent,
  CalendarProvider,
  CreateEventInput,
  CreateTaskInput,
  TaskItem,
  TasksProvider,
  UpdateEventInput,
} from "./ports.js";

export interface GoogleCalendarEventItem {
  id?: string | null;
  summary?: string | null;
  description?: string | null;
  start?: { dateTime?: string | null; date?: string | null; timeZone?: string | null } | null;
  end?: { dateTime?: string | null; date?: string | null; timeZone?: string | null } | null;
  attendees?: Array<{ email?: string | null }> | null;
}

export interface GoogleCalendarClientLike {
  events: {
    list(params: {
      calendarId: string;
      timeMin: string;
      timeMax: string;
      singleEvents: boolean;
      orderBy: string;
    }): Promise<{ data: { items?: GoogleCalendarEventItem[] | null } }>;
    insert(params: {
      calendarId: string;
      sendUpdates: "all" | "none";
      requestBody: {
        summary: string;
        description?: string;
        start: { dateTime: string; timeZone: string };
        end: { dateTime: string; timeZone: string };
        attendees?: Array<{ email: string }>;
        reminders: { useDefault: boolean };
      };
    }): Promise<{ data: GoogleCalendarEventItem }>;
    patch(params: {
      calendarId: string;
      eventId: string;
      sendUpdates: "all" | "none";
      requestBody: Record<string, unknown>;
    }): Promise<{ data: GoogleCalendarEventItem }>;
    delete(params: {
      calendarId: string;
      eventId: string;
      sendUpdates: "all" | "none";
    }): Promise<unknown>;
  };
}

export interface GoogleTaskRaw {
  id?: string | null;
  title?: string | null;
  due?: string | null;
  notes?: string | null;
  status?: string | null;
}

export interface GoogleTasksClientLike {
  tasks: {
    list(params: {
      tasklist: string;
      showCompleted: boolean;
      showHidden: boolean;
    }): Promise<{ data: { items?: GoogleTaskRaw[] | null } }>;
    insert(params: {
      tasklist: string;
      requestBody: { title: string; due?: string; notes?: string };
    }): Promise<{ data: GoogleTaskRaw }>;
    patch(params: {
      tasklist: string;
      task: string;
      requestBody: { status: string };
    }): Promise<{ data: GoogleTaskRaw }>;
  };
}

function classifyGoogleError(
  service: "google_calendar" | "google_tasks",
  error: unknown,
): IntegrationError {
  if (error instanceof IntegrationError) return error;

  const message = error instanceof Error ? error.message : String(error);
  const statusCode =
    typeof error === "object" && error !== null
      ? Number(
          (error as { code?: unknown; status?: unknown }).code ??
            (error as { status?: unknown }).status ??
            0,
        )
      : 0;

  const isAuthError =
    statusCode === 401 ||
    /invalid_grant|unauthorized|invalid_token|token has been expired|revoked/i.test(
      message,
    );

  return new IntegrationError(
    service,
    isAuthError ? "auth_expired" : "api_error",
    message,
    error,
  );
}

function mapCalendarItem(
  item: GoogleCalendarEventItem,
  calendarId: string,
): CalendarEvent {
  const startIso =
    item.start?.dateTime ??
    (item.start?.date ? `${item.start.date}T00:00:00Z` : "");
  const endIso =
    item.end?.dateTime ??
    (item.end?.date ? `${item.end.date}T23:59:59Z` : startIso);

  return {
    id: item.id ?? "",
    title: item.summary ?? "(Sem título)",
    startIso,
    endIso,
    description: item.description ?? undefined,
    attendees: (item.attendees ?? [])
      .map((a) => a.email)
      .filter((e): e is string => Boolean(e)),
    calendarId,
  };
}

export function createGoogleCalendarAdapter(
  client: GoogleCalendarClientLike,
  options: { timezone: string; secondaryCalendarIds: string[] },
): CalendarProvider {
  const calendarIds = [
    "primary",
    ...options.secondaryCalendarIds.filter((id) => id && id !== "primary"),
  ];

  return {
    async listEvents(startIso, endIso) {
      try {
        const results = await Promise.all(
          calendarIds.map(async (calendarId) => {
            const res = await client.events.list({
              calendarId,
              timeMin: startIso,
              timeMax: endIso,
              singleEvents: true,
              orderBy: "startTime",
            });
            return (res.data.items ?? []).map((item) =>
              mapCalendarItem(item, calendarId),
            );
          }),
        );

        return results
          .flat()
          .sort(
            (a, b) =>
              new Date(a.startIso).getTime() - new Date(b.startIso).getTime(),
          );
      } catch (error) {
        throw classifyGoogleError("google_calendar", error);
      }
    },

    async createEvent(input: CreateEventInput) {
      try {
        const res = await client.events.insert({
          calendarId: "primary",
          sendUpdates: input.attendees && input.attendees.length > 0 ? "all" : "none",
          requestBody: {
            summary: input.title,
            description: input.description,
            start: { dateTime: input.startIso, timeZone: options.timezone },
            end: { dateTime: input.endIso, timeZone: options.timezone },
            attendees:
              input.attendees && input.attendees.length > 0
                ? input.attendees.map((email) => ({ email }))
                : undefined,
            reminders: { useDefault: true },
          },
        });
        return mapCalendarItem(res.data, "primary");
      } catch (error) {
        throw classifyGoogleError("google_calendar", error);
      }
    },

    async updateEvent(eventId: string, patch: UpdateEventInput) {
      try {
        const requestBody: Record<string, unknown> = {};
        if (patch.title !== undefined) requestBody.summary = patch.title;
        if (patch.description !== undefined)
          requestBody.description = patch.description;
        if (patch.startIso !== undefined) {
          requestBody.start = {
            dateTime: patch.startIso,
            timeZone: options.timezone,
          };
        }
        if (patch.endIso !== undefined) {
          requestBody.end = {
            dateTime: patch.endIso,
            timeZone: options.timezone,
          };
        }
        if (patch.attendees !== undefined) {
          requestBody.attendees = patch.attendees.map((email) => ({ email }));
        }

        const res = await client.events.patch({
          calendarId: "primary",
          eventId,
          sendUpdates: "all",
          requestBody,
        });
        return mapCalendarItem(res.data, "primary");
      } catch (error) {
        throw classifyGoogleError("google_calendar", error);
      }
    },

    async deleteEvent(eventId: string) {
      try {
        await client.events.delete({
          calendarId: "primary",
          eventId,
          sendUpdates: "all",
        });
      } catch (error) {
        throw classifyGoogleError("google_calendar", error);
      }
    },
  };
}

function mapTaskItem(raw: GoogleTaskRaw): TaskItem {
  return {
    id: raw.id ?? "",
    title: raw.title ?? "(Sem título)",
    dueDate: raw.due ? raw.due.slice(0, 10) : undefined,
    notes: raw.notes ?? undefined,
    completed: raw.status === "completed",
  };
}

export function createGoogleTasksAdapter(
  client: GoogleTasksClientLike,
): TasksProvider {
  return {
    async listTasks() {
      try {
        const res = await client.tasks.list({
          tasklist: "@default",
          showCompleted: false,
          showHidden: false,
        });
        return (res.data.items ?? []).map(mapTaskItem);
      } catch (error) {
        throw classifyGoogleError("google_tasks", error);
      }
    },

    async createTask(input: CreateTaskInput) {
      try {
        const res = await client.tasks.insert({
          tasklist: "@default",
          requestBody: {
            title: input.title,
            due: input.dueDate ? `${input.dueDate}T00:00:00.000Z` : undefined,
            notes: input.notes,
          },
        });
        return mapTaskItem(res.data);
      } catch (error) {
        throw classifyGoogleError("google_tasks", error);
      }
    },

    async completeTask(taskId: string) {
      try {
        const res = await client.tasks.patch({
          tasklist: "@default",
          task: taskId,
          requestBody: { status: "completed" },
        });
        return mapTaskItem(res.data);
      } catch (error) {
        throw classifyGoogleError("google_tasks", error);
      }
    },
  };
}
