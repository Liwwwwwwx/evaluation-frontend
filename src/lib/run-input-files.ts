export const INPUT_FILES_PATH = "/api/evaluation/unified/input-files";
export const MAX_RUN_INPUT_FILES = 6;
export const MAX_RUN_INPUT_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_RUN_INPUT_TOTAL_BYTES = 12 * 1024 * 1024;

export type RunInputFile = { id: string; name: string; size: number };

export function readInputFiles(value: unknown): RunInputFile[] {
  if (!Array.isArray(value)) return [];
  return value.filter(file => file && typeof file.id === "string" && /^[a-f0-9]{64}$/.test(file.id) &&
    typeof file.name === "string" && Number.isInteger(file.size) && file.size >= 0);
}

export function attachmentSelection(files: RunInputFile[]) {
  return files.length ? { attachmentIds: files.map(file => file.id) } : {};
}

export function readInputFilesFromRun(run: unknown) {
  return run && typeof run === "object" && "inputFiles" in run ? readInputFiles(run.inputFiles) : [];
}
