export function triggerPptDownload(data: { download_url: string; filename: string }) {
  const a = document.createElement("a");
  a.href = data.download_url;
  a.download = data.filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 100);
}
