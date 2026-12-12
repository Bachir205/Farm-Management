import type { Translations } from "./en";

// French texts. The type keeps this file in step with en.ts: a missing or an
// extra key is a compile error.
export const fr: Translations = {
  common: {
    tagline: "Troupeau, aliments et finances au même endroit",
    optional: "facultatif",
    soon: "Bientôt",
    close: "Fermer",
  },
  tabs: {
    home: "Accueil",
    animals: "Animaux",
    tasks: "Tâches",
    farm: "Ferme",
    quickAdd: "Ajout rapide",
  },
  species: {
    label: "Espèce",
    all: "Tout",
    sheep: "Moutons",
    poultry: "Volaille",
  },
  home: {
    greeting: {
      morning: "Bonjour",
      afternoon: "Bon après-midi",
      evening: "Bonsoir",
    },
    myFarm: "Ma ferme",
    setup: {
      title: "Préparez votre ferme",
      progress_one: "{{count}} sur {{total}} faite",
      progress_other: "{{count}} sur {{total}} faites",
      hint: "Chaque étape prend environ une minute.",
      steps: {
        farm: { title: "Créez votre ferme", text: "Donnez-lui un nom, vous en devenez propriétaire" },
        sheep: { title: "Ajoutez votre premier mouton", text: "Numéro de boucle, sexe et photo" },
        feed: { title: "Ajoutez votre stock d'aliments", text: "Pour connaître les jours restants" },
        worker: { title: "Invitez un employé", text: "Partagez un code, il rejoint en une étape" },
      },
    },
  },
  quickAdd: {
    title: "Ajout rapide",
    farmGroup: "Ferme",
    actions: {
      weight: "Pesée",
      health: "Vaccin ou traitement",
      newSheep: "Nouveau mouton",
      mating: "Saillie",
      birth: "Naissance",
      weighSeveral: "Pesée groupée",
      feeding: "Distribution",
      expense: "Dépense",
      income: "Recette",
    },
  },
  notBuilt: {
    title: "Pas encore disponible",
    text: "Cette partie de l'application arrive dans une prochaine étape.",
  },
};
