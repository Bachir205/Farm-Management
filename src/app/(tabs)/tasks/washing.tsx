import { WashingScreen } from "@/features/farm/upkeep/washing-screen";

// Opened from the tasks, a washing stays among them: back returns to what is left to do.
export default function WashingTaskRoute() {
  return <WashingScreen place="tasks" />;
}
