import type { Locale } from "./messages";

const english = {
  title: "Concept display names",
  description: "Choose the names shown in DCQ word–concept connections. This table is shared by all language spaces. Concepts without a label use their original name.",
  hint: "The initial labels come from DIG4EL v1. Save each edited row, then reload Contribute to see the changes.",
  search: "Find a concept or display name", concept: "Concept", displayName: "Display name", actions: "Actions",
  save: "Save name", saving: "Saving…", saved: "Saved", reset: "Undo edit", loading: "Loading concept names…",
  loadError: "Concept names could not be loaded. Reload concept names; if it still fails, check your connection and sign in with an administrator account.", saveError: "This name’s save could not be confirmed. Copy your edit, reload the names to check the saved value, then save again if needed.",
  conflict: "This name changed elsewhere. Reload the table to review the current name before saving again.",
  reload: "Reload concept names", empty: "No matching concepts.", previous: "Previous", next: "Next", of: "of",
  addTitle: "Add a display name", add: "Add name", duplicate: "This concept already has a row. Find it in the table to edit its name.",
  ephemeral: "These edits are temporary in this development session and will be lost when the server restarts.",
};

export const conceptNameMessages: Record<Locale, typeof english> = {
  en: english,
  fr: {
    title: "Noms affichés des concepts",
    description: "Choisissez les noms affichés dans les associations mots–concepts des DCQ. Ce tableau est partagé par tous les espaces linguistiques. Les concepts sans libellé gardent leur nom d’origine.",
    hint: "Les libellés initiaux proviennent de DIG4EL v1. Enregistrez chaque ligne modifiée, puis rechargez Contribuer pour voir les changements.",
    search: "Rechercher un concept ou un nom affiché", concept: "Concept", displayName: "Nom affiché", actions: "Actions",
    save: "Enregistrer le nom", saving: "Enregistrement…", saved: "Enregistré", reset: "Annuler la modification", loading: "Chargement des noms de concepts…",
    loadError: "Impossible de charger les noms de concepts. Rechargez-les ; si l’échec persiste, vérifiez votre connexion et reconnectez-vous avec un compte d’administration.", saveError: "L’enregistrement de ce nom n’a pas pu être confirmé. Copiez votre modification, rechargez les noms pour vérifier la valeur enregistrée, puis enregistrez à nouveau si nécessaire.",
    conflict: "Ce nom a été modifié ailleurs. Rechargez le tableau pour consulter le nom actuel avant de réessayer.",
    reload: "Recharger les noms de concepts", empty: "Aucun concept correspondant.", previous: "Précédent", next: "Suivant", of: "sur",
    addTitle: "Ajouter un nom affiché", add: "Ajouter le nom", duplicate: "Ce concept a déjà une ligne. Recherchez-la dans le tableau pour modifier son nom.",
    ephemeral: "Ces modifications sont temporaires dans cette session de développement et seront perdues au redémarrage du serveur.",
  },
};
