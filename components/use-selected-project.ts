"use client";

import { useSyncExternalStore } from "react";

export const selectedProjectStorageKey = "dig4el.selected-project";
const selectionChangeEvent = "dig4el:project-change";
let unpersistedProjectId: string | null = null;

function readSelection(): string | null {
  if (unpersistedProjectId !== null) return unpersistedProjectId;
  try {
    return window.localStorage.getItem(selectedProjectStorageKey);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === selectedProjectStorageKey || event.key === null) onChange();
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener(selectionChangeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(selectionChangeEvent, onChange);
  };
}

function serverSnapshot(): null {
  return null;
}

function setProjectId(projectId: string) {
  try {
    window.localStorage.setItem(selectedProjectStorageKey, projectId);
    unpersistedProjectId = null;
  } catch {
    // Keep the choice across client-side navigation when storage is blocked.
    unpersistedProjectId = projectId;
  }
  window.dispatchEvent(new Event(selectionChangeEvent));
}

/** Share only the selected ID; each page supplies its currently accessible projects. */
export function useSelectedProject(projects: readonly { id: string }[]) {
  const savedProjectId = useSyncExternalStore(subscribe, readSelection, serverSnapshot);
  const projectId = (projects.find((project) => project.id === savedProjectId) ?? projects[0])?.id ?? "";
  return { projectId, setProjectId };
}
