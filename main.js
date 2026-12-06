const {
  ItemView,
  Menu,
  Modal,
  Notice,
  Plugin,
  TFile,
  TFolder,
  debounce,
} = require("obsidian");

const VIEW_TYPE = "folder-gallery-view";
const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "svg",
  "avif",
]);

function isImageFile(file) {
  return (
    file instanceof TFile &&
    IMAGE_EXTENSIONS.has((file.extension || "").toLowerCase())
  );
}

function collectImages(folder, includeSubfolders) {
  const out = [];
  const walk = (f) => {
    for (const child of f.children || []) {
      if (isImageFile(child)) {
        out.push(child);
      } else if (includeSubfolders && child instanceof TFolder) {
        walk(child);
      }
    }
  };
  walk(folder);
  return out;
}

function buildImageBacklinks(app) {
  const map = new Map();
  const resolved = app.metadataCache?.resolvedLinks || {};
  for (const [sourcePath, targets] of Object.entries(resolved)) {
    if (!targets) continue;
    let srcFile = null;
    for (const targetPath of Object.keys(targets)) {
      const dot = targetPath.lastIndexOf(".");
      if (dot < 0) continue;
      const ext = targetPath.slice(dot + 1).toLowerCase();
      if (!IMAGE_EXTENSIONS.has(ext)) continue;
      if (!srcFile) {
        const f = app.vault.getAbstractFileByPath(sourcePath);
        if (!(f instanceof TFile)) break;
        srcFile = f;
      }
      let list = map.get(targetPath);
      if (!list) {
        list = [];
        map.set(targetPath, list);
      }
      list.push(srcFile);
    }
  }
  return map;
}

function getEmbedMarkdown(app, file) {
  const link = app.fileManager.generateMarkdownLink(file, "");
  return link.startsWith("!") ? link : `!${link}`;
}

async function copyEmbedLink(app, file) {
  const embed = getEmbedMarkdown(app, file);
  try {
    await navigator.clipboard.writeText(embed);
    new Notice(`Copied ${embed}`);
  } catch {
    new Notice("Could not copy link to clipboard.");
  }
}

class FolderGalleryLightboxModal extends Modal {
  constructor(app, view, index) {
    super(app);
    this.view = view;
    this.index = index;
  }

  onOpen() {
    this.modalEl.addClass("fg-lightbox-modal");
    this.scope.register([], "ArrowLeft", (evt) => {
      if (this.view.currentImages.length <= 1) return;
      evt.preventDefault();
      this.step(-1);
    });
    this.scope.register([], "ArrowRight", (evt) => {
      if (this.view.currentImages.length <= 1) return;
      evt.preventDefault();
      this.step(1);
    });
    this.render();
  }

  step(delta) {
    const total = this.view.currentImages.length;
    if (total <= 1) return;
    this.index = (this.index + delta + total) % total;
    this.render();
  }

  render() {
    const { contentEl } = this;
    contentEl.empty();

    const images = this.view.currentImages;
    if (this.index < 0 || this.index >= images.length) {
      this.close();
      return;
    }

    const file = images[this.index];

    const topBar = contentEl.createDiv({ cls: "fg-lightbox-bar" });
    topBar.createSpan({
      cls: "fg-lightbox-title",
      text: `${file.name} (${this.index + 1} / ${images.length})`,
      attr: { title: file.path },
    });

    const actions = topBar.createDiv({ cls: "fg-lightbox-actions" });
    const copyBtn = actions.createEl("button", { text: "Copy embed" });
    copyBtn.addEventListener("click", () => {
      void copyEmbedLink(this.app, file);
    });

    const openBtn = actions.createEl("button", { text: "Open file" });
    openBtn.addEventListener("click", () => {
      this.close();
      void this.app.workspace.getLeaf("tab").openFile(file);
    });

    const closeBtn = actions.createEl("button", {
      cls: "fg-lightbox-close",
      text: "×",
      attr: { "aria-label": "Close" },
    });
    closeBtn.addEventListener("click", () => this.close());

    const refs = this.view.backlinks.get(file.path) || [];
    if (refs.length) {
      const refsBar = contentEl.createDiv({ cls: "fg-lightbox-refs" });
      refsBar.createSpan({ cls: "fg-lightbox-refs-lbl", text: "Linked in:" });
      refs.forEach((note) => {
        const pill = refsBar.createEl("button", {
          cls: "fg-note-link",
          text: note.basename,
          attr: { title: note.path },
        });
        pill.addEventListener("click", (e) => {
          this.close();
          void this.app.workspace
            .getLeaf(e.ctrlKey || e.metaKey ? "tab" : false)
            .openFile(note);
        });
      });
    }

    const stage = contentEl.createDiv({ cls: "fg-lightbox-stage" });
    if (images.length > 1) {
      const prevBtn = stage.createEl("button", {
        cls: "fg-lightbox-nav fg-prev",
        text: "‹",
        attr: { "aria-label": "Previous image" },
      });
      prevBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.step(-1);
      });
    }

    stage.createEl("img", {
      cls: "fg-lightbox-img",
      attr: {
        src: this.view.imageUrl(file),
        alt: file.name,
      },
    });

    if (images.length > 1) {
      const nextBtn = stage.createEl("button", {
        cls: "fg-lightbox-nav fg-next",
        text: "›",
        attr: { "aria-label": "Next image" },
      });
      nextBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.step(1);
      });
    }
  }

  onClose() {
    this.contentEl.empty();
    if (this.view.activeModal === this) {
      this.view.activeModal = null;
    }
  }
}

