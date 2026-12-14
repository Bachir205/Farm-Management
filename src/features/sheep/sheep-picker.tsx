import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, FlatList, KeyboardAvoidingView, View } from "react-native";

import colors from "@/lib/theme/colors.json";
import { BackHeader, EmptyState, Icon, IconButton, Row, TextField, Thumb } from "@/lib/ui";

import { findAnimals, type FlockAnimal } from "./sheep-records";
import { useLeftWords, useStageWords } from "./sheep-words";

// The space between two animals of the list.
function BetweenRows() {
  return <View className="h-2" />;
}

export type SheepPickerProps = {
  title: string;
  // Under the title: what the animal is picked for.
  subtitle?: string;
  // The animals to pick from, in the order they are shown. Undefined for the moment their reading takes.
  animals: readonly FlockAnimal[] | undefined;
  // Ages count from this day, in the server's words.
  today: string;
  // What is said when there is nobody to pick from.
  emptyTitle: string;
  emptyText?: string;
  onPick: (animal: FlockAnimal) => void;
  onClose: () => void;
};

// A list to pick one animal from, found by its tag number or its name. It
// takes the whole screen of whoever asks, in its place: the arrow of its
// header and the phone's own back button close it without a choice.
export function SheepPicker({ title, subtitle, animals, today, emptyTitle, emptyText, onPick, onClose }: SheepPickerProps) {
  const { t } = useTranslation("sheep");
  const { t: tCommon } = useTranslation("common");
  const stageWords = useStageWords();
  const leftWords = useLeftWords();
  const [typed, setTyped] = useState("");

  useEffect(() => {
    const listening = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      // The press is used up: the screen under the list stays.
      return true;
    });
    return () => listening.remove();
  }, [onClose]);

  const choices = animals ?? [];
  const found = findAnimals(choices, typed);

  return (
    <View className="flex-1" testID="sheep-picker">
      <BackHeader title={title} subtitle={subtitle} backLabel={tCommon("back")} onBack={onClose} />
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
          renderItem={({ item: animal }) => (
            <Row
              leading={<Thumb icon="sheep" />}
              title={`#${animal.tag}`}
              titleEnd={animal.name ? `· ${animal.name}` : undefined}
              shortenTitleAtStart
              // An animal that was sold or died says so, with the day, in place of its age.
              description={leftWords(animal) ?? stageWords(animal, today)}
              onPress={() => onPick(animal)}
            />
          )}
          ListFooterComponent={
            animals === undefined ? undefined : choices.length === 0 ? (
              <EmptyState icon="sheep" title={emptyTitle} text={emptyText} />
            ) : found.length === 0 ? (
              <EmptyState title={t("picker.noMatch.title")} text={t("picker.noMatch.text")} />
            ) : undefined
          }
        />
      </KeyboardAvoidingView>
    </View>
  );
}
