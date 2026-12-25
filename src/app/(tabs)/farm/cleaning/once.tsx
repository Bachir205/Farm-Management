import { TaskFormScreen } from "@/features/tasks/task-form-screen";

// A cleaning to do once is a task: opened from the page of the cleaning, it stays there.
export default function CleaningOnceRoute() {
  return <TaskFormScreen place="farm" />;
}
