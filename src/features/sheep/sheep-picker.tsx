import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, KeyboardAvoidingView, View } from "react-native";

import { NothingYet } from "@/features/farm/nothing-yet";
import { usePhoneBackButton } from "@/lib/navigation";
import colors from "@/lib/theme/colors.json";
import { BackHeader, Chip, EmptyState, Icon, IconButton, Row, TextField, Thumb, type ChipProps } from "@/lib/ui";

import { findAnimals, type FlockAnimal } from "./sheep-records";
import { useLeftWords, useStageWords } from "./sheep-words";

// The space between two animals of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

// What the list needs to know of an animal. What became of it is only said of
// an animal that may be gone: a list of the flock has the living alone.
export type PickedAnimal = Pick<FlockAnimal, "id" | "tag" | "name" | "sex" | "birthDay"> & Partial<Pick<FlockAnimal, "status" | "leftOn">>;

export type SheepPickerProps<Animal extends PickedAnimal> = {
  title: string;
  // Under the title: what the animal is picked for.
  subtitle?: string;
  // Under the header, outside the scrolling: a warning that must stay in view.
  banner?: ReactNode;
  // The animals to pick from, in the order they are shown. Undefined for the moment their reading takes.
  animals: readonly Animal[] | undefined;
  // Ages count from this day, in the server's words.
  today: string;
  // What there is to know of an animal before it is picked, if anything.
  chipOf?: (animal: Animal) => ChipProps | undefined;
  // A value at the end of its row, if it has one.
  trailingOf?: (animal: Animal) => ReactNode;
  // The cursor is in the search when the list opens, with the keyboard: for a
  // list from which one animal after another is picked by typing its tag number.
  autoFocus?: boolean;
  // What is said when there is nobody to pick from.
  emptyTitle: string;
  emptyText?: string;
  onPick: (animal: Animal) => void;
  onClose: () => void;
};

// A list to pick one animal from, found by its tag number or its name. It
// takes the whole screen of whoever asks, in its place: the arrow of its
// header and the phone's own back button close it without a choice.
export function SheepPicker<Animal extends PickedAnimal>({
  title,
  subtitle,
  banner,
  animals,
  today,
  chipOf,
  trailingOf,
  autoFocus = false,
  emptyTitle,
  emptyText,
  onPick,
  onClose,
}: SheepPickerProps<Animal>) {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const stageWords = useStageWords();
  const leftWords = useLeftWords();
  const [typed, setTyped] = useState("");

  usePhoneBackButton(onClose);

  const choices = animals ?? [];
  const found = findAnimals(choices, typed);

  return (
    <View className="flex-1" testID="sheep-picker">
      <BackHeader title={title} subtitle={subtitle} backLabel={tCommon("back")} onBack={onClose} />
      {banner}
      {/* The list ends where the keyboard of the search starts, so its last animal can be reached. */}
      <KeyboardAvoidingView className="flex-1" behavior="padding">
        <FlatList
          data={found}
          keyExtractor={(animal) => animal.id}
          // A press on an animal counts while the keyboard is open, and scrolling the list closes it.
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerClassName="px-5 pb-6 pt-1.5"
          ItemSeparatorComponent={BetweenRows}
          ListHeaderComponent={
            choices.length > 0 ? (
              <View className="pb-3">
                <TextField
                  label={t("search.label")}
                  labelHidden
                  placeholder={t("search.label")}
                  value={typed}
                  onChangeText={setTyped}
                  autoFocus={autoFocus}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  returnKeyType="search"
                  trailing={
                    typed ? (
                      <IconButton icon="x" accessibilityLabel={t("search.clear")} onPress={() => setTyped("")} />
                    ) : (
                      <View className="h-12 w-12 items-center justify-center">
                        <Icon name="search" size={20} color={colors["ink-2"]} />
                      </View>
                    )
                  }
                />
              </View>
            ) : undefined
          }
          renderItem={({ item: animal }) => {
            const chip = chipOf?.(animal);
            return (
              <Row
                leading={<Thumb icon="sheep" />}
                title={`#${animal.tag}`}
                titleEnd={animal.name ? `· ${animal.name}` : undefined}
                shortenTitleAtStart
                // An animal that was sold or died says so, with the day, in place of its age.
                description={
                  (animal.status ? leftWords({ sex: animal.sex, status: animal.status, leftOn: animal.leftOn ?? null }) : null) ?? stageWords(animal, today)
                }
                beside={chip ? <Chip {...chip} /> : undefined}
                trailing={trailingOf?.(animal)}
                onPress={() => onPick(animal)}
              />
            );
          }}
          ListFooterComponent={
            animals === undefined ? undefined : choices.length === 0 ? (
              <NothingYet icon="sheep" title={emptyTitle} text={emptyText} />
            ) : found.length === 0 ? (
              <EmptyState title={t("picker.noMatch.title")} text={t("picker.noMatch.text")} />
            ) : undefined
          }
        />
      </KeyboardAvoidingView>
    </View>
  );
}
