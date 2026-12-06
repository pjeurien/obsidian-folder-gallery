# Folder Gallery

Browse images from any folder in your Obsidian vault in a responsive masonry gallery with note backlinks, filtering, and a lightbox viewer.

## Features

- **Right-click any folder** in the file explorer and select **Open folder gallery** to open a dedicated gallery tab.
- **Command palette**: Run **Folder Gallery: Open for current folder** to open the gallery for the active note's folder (or the vault root).
- **Responsive masonry layout** with an adjustable thumbnail column width slider.
- **Filter & sort**: Search by filename/path, toggle **Include subfolders**, filter to **Unused only** (images not linked or embedded in any note), and sort by name or modified date.
- **Note backlinks**: See which notes link or embed each image and click any pill to jump straight to that note (`Ctrl`/`Cmd` + click to open in a new tab).
- **Lightbox viewer**: Click any image to view it full-size with keyboard navigation (`←` / `→` / `Esc`), linked notes, and quick actions to copy an embed link or open the file.
- **Context menu**: Right-click any image card to copy an embed link (respecting your vault's link format), open in a new tab, or access standard Obsidian file actions.
- **Live updates**: Automatically refreshes when images are added, removed, or renamed, and tracks open galleries when folders are renamed.

## Supported image formats

`png`, `jpg`, `jpeg`, `webp`, `gif`, `bmp`, `svg`, `avif`

## Installation

### From Obsidian Community Plugins

1. Open **Settings** -> **Community plugins** -> **Browse**.
2. Search for **Folder Gallery**.
3. Click **Install**, then **Enable**.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest GitHub release.
2. Create a folder at `<vault>/.obsidian/plugins/folder-gallery/` and copy those three files into it.
3. Reload Obsidian and enable **Folder Gallery** in **Settings** -> **Community plugins**.

## License

MIT — see [LICENSE](LICENSE).
