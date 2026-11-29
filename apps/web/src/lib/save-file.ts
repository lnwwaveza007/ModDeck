/** Hands a file to the browser's download, as a link click would. */
export function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers read the URL after the click returns: free it a moment later.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
