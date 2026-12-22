import { useRef, useState } from "react";
import { Keyboard, View } from "react-native";

import { AppText, Badge, Banner, BroughtIntoView, Button, Card, type IconName } from "@/lib/ui";

// A line and some room keep this part away from "Save": it is not one of the ways to end the form.
const endOfForm = "mt-6 border-t border-line-strong pt-4";

type QuestionAtEndProps = {
  // The button that opens the question, and the line under it that says what it is for.
  action: string;
  hint: string;
  question: string;
  text: string;
  keep: string;
  confirm: string;
  // What to say when it could not be done.
  failed: string;
  icon: IconName;
  // "warn" for what can be taken back later: it is asked all the same, and not in red.
  tone?: "danger" | "warn";
  // Does it. False when it could not be done: the button is then back, with `failed` above it.
  onConfirm: () => Promise<boolean>;
};

// What takes something away, most often for good, at the very end of the form that
// corrects it: far from every other press, and never in one. The question
// opens in the place of the button.
export function QuestionAtEnd({ action, hint, question, text, keep, confirm, failed, icon, tone = "danger", onConfirm }: QuestionAtEndProps) {
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  // A second press that comes before the screen has drawn the first one must not count.
  const inFlight = useRef(false);

  const ask = () => {
    // The question opens at the end of the form: the keyboard would be over it.
    Keyboard.dismiss();
    setHasFailed(false);
    setAsking(true);
  };

  const confirmed = async () => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setWorking(true);
    if (await onConfirm()) {
      return;
    }
    inFlight.current = false;
    setWorking(false);
    setAsking(false);
    setHasFailed(true);
  };

  if (!asking) {
    return (
      <View className={`gap-1 ${endOfForm}`}>
        {hasFailed ? <Banner tone="danger" icon="alert" text={failed} /> : null}
        <Button variant="ghost" label={action} onPress={ask} />
        <AppText variant="description" color="muted" className="text-center">
          {hint}
        </AppText>
      </View>
    );
  }
  return (
    // The question is taller than the button it takes the place of, at the end of the screen: it must be in view.
    <BroughtIntoView className={endOfForm}>
      <Card className="gap-3">
        <View className="flex-row items-center gap-3">
          <Badge tone={tone} icon={icon} />
          <View className="flex-1">
            <AppText variant="strong">{question}</AppText>
            <AppText variant="description" color="muted">
              {text}
            </AppText>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-2.5">
          <Button className="grow" variant="soft" label={keep} disabled={working} onPress={() => setAsking(false)} />
          <Button className="grow" variant={tone === "danger" ? "danger" : "primary"} label={confirm} loading={working} onPress={confirmed} />
        </View>
      </Card>
    </BroughtIntoView>
  );
}
