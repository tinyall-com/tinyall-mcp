#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  compressDirectoryImages,
  compressSingleImage,
  convertImageFile,
  formatBytes,
  inspectImageFile,
  mergeImageFiles,
} from "./lib/image.js";
import { inspectPdfFile, optimizePdfFile } from "./lib/pdf.js";

const server = new McpServer({
  name: "tinyall-mcp",
  version: "0.1.0",
});

function errorResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: "text" as const, text: `Error: ${message}` }],
  };
}

// 1. compress_image
server.registerTool(
  "compress_image",
  {
    title: "Compress Image (Local & Exact Target KB)",
    description:
      "Compress a local image file or an entire directory of images (JPG, PNG, WebP, AVIF, SVG, TIFF, GIF) 100% locally with zero cloud uploads. Supports TinyAll's signature binary-search target_kb mode to hit exact file-size limits (e.g. <= 50KB) and strips EXIF/GPS metadata by default.",
    inputSchema: {
      input_path: z
        .string()
        .describe("Absolute or relative path to an image file OR a directory of images."),
      output_path: z
        .string()
        .optional()
        .describe("Optional output file path (used when input_path is a single file)."),
      output_dir: z
        .string()
        .optional()
        .describe("Optional output directory (especially useful for batch directory compression)."),
      format: z
        .enum(["auto", "jpeg", "png", "webp", "avif"])
        .optional()
        .default("auto")
        .describe("Output format. 'auto' preserves alpha-aware best format."),
      quality: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .default(80)
        .describe("Compression quality (1–100). Default: 80."),
      max_dimension: z
        .number()
        .int()
        .min(16)
        .max(16384)
        .optional()
        .describe("Optional max width/height in pixels (preserves aspect ratio, never upscales)."),
      target_kb: z
        .number()
        .positive()
        .optional()
        .describe(
          "Optional exact target max file size in KB (e.g. 50 for <=50KB). Runs binary search across quality and dimensions.",
        ),
      strip_exif: z
        .boolean()
        .optional()
        .default(true)
        .describe("Strip EXIF/GPS/camera metadata for privacy and smaller size. Default: true."),
      recursive: z
        .boolean()
        .optional()
        .default(false)
        .describe("When input_path is a directory, recurse into subdirectories. Default: false."),
      overwrite: z
        .boolean()
        .optional()
        .default(false)
        .describe("Overwrite original files in place when format matches. Default: false (writes *.min.<ext>)."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (args) => {
    try {
      const stat = await fs.stat(path.resolve(args.input_path));
      if (stat.isDirectory()) {
        const results = await compressDirectoryImages({
          inputDir: args.input_path,
          outputDir: args.output_dir,
          recursive: args.recursive,
          format: args.format,
          quality: args.quality,
          maxDimension: args.max_dimension,
          targetKb: args.target_kb,
          stripExif: args.strip_exif,
          overwrite: args.overwrite,
        });

        const totalOriginal = results.reduce((sum, r) => sum + r.originalBytes, 0);
        const totalOutput = results.reduce((sum, r) => sum + r.outputBytes, 0);
        const totalSaved = totalOriginal - totalOutput;
        const pct = totalOriginal > 0 ? ((totalSaved / totalOriginal) * 100).toFixed(1) : "0.0";

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  summary: `Compressed ${results.length} image(s): ${formatBytes(totalOriginal)} -> ${formatBytes(totalOutput)} (saved ${formatBytes(totalSaved)}, ${pct}%)`,
                  count: results.length,
                  totalOriginalBytes: totalOriginal,
                  totalOutputBytes: totalOutput,
                  results,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const result = await compressSingleImage({
        inputPath: args.input_path,
        outputPath: args.output_path,
        outputDir: args.output_dir,
        format: args.format,
        quality: args.quality,
        maxDimension: args.max_dimension,
        targetKb: args.target_kb,
        stripExif: args.strip_exif,
        overwrite: args.overwrite,
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                summary: `${formatBytes(result.originalBytes)} -> ${formatBytes(result.outputBytes)} (saved ${result.savedPercent}%)`,
                ...result,
              },
              null,
              2,
            ),
          },
        ],
      };
    } catch (error) {
      return errorResult(error);
    }
  },
);

// 2. convert_image
server.registerTool(
  "convert_image",
  {
    title: "Convert Image Format",
    description:
      "Convert a local image (JPG, PNG, WebP, AVIF, SVG, TIFF, GIF) to jpeg, png, webp, or avif locally with optional resizing and lossless mode.",
    inputSchema: {
      input_path: z.string().describe("Path to the source image file."),
      output_format: z
        .enum(["jpeg", "png", "webp", "avif"])
        .describe("Target image format."),
      output_path: z
        .string()
        .optional()
        .describe("Optional output path. Defaults to same directory with new extension."),
      quality: z.number().int().min(1).max(100).optional().default(82),
      lossless: z.boolean().optional().default(false),
      width: z.number().int().min(1).max(16384).optional(),
      height: z.number().int().min(1).max(16384).optional(),
      fit: z
        .enum(["cover", "contain", "fill", "inside", "outside"])
        .optional()
        .default("inside"),
      strip_exif: z.boolean().optional().default(true),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (args) => {
    try {
      const result = await convertImageFile({
        inputPath: args.input_path,
        outputFormat: args.output_format,
        outputPath: args.output_path,
        quality: args.quality,
        lossless: args.lossless,
        width: args.width,
        height: args.height,
        fit: args.fit,
        stripExif: args.strip_exif,
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                summary: `Converted to ${result.format.toUpperCase()} (${result.width}x${result.height}): ${formatBytes(result.originalBytes)} -> ${formatBytes(result.outputBytes)}`,
                ...result,
              },
              null,
              2,
            ),
          },
        ],
      };
    } catch (error) {
      return errorResult(error);
    }
  },
);

