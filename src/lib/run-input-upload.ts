import { createRequestKey } from "./request-key";
import { INPUT_FILES_PATH, MAX_RUN_INPUT_FILE_BYTES, MAX_RUN_INPUT_FILES, MAX_RUN_INPUT_TOTAL_BYTES, readInputFiles, type RunInputFile } from "./run-input-files";

export const INPUT_FILE_ACCEPT = ".txt,.md,.csv,.tsv,.json,.pdf,.docx,.png,.jpg,.jpeg,.webp";

export function isInputFileAccepted(name: string) {
  const lower = name.toLowerCase();
  return INPUT_FILE_ACCEPT.split(",").some(extension => lower.endsWith(extension));
}

function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result.split(",", 2)[1]) : reject(new Error(`无法读取 ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export async function uploadRunInputFile(file: File): Promise<RunInputFile> {
  if (!file.size || file.size > MAX_RUN_INPUT_FILE_BYTES) throw new Error("请选一个内容非空且不超过 4 MB 的文件");
  const response = await fetch(INPUT_FILES_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": createRequestKey() },
    body: JSON.stringify({ name: file.name, content: await encodeFile(file) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(typeof data?.error === "string" ? data.error : data?.error?.message || "附件上传失败");
  }
  const [stored] = readInputFiles([data.file]);
  if (!stored) throw new Error("上传结果不完整，请重新打开个人附件");
  return stored;
}

export function clipboardFiles(data: DataTransfer): File[] {
  const files = Array.from(data.files);
  const chosen = files.length ? files : Array.from(data.items)
    .filter(item => item.kind === "file").map(item => item.getAsFile()).filter((file): file is File => !!file);
  const extensions: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
  return chosen.map(file => {
    const extension = extensions[file.type];
    return extension && !file.name.includes(".")
      ? new File([file], (file.name || "截图") + "." + extension, { type: file.type }) : file;
  });
}

export async function addRunInputFiles(chosen: File[], current: RunInputFile[],
  onChange: (files: RunInputFile[]) => void, onError: (text: string) => void, onStored?: (file: RunInputFile) => void) {
  let selected = current;
  for (const file of chosen) {
    if (!isInputFileAccepted(file.name)) { onError(`不支持 ${file.name} 的格式`); continue; }
    if (selected.length >= MAX_RUN_INPUT_FILES || selected.reduce((sum, f) => sum + f.size, file.size) > MAX_RUN_INPUT_TOTAL_BYTES) {
      onError("每次最多携带 6 个附件，合计不超过 12 MB。");
      break;
    }
    try {
      const stored = await uploadRunInputFile(file);
      onStored?.(stored);
      if (!selected.some(item => item.id === stored.id)) {
        selected = [...selected, stored];
        onChange(selected);
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : "附件上传失败");
    }
  }
  return selected.length - current.length;
}
