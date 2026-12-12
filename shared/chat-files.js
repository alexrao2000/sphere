export const maxFileCount = 3;
export const maxFileText = 12_000;
export const maxCombinedFileText = 24_000;
export const textFileName = /\.(?:txt|csv|tsv|json|md|markdown)$/i;

export function validChatFiles(files) {
  return Array.isArray(files) && files.length <= maxFileCount && files.every(file =>
    file && typeof file.name === 'string' && file.name.length <= 180 && textFileName.test(file.name) &&
    typeof file.text === 'string' && file.text.trim() && file.text.length <= maxFileText &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(file.text)
  ) && files.reduce((length, file) => length + file.text.length, 0) <= maxCombinedFileText;
}
