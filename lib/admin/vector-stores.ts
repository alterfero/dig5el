export type VectorStoreSummary = {
  id: string;
  name: string;
  createdAt: number;
  status: string;
  usageBytes: number;
  files: { total: number; completed: number; failed: number; inProgress: number; cancelled: number };
};
export type VectorStoreFile = { id: string; status: string; usageBytes: number; createdAt: number };
export type VectorDeleteScope = "id" | "name" | "all" | "empty";
export type VectorDeleteRequest = { scope: VectorDeleteScope; id: string; name: string; keepId: string; snapshot: string };
export type VectorDeletePlan = { id: string; confirmation: string; stores: VectorStoreSummary[]; expiresAt: string };
