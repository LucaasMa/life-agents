export interface CalendarEvent {
  id: string;
  title: string;
  startIso: string;
  endIso: string;
  description?: string;
  attendees: string[];
  calendarId: string;
}

export interface CreateEventInput {
  title: string;
  startIso: string;
  endIso: string;
  description?: string;
  attendees?: string[];
}

export interface UpdateEventInput {
  title?: string;
  startIso?: string;
  endIso?: string;
  description?: string;
  attendees?: string[];
}

export interface CalendarProvider {
  listEvents(startIso: string, endIso: string): Promise<CalendarEvent[]>;
  createEvent(input: CreateEventInput): Promise<CalendarEvent>;
  updateEvent(eventId: string, patch: UpdateEventInput): Promise<CalendarEvent>;
  deleteEvent(eventId: string): Promise<void>;
}

export interface TaskItem {
  id: string;
  title: string;
  dueDate?: string;
  notes?: string;
  completed: boolean;
}

export interface CreateTaskInput {
  title: string;
  dueDate?: string;
  notes?: string;
}

export interface TasksProvider {
  listTasks(): Promise<TaskItem[]>;
  createTask(input: CreateTaskInput): Promise<TaskItem>;
  completeTask(taskId: string): Promise<TaskItem>;
}
