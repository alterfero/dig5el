/** Server-only credentials shared by grammar generation and vector-store administration. */
export function readOpenAIConfig(environment: NodeJS.ProcessEnv = process.env) {
  return {
    // Prefer the current key; retain v1's variable as a compatibility fallback.
    apiKey: environment.OPENAI_API_KEY?.trim() || environment.OPEN_AI_KEY?.trim() || "",
    projectId: environment.OPENAI_PROJECT_ID?.trim() || undefined,
    organizationId: environment.OPENAI_ORGANIZATION_ID?.trim() || undefined,
  };
}
