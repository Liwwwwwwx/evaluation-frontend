import { createRequestKey } from "./request-key";
import { INPUT_FILES_PATH, MAX_RUN_INPUT_FILE_BYTES, readInputFiles, type RunInputFile } from "./run-input-files";

export const INPUT_FILE_ACCEPT = ".txt,.md,.csv,.tsv,.json,.pdf,.docx";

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
