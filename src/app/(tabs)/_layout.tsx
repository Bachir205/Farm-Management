import { TabList, Tabs, TabSlot, TabTrigger } from "expo-router/ui";
import { useState } from "react";

import { MembersProvider } from "@/features/farm/members/members-context";
import { TappedNotification } from "@/features/notifications/tapped-notification";
import { CloseEmergencyProvider } from "@/features/sheep/close-emergency";
import { QuickAddSheet } from "@/features/shell/quick-add-sheet";
import { TabBar } from "@/features/shell/tab-bar";
import colors from "@/lib/theme/colors.json";
import { ToastPlace, ToastProvider } from "@/lib/ui";

export default function TabsLayout() {
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  // The bottom navigation, with what it leaves to the phone's own under it.
  const [barHeight, setBarHeight] = useState(0);

  return (
    // The people of the farm are shared by Home, the Farm tab and the members screen.
    <MembersProvider>
      <ToastProvider>
        <CloseEmergencyProvider>
          <Tabs style={{ flex: 1, backgroundColor: colors.background }}>
            <TabSlot />
            <TabBar onQuickAdd={() => setQuickAddOpen(true)} onHeight={setBarHeight} />
            {/* This hidden list only declares the tabs and their addresses. TabBar draws them. */}
            <TabList style={{ display: "none" }}>
              <TabTrigger name="home" href="/" />
              <TabTrigger name="animals" href="/animals" />
              <TabTrigger name="tasks" href="/tasks" />
              <TabTrigger name="farm" href="/farm" />
            </TabList>
            <ToastPlace above={barHeight} />
            <QuickAddSheet visible={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
            <TappedNotification />
          </Tabs>
        </CloseEmergencyProvider>
      </ToastProvider>
    </MembersProvider>
  );
}
