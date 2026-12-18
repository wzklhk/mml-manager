import type { InputFile } from "./types.ts";
export function checkFile(file: InputFile, pattern: RegExp, max = 20) {
  if (!file?.size || !pattern.test(file.name)) throw Error("文件为空或格式无效");
  if (file.size > max * 1024 * 1024) throw Error("文件不能超过 " + max + " MB");
}
export async function readText(file: InputFile, pattern: RegExp, max?: number) {
  checkFile(file, pattern, max);
  const bytes = await file.arrayBuffer();
  for (const encoding of ["utf-8", "gb18030"]) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      /* retry */
    }
  }
  throw Error("文件编码无法识别，请使用 UTF-8 或 GB18030 编码");
}
