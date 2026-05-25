const state = {
  product: null,
  images: [],
  saved: []
};

const els = {
  pageStatus: document.querySelector("#pageStatus"),
  refreshBtn: document.querySelector("#refreshBtn"),
  saveBtn: document.querySelector("#saveBtn"),
  savedCount: document.querySelector("#savedCount"),
  savedList: document.querySelector("#savedList"),
  exportJsonBtn: document.querySelector("#exportJsonBtn"),
  exportCsvBtn: document.querySelector("#exportCsvBtn"),
  clearBtn: document.querySelector("#clearBtn")
};

document.addEventListener("DOMContentLoaded", async () => {
  await loadSaved();
  await extractCurrentPage();
});

els.refreshBtn.addEventListener("click", extractCurrentPage);
els.saveBtn.addEventListener("click", saveProduct);
els.exportJsonBtn.addEventListener("click", () => exportData("json"));
els.exportCsvBtn.addEventListener("click", () => exportData("csv"));
els.clearBtn.addEventListener("click", clearSaved);

async function extractCurrentPage() {
  setStatus("Extracting details...");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url || tab.url.startsWith("chrome://")) {
      setStatus("This page cannot be captured.");
      return;
    }

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractProductFromPage
    });

    state.product = result;
    state.images = result.images || [];
    setStatus("Ready to save this product.");
  } catch (error) {
    setStatus("Could not read this page. Try refreshing the tab.");
    console.error(error);
  }
}

function extractProductFromPage() {
  const absoluteUrl = (value) => {
    try {
      return new URL(value, location.href).href;
    } catch {
      return "";
    }
  };

  const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const meta = (selector) => clean(document.querySelector(selector)?.content);
  const text = (selector) => clean(document.querySelector(selector)?.textContent);

  const titleSelectors = [
    "#productTitle",
    "[data-testid='product-title']",
    "[itemprop='name']",
    "h1",
    "meta[property='og:title']",
    "title"
  ];

  const priceSelectors = [
    ".a-price .a-offscreen",
    "#priceblock_ourprice",
    "#priceblock_dealprice",
    "[data-testid*='price']",
    "[class*='price' i]",
    "[itemprop='price']",
    "meta[property='product:price:amount']"
  ];

  const ratingSelectors = [
    "#acrPopover",
    ".a-icon-alt",
    "[aria-label*='star' i]",
    "[class*='rating' i]",
    "[itemprop='ratingValue']"
  ];

  const descriptionSelectors = [
    "#feature-bullets",
    "#productDescription",
    "[data-testid*='description']",
    "[itemprop='description']",
    "meta[name='description']",
    "meta[property='og:description']"
  ];

  const getFirst = (selectors) => {
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      if (!node) continue;
      const value = selector.startsWith("meta")
        ? node.content
        : node.getAttribute("content") || node.getAttribute("aria-label") || node.textContent;
      const cleaned = clean(value);
      if (cleaned) return cleaned;
    }
    return "";
  };

  const findPriceInText = () => {
    const bodyText = clean(document.body.innerText).slice(0, 25000);
    const match = bodyText.match(/(?:₹|Rs\.?|INR|\$|€|£)\s?[0-9][0-9,]*(?:\.[0-9]{1,2})?/i);
    return match ? match[0] : "";
  };

  const jsonLdProducts = Array.from(document.querySelectorAll("script[type='application/ld+json']"))
    .flatMap((script) => {
      try {
        const data = JSON.parse(script.textContent);
        return Array.isArray(data) ? data : [data];
      } catch {
        return [];
      }
    })
    .flatMap((data) => {
      if (Array.isArray(data["@graph"])) return data["@graph"];
      return [data];
    })
    .filter((item) => {
      const type = item?.["@type"];
      return type === "Product" || (Array.isArray(type) && type.includes("Product"));
    });

  const structured = jsonLdProducts[0] || {};
  const offer = Array.isArray(structured.offers) ? structured.offers[0] : structured.offers || {};
  const aggregateRating = structured.aggregateRating || {};

  const images = collectImages(absoluteUrl, meta);
  const structuredImages = [structured.image].flat().filter(Boolean).map(absoluteUrl);
  const allImages = unique([...structuredImages, ...images]).slice(0, 30);

  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    savedAt: new Date().toISOString(),
    pageUrl: location.href,
    site: location.hostname,
    title: clean(structured.name) || getFirst(titleSelectors),
    price: clean(offer.price ? `${offer.priceCurrency || ""} ${offer.price}` : "") || getFirst(priceSelectors) || findPriceInText(),
    rating: clean(aggregateRating.ratingValue) || getFirst(ratingSelectors),
    availability: clean(offer.availability || text("#availability") || text("[class*='stock' i]")),
    description: clean(structured.description) || getFirst(descriptionSelectors),
    images: allImages
  };

  function collectImages(toUrl, getMeta) {
    const urls = [];
    const ogImage = getMeta("meta[property='og:image'], meta[name='twitter:image']");
    if (ogImage) urls.push(toUrl(ogImage));

    for (const img of document.images) {
      const srcset = img.getAttribute("srcset");
      if (srcset) {
        const largest = srcset
          .split(",")
          .map((part) => part.trim().split(/\s+/)[0])
          .filter(Boolean)
          .pop();
        if (largest) urls.push(toUrl(largest));
      }

      const src = img.currentSrc || img.src || img.dataset.src || img.dataset.oldHires || "";
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (src && width >= 120 && height >= 120) urls.push(toUrl(src));
    }

    return unique(urls)
      .filter((url) => /^https?:/i.test(url))
      .filter((url) => !/sprite|logo|icon|avatar|badge|tracking|pixel/i.test(url));
  }

  function unique(items) {
    return Array.from(new Set(items.filter(Boolean)));
  }
}

