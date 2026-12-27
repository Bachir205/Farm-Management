import { TabList, Tabs, TabSlot, TabTrigger } from "expo-router/ui";
import { useState } from "react";

import { MembersProvider } from "@/features/farm/members/members-context";
import { TappedNotification } from "@/features/notifications/tapped-notification";
import { QuickAddSheet } from "@/features/shell/quick-add-sheet";
import { TabBar } from "@/features/shell/tab-bar";
import colors from "@/lib/theme/colors.json";

export default function TabsLayout() {
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  return (
    // The people of the farm are shared by Home, the Farm tab and the members screen.
    <MembersProvider>
      <Tabs style={{ flex: 1, backgroundColor: colors.background }}>
        <TabSlot />
        <TabBar onQuickAdd={() => setQuickAddOpen(true)} />
        {/* This hidden list only declares the tabs and their addresses. TabBar draws them. */}
        <TabList style={{ display: "none" }}>
          <TabTrigger name="home" href="/" />
          <TabTrigger name="animals" href="/animals" />
          <TabTrigger name="tasks" href="/tasks" />
          <TabTrigger name="farm" href="/farm" />
        </TabList>
        <QuickAddSheet visible={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
        <TappedNotification />
      </Tabs>
    </MembersProvider>
  );
}
