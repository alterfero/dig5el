import type { Locale } from "./messages";

const en = {
  title: "Language maintenance", description: "Inspect each language space, clear sentence pairs or inference outputs, and remove unused spaces.",
  select: "Language space", refresh: "Refresh language data", loading: "Loading language spaces…", loadError: "Language data could not be loaded. Refresh language data; if it still fails, sign in again with an administrator account and check the server connection.",
  noProjects: "No language spaces are available.", pairs: "Sentence pairs", pairSources: "Pair sources", questionnaires: "DCQ sources", documents: "Documents", outputs: "Inference runs", grammarRuns: "Grammar generation history", corrections: "Retained corrections", cachedVectorStores: "Cached vector stores", notLoaded: "Not loaded",
  resetPairs: "Reset pairs", resetPairsDescription: "Delete all saved sentence-pair sources, including imported PLAID pairs and their attachments. DCQs and reference documents remain available.",
  resetOutputs: "Reset outputs", resetOutputsDescription: "Clear the current inference run and its accepted output. An active inference is cancelled. Grammar generation history, caretaker corrections and historical review records are retained.",
  deleteProject: "Delete language space", deleteProjectDescription: "Remove this space, all its saved sources, grammar generation history, current inference data, settings, and access assignments. Historical audit records remain available to the system. The language stays in the language catalogue.",
  running: "Inference is running. Resetting outputs or deleting this space will discard that run.",
  grammarRunning: "Grammar generation is running. Deleting this space will discard that run.",
  prepare: "Review action", cancel: "Cancel", confirmation: "Type the phrase below to confirm", confirm: "Confirm action", working: "Applying changes…", success: "Language maintenance completed.",
  error: "The maintenance result could not be confirmed. Refresh the language data and check which sources or spaces remain before repeating the action. If it still fails, check the server logs.", conflict: "This language space changed since it was shown. Refresh and review the new data before trying again.",
  scan: "Scan for languages with no data", scanDescription: "Find spaces with no saved sources, grammar generation history, inference runs, or caretaker corrections. Every target is checked again before deletion.",
  scanEmpty: "No empty language spaces were found.", scanCount: "Empty language spaces", deleteEmpty: "Delete scanned empty spaces", scanLimit: "Review at most 200 spaces per deletion. Run another scan for the remainder.",
  vectorStores: "Inspect matching vector stores", vectorDescription: "Remote vector stores are managed separately by their language_documents name.",
  ephemeral: "Changes in this development session are temporary and will be lost when the server restarts.", targets: "Spaces affected",
};
export const maintenanceMessages: Record<Locale, typeof en> = {
  en,
  fr: {
    title: "Maintenance des langues", description: "Inspectez les espaces langues, effacez les paires de phrases ou les résultats d’inférence, et supprimez les espaces inutilisés.",
    select: "Espace langue", refresh: "Actualiser les données", loading: "Chargement des espaces langues…", loadError: "Impossible de charger les données des langues. Actualisez les données ; si l’échec persiste, reconnectez-vous avec un compte d’administration et vérifiez la connexion au serveur.",
    noProjects: "Aucun espace langue disponible.", pairs: "Paires de phrases", pairSources: "Sources de paires", questionnaires: "Sources DCQ", documents: "Documents", outputs: "Exécutions d’inférence", grammarRuns: "Historique des générations", corrections: "Corrections conservées", cachedVectorStores: "Bases vectorielles en cache", notLoaded: "Non chargées",
    resetPairs: "Réinitialiser les paires", resetPairsDescription: "Supprimer toutes les sources de paires de phrases, y compris les paires PLAID importées et leurs pièces jointes. Les DCQ et documents de référence sont conservés.",
    resetOutputs: "Réinitialiser les résultats", resetOutputsDescription: "Effacer l’inférence actuelle et son résultat accepté. Une inférence en cours est annulée. L’historique des générations, les corrections des gardien·nes et l’historique des validations sont conservés.",
    deleteProject: "Supprimer l’espace langue", deleteProjectDescription: "Supprimer cet espace, ses sources, l’historique des générations, données d’inférence actuelles, réglages et affectations d’accès. L’historique d’audit est conservé par le système. La langue reste dans le catalogue.",
    running: "Une inférence est en cours. Réinitialiser les résultats ou supprimer cet espace annulera cette exécution.",
    grammarRunning: "Une génération est en cours. Supprimer cet espace annulera cette exécution.",
    prepare: "Examiner l’action", cancel: "Annuler", confirmation: "Saisissez la phrase ci-dessous pour confirmer", confirm: "Confirmer l’action", working: "Application des modifications…", success: "Maintenance terminée.",
    error: "Le résultat de la maintenance n’a pas pu être confirmé. Actualisez les données et vérifiez les sources ou espaces encore présents avant de répéter l’action. Si l’échec persiste, consultez les journaux du serveur.", conflict: "Cet espace a changé depuis son affichage. Actualisez les données et vérifiez-les avant de réessayer.",
    scan: "Rechercher les langues sans données", scanDescription: "Rechercher les espaces sans sources enregistrées, historique des générations, exécutions d’inférence ni corrections. Chaque espace est vérifié à nouveau avant sa suppression.",
    scanEmpty: "Aucun espace langue vide trouvé.", scanCount: "Espaces langues vides", deleteEmpty: "Supprimer les espaces vides trouvés", scanLimit: "Vérifiez au plus 200 espaces par suppression. Relancez une recherche pour les espaces restants.",
    vectorStores: "Inspecter les bases vectorielles correspondantes", vectorDescription: "Les bases vectorielles distantes sont gérées séparément avec leur nom langue_documents.",
    ephemeral: "Les modifications de cette session de développement sont temporaires et seront perdues au redémarrage du serveur.", targets: "Espaces concernés",
  },
};
