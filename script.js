const DB_NAME = "sa-memo-db";
const DB_VERSION = 1;
const STORE = "entries";
const MAX_PHOTOS = 8;
const BACKUP_VERSION = 1;
const SCALE_LABEL = { small: "小規模", medium: "中規模", large: "大型" };
const FAV_RATING_MIN = 3;
const MAX_RATING = 3;
const ROUTE_PRESETS = {
  osaka_up: {
    id: "osaka_up",
    title: "上り",
    sub: "東京方面",
    direction: "上り",
  },
  osaka_down: {
    id: "osaka_down",
    title: "下り",
    sub: "東京 ⇒ 神戸",
    direction: "下り",
  },
  car_camp: {
    id: "car_camp",
    title: "車中泊",
    sub: "車で一晩",
    direction: "車中泊",
  },
  other: {
    id: "other",
    title: "その他",
    sub: "自由入力",
    direction: "",
  },
};

const ROUTE_PRESET_LEGACY = {
  osaka_tokyo_up: "osaka_up",
  osaka_tokyo: "osaka_up",
  osaka_nagoya: "osaka_up",
  osaka_tokyo_down: "osaka_down",
  tokyo_osaka: "osaka_down",
  nagoya_osaka: "osaka_down",
  osaka_hiroshima: "other",
  hiroshima_osaka: "other",
  osaka_shikoku: "other",
  shikoku_osaka: "other",
};

const isDevHost =
  location.hostname === "localhost" || location.hostname === "127.0.0.1";

let db = null;
let entries = [];
let currentView = "list";
let currentId = null;
let draftPhotos = [];
let photoSourceOpen = false;
let listFilter = "all";
let searchQuery = "";
let pendingRestoreEntries = null;