class FolderGalleryView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.folderPath = "";
    this.includeSubfolders = false;
    this.unusedOnly = false;
    this.filterQuery = "";
    this.sortMode = "name-asc";
    this.columnWidth = 240;
    this.cacheBust = 0;
    this.backlinks = new Map();
    this.currentImages = [];
    this.activeModal = null;
  }

  imageUrl(file) {
    const base = this.app.vault.getResourcePath(file);
    if (!this.cacheBust) return base;
    return `${base}${base.includes("?") ? "&" : "?"}fg=${this.cacheBust}`;
  }

  forceRefresh() {
    this.cacheBust = Date.now();
    this.render();
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    if (!this.folderPath) return "Folder Gallery";
    const parts = this.folderPath.split("/").filter(Boolean);
    return `${parts[parts.length - 1] || "Vault"} — Folder Gallery`;
  }

  getIcon() {
    return "layout-grid";
  }

  getState() {
    return {
      folderPath: this.folderPath,
      includeSubfolders: this.includeSubfolders,
      unusedOnly: this.unusedOnly,
      sortMode: this.sortMode,
      columnWidth: this.columnWidth,
    };
  }

  async setState(state, result) {
    if (state && typeof state.folderPath === "string") {
      this.folderPath = state.folderPath;
    }
    if (state && typeof state.includeSubfolders === "boolean") {
      this.includeSubfolders = state.includeSubfolders;
    }
    if (state && typeof state.unusedOnly === "boolean") {
      this.unusedOnly = state.unusedOnly;
    }
    if (state && typeof state.sortMode === "string") {
      this.sortMode = state.sortMode;
    }
    if (state && typeof state.columnWidth === "number") {
      this.columnWidth = state.columnWidth;
    }
    this.render();
    await super.setState(state, result);
  }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("fg-view");
    this.addAction("refresh-cw", "Refresh gallery", () => this.forceRefresh());
    this.render();
  }

  async onClose() {
    this.closeLightbox();
    this.contentEl.empty();
  }

  getTargetFolder() {
    if (!this.folderPath || this.folderPath === "/") {
      return this.app.vault.getRoot();
    }
    const abstract = this.app.vault.getAbstractFileByPath(this.folderPath);
    return abstract instanceof TFolder ? abstract : null;
  }

  getFilteredImages(folder) {
    let files = collectImages(folder, this.includeSubfolders);
    const q = this.filterQuery.trim().toLowerCase();
    if (q) {
      files = files.filter((f) => f.path.toLowerCase().includes(q));
    }
    files.sort((a, b) => {
      switch (this.sortMode) {
        case "name-desc":
          return b.basename.localeCompare(a.basename, undefined, {
            numeric: true,
            sensitivity: "base",
          });
        case "mtime-desc":
          return (b.stat?.mtime || 0) - (a.stat?.mtime || 0);
        case "mtime-asc":
          return (a.stat?.mtime || 0) - (b.stat?.mtime || 0);
        case "name-asc":
        default:
          return a.basename.localeCompare(b.basename, undefined, {
            numeric: true,
            sensitivity: "base",
          });
      }
    });
    return files;
  }

  render() {
    const container = this.contentEl;
    container.empty();

    const folder = this.getTargetFolder();
    if (!folder) {
      container.createEl("div", {
        cls: "fg-empty",
        text: `Folder not found: ${this.folderPath || "(none)"}`,
      });
      return;
    }

    const header = container.createDiv({ cls: "fg-header" });
    const titleRow = header.createDiv({ cls: "fg-title-row" });
    titleRow.createEl("h2", {
      cls: "fg-title",
      text: folder.path || "Vault root",
    });
    const countBadge = titleRow.createSpan({ cls: "fg-count" });

    const controls = header.createDiv({ cls: "fg-controls" });

    const searchInput = controls.createEl("input", {
      type: "search",
      cls: "fg-search",
      placeholder: "Filter images...",
      value: this.filterQuery,
    });
    searchInput.addEventListener("input", () => {
      this.filterQuery = searchInput.value;
      this.renderGrid(gridEl, countBadge, folder);
    });

    const subLabel = controls.createEl("label", { cls: "fg-toggle" });
    const subCb = subLabel.createEl("input", { type: "checkbox" });
    subCb.checked = this.includeSubfolders;
    subLabel.appendText("Include subfolders");
    subCb.addEventListener("change", () => {
      this.includeSubfolders = subCb.checked;
      this.app.workspace.requestSaveLayout();
      this.renderGrid(gridEl, countBadge, folder);
    });

    const unusedLabel = controls.createEl("label", {
      cls: "fg-toggle",
      title: "Show only images not linked or embedded in any note",
    });
    const unusedCb = unusedLabel.createEl("input", { type: "checkbox" });
    unusedCb.checked = this.unusedOnly;
    unusedLabel.appendText("Unused only");
    unusedCb.addEventListener("change", () => {
      this.unusedOnly = unusedCb.checked;
      this.app.workspace.requestSaveLayout();
      this.renderGrid(gridEl, countBadge, folder);
    });

    const sortSel = controls.createEl("select", { cls: "fg-sort" });
    [
      ["name-asc", "Name A–Z"],
      ["name-desc", "Name Z–A"],
      ["mtime-desc", "Newest first"],
      ["mtime-asc", "Oldest first"],
    ].forEach(([val, label]) => {
      const opt = sortSel.createEl("option", { value: val, text: label });
      if (val === this.sortMode) opt.selected = true;
    });
    sortSel.addEventListener("change", () => {
      this.sortMode = sortSel.value;
      this.app.workspace.requestSaveLayout();
      this.renderGrid(gridEl, countBadge, folder);
    });

    const sizeWrap = controls.createEl("label", {
      cls: "fg-size-wrap",
      title: "Adjust thumbnail column width",
    });
    sizeWrap.createSpan({ text: "Size" });
    const sizeSlider = sizeWrap.createEl("input", {
      type: "range",
      cls: "fg-size-slider",
      attr: { min: "140", max: "440", step: "20" },
      value: String(this.columnWidth),
    });
    sizeSlider.addEventListener("input", () => {
      this.columnWidth = Number(sizeSlider.value) || 240;
      gridEl.setCssProps({ "--fg-col-width": `${this.columnWidth}px` });
    });
    sizeSlider.addEventListener("change", () => {
      this.app.workspace.requestSaveLayout();
    });

    const gridEl = container.createDiv({ cls: "fg-masonry" });
    gridEl.setCssProps({ "--fg-col-width": `${this.columnWidth}px` });

    this.renderGrid(gridEl, countBadge, folder);
  }

  renderGrid(gridEl, countBadge, folder) {
    gridEl.empty();
    this.backlinks = buildImageBacklinks(this.app);
    let files = this.getFilteredImages(folder);
    if (this.unusedOnly) {
      files = files.filter((f) => !(this.backlinks.get(f.path)?.length));
    }
    this.currentImages = files;
    countBadge.setText(
      `${files.length} image${files.length === 1 ? "" : "s"}`
    );

    if (!files.length) {
      gridEl.createDiv({
        cls: "fg-empty",
        text: this.unusedOnly
          ? "All images in this view are linked in at least one note."
          : this.filterQuery
            ? "No images match your filter."
            : this.includeSubfolders
              ? "No images found in this folder or its subfolders."
              : "No images directly in this folder. Try enabling \"Include subfolders\".",
      });
      return;
    }

    const basePrefix = folder.path ? `${folder.path}/` : "";
    files.forEach((file, idx) => {
      const card = gridEl.createDiv({ cls: "fg-card" });
      const imgWrap = card.createDiv({ cls: "fg-img-wrap" });
      imgWrap.createEl("img", {
        cls: "fg-img",
        attr: {
          src: this.imageUrl(file),
          alt: file.name,
          loading: "lazy",
          decoding: "async",
        },
      });

      const meta = card.createDiv({ cls: "fg-card-meta" });
      meta.createDiv({
        cls: "fg-card-name",
        text: file.basename,
        attr: { title: file.path },
      });

      if (
        this.includeSubfolders &&
        file.parent &&
        file.parent.path !== folder.path
      ) {
        const relFolder = file.parent.path.startsWith(basePrefix)
          ? file.parent.path.slice(basePrefix.length)
          : file.parent.path;
        meta.createDiv({ cls: "fg-card-sub", text: relFolder });
      }

      const refs = this.backlinks.get(file.path) || [];
      const linksRow = meta.createDiv({ cls: "fg-card-links" });
      if (refs.length) {
        refs.slice(0, 2).forEach((note) => {
          const pill = linksRow.createEl("button", {
            cls: "fg-note-link",
            text: note.basename,
            attr: { title: `Open ${note.path} (Ctrl+click: new tab)` },
          });
          pill.addEventListener("click", (e) => {
            e.stopPropagation();
            void this.app.workspace
              .getLeaf(e.ctrlKey || e.metaKey ? "tab" : false)
              .openFile(note);
          });
        });
        if (refs.length > 2) {
          linksRow.createSpan({
            cls: "fg-note-more",
            text: `+${refs.length - 2}`,
            attr: { title: refs.map((n) => n.path).join("\n") },
          });
        }
      } else {
        linksRow.createSpan({ cls: "fg-note-unused", text: "Unused" });
      }

      card.addEventListener("click", (e) => {
        if (e.ctrlKey || e.metaKey) {
          void this.app.workspace.getLeaf("tab").openFile(file);
        } else {
          this.openLightbox(idx);
        }
      });

      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        const menu = new Menu();
        menu.addItem((item) =>
          item
            .setTitle("Copy embed link")
            .setIcon("copy")
            .onClick(() => {
              void copyEmbedLink(this.app, file);
            })
        );
        menu.addItem((item) =>
          item
            .setTitle("Open in new tab")
            .setIcon("file-image")
            .onClick(() => {
              void this.app.workspace.getLeaf("tab").openFile(file);
            })
        );
        menu.addSeparator();
        this.app.workspace.trigger("file-menu", menu, file, "folder-gallery");
        menu.showAtMouseEvent(e);
      });
    });
  }

  openLightbox(index) {
    if (index < 0 || index >= this.currentImages.length) return;
    this.closeLightbox();
    const modal = new FolderGalleryLightboxModal(this.app, this, index);
    this.activeModal = modal;
    modal.open();
  }

  closeLightbox() {
    if (this.activeModal) {
      this.activeModal.close();
      this.activeModal = null;
    }
  }
}

