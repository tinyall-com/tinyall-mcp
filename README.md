# TinyAll MCP Server (`tinyall-mcp`)

**100% local, zero-upload media optimization MCP server** by [TinyAll.com](https://tinyall.com).

Give Cursor, Claude Desktop, Claude Code, Windsurf, and VS Code native local tools to compress images (including exact target-KB binary search), convert to WebP/AVIF, stitch/merge images, strip EXIF/GPS metadata, and optimize PDFs — **without ever uploading a single byte to the cloud**.

---

## Tools Included

| Tool | What it does |
| :--- | :--- |
| `compress_image` | Compress a single image or batch-compress an entire folder (`JPG`, `PNG`, `WebP`, `AVIF`, `SVG`, `TIFF`, `GIF`). Supports **exact `target_kb` binary search** (e.g. `<= 50KB`) and strips EXIF/GPS metadata by default. |
| `convert_image` | Convert images between `jpeg`, `png`, `webp`, and `avif` with optional resizing, quality, and lossless mode. |
| `merge_images` | Stitch 2+ images horizontally, vertically, or in a grid with customizable gap and background color. |
| `optimize_pdf` | Strip sensitive PDF metadata (author/creator/producer) and compress object streams locally. |
| `inspect_media` | Inspect image or PDF dimensions, format, file size, EXIF/ICC/XMP metadata, and get optimization recommendations. |

Need browser-local **video target-MB compression** or **WebGPU AI background removal**? Visit [TinyAll.com](https://tinyall.com).

---

## Quick Setup

Requires **Node.js >= 18.18**.

### Cursor

Add to `.cursor/mcp.json` (or global Cursor MCP settings):

```json
{
  "mcpServers": {
    "tinyall": {
      "command": "npx",
      "args": ["-y", "tinyall-mcp"]
    }
  }
}
```

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "tinyall": {
      "command": "npx",
      "args": ["-y", "tinyall-mcp"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add tinyall -- npx -y tinyall-mcp
```

### VS Code / Copilot

Add to `.vscode/mcp.json`:

```json
{
  "servers": {
    "tinyall": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "tinyall-mcp"]
    }
  }
}
```

---

## Example Prompts

- *"Compress all images in `public/images` to WebP with max width 1600px and strip EXIF metadata."*
- *"Shrink `avatar.png` to strictly under 50KB while keeping the best possible quality."*
- *"Merge `screen-1.png`, `screen-2.png`, and `screen-3.png` horizontally with a 16px white gap into `preview.png`."*
- *"Inspect `hero.png` and tell me how much I can save by converting it to AVIF."*
- *"Strip author metadata and optimize `contract.pdf` locally."*

---

## Privacy & Architecture

- **Zero network calls**: All processing runs locally via `sharp` (libvips) and `pdf-lib` over MCP `stdio`.
- **Safe by default**: Original files are never overwritten unless `overwrite: true` is explicitly passed.

---

## Local Development

```bash
npm install
npm run build
npm run typecheck
```

---

## License

MIT © [TinyAll.com](https://tinyall.com)

---

## Listed on Glama

Browse the tools, check the quality score, and test this server in the MCP Inspector on [Glama](https://glama.ai/mcp/servers/tinyall-com/tinyall-mcp):

[![tinyall-com/tinyall-mcp MCP server](https://glama.ai/mcp/servers/tinyall-com/tinyall-mcp/badges/score.svg)](https://glama.ai/mcp/servers/tinyall-com/tinyall-mcp)

[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/tinyall-com/tinyall-mcp)
