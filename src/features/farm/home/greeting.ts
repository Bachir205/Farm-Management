// Which greeting fits the hour on the phone's clock.
export function greetingKey(now: Date) {
  const hour = now.getHours();
  if (hour < 12) return "greeting.morning" as const;
  if (hour < 18) return "greeting.afternoon" as const;
  return "greeting.evening" as const;
}
