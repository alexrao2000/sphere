export const maxChatMessageLength = 4_000;
export const maxPastedText = 80_000;
export const maxFileCount = 3;
export const maxFileText = 12_000;
export const maxCombinedFileText = 24_000;
export const textFileName = /\.(?:txt|csv|tsv|json|md|markdown)$/i;

export type ChatFile = { name: string; text: string; pasted?: boolean };

function validFile(value: unknown): value is ChatFile {
  if (!value || typeof value !== 'object') return false;
  const { name, text, pasted } = value as Record<string, unknown>;
  return typeof name === 'string' && name.length <= 180 && textFileName.test(name) &&
    typeof text === 'string' && Boolean(text.trim()) &&
    text.length <= (pasted === true ? maxPastedText : maxFileText) &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text);
}

export function validChatFiles(files: unknown): files is ChatFile[] {
  return Array.isArray(files) && files.length <= maxFileCount && files.every(validFile) && files.reduce((length, file) => length + (file.pasted === true ? 0 : file.text.length), 0) <= maxCombinedFileText
    && files.reduce((length, file) => length + (file.pasted === true ? file.text.length : 0), 0) <= maxPastedText;
}
