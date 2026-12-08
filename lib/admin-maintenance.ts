export type MaintenanceAction = "resetPairs" | "resetOutputs" | "deleteProject" | "deleteEmpty";
export type MaintenanceProject = {
  id: string;
  name: string;
  pairSources: number;
  pairs: number;
  questionnaires: number;
  documents: number;
  outputs: number;
  grammarRuns: number;
  grammarRunning: boolean;
  corrections: number;
  running: boolean;
  empty: boolean;
  snapshot: string;
};
export type MaintenanceTarget = { id: string; snapshot: string };
export type MaintenanceRequest = { action: MaintenanceAction; targets: MaintenanceTarget[]; confirmation: string };

/** Exact phrases are checked on the server as well as in the interface. */
export function maintenanceConfirmation(action: MaintenanceAction, projects: Pick<MaintenanceProject, "name">[]): string {
  if (action === "deleteEmpty") return `DELETE ${projects.length} EMPTY LANGUAGES`;
  const name = projects[0]?.name ?? "";
  if (action === "resetPairs") return `RESET ${name} PAIRS`;
  if (action === "resetOutputs") return `RESET ${name} OUTPUTS`;
  return `DELETE ${name}`;
}