module.exports = class FolderGalleryPlugin extends Plugin {
  async onload() {
    this.registerView(VIEW_TYPE, (leaf) => new FolderGalleryView(leaf, this));

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder)) return;
        menu.addItem((item) => {
          item
            .setTitle("Open folder gallery")
            .setIcon("layout-grid")
            .onClick(() => {
              void this.openFolderGallery(file);
            });
        });
      })
    );

    this.addCommand({
      id: "open-current-folder",
      name: "Open for current folder",
      callback: () => {
        const active = this.app.workspace.getActiveFile();
        const folder = active?.parent || this.app.vault.getRoot();
        void this.openFolderGallery(folder);
      },
    });

    const scheduleRefresh = debounce(
      () => {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
          if (leaf.view instanceof FolderGalleryView) {
            leaf.view.render();
          }
        }
      },
      250,
      true
    );

    const onImageChange = (file) => {
      if (isImageFile(file)) {
        scheduleRefresh();
      }
    };

    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.vault.on("create", onImageChange));
      this.registerEvent(this.app.vault.on("delete", onImageChange));
      this.registerEvent(
        this.app.vault.on("rename", (file, oldPath) => {
          if (file instanceof TFolder) {
            let updated = false;
            for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
              const view = leaf.view;
              if (!(view instanceof FolderGalleryView)) continue;
              if (view.folderPath === oldPath) {
                view.folderPath = file.path;
                updated = true;
              } else if (view.folderPath.startsWith(`${oldPath}/`)) {
                view.folderPath = `${file.path}${view.folderPath.slice(oldPath.length)}`;
                updated = true;
              }
            }
            if (updated) {
              this.app.workspace.requestSaveLayout();
              scheduleRefresh();
            }
            return;
          }
          if (isImageFile(file)) {
            scheduleRefresh();
          }
        })
      );
    });
  }

  async openFolderGallery(folder) {
    const folderPath = folder.path || "";
    const existing = this.app.workspace
      .getLeavesOfType(VIEW_TYPE)
      .find((l) => l.view instanceof FolderGalleryView && l.view.folderPath === folderPath);
    const leaf = existing || this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: VIEW_TYPE,
      active: true,
      state: { folderPath },
    });
    await this.app.workspace.revealLeaf(leaf);
  }

  onunload() {}
};
