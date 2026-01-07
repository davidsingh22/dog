
export interface Task {
  id: string;
  text: string;
  completed: boolean;
  createdAt: number;
  alarmTime?: number; // timestamp in ms
  alarmTriggered?: boolean;
}

export type TaskAction = 'ADD' | 'COMPLETE' | 'DELETE' | 'LIST_CLEAR' | 'SNOOZE';

export interface TaskManagerArgs {
  action: TaskAction;
  taskText?: string;
  taskId?: string;
  alarmTime?: string; // ISO string or relative description like "in 5 minutes"
  snoozeMinutes?: number; // Minutes to snooze
}

export enum ConnectionStatus {
  DISCONNECTED = 'DISCONNECTED',
  CONNECTING = 'CONNECTING',
  CONNECTED = 'CONNECTED',
  ERROR = 'ERROR'
}
