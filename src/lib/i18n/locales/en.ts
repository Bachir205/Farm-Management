// English texts, grouped by feature. This file is the reference: fr.ts must have
// exactly the same keys, and TypeScript refuses to compile if it does not.
export const en = {
  common: {
    tagline: "Your herd, feed and money in one place",
    optional: "optional",
    soon: "Soon",
    close: "Close",
  },
  tabs: {
    home: "Home",
    animals: "Animals",
    tasks: "Tasks",
    farm: "Farm",
    quickAdd: "Quick add",
  },
  species: {
    label: "Species",
    all: "All",
    sheep: "Sheep",
    poultry: "Poultry",
  },
  home: {
    greeting: {
      morning: "Good morning",
      afternoon: "Good afternoon",
      evening: "Good evening",
    },
    myFarm: "My farm",
    setup: {
      title: "Get your farm ready",
      progress_one: "{{count}} of {{total}} done",
      progress_other: "{{count}} of {{total}} done",
      hint: "Each step takes about a minute.",
      steps: {
        farm: { title: "Create your farm", text: "Give it a name, you become its owner" },
        sheep: { title: "Add your first sheep", text: "Tag number, sex and a photo" },
        feed: { title: "Add your feed stock", text: "To know how many days are left" },
        worker: { title: "Invite a worker", text: "Share a code, they join in one step" },
      },
    },
  },
  quickAdd: {
    title: "Quick add",
    farmGroup: "Farm",
    actions: {
      weight: "Weight",
      health: "Vaccine or treatment",
      newSheep: "New sheep",
      mating: "Mating",
      birth: "Birth",
      weighSeveral: "Weigh several",
      feeding: "Feeding",
      expense: "Expense",
      income: "Income",
    },
  },
  notBuilt: {
    title: "Not built yet",
    text: "This part of the app arrives in a later step.",
  },
};

export type Translations = typeof en;
