import { Redirect } from "expo-router";
import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { QuickAddPanel } from "@/features/shell/quick-add-sheet";
import type { DateParts } from "@/lib/calendar-date";
import colors from "@/lib/theme/colors.json";
import {
  ActionBar,
  AppText,
  BackHeader,
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  CheckRow,
  Chip,
  DateField,
  Disclosure,
  EmptyState,
  FieldGroup,
  FilterChips,
  HourField,
  Icon,
  IconButton,
  iconNames,
  LineChart,
  ProgressBar,
  Row,
  Screen,
  ScreenHeader,
  SegmentedControl,
  StatCards,
  Stepper,
  SwitchRow,
  Tabs,
  TextField,
  Thumb,
  Tile,
  ToastBar,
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
  const [species, setSpecies] = useState<"all" | "sheep" | "poultry">("all");
  const [section, setSection] = useState<"overview" | "health" | "breeding" | "family">("overview");
  const [tagNumber, setTagNumber] = useState("0313");
  const [name, setName] = useState("");
  const [group, setGroup] = useState<"all" | "ewes" | "rams" | "lambs" | "pregnant">("all");
  const [birthDate, setBirthDate] = useState<DateParts>({ day: "14", month: "6", year: "2026" });
  const [otherDate, setOtherDate] = useState<DateParts>({ day: "31", month: "6", year: "" });
  const [sex, setSex] = useState<"none" | "female" | "male">("none");
  const [notesOpen, setNotesOpen] = useState(true);
  const [told, setTold] = useState(true);
  const [days, setDays] = useState(3);
  const [hour, setHour] = useState<string | null>("06:30");

  if (!__DEV__) {
    return <Redirect href="/" />;
  }

  return (
    <Screen>
      <ScreenHeader eyebrow="Development only" title="UI kit" />
      <ScrollView contentContainerClassName="gap-3 px-5 pb-6 pt-2">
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
          <AppText variant="code">7F3A9 C21B0</AppText>
        </Section>

        <Section title="Header of a screen opened from another one">
          <Card padding="none">
            <BackHeader title="Members" subtitle="Baobab Farm" backLabel="Back" onBack={() => {}} />
          </Card>
        </Section>

        <Section title="Header of a tab whose title opens a choice">
          <Card padding="none">
            <ScreenHeader eyebrow="Good morning" title="Baobab Farm" onTitlePress={() => {}} titleAction="Change farm" />
          </Card>
        </Section>

        <Section title="Tiles">
          <View className="flex-row gap-2.5">
            <Tile className="flex-1" icon="sack" tone="warn" title="Feed" status="Hay: 9 days left" statusTone="warn" statusIcon="clock" onPress={() => {}} />
            <Tile className="flex-1" icon="users" title="Members" status="3 people" onPress={() => {}} />
          </View>
          <View className="flex-row gap-2.5">
            <Tile
              className="flex-1"
              icon="wallet"
              tone="ok"
              title="Finances"
              status="+235 000 FCFA ce mois-ci"
              statusTone="ok"
              statusIcon="trending-up"
              onPress={() => {}}
            />
            <Tile className="flex-1" icon="chart" title="Reports" status="Soon" />
          </View>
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
            beside={<Chip tone="danger" icon="alert" label="2 days late" />}
            onPress={() => {}}
          />
          <Row
            leading={<Badge tone="warn" icon="syringe" />}
            title="Vacciner 6 agneaux"
            description="Rappel PPR · 2 sur 6"
            beside={<Chip tone="warn" icon="clock" label="Aujourd'hui" />}
            onPress={() => {}}
          />
          <Row
            leading={<Badge tone="neutral" icon="tree" />}
            title="Un état trop long pour la ligne passe dessous"
            beside={<Chip tone="neutral" icon="tree" label="Aucun ancêtre commun connu" />}
            trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          />
          <Row
            compact
            leading={<Badge tone="neutral" icon="tree" />}
            title="Family"
            description="Sire #0108 · Dam #0094"
            trailing={<Icon name="chevron-right" size={20} color={colors["ink-2"]} />}
          />
        </Section>

        <Section title="Rows of animals: a long name gives way first, then a phone cuts the tag number at its start">
          <Row
            leading={<Thumb icon="sheep" />}
            title="#0231"
            titleEnd="· Awa"
            shortenTitleAtStart
            description="Ewe · 2 y 3 m"
            trailing={<AppText variant="strong">54 kg</AppText>}
          />
          <Row
            leading={<Thumb icon="sheep" />}
            title="#SN-2024-0231"
            titleEnd="· Coumba Ndiaye Diallo"
            shortenTitleAtStart
            description="Brebis · 2 a 3 m"
            trailing={<AppText variant="strong">54,5 kg</AppText>}
          />
          <Row
            leading={<Thumb icon="sheep" />}
            title="#SN-2024-0000-0000-0000-0231"
            titleEnd="· Awa"
            shortenTitleAtStart
            description="Ewe · 4 y"
            trailing={<AppText variant="strong">61 kg</AppText>}
          />
        </Section>

        <Section title="Head of a profile: the place of the photo, and what became of the animal">
          <View className="flex-row items-center gap-3.5">
            <Thumb icon="sheep" size="large" />
            <View className="flex-1 gap-0.5">
              <AppText variant="number">#0231 · Awa</AppText>
              <AppText variant="description" color="muted">
                Ladoum · Ewe · 2 y 3 m
              </AppText>
              <AppText variant="description" color="muted">
                Born Sep 12, 2024
              </AppText>
              <View className="flex-row flex-wrap gap-1.5 pt-1.5">
                <Chip tone="ok" icon="check-circle" label="Alive" />
                <Chip tone="neutral" icon="tag" label="Vendue" />
                <Chip tone="neutral" icon="minus-circle" label="Dead" />
              </View>
            </View>
          </View>
        </Section>

        <Section title="Filter chips">
          <FilterChips
            accessibilityLabel="Group"
            value={group}
            onChange={setGroup}
            filters={[
              { value: "all", label: "Tous", count: 48 },
              { value: "ewes", label: "Brebis", count: 29 },
              { value: "rams", label: "Béliers", count: 7 },
              { value: "lambs", label: "Agneaux", count: 12 },
              { value: "pregnant", label: "Gestantes", count: 5 },
            ]}
          />
        </Section>

        <Section title="Progress and finished step">
          <Card>
            <View className="flex-row items-center justify-between gap-2">
              <AppText variant="strong">Get your farm ready</AppText>
              <Chip tone="neutral" icon="check-circle" label="1 of 4 done" />
            </View>
            <View className="mb-1.5 mt-2.5">
              <ProgressBar value={0.25} accessibilityLabel="1 of 4 done" />
            </View>
            <AppText variant="description" color="muted">
              Each step takes about a minute.
            </AppText>
          </Card>
          <Card>
            <View className="flex-row items-center justify-between gap-2">
              <AppText variant="strong">Pregnant</AppText>
              <Chip tone="warn" icon="clock" label="Lambing in 3 days" />
            </View>
            <View className="mb-1.5 mt-2.5">
              <ProgressBar value={0.98} tone="warn" accessibilityLabel="Day 147 of 150" />
            </View>
            <AppText variant="description" color="muted">
              Day 147 of 150
            </AppText>
          </Card>
          <Row done leading={<Checkbox checked />} title="Create your farm" description="Baobab Farm" />
          <Row leading={<Checkbox checked={false} />} title="#0306" description="Ewe lamb · 5 m" compact />
        </Section>

        <Section title="A checklist: who ticked a line, and when, beside its words or under them">
          <CheckRow
            title="#0231 · Awa"
            description="Ewe · 2 y 5 m"
            checked
            done="Moussa · Dec 25"
            accessibilityLabel="#0231 is not washed"
            onPress={() => {}}
          />
          <CheckRow
            title="#SN-2024-0231 · Coumba Ndiaye Diallo"
            description="Brebis · 2 a 5 m"
            checked
            done="Abdoulaye Ndiaye · 25 déc."
            accessibilityLabel="#SN-2024-0231 n'est pas lavé"
            onPress={() => {}}
          />
          <CheckRow title="#0306" description="Ewe lamb · 5 m" checked={false} accessibilityLabel="#0306 is washed" onPress={() => {}} />
        </Section>

        <Section title="Number cards">
          <StatCards
            stats={[
              { value: "48", label: "Sheep" },
              { value: "12", label: "Lambs" },
              { value: "5", label: "Agnelages proches" },
            ]}
          />
        </Section>

        <Section title="Curve over days: a real axis of time, a scale around the values">
          <Card className="gap-3">
            <View className="flex-row flex-wrap items-baseline gap-x-2">
              <AppText variant="number">54 kg</AppText>
              <AppText variant="description" color="muted">
                Seven weighings, a month apart
              </AppText>
            </View>
            <LineChart
              points={[
                { day: "2026-06-09", value: 20 },
                { day: "2026-07-09", value: 27 },
                { day: "2026-08-09", value: 33.5 },
                { day: "2026-09-09", value: 40 },
                { day: "2026-10-09", value: 46 },
                { day: "2026-11-09", value: 51.9 },
                { day: "2026-12-09", value: 54 },
              ]}
              formatValue={String}
              describePoint={({ day, value }) => `${day} · ${value} kg`}
              startLabel="Jun"
              endLabel="Dec"
              accessibilityLabel="From 20 kg on Jun 9 to 54 kg on Dec 9, 7 weighings"
            />
          </Card>
          <Card className="gap-3">
            <AppText variant="description" color="muted">
              Un agneau : trois pesées en dix jours, puis une quatre mois après
            </AppText>
            <LineChart
              points={[
                { day: "2026-08-03", value: 3.2 },
                { day: "2026-08-06", value: 3.9 },
                { day: "2026-08-13", value: 5.4 },
                { day: "2026-12-11", value: 18.5 },
              ]}
              formatValue={(value) => String(value).replace(".", ",")}
              startLabel="août"
              endLabel="déc."
              accessibilityLabel="De 3,2 kg le 3 août à 18,5 kg le 11 déc., 4 pesées"
            />
          </Card>
          <Card className="gap-3">
            <AppText variant="description" color="muted">
              A grown ewe that hardly changes, then loses weight
            </AppText>
            <LineChart
              points={[
                { day: "2025-11-20", value: 53.5 },
                { day: "2026-01-15", value: 55 },
                { day: "2026-03-02", value: 54 },
                { day: "2026-05-10", value: 54.5 },
                { day: "2026-06-21", value: 49 },
              ]}
              formatValue={String}
              startLabel="Nov 2025"
              endLabel="Jun 2026"
              accessibilityLabel="From 53.5 kg on Nov 20, 2025 to 49 kg on Jun 21, 5 weighings"
            />
          </Card>
        </Section>

        <Section title="Banners">
          <Banner tone="warn" icon="cloud-off" text="Hors ligne · 3 modifications gardées sur ce téléphone" />
          <Banner tone="neutral" icon="refresh" text="Sending 3 changes…" />
          <Banner tone="danger" icon="alert" title="Do not sell before Dec 20" text="Withdrawal period after a treatment" onPress={() => {}} />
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
            accessibilityLabel="Rubriques"
            value={section}
            onChange={setSection}
            tabs={[
              { value: "overview", label: "Résumé" },
              { value: "health", label: "Santé" },
              { value: "breeding", label: "Reproduction", soon: "Bientôt" },
              { value: "family", label: "Famille", soon: "Bientôt" },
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
          <TextField label="Name" optional value={name} onChangeText={setName} placeholder="For example Awa" hint="Shown beside the tag number" />
          <TextField label="Email" value="awa@farm" editable={false} error="This email address does not look right." />
          <TextField
            label="Password"
            value="baobab-2026"
            editable={false}
            secureTextEntry
            trailing={<IconButton icon="eye" accessibilityLabel="Show password" />}
          />
          <TextField variant="code" label="Invitation code" labelHidden value="7F3A9C21B0" editable={false} />
          <TextField
            variant="number"
            label="Weight"
            value="54.5"
            editable={false}
            hint="+0.5 kg since Dec 1"
            trailing={
              <AppText variant="heading" color="muted" className="pr-2">
                kg
              </AppText>
            }
          />
        </Section>

        <Section title="Yes or no, a few more or less, and an hour: nothing to type">
          <Card className="gap-1">
            <SwitchRow title="Feed and supplies" description="When the stock is low or empty" value={told} onChange={setTold} />
            <SwitchRow title="Prévenir pour cette ferme" value={!told} onChange={(value) => setTold(!value)} />
            <Stepper
              label="Vaccins et vermifuges"
              value={days === 0 ? "Jour même" : `${days} jours`}
              lessLabel="Un jour de moins"
              moreLabel="Un jour de plus"
              onLess={days > 0 ? () => setDays(days - 1) : undefined}
              onMore={days < 14 ? () => setDays(days + 1) : undefined}
            />
          </Card>
          <HourField label="Hour" optional value={hour} onChange={setHour} none="No hour" onClear={() => setHour(null)} />
        </Section>

        <Section title="Date typed in three parts, and a label around another control">
          <DateField label="Birth date" optional value={birthDate} onChange={setBirthDate} />
          <DateField
            label="Date de naissance"
            value={otherDate}
            onChange={setOtherDate}
            error="Cette date n'existe pas. Saisissez le jour, le mois et les 4 chiffres de l'année."
          />
          <FieldGroup label="Sex" error={sex === "none" ? "Choose ewe or ram." : undefined}>
            <SegmentedControl
              accessibilityLabel="Sex"
              value={sex}
              onChange={setSex}
              segments={[
                { value: "female", label: "Ewe", icon: "female" },
                { value: "male", label: "Ram", icon: "male" },
              ]}
            />
          </FieldGroup>
        </Section>

        <Section title="Parts of a form that stay closed until they are asked for, and a text of several lines">
          <Disclosure icon="tree" title="Parents" description="Sire #0108 · Dam #0094" open={false} onToggle={() => {}}>
            {null}
          </Disclosure>
          <Disclosure icon="edit" title="Notes" description="Ce qu'il faut retenir" open={notesOpen} onToggle={() => setNotesOpen((open) => !open)}>
            <TextField label="Notes" labelHidden value={"Bought at the market of Thiès.\nCalm, eats well."} editable={false} multiline />
          </Disclosure>
        </Section>

        <Section title="Buttons">
          <Button label="Record a vaccination" icon="plus" />
          <View className="flex-row flex-wrap gap-2.5">
            <Button sharesLine variant="soft" label="Second action" />
            <Button sharesLine variant="soft" label="Saving" loading />
          </View>
          <View className="flex-row items-center gap-2.5">
            <Button variant="soft" size="small" icon="plus" label="Add weight" />
            <Button variant="ghost" size="small" label="Text action" />
            <Button size="small" label="Disabled" disabled />
          </View>
          <View className="flex-row flex-wrap gap-2.5">
            <Button sharesLine variant="soft" label="Keep" />
            <Button sharesLine variant="danger" label="Remove" />
          </View>
        </Section>

        <Section title="Said for a moment over the bottom navigation, with the way to take it back">
          <ToastBar text="Hay: 23 kg noted" action={{ label: "Undo", onPress: () => {} }} />
          <ToastBar text="Tournée du matin : 3 distributions notées" />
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

        <Section title="Empty state">
          <Card>
            <EmptyState icon="sheep" title="Add your first sheep" text="Enter the tag number yourself or scan the ear tag.">
              <Button icon="plus" label="Add a sheep" />
            </EmptyState>
          </Card>
          <Card>
            <EmptyState title="No animal found" text="Check the tag number or the name you typed.">
              <Button variant="soft" label="Show all animals" />
            </EmptyState>
          </Card>
        </Section>

        <Section title="Quick add sheet (content, under its title)">
          <Card padding="none" className="px-5 pb-4 pt-2">
            <QuickAddPanel onClose={() => {}} />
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
        <Button sharesLine icon="plus" label="Mating" />
        <Button sharesLine variant="soft" icon="plus" label="Birth" />
      </ActionBar>
    </Screen>
  );
}
