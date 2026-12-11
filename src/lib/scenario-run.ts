import type { ScenarioRound } from "@/components/scenario-plan";
import { scenarioAttachmentBlob } from "@/lib/scenario-attachment";
import { MAX_RUN_INPUT_FILES, MAX_RUN_INPUT_TOTAL_BYTES, readInputFiles, type RunInputFile } from "@/lib/run-input-files";
import { uploadRunInputFile } from "@/lib/run-input-upload";

/**
 * 普通追问和场景首轮都走统一后端的 turns 接口，该接口的题面上限是 2000 字符。
 * 这里集中拼接题面，避免首轮和后续轮次给模型的输入不一致。
 */
export const SCENARIO_ROUND_QUESTION_MAX_LENGTH = 2000;

/** 将场景轮次转换成真正发送给被测服务的文字题面。 */
export function scenarioRoundQuestion(round: ScenarioRound) {
  // 后端 question-resolver 使用同一规则校验首轮内容：只把题面和 inline
  // 输入放入正文，附件/前序产出/运行时输入由各轮单独处理，不在这里静默伪造。
  const inline = (round.inputs || [])
    .filter(input => input.kind === "inline" && typeof input.content === "string" && input.content.trim())
    .map(input => input.content!.trim());
  return [round.question.trim(), ...inline].filter(Boolean).join("\n\n");
}

function fallbackHash(text: string) {
  // Web Crypto 不可用时的兜底仅用于缓存键；两个独立的滚动值比单个 32 位值更不易碰撞。
  let left = 2166136261; let right = 2654435761;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    left = Math.imul(left ^ code, 16777619);
    right = Math.imul(right ^ (code + index), 2246822519);
  }
  return `${(left >>> 0).toString(16).padStart(8, "0")}${(right >>> 0).toString(16).padStart(8, "0")}`;
}

async function hashRound(round: ScenarioRound) {
  // 只用于 sessionStorage 键，不用于安全校验；优先使用 SHA-256，避免不同账号/不同题目碰撞。
  const text = JSON.stringify(round);
  if (globalThis.crypto?.subtle && typeof TextEncoder !== "undefined") {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }
  return fallbackHash(text);
}

function expectedAttachments(round: ScenarioRound) {
  return (round.inputs || []).filter(input => input.kind === "attachment");
}

function cachedFiles(key: string, names: string[]) {
  try {
    const files = readInputFiles(JSON.parse(sessionStorage.getItem(key) || "null"));
    return files.length === names.length && files.every((file, index) => file.name === names[index]) ? files : null;
  } catch {
    return null;
  }
}

const pendingUploads = new Map<string, Promise<RunInputFile[]>>();

/**
 * 把题目定义的附件转成统一输入文件。上传结果按轮次和内容缓存，重试/重复点击时复用同一批文件。
 */
export function prepareScenarioRoundFiles(round: ScenarioRound, accountId: string): Promise<RunInputFile[]> {
  if (!accountId.trim()) return Promise.reject(new Error("当前登录账号未准备好，无法安全缓存场景附件；请刷新后重试。"));
  const attachments = expectedAttachments(round);
  if (!attachments.length) return Promise.resolve([]);
  if (attachments.length > MAX_RUN_INPUT_FILES) return Promise.reject(new Error(`本轮附件有 ${attachments.length} 个，超过最多 ${MAX_RUN_INPUT_FILES} 个的限制。`));
  if (attachments.some(input => !input.filename?.trim() || typeof input.content !== "string")) {
    return Promise.reject(new Error("本轮存在缺少文件名或内容的附件，无法安全发送；请先完善题目输入。"));
  }

  const task = (async () => {
    const key = `evaluation-scenario-files:${accountId}:${await hashRound(round)}`;
    const names = attachments.map(input => input.filename!.trim());
    const cached = typeof window !== "undefined" ? cachedFiles(key, names) : null;
    if (cached) return cached;
    const pending = pendingUploads.get(key);
    if (pending) return pending;
    const uploadTask = (async () => {
      const result: RunInputFile[] = [];
      let totalBytes = 0;
      for (const input of attachments) {
        const filename = input.filename!.trim();
        const blob = await scenarioAttachmentBlob(filename, input.content || "");
        totalBytes += blob.size;
        if (totalBytes > MAX_RUN_INPUT_TOTAL_BYTES) throw new Error(`本轮附件合计超过 ${Math.round(MAX_RUN_INPUT_TOTAL_BYTES / 1024 / 1024)} MB，无法发送。`);
        const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
        result.push(await uploadRunInputFile(file));
      }
      try { sessionStorage.setItem(key, JSON.stringify(result)); } catch { /* 存储不可用时仍可使用本次上传结果。 */ }
      return result;
    })();
    pendingUploads.set(key, uploadTask);
    uploadTask.then(() => pendingUploads.delete(key), () => pendingUploads.delete(key));
    return uploadTask;
  })();
  return task;
}
