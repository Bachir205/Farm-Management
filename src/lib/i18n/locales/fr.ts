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
  auth: {
    signIn: "Se connecter",
    createAccount: "Créer un compte",
    modeLabel: "Se connecter ou créer un compte",
    email: "E-mail",
    emailPlaceholder: "nom@exemple.com",
    password: "Mot de passe",
    passwordHint: "Au moins {{length}} caractères",
    showPassword: "Afficher le mot de passe",
    hidePassword: "Masquer le mot de passe",
    offlineNote: "Après la première connexion, l'application fonctionne aussi sans réseau.",
    confirmEmail: {
      title: "Vérifiez vos e-mails",
      text: "Nous avons envoyé un lien à {{email}}. Ouvrez-le, puis connectez-vous.",
    },
    account: "Votre compte",
    signOut: "Se déconnecter",
    errors: {
      emailRequired: "Saisissez votre e-mail.",
      passwordRequired: "Saisissez votre mot de passe.",
      invalidEmail: "Cette adresse e-mail semble incorrecte.",
      weakPassword: "Utilisez au moins {{length}} caractères.",
      emailTaken: "Cet e-mail a déjà un compte. Connectez-vous.",
      invalidCredentials: "E-mail ou mot de passe incorrect.",
      offline: "Pas de réseau. Vérifiez votre connexion et réessayez.",
      emailNotConfirmed: "Ouvrez le lien envoyé à votre adresse e-mail, puis connectez-vous.",
      tooManyAttempts: "Trop de tentatives. Patientez une minute et réessayez.",
      unknown: "Un problème est survenu. Réessayez.",
    },
  },
};
