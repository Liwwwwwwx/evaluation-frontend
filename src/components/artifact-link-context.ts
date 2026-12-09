import { createContext } from "react";
import { safeHttpUrl } from "@/lib/structured-results";

export const ArtifactLinkContext = createContext<ReadonlyMap<string, string> | null>(null);
export const ArtifactPreviewContext = createContext<((src: string) => void) | null>(null);

export function artifactStorageIdentity(value: unknown) {
  const address = safeHttpUrl(value);
  if (!address) return "";
  const url = new URL(address);
  if (url.origin !== "https://www.science42.tech" ||
      !/^\/minio\/(?:jupyterfile-(?:shell|dev-user|science-evaluation)\/moe\/|jupyterfile-science-evaluation\/agent_outputs\/|materials-literature-results\/(?:agent_outputs|literature)\/)/.test(url.pathname)) return "";
  return JSON.stringify([url.pathname, url.searchParams.get("versionId") || ""]);
}

