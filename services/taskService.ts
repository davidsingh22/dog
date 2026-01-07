
import { Task, TaskManagerArgs } from '../types';

let tasks: Task[] = [];
let listeners: ((tasks: Task[]) => void)[] = [];

const parseAlarmTime = (timeStr: string | undefined): number | undefined => {
  if (!timeStr) return undefined;
  
  // Try parsing as ISO string
  const date = new Date(timeStr);
  if (!isNaN(date.getTime())) return date.getTime();

  // Simple relative parsing for common voice commands (e.g., "in 5 minutes")
  const minutesMatch = timeStr.match(/in (\d+) minute/i);
  if (minutesMatch) {
    return Date.now() + parseInt(minutesMatch[1], 10) * 60000;
  }
  
  const secondsMatch = timeStr.match(/in (\d+) second/i);
  if (secondsMatch) {
    return Date.now() + parseInt(secondsMatch[1], 10) * 1000;
  }

  return undefined;
};

export const taskService = {
  getTasks: () => [...tasks],
  
  subscribe: (callback: (tasks: Task[]) => void) => {
    listeners.push(callback);
    return () => {
      listeners = listeners.filter(l => l !== callback);
    };
  },

  notify: () => {
    listeners.forEach(l => l([...tasks]));
  },

  markAlarmTriggered: (taskId: string) => {
    const task = tasks.find(t => t.id === taskId);
    if (task) {
      task.alarmTriggered = true;
      taskService.notify();
    }
  },

  handleAction: (args: TaskManagerArgs): string => {
    const { action, taskText, taskId, alarmTime, snoozeMinutes } = args;

    switch (action) {
      case 'ADD':
        if (taskText) {
          const alarmTimestamp = parseAlarmTime(alarmTime);
          const newTask: Task = {
            id: Math.random().toString(36).substr(2, 9),
            text: taskText,
            completed: false,
            createdAt: Date.now(),
            alarmTime: alarmTimestamp,
            alarmTriggered: false
          };
          tasks.push(newTask);
          taskService.notify();
          return `Added task: ${taskText}${alarmTimestamp ? ` with reminder at ${new Date(alarmTimestamp).toLocaleTimeString()}` : ''}`;
        }
        return "Failed to add: No task text provided.";

      case 'COMPLETE':
        if (taskId) {
          const task = tasks.find(t => t.id === taskId);
          if (task) {
            task.completed = true;
            task.alarmTriggered = false; // Reset if completed
            taskService.notify();
            return `Marked task "${task.text}" as complete.`;
          }
        }
        return "Failed to complete: Task ID not found.";

      case 'SNOOZE':
        const targetId = taskId || (tasks.find(t => t.alarmTriggered && !t.completed)?.id);
        if (targetId) {
          const task = tasks.find(t => t.id === targetId);
          if (task) {
            const minutes = snoozeMinutes || 5;
            task.alarmTime = Date.now() + minutes * 60000;
            task.alarmTriggered = false;
            taskService.notify();
            return `Snoozed task "${task.text}" for ${minutes} minutes.`;
          }
        }
        return "Failed to snooze: No active reminder found.";

      case 'DELETE':
        if (taskId) {
          tasks = tasks.filter(t => t.id !== taskId);
          taskService.notify();
          return `Deleted task.`;
        }
        return "Failed to delete: Task ID not found.";

      case 'LIST_CLEAR':
        tasks = [];
        taskService.notify();
        return "Cleared all tasks.";

      default:
        return "Unknown action.";
    }
  }
};