const brandBlock = document.getElementById("brand-block");
const pageTitle = document.getElementById("page-title");
const btnBack = document.getElementById("btn-back");
const btnHeaderAction = document.getElementById("btn-header-action");
const listTools = document.getElementById("list-tools");
const statsLine = document.getElementById("stats-line");
const listView = document.getElementById("list-view");
const detailView = document.getElementById("detail-view");
const formView = document.getElementById("form-view");
const settingsView = document.getElementById("settings-view");
const saList = document.getElementById("sa-list");
const listEmpty = document.getElementById("list-empty");
const listNoMatch = document.getElementById("list-no-match");
const detailContent = document.getElementById("detail-content");
const fabAdd = document.getElementById("fab-add");
const btnEmptyAdd = document.getElementById("btn-empty-add");
const saForm = document.getElementById("sa-form");
const photoPreview = document.getElementById("photo-preview");
const photoCount = document.getElementById("photo-count");
const photoAdd = document.getElementById("photo-add");
const photoAddBtn = document.getElementById("btn-photo-add");
const photoSource = document.getElementById("photo-source");
const photoCameraInput = document.getElementById("f-photos-camera");
const photoGalleryInput = document.getElementById("f-photos-gallery");
const searchInput = document.getElementById("search-input");
const backupMessage = document.getElementById("backup-message");
const backupFile = document.getElementById("backup-file");
const handoverButton = document.getElementById("handover-button");
const handoverDialog = document.getElementById("handover-dialog");
const handoverCloseX = document.getElementById("handover-close-x");
const handoverClose = document.getElementById("handover-close");
const handoverExport = document.getElementById("handover-export");
const restoreGuardDialog = document.getElementById("restore-guard-dialog");
const restoreGuardCloseX = document.getElementById("restore-guard-close-x");
const restoreGuardCancel = document.getElementById("restore-guard-cancel");
const restoreGuardExport = document.getElementById("restore-guard-export");
const restoreGuardContinue = document.getElementById("restore-guard-continue");
const restoreGuardCount = document.getElementById("restore-guard-count");
const restoreGuardStatus = document.getElementById("restore-guard-status");
const restoreGuardConfirmWrap = document.getElementById("restore-guard-confirm-wrap");
const restoreGuardConfirm = document.getElementById("restore-guard-confirm");

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(STORE)) {
        database.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txStore(mode) {
  return db.transaction(STORE, mode).objectStore(STORE);
}

function getAllEntries() {
  return new Promise((resolve, reject) => {
    const req = txStore("readonly").getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function putEntry(entry) {
  return new Promise((resolve, reject) => {
    const req = txStore("readwrite").put(entry);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function deleteEntry(id) {
  return new Promise((resolve, reject) => {
    const req = txStore("readwrite").delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function replaceAllEntriesInOneTransaction(list) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || tx.error || new Error("復元に失敗しました"));
    };

    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error);

    const clearReq = store.clear();
    clearReq.onerror = () => {
      try {
        tx.abort();
      } catch (e) {
        fail(clearReq.error);
      }
    };
    clearReq.onsuccess = () => {
      for (const entry of list) {
        store.put(entry);
      }
    };
  });
}

function uid() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function todayStr() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function formatDateJa(isoDate) {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-");
  if (!y || !m || !d) return isoDate;
  return `${Number(y)}年${Number(m)}月${Number(d)}日`;
}

function stars(n) {
  const r = Math.min(MAX_RATING, Math.max(0, Number(n) || 0));
  if (r <= 0) return "";
  return "★".repeat(r) + "☆".repeat(MAX_RATING - r);
}

function snippet(text, max = 40) {
  const t = (text || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function sortEntries(list) {
  return [...list].sort((a, b) => {
    const da = a.visitedAt || a.updatedAt || "";
    const db = b.visitedAt || b.updatedAt || "";
    if (da !== db) return db.localeCompare(da);
    return (b.updatedAt || "").localeCompare(a.updatedAt || "");
  });
}

function normalizeRoutePreset(value) {
  if (!value || typeof value !== "string") return "";
  if (ROUTE_PRESET_LEGACY[value]) return ROUTE_PRESET_LEGACY[value];
  if (ROUTE_PRESETS[value]) return value;
  return "";
}

function getRouteMain(entry) {
  if (!entry) return "";
  const preset = normalizeRoutePreset(entry.routePreset);
  if (!preset) return "";

  if (preset === "other") {
    const from = (entry.routeFrom || "").trim();
    const to = (entry.routeTo || "").trim();
    if (from && to) return `${from} → ${to}`;
    if (from) return `${from} →`;
    if (to) return `→ ${to}`;
    return "";
  }

  return ROUTE_PRESETS[preset]?.title || "";
}

function getRouteSub(entry) {
  if (!entry) return "";
  const preset = normalizeRoutePreset(entry.routePreset);
  if (!preset || preset === "other") return "";
  return ROUTE_PRESETS[preset]?.sub || "";
}

function getRouteLabel(entry) {
  const main = getRouteMain(entry);
  const sub = getRouteSub(entry);
  if (main && sub) return `${main}（${sub}）`;
  return main || sub || "";
}

function matchesFilters(entry) {
  if (listFilter === "fav" && !(Number(entry.rating) >= FAV_RATING_MIN)) return false;

  const routeFilters = ["osaka_up", "osaka_down", "other"];
  if (routeFilters.includes(listFilter)) {
    if (normalizeRoutePreset(entry.routePreset) !== listFilter) return false;
  }

  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    entry.name,
    entry.road,
    entry.direction,
    getRouteMain(entry),
    getRouteSub(entry),
    entry.routeFrom,
    entry.routeTo,
    entry.souvenirs,
    entry.gourmet,
    entry.memo,
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function updateStats() {
  if (!entries.length) {
    statsLine.classList.add("hidden");
    statsLine.textContent = "";
    return;
  }
  const places = entries.length;
  const roads = new Set(
    entries
      .map((e) => (e.road || "").trim())
      .filter(Boolean)
  );
  statsLine.textContent = `訪問した場所 ${places}か所　記録した道路 ${roads.size}路線`;
  statsLine.classList.remove("hidden");
}

function setHeader(title, { back = false, action = "settings" } = {}) {
  const isList = currentView === "list";
  document.body.classList.toggle("is-list", isList);
  document.body.classList.toggle("is-subpage", !isList);

  brandBlock.classList.toggle("hidden", !isList);
  pageTitle.classList.toggle("hidden", isList);
  pageTitle.textContent = title || "";
  handoverButton.classList.toggle("hidden", !isList);

  btnBack.classList.toggle("hidden", !back);
  listTools.classList.toggle("hidden", !isList);
  fabAdd.classList.toggle("hidden", !isList);

  if (action === "settings") {
    btnHeaderAction.dataset.action = "settings";
    btnHeaderAction.setAttribute("aria-label", "設定とバックアップ");
  } else {
    btnHeaderAction.dataset.action = "none";
    btnHeaderAction.setAttribute("aria-label", "");
  }
}

function showView(name) {
  currentView = name;
  listView.classList.toggle("hidden", name !== "list");
  detailView.classList.toggle("hidden", name !== "detail");
  formView.classList.toggle("hidden", name !== "form");
  settingsView.classList.toggle("hidden", name !== "settings");
}

function showList() {
  currentId = null;
  showView("list");
  setHeader("道の記憶", { back: false, action: "settings" });
  renderList();
}

function showDetail(id) {
  const entry = entries.find((e) => e.id === id);
  if (!entry) {
    showList();
    return;
  }
  currentId = id;
  showView("detail");
  setHeader("詳細", { back: true, action: "none" });
  renderDetail(entry);
}

function showForm(entry) {
  showView("form");
  setHeader(entry ? "編集" : "新しい記録", { back: true, action: "none" });
  fillForm(entry || null);
}

function showSettings() {
  showView("settings");
  setHeader("設定", { back: true, action: "none" });
  hideBackupMessage();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function appendListInfo(parent, label, text, max = 40) {
  const value = (text || "").replace(/\s+/g, " ").trim();
  if (!value && label) return;
  if (!value && !label) return;

  const shown = value.length > max ? `${value.slice(0, max)}…` : value;
  const line = el("div", "sa-info-line");

  if (label) {
    const lab = el("span", "sa-info-label", `${label}：`);
    line.appendChild(lab);
  }

  if (shown) {
    const body = el("span", "sa-info-text", shown);
    line.appendChild(body);
  }

  parent.appendChild(line);
}

function renderList() {
  updateStats();
  const filtered = sortEntries(entries.filter(matchesFilters));
  saList.innerHTML = "";

  const hasData = entries.length > 0;
  const hasMatch = filtered.length > 0;

  listEmpty.classList.toggle("hidden", hasData);
  listNoMatch.classList.toggle("hidden", !hasData || hasMatch);
  saList.classList.toggle("hidden", !hasMatch);

  filtered.forEach((entry, index) => {
    const li = document.createElement("li");
    const btn = el("button", "sa-card");
    btn.type = "button";
    btn.addEventListener("click", () => showDetail(entry.id));

    const photoWrap = el("div", "sa-card-photo");
    if (entry.photos && entry.photos[0]) {
      const img = document.createElement("img");
      img.src = entry.photos[0].dataUrl;
      img.alt = "";
      photoWrap.appendChild(img);
    } else {
      photoWrap.appendChild(el("div", "sa-card-photo-fallback", "NO PHOTO"));
    }
    const stamp = el(
      "span",
      "sa-card-stamp",
      entry.scale === "large" ? "大" : entry.scale === "small" ? "小" : "中"
    );
    photoWrap.appendChild(stamp);

    const routeMain = getRouteMain(entry);
    const routeSub = getRouteSub(entry);
    if (routeMain) {
      photoWrap.appendChild(el("span", "sa-card-route-badge", routeMain));
    }

    const body = el("div", "sa-card-body");
    body.appendChild(el("div", "sa-name", entry.name || "（名称未設定）"));

    const info = el("div", "sa-card-info");

    if (routeMain) {
      const routeText = routeSub ? `${routeMain} · ${routeSub}` : routeMain;
      appendListInfo(info, "", routeText);
    } else {
      const roadDir = [entry.road, entry.direction].filter(Boolean).join(" ／ ");
      if (roadDir) appendListInfo(info, "", roadDir);
    }

    if (entry.visitedAt) {
      appendListInfo(info, "", formatDateJa(entry.visitedAt));
    }

    if (entry.rating) {
      appendListInfo(info, "", stars(entry.rating));
    }

    appendListInfo(info, "お土産", entry.souvenirs, 48);
    appendListInfo(info, "グルメ", entry.gourmet, 48);
    appendListInfo(info, "メモ", entry.memo, 48);

    if (info.childNodes.length) body.appendChild(info);

    btn.append(photoWrap, body);
    li.appendChild(btn);
    saList.appendChild(li);
  });
}

function renderDetail(entry) {
  detailContent.innerHTML = "";

  if (entry.photos && entry.photos.length) {
    const gallery = el("div", "detail-photos");
    for (const photo of entry.photos) {
      const img = document.createElement("img");
      img.src = photo.dataUrl;
      img.alt = entry.name || "写真";
      gallery.appendChild(img);
    }
    detailContent.appendChild(gallery);
  } else {
    detailContent.appendChild(el("div", "detail-photo-empty", "写真なし"));
  }

  const head = el("div", "detail-head-card");
  head.appendChild(el("p", "detail-kicker", "STOP MEMORY"));
  head.appendChild(el("h2", "detail-title", entry.name || "（名称未設定）"));

  const facts = document.createElement("dl");
  facts.className = "detail-facts";

  const routeMain = getRouteMain(entry);
  const routeSub = getRouteSub(entry);
  if (routeMain) {
    appendFact(facts, "ルート", routeSub ? `${routeMain}\n${routeSub}` : routeMain);
  }

  const roadDir = [entry.road, entry.direction].filter(Boolean).join(" ／ ") || "未設定";
  appendFact(facts, "道路 / 方面", roadDir);
  appendFact(facts, "訪問日", entry.visitedAt ? formatDateJa(entry.visitedAt) : "未設定");
  appendFact(facts, "規模感", SCALE_LABEL[entry.scale] || "未設定");
  appendFact(facts, "おすすめ度", entry.rating ? stars(entry.rating) : "未評価");

  head.appendChild(facts);
  detailContent.appendChild(head);

  detailContent.appendChild(textSection("御当地お土産", entry.souvenirs));
  detailContent.appendChild(textSection("グルメ", entry.gourmet));
  detailContent.appendChild(textSection("家族メモ", entry.memo));
}

function appendFact(dl, label, value) {
  const row = el("div", "detail-fact");
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  if (label === "おすすめ度" && value !== "未評価") {
    dd.className = "stars";
  }
  dd.textContent = value;
  row.append(dt, dd);
  dl.appendChild(row);
}

function section(title) {
  const elSec = el("section", "detail-section");
  elSec.appendChild(el("h2", "", title));
  return elSec;
}

function textSection(title, text) {
  const elSec = section(title);
  const p = document.createElement("p");
  if (text && text.trim()) {
    p.textContent = text;
  } else {
    p.className = "empty";
    p.textContent = "未記入";
  }
  elSec.appendChild(p);
  return elSec;
}

function updateOtherRouteFieldsVisibility(routeId) {
  const box = document.getElementById("other-route-fields");
  if (!box) return;
  box.classList.toggle("hidden", routeId !== "other");
}

function setRoutePreset(routeId, { applyHints = true } = {}) {
  const hidden = document.getElementById("f-route-preset");
  const tiles = document.querySelectorAll("#route-tiles .route-tile");
  const next = normalizeRoutePreset(routeId);

  if (hidden) hidden.value = next;
  tiles.forEach((tile) => {
    tile.classList.toggle("is-selected", tile.dataset.route === next);
  });
  updateOtherRouteFieldsVisibility(next);

  if (!applyHints || !next) return;

  const preset = ROUTE_PRESETS[next];
  const dirEl = document.getElementById("f-direction");
  if (dirEl && preset && preset.direction) {
    dirEl.value = preset.direction;
  }
}

function fillForm(entry) {
  saForm.reset();
  document.getElementById("f-name").value = entry?.name || "";
  document.getElementById("f-road").value = entry?.road || "";
  document.getElementById("f-direction").value = entry?.direction || "";
  document.getElementById("f-date").value = entry?.visitedAt || todayStr();
  document.getElementById("f-rating").value = String(
    Math.min(MAX_RATING, Math.max(0, Number(entry?.rating) || 0))
  );
  document.getElementById("f-souvenirs").value = entry?.souvenirs || "";
  document.getElementById("f-gourmet").value = entry?.gourmet || "";
  document.getElementById("f-memo").value = entry?.memo || "";
  document.getElementById("f-route-from").value = entry?.routeFrom || "";
  document.getElementById("f-route-to").value = entry?.routeTo || "";

  const scale = entry?.scale || "medium";
  const radio = saForm.querySelector(`input[name="scale"][value="${scale}"]`);
  if (radio) radio.checked = true;

  setRoutePreset(entry?.routePreset || "", { applyHints: false });

  draftPhotos = entry?.photos ? entry.photos.map((p) => ({ ...p })) : [];
  currentId = entry?.id || null;
  photoSourceOpen = false;
  renderPhotoPreview();
}

function movePhoto(index, dir) {
  const next = index + dir;
  if (next < 0 || next >= draftPhotos.length) return;
  const tmp = draftPhotos[index];
  draftPhotos[index] = draftPhotos[next];
  draftPhotos[next] = tmp;
  renderPhotoPreview();
}

function updatePhotoAddUi() {
  const atMax = draftPhotos.length >= MAX_PHOTOS;
  photoAdd.classList.toggle("hidden", atMax);
  if (atMax) {
    photoSourceOpen = false;
    photoAddBtn.classList.remove("hidden");
    photoSource.classList.add("hidden");
    return;
  }
  photoAddBtn.classList.toggle("hidden", photoSourceOpen);
  photoSource.classList.toggle("hidden", !photoSourceOpen);
}

function renderPhotoPreview() {
  photoPreview.innerHTML = "";
  photoCount.textContent = `${draftPhotos.length} / ${MAX_PHOTOS}`;
  updatePhotoAddUi();

  draftPhotos.forEach((photo, index) => {
    const wrap = el("div", "photo-item");
    const img = document.createElement("img");
    img.src = photo.dataUrl;
    img.alt = `写真${index + 1}`;

    const remove = el("button", "btn-remove-photo", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", "写真を削除");
    remove.addEventListener("click", (e) => {
      e.preventDefault();
      draftPhotos.splice(index, 1);
      renderPhotoPreview();
    });

    const actions = el("div", "photo-item-actions");
    const left = el("button", "", "‹");
    left.type = "button";
    left.setAttribute("aria-label", "前へ移動");
    left.disabled = index === 0;
    left.addEventListener("click", (e) => {
      e.preventDefault();
      movePhoto(index, -1);
    });
    const right = el("button", "", "›");
    right.type = "button";
    right.setAttribute("aria-label", "後へ移動");
    right.disabled = index === draftPhotos.length - 1;
    right.addEventListener("click", (e) => {
      e.preventDefault();
      movePhoto(index, 1);
    });
    actions.append(left, right);

    wrap.append(img, remove, actions);
    photoPreview.appendChild(wrap);
  });
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("画像を読み込めませんでした"));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("ファイルを読めませんでした"));
    reader.readAsDataURL(file);
  });
}

async function compressImage(file) {
  const img = await loadImage(file);
  const maxSide = 1280;
  let { width, height } = img;
  if (width > maxSide || height > maxSide) {
    if (width >= height) {
      height = Math.round((height * maxSide) / width);
      width = maxSide;
    } else {
      width = Math.round((width * maxSide) / height);
      height = maxSide;
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, width, height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
  return {
    id: uid(),
    dataUrl,
    createdAt: new Date().toISOString(),
  };
}

async function handlePhotoFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const room = MAX_PHOTOS - draftPhotos.length;
  if (room <= 0) {
    alert(`写真は最大${MAX_PHOTOS}枚までです。`);
    return;
  }

  const picked = files.slice(0, room);
  for (const file of picked) {
    if (!file.type.startsWith("image/")) continue;
    try {
      const photo = await compressImage(file);
      draftPhotos.push(photo);
    } catch (e) {
      console.warn(e);
      alert("一部の写真を追加できませんでした。");
    }
  }
  if (files.length > room) {
    alert(`写真は最大${MAX_PHOTOS}枚までのため、先頭${room}枚だけ追加しました。`);
  }
  renderPhotoPreview();
  photoCameraInput.value = "";
  photoGalleryInput.value = "";
}

async function saveForm(event) {
  event.preventDefault();
  const name = document.getElementById("f-name").value.trim();
  if (!name) {
    alert("SA / PA 名を入力してください。");
    document.getElementById("f-name").focus();
    return;
  }

  const scaleEl = saForm.querySelector('input[name="scale"]:checked');
  const now = new Date().toISOString();
  const existing = currentId ? entries.find((e) => e.id === currentId) : null;
  const routePreset = normalizeRoutePreset(
    document.getElementById("f-route-preset")?.value || ""
  );
  const routeFrom =
    routePreset === "other"
      ? document.getElementById("f-route-from").value.trim()
      : "";
  const routeTo =
    routePreset === "other"
      ? document.getElementById("f-route-to").value.trim()
      : "";

  const entry = {
    id: currentId || uid(),
    name,
    road: document.getElementById("f-road").value.trim(),
    direction: document.getElementById("f-direction").value.trim(),
    routePreset,
    routeFrom,
    routeTo,
    visitedAt: document.getElementById("f-date").value || "",
    scale: scaleEl ? scaleEl.value : "medium",
    souvenirs: document.getElementById("f-souvenirs").value.trim(),
    gourmet: document.getElementById("f-gourmet").value.trim(),
    memo: document.getElementById("f-memo").value.trim(),
    rating: Math.min(
      MAX_RATING,
      Math.max(0, Number(document.getElementById("f-rating").value) || 0)
    ),
    photos: draftPhotos.map((p) => ({ ...p })),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  await putEntry(entry);
  entries = await getAllEntries();
  showDetail(entry.id);
}

async function removeCurrent() {
  if (!currentId) return;
  if (!confirm("この記録を削除しますか？")) return;
  await deleteEntry(currentId);
  entries = await getAllEntries();
  showList();
}

function formatDateForFilename(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function showBackupMessage(message, type) {
  backupMessage.textContent = message;
  backupMessage.classList.remove("hidden", "error", "success");
  if (type) backupMessage.classList.add(type);
}

function hideBackupMessage() {
  backupMessage.classList.add("hidden");
  backupMessage.classList.remove("error", "success");
  backupMessage.textContent = "";
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.name !== "string") return null;
  const scale = ["small", "medium", "large"].includes(raw.scale)
    ? raw.scale
    : "medium";
  const photos = Array.isArray(raw.photos)
    ? raw.photos
        .filter((p) => p && typeof p.dataUrl === "string")
        .slice(0, MAX_PHOTOS)
        .map((p) => ({
          id: typeof p.id === "string" ? p.id : uid(),
          dataUrl: p.dataUrl,
          createdAt:
            typeof p.createdAt === "string" ? p.createdAt : new Date().toISOString(),
        }))
    : [];
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : uid(),
    name: raw.name,
    road: typeof raw.road === "string" ? raw.road : "",
    direction: typeof raw.direction === "string" ? raw.direction : "",
    routePreset: normalizeRoutePreset(raw.routePreset),
    routeFrom: typeof raw.routeFrom === "string" ? raw.routeFrom : "",
    routeTo: typeof raw.routeTo === "string" ? raw.routeTo : "",
    visitedAt: typeof raw.visitedAt === "string" ? raw.visitedAt : "",
    scale,
    souvenirs: typeof raw.souvenirs === "string" ? raw.souvenirs : "",
    gourmet: typeof raw.gourmet === "string" ? raw.gourmet : "",
    memo: typeof raw.memo === "string" ? raw.memo : "",
    rating: Math.min(MAX_RATING, Math.max(0, Number(raw.rating) || 0)),
    photos,
    createdAt:
      typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
    updatedAt:
      typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

function exportBackup() {
  hideBackupMessage();
  const now = new Date();
  const payload = {
    version: BACKUP_VERSION,
    app: "sa-memo",
    exportedAt: now.toISOString(),
    entries: sortEntries(entries),
  };
  const json = JSON.stringify(payload);
  const blob = new Blob([json], { type: "application/json" });
  const filename = `sa-memo-backup-${formatDateForFilename(now)}.json`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showBackupMessage(`「${filename}」を書き出しました。`, "success");
}

async function importBackupFromFile(file) {
  if (!file) return;
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch (e) {
    showBackupMessage("JSONとして読み込めませんでした。", "error");
    return;
  }

  if (!parsed || parsed.app !== "sa-memo" || parsed.version !== BACKUP_VERSION) {
    showBackupMessage("このアプリのバックアップファイルを選んでください。", "error");
    return;
  }
  if (!Array.isArray(parsed.entries)) {
    showBackupMessage("バックアップの形式が正しくありません。", "error");
    return;
  }

  const normalized = [];
  for (const item of parsed.entries) {
    const entry = normalizeEntry(item);
    if (!entry) {
      showBackupMessage("記録データの一部が壊れているため読み込めません。", "error");
      return;
    }
    normalized.push(entry);
  }

  if (entries.length > 0) {
    pendingRestoreEntries = normalized;
    restoreGuardCount.textContent = `いまの記録 ${entries.length} 件を、バックアップの ${normalized.length} 件で置き換える前に、先に保存してください。`;
    resetRestoreGuardConfirm();
    restoreGuardDialog.showModal();
    return;
  }

  const ok = confirm(
    `バックアップの ${normalized.length} 件をこの端末に読み込みます。よろしいですか？`
  );
  if (!ok) {
    showBackupMessage("読み込みをキャンセルしました。", "success");
    return;
  }

  await applyValidatedRestore(normalized).catch((e) => {
    console.warn(e);
    showBackupMessage("復元に失敗しました。いまの記録は変更していません。", "error");
  });
}

function resetRestoreGuardConfirm() {
  restoreGuardStatus.hidden = true;
  restoreGuardStatus.textContent = "";
  restoreGuardConfirm.checked = false;
  restoreGuardConfirmWrap.hidden = true;
  restoreGuardContinue.disabled = true;
}

function closeRestoreGuard() {
  pendingRestoreEntries = null;
  resetRestoreGuardConfirm();
  if (restoreGuardDialog.open) restoreGuardDialog.close();
}

async function continuePendingRestore() {
  if (restoreGuardContinue.disabled || !restoreGuardConfirm.checked) return;
  const list = pendingRestoreEntries;
  if (!list) return;

  const ok = confirm(
    `バックアップの ${list.length} 件で、いまの記録を置き換えます。よろしいですか？`
  );
  if (!ok) {
    showBackupMessage("復元をキャンセルしました。いまの記録は変更していません。", "success");
    return;
  }

  try {
    await applyValidatedRestore(list);
    closeRestoreGuard();
  } catch (e) {
    console.warn(e);
    showBackupMessage("復元に失敗しました。いまの記録は変更していません。", "error");
  }
}

async function applyValidatedRestore(list) {
  await replaceAllEntriesInOneTransaction(list);
  entries = await getAllEntries();
  showBackupMessage("バックアップを読み込みました。", "success");
  if (currentView === "list") renderList();
}

async function setupServiceWorker() {
  if (!("serviceWorker" in navigator)) return;

  if (isDevHost) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    for (const reg of registrations) await reg.unregister();
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith("sa-memo-")).map((k) => caches.delete(k))
      );
    }
    return;
  }

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./service-worker.js", { scope: "./" })
      .catch((err) => {
        console.warn("Service Worker 登録失敗:", err);
      });
  });
}

function openNewForm() {
  showForm(null);
}

function bindEvents() {
  fabAdd.addEventListener("click", openNewForm);
  btnEmptyAdd.addEventListener("click", openNewForm);

  btnBack.addEventListener("click", () => {
    if (currentView === "form" && currentId) {
      showDetail(currentId);
      return;
    }
    if (
      currentView === "detail" ||
      currentView === "settings" ||
      currentView === "form"
    ) {
      showList();
    }
  });

  btnHeaderAction.addEventListener("click", () => {
    if (btnHeaderAction.dataset.action === "settings") showSettings();
  });

  document.getElementById("btn-edit").addEventListener("click", () => {
    const entry = entries.find((e) => e.id === currentId);
    if (entry) showForm(entry);
  });
  document.getElementById("btn-delete").addEventListener("click", removeCurrent);

  saForm.addEventListener("submit", (e) => {
    saveForm(e).catch((err) => {
      console.warn(err);
      alert("保存に失敗しました。もう一度お試しください。");
    });
  });

  photoAddBtn.addEventListener("click", () => {
    photoSourceOpen = true;
    updatePhotoAddUi();
  });

  const onPhotoChange = (input) => {
    handlePhotoFiles(input.files).catch((err) => {
      console.warn(err);
      alert("写真の追加に失敗しました。");
    });
  };
  photoCameraInput.addEventListener("change", () => onPhotoChange(photoCameraInput));
  photoGalleryInput.addEventListener("change", () => onPhotoChange(photoGalleryInput));

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    if (currentView === "list") renderList();
  });

  document.querySelectorAll("#filter-row .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document
        .querySelectorAll("#filter-row .chip")
        .forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      listFilter = chip.dataset.filter || "all";
      if (currentView === "list") renderList();
    });
  });

  document.querySelectorAll("#route-tiles .route-tile").forEach((tile) => {
    tile.addEventListener("click", () => {
      const current = document.getElementById("f-route-preset")?.value || "";
      const next = tile.dataset.route || "";
      if (current === next) {
        setRoutePreset("", { applyHints: false });
        return;
      }
      setRoutePreset(next, { applyHints: true });
    });
  });

  document.getElementById("backup-export").addEventListener("click", exportBackup);
  document.getElementById("backup-import").addEventListener("click", () => {
    hideBackupMessage();
    backupFile.value = "";
    backupFile.click();
  });
  backupFile.addEventListener("change", () => {
    const file = backupFile.files && backupFile.files[0];
    if (!file) return;
    importBackupFromFile(file).catch((err) => {
      console.warn(err);
      showBackupMessage("読み込みに失敗しました。", "error");
    });
  });

  handoverButton.addEventListener("click", () => handoverDialog.showModal());
  handoverCloseX.addEventListener("click", () => handoverDialog.close());
  handoverClose.addEventListener("click", () => handoverDialog.close());
  handoverExport.addEventListener("click", exportBackup);
  handoverDialog.addEventListener("click", (event) => {
    if (event.target !== handoverDialog) return;
    const rect = handoverDialog.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (!inside) handoverDialog.close();
  });

  restoreGuardCloseX.addEventListener("click", closeRestoreGuard);
  restoreGuardCancel.addEventListener("click", () => {
    closeRestoreGuard();
    showBackupMessage("復元をキャンセルしました。いまの記録は変更していません。", "success");
  });
  restoreGuardExport.addEventListener("click", () => {
    exportBackup();
    restoreGuardStatus.hidden = false;
    restoreGuardStatus.textContent =
      "JSONを書き出しました。ダウンロードフォルダにファイルがあることを確認してから、下の確認にチェックしてください。";
    restoreGuardConfirm.checked = false;
    restoreGuardConfirmWrap.hidden = false;
    restoreGuardContinue.disabled = true;
  });
  restoreGuardConfirm.addEventListener("change", () => {
    restoreGuardContinue.disabled = !restoreGuardConfirm.checked;
  });
  restoreGuardContinue.addEventListener("click", () => {
    continuePendingRestore().catch((err) => {
      console.warn(err);
      showBackupMessage("復元に失敗しました。いまの記録は変更していません。", "error");
    });
  });
  restoreGuardDialog.addEventListener("click", (event) => {
    if (event.target !== restoreGuardDialog) return;
    const rect = restoreGuardDialog.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (!inside) closeRestoreGuard();
  });
}

async function init() {
  bindEvents();
  try {
    db = await openDb();
    entries = await getAllEntries();
  } catch (e) {
    console.warn(e);
    alert(
      "データの読み込みに失敗しました。ブラウザのストレージ設定を確認してください。"
    );
    entries = [];
  }
  showList();
  setupServiceWorker();
}

init();