function productFromForm() {
  return {
    ...state.product,
    id: state.product?.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    savedAt: new Date().toISOString(),
    notes: state.product?.notes || "",
    images: state.product?.images || []
  };
}

async function saveProduct() {
  const product = productFromForm();
  if (!product.title && !product.pageUrl) {
    setStatus("Nothing to save yet.");
    return;
  }

  state.saved = [product, ...state.saved.filter((item) => item.pageUrl !== product.pageUrl)].slice(0, 500);
  await chrome.storage.local.set({ products: state.saved });
  renderSaved();
  setStatus("Saved.");
}

async function loadSaved() {
  const result = await chrome.storage.local.get({ products: [] });
  state.saved = result.products;
  renderSaved();
}

function renderSaved() {
  els.savedCount.textContent = String(state.saved.length);
  els.savedList.innerHTML = "";

  if (!state.saved.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No saved products yet.";
    els.savedList.append(empty);
    return;
  }

  for (const product of state.saved) {
    const card = document.createElement("article");
    card.className = "saved-card";
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.title = "Open product page";
    card.addEventListener("click", () => openProduct(product.pageUrl));
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openProduct(product.pageUrl);
      }
    });

    const img = document.createElement("img");
    img.alt = "";
    img.src = product.images?.[0] || "";

    const info = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = product.title || "Untitled product";
    const meta = document.createElement("span");
    meta.textContent = [product.price, product.site].filter(Boolean).join(" • ");

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "delete-btn";
    deleteBtn.title = "Delete saved product";
    deleteBtn.setAttribute("aria-label", "Delete saved product");
    deleteBtn.textContent = "×";
    deleteBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      deleteSaved(product.id, product.pageUrl);
    });

    info.append(title, meta);
    card.append(img, info, deleteBtn);
    els.savedList.append(card);
  }
}

async function exportData(format) {
  if (!state.saved.length) {
    setStatus("No saved products to export.");
    return;
  }

  const date = new Date().toISOString().slice(0, 10);
  if (format === "json") {
    downloadBlob(JSON.stringify(state.saved, null, 2), `product-saver-${date}.json`, "application/json");
    return;
  }

  const rows = state.saved.map((product) => ({
    title: product.title || "",
    price: product.price || "",
    rating: product.rating || "",
    availability: product.availability || "",
    site: product.site || "",
    pageUrl: product.pageUrl || "",
    images: (product.images || []).join(" | "),
    notes: product.notes || "",
    savedAt: product.savedAt || ""
  }));
  const headers = Object.keys(rows[0]);
  const csv = [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => csvCell(row[header])).join(","))
  ].join("\n");

  downloadBlob(csv, `product-saver-${date}.csv`, "text/csv");
}

function downloadBlob(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({ url, filename, saveAs: true }, () => {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function clearSaved() {
  if (!state.saved.length) return;
  state.saved = [];
  await chrome.storage.local.set({ products: [] });
  renderSaved();
  setStatus("Saved products cleared.");
}

async function deleteSaved(id, pageUrl) {
  state.saved = state.saved.filter((product) => product.id !== id && product.pageUrl !== pageUrl);
  await chrome.storage.local.set({ products: state.saved });
  renderSaved();
  setStatus("Product deleted.");
}

async function openProduct(url) {
  if (!url) return;
  await chrome.tabs.create({ url });
}

function setStatus(message) {
  els.pageStatus.textContent = message;
}
