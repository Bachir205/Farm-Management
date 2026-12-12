import { Redirect } from "expo-router";
import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import colors from "@/lib/theme/colors.json";
import {
  ActionBar,
  AppText,
  Badge,
  Banner,
  Button,
  Card,
  Chip,
  Icon,
  IconButton,
  iconNames,
  Row,
  SegmentedControl,
  StatCard,
  Tabs,
  TextField,
} from "@/lib/ui";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <AppText variant="label" color="muted" className="mt-2">
        {title}
      </AppText>
      {children}
    </View>
  );
}

// Development only: every component of the UI kit on one screen, to check them
// on a phone. Open it at /dev/kit. The sample texts are fixed and are not part
// of the app, so they do not go through the translation files.
export default function KitScreen() {
  const insets = useSafeAreaInsets();
  const [species, setSpecies] = useState<"all" | "sheep" | "poultry">("all");
  const [section, setSection] = useState<"overview" | "health" | "breeding" | "family">("overview");
  const [tagNumber, setTagNumber] = useState("0313");
  const [name, setName] = useState("");

  if (!__DEV__) {
    return <Redirect href="/" />;
  }

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-2">
        <AppText variant="title">UI kit</AppText>

        <Section title="Text">
          <AppText variant="title">Title 26</AppText>
          <AppText variant="number">Number 22</AppText>
          <AppText variant="heading">Heading 17</AppText>
          <AppText variant="strong">Strong 15</AppText>
          <AppText variant="body">Body 15</AppText>
          <AppText variant="description" color="muted">
            Description 14
          </AppText>
          <AppText variant="label">Label 13</AppText>
        </Section>

        <Section title="Status chips">
          <View className="flex-row flex-wrap gap-1.5">
            <Chip tone="ok" icon="check-circle" label="Up to date" />
            <Chip tone="warn" icon="clock" label="In 5 days" />
            <Chip tone="danger" icon="alert" label="2 days late" />
            <Chip tone="neutral" icon="calendar" label="In 22 days" />
          </View>
        </Section>

        <Section title="Rows">
          <Row
            leading={<Badge tone="danger" icon="pill" />}
            title="Deworm 4 ewes"
            description="Planned for Dec 7"
            trailing={<Chip tone="danger" icon="alert" label="2 days late" />}
            onPress={() => {}}
          />
          <Row
            leading={<Badge tone="warn" icon="syringe" />}
            title="Vacciner 6 agneaux"
            description="Rappel PPR · 2 sur 6"
            trailing={<Chip tone="warn" icon="clock" label="Aujourd'hui" />}
            onPress={() => {}}
          />
          <Row
            compact
            leading={<Badge tone="neutral" icon="tree" />}
            title="Family"
            description="Sire #0108 · Dam #0094"
            trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          />
        </Section>

        <Section title="Number cards">
          <View className="flex-row gap-2.5">
            <StatCard value="48" label="Sheep" />
            <StatCard value="12" label="Lambs" />
            <StatCard value="5" label="Agnelages proches" />
          </View>
        </Section>

        <Section title="Banners">
          <Banner tone="warn" icon="cloud-off" text="Hors ligne · 3 modifications gardées sur ce téléphone" />
          <Banner tone="neutral" icon="refresh" text="Sending 3 changes…" />
          <Banner
            tone="danger"
            icon="alert"
            title="Do not sell before Dec 20"
            text="Withdrawal period after a treatment"
            onPress={() => {}}
          />
        </Section>

        <Section title="Segmented control">
          <SegmentedControl
            accessibilityLabel="Species"
            value={species}
            onChange={setSpecies}
            segments={[
              { value: "all", label: "All" },
              { value: "sheep", label: "Sheep", icon: "sheep" },
              { value: "poultry", label: "Poultry", icon: "egg", caption: "Soon", disabled: true },
            ]}
          />
        </Section>

        <Section title="Tabs">
          <Tabs
            value={section}
            onChange={setSection}
            tabs={[
              { value: "overview", label: "Résumé" },
              { value: "health", label: "Santé" },
              { value: "breeding", label: "Reproduction" },
              { value: "family", label: "Famille" },
            ]}
          />
        </Section>

        <Section title="Text fields">
          <TextField
            label="Tag number"
            value={tagNumber}
            onChangeText={setTagNumber}
            trailing={<IconButton variant="soft" icon="scan" accessibilityLabel="Scan ear tag" />}
          />
          <TextField
            label="Name"
            optional
            value={name}
            onChangeText={setName}
            placeholder="For example Awa"
            hint="Shown beside the tag number"
          />
        </Section>

        <Section title="Buttons">
          <Button label="Record a vaccination" icon="plus" />
          <View className="flex-row gap-2.5">
            <Button className="flex-1" variant="soft" label="Second action" />
            <Button className="flex-1" variant="soft" label="Saving" loading />
          </View>
          <View className="flex-row items-center gap-2.5">
            <Button variant="soft" size="small" icon="plus" label="Add weight" />
            <Button variant="ghost" size="small" label="Text action" />
            <Button size="small" label="Disabled" disabled />
          </View>
        </Section>

        <Section title="Card">
          <Card>
            <AppText variant="caption" color="muted">
              Money this month
            </AppText>
            <View className="flex-row items-center justify-between">
              <AppText variant="number">+235,000 FCFA</AppText>
              <Chip tone="ok" icon="trending-up" label="Profit" />
            </View>
          </Card>
        </Section>

        <Section title={`Icons (${iconNames.length})`}>
          <View className="flex-row flex-wrap gap-y-3">
            {iconNames.map((iconName) => (
              <View key={iconName} className="w-1/5 items-center gap-1">
                <Icon name={iconName} />
                <AppText variant="tab" color="muted" numberOfLines={1}>
                  {iconName}
                </AppText>
              </View>
            ))}
          </View>
        </Section>
      </ScrollView>

      <ActionBar>
        <Button className="flex-1" icon="plus" label="Mating" />
        <Button className="flex-1" variant="soft" icon="plus" label="Birth" />
      </ActionBar>
    </View>
  );
}
