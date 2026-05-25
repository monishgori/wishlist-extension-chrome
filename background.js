chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "DOWNLOAD_IMAGES") return false;

  const title = safeName(message.payload?.title || "product");
  const images = Array.isArray(message.payload?.images) ? message.payload.images : [];

  images.forEach((url, index) => {
    const extension = extensionFromUrl(url) || "jpg";
    chrome.downloads.download({
      url,
      filename: `Product Saver/${title}/image-${String(index + 1).padStart(2, "0")}.${extension}`,
      conflictAction: "uniquify",
      saveAs: false
    });
  });

  sendResponse({ ok: true, count: images.length });
  return true;
});

function safeName(value) {
  return String(value)
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "product";
}

function extensionFromUrl(url) {
  try {
    const pathname = new URL(url).pathname;
    const match = pathname.match(/\.([a-z0-9]{3,4})$/i);
    if (!match) return "";
    const ext = match[1].toLowerCase();
    return ["jpg", "jpeg", "png", "webp", "gif", "avif"].includes(ext) ? ext : "";
  } catch {
    return "";
  }
}