// 3. merge_images
server.registerTool(
  "merge_images",
  {
    title: "Merge / Stitch Images",
    description:
      "Stitch 2 or more local images horizontally, vertically, or in a grid into a single output image — 100% locally.",
    inputSchema: {
      input_paths: z
        .array(z.string())
        .min(2)
        .describe("Ordered list of 2 or more local image file paths to merge."),
      output_path: z.string().describe("Output file path for the merged image."),
      layout: z
        .enum(["horizontal", "vertical", "grid"])
        .optional()
        .default("horizontal")
        .describe("Arrangement layout: horizontal, vertical, or grid."),
      columns: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe("Number of columns when layout is 'grid'."),
      gap: z
        .number()
        .int()
        .min(0)
        .max(500)
        .optional()
        .default(0)
        .describe("Spacing between images in pixels. Default: 0."),
      background: z
        .string()
        .optional()
        .default("#ffffff")
        .describe("Canvas background color as hex (e.g. '#ffffff', '#000000') or 'transparent'."),
      format: z.enum(["jpeg", "png", "webp", "avif"]).optional(),
      quality: z.number().int().min(1).max(100).optional().default(85),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (args) => {
    try {
      const result = await mergeImageFiles({
        inputPaths: args.input_paths,
        outputPath: args.output_path,
        layout: args.layout,
        columns: args.columns,
        gap: args.gap,
        background: args.background,
        format: args.format,
        quality: args.quality,
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                summary: `Merged ${result.count} images into ${result.width}x${result.height} ${result.format.toUpperCase()} (${formatBytes(result.outputBytes)})`,
                ...result,
              },
              null,
              2,
            ),
          },
        ],
      };
    } catch (error) {
      return errorResult(error);
    }
  },
);

// 4. optimize_pdf
server.registerTool(
  "optimize_pdf",
  {
    title: "Optimize PDF (Local Metadata Strip & Stream Compression)",
    description:
      "Optimize a local PDF file with zero cloud upload: strips sensitive author/creator metadata and re-packs object streams for smaller size.",
    inputSchema: {
      input_path: z.string().describe("Path to the source PDF file."),
      output_path: z
        .string()
        .optional()
        .describe("Optional output PDF path. Defaults to <name>.min.pdf."),
      strip_metadata: z
        .boolean()
        .optional()
        .default(true)
        .describe("Remove title, author, subject, keywords, creator, and producer metadata. Default: true."),
      overwrite: z
        .boolean()
        .optional()
        .default(false)
        .describe("Overwrite the original PDF in place. Default: false."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (args) => {
    try {
      const result = await optimizePdfFile({
        inputPath: args.input_path,
        outputPath: args.output_path,
        stripMetadata: args.strip_metadata,
        overwrite: args.overwrite,
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                summary: `Optimized ${result.pageCount}-page PDF: ${formatBytes(result.originalBytes)} -> ${formatBytes(result.outputBytes)} (saved ${result.savedPercent}%)`,
                ...result,
              },
              null,
              2,
            ),
          },
        ],
      };
    } catch (error) {
      return errorResult(error);
    }
  },
);

// 5. inspect_media
server.registerTool(
  "inspect_media",
  {
    title: "Inspect Local Image or PDF",
    description:
      "Inspect a local image or PDF file (dimensions, format, file size, EXIF/ICC/XMP metadata, page count) and receive tailored optimization recommendations.",
    inputSchema: {
      input_path: z.string().describe("Path to a local image or PDF file."),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (args) => {
    try {
      const ext = path.extname(args.input_path).toLowerCase();
      const info =
        ext === ".pdf"
          ? await inspectPdfFile(args.input_path)
          : await inspectImageFile(args.input_path);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(info, null, 2),
          },
        ],
      };
    } catch (error) {
      return errorResult(error);
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error("tinyall-mcp fatal error:", error);
  process.exit(1);
});
