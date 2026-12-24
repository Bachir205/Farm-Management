import { HealthFormScreen } from "@/features/sheep/health-form-screen";

// The event a tick wrote, opened from its checklist and in the same pile: once
// it is corrected the person is back on the checklist, with the next animal.
export default function CareOfChecklistScreen() {
  return <HealthFormScreen overChecklist />;
}
