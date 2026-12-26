import fs from "node:fs/promises";
import path from "node:path";
import sharp, { type FitEnum, type OutputInfo } from "sharp";

export type OutputImageFormat = "jpeg" | "png" | "webp" | "avif";
export type CompressFormatOption = "auto" | OutputImageFormat;

const SUPPORTED_INPUT_EXTS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".avif",
  ".tif",
  ".tiff",
  ".gif",
  ".svg",
]);

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function extForFormat(format: OutputImageFormat): string {
  return format === "jpeg" ? ".jpg" : `.${format}`;
}

function resolveAutoFormat(inputExt: string, hasAlpha: boolean): OutputImageFormat {
  const lower = inputExt.toLowerCase();
  if (lower === ".webp") return "webp";
  if (lower === ".avif") return "avif";
  if (lower === ".png") return hasAlpha ? "png" : "jpeg";
  if (lower === ".jpg" || lower === ".jpeg") return "jpeg";
  return hasAlpha ? "webp" : "jpeg";
}

function buildDefaultOutputPath(
  inputPath: string,
  targetFormat: OutputImageFormat,
  suffix: string,
  overwrite: boolean,
  outputDir?: string,
): string {
  const parsed = path.parse(inputPath);
  const ext = extForFormat(targetFormat);
  const dir = outputDir ? path.resolve(outputDir) : parsed.dir;

  if (overwrite && !outputDir && parsed.ext.toLowerCase() === ext) {
    return path.resolve(inputPath);
  }
  return path.join(dir, `${parsed.name}${suffix}${ext}`);
}

async function encodeBuffer(params: {
  input: Buffer | string;
  format: OutputImageFormat;
  quality: number;
  lossless?: boolean;
  maxDimension?: number;
  width?: number;
  height?: number;
  fit?: keyof FitEnum;
  stripExif: boolean;
}): Promise<{ data: Buffer; info: OutputInfo }> {
  let pipeline = sharp(params.input, { animated: false }).rotate();

  if (params.width || params.height) {
    pipeline = pipeline.resize({
      width: params.width,
      height: params.height,
      fit: params.fit ?? "inside",
      withoutEnlargement: true,
    });
  } else if (params.maxDimension && params.maxDimension > 0) {
    pipeline = pipeline.resize({
      width: params.maxDimension,
      height: params.maxDimension,
      fit: "inside",
      withoutEnlargement: true,
    });
  }

  if (!params.stripExif) {
    pipeline = pipeline.keepMetadata();
  }

  switch (params.format) {
    case "jpeg":
      pipeline = pipeline.jpeg({
        quality: params.quality,
        mozjpeg: true,
        progressive: true,
      });
      break;
    case "png":
      pipeline = pipeline.png({
        compressionLevel: 9,
        palette: !params.lossless,
        quality: params.lossless ? 100 : params.quality,
        effort: 8,
      });
      break;
    case "webp":
      pipeline = pipeline.webp({
        quality: params.quality,
        lossless: Boolean(params.lossless),
        effort: 5,
      });
      break;
    case "avif":
      pipeline = pipeline.avif({
        quality: params.quality,
        lossless: Boolean(params.lossless),
        effort: 4,
      });
      break;
  }

  return pipeline.toBuffer({ resolveWithObject: true });
}

export interface CompressSingleResult {
  inputPath: string;
  outputPath: string;
  format: OutputImageFormat;
  originalBytes: number;
  outputBytes: number;
  savedBytes: number;
  savedPercent: number;
  width: number;
  height: number;
  finalQuality: number;
  targetKbMet?: boolean;
}

export async function compressSingleImage(params: {
  inputPath: string;
  outputPath?: string;
  outputDir?: string;
  format?: CompressFormatOption;
  quality?: number;
  maxDimension?: number;
  targetKb?: number;
  stripExif?: boolean;
  overwrite?: boolean;
}): Promise<CompressSingleResult> {
  const absInput = path.resolve(params.inputPath);
  const inputBuf = await fs.readFile(absInput);
  const originalBytes = inputBuf.byteLength;
  const meta = await sharp(inputBuf).metadata();

  const targetFormat: OutputImageFormat =
    !params.format || params.format === "auto"
      ? resolveAutoFormat(path.extname(absInput), Boolean(meta.hasAlpha))
      : params.format;

  const stripExif = params.stripExif ?? true;
  const overwrite = params.overwrite ?? false;
  const outPath = params.outputPath
    ? path.resolve(params.outputPath)
    : buildDefaultOutputPath(absInput, targetFormat, ".min", overwrite, params.outputDir);

  await fs.mkdir(path.dirname(outPath), { recursive: true });

  let finalQuality = params.quality ?? 80;
  let result: { data: Buffer; info: OutputInfo };
  let targetKbMet: boolean | undefined;

  if (params.targetKb && params.targetKb > 0) {
    const targetBytes = Math.floor(params.targetKb * 1024);

    // First try requested quality
    result = await encodeBuffer({
      input: inputBuf,
      format: targetFormat,
      quality: finalQuality,
      maxDimension: params.maxDimension,
      stripExif,
    });

    if (result.data.byteLength > targetBytes) {
      // Binary search quality between 15 and finalQuality
      let low = 15;
      let high = Math.max(15, finalQuality);
      let best: { data: Buffer; info: OutputInfo; q: number } | null = null;

      for (let i = 0; i < 7 && low <= high; i++) {
        const mid = Math.floor((low + high) / 2);
        const attempt = await encodeBuffer({
          input: inputBuf,
          format: targetFormat,
          quality: mid,
          maxDimension: params.maxDimension,
          stripExif,
        });

        if (attempt.data.byteLength <= targetBytes) {
          best = { ...attempt, q: mid };
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }

      if (best) {
        result = { data: best.data, info: best.info };
        finalQuality = best.q;
      } else {
        // Fallback: gently downscale dimensions at quality 55..30 until under targetBytes
        let currentMaxDim =
          params.maxDimension && params.maxDimension > 0
            ? params.maxDimension
            : Math.max(meta.width ?? 1600, meta.height ?? 1600);
        let attempt = await encodeBuffer({
          input: inputBuf,
          format: targetFormat,
          quality: 25,
          maxDimension: currentMaxDim,
          stripExif,
        });
        finalQuality = 25;

        for (let step = 0; step < 6 && attempt.data.byteLength > targetBytes; step++) {
          currentMaxDim = Math.max(160, Math.round(currentMaxDim * 0.8));
          attempt = await encodeBuffer({
            input: inputBuf,
            format: targetFormat,
            quality: 35,
            maxDimension: currentMaxDim,
            stripExif,
          });
          finalQuality = 35;
        }
        result = attempt;
      }
    }
    targetKbMet = result.data.byteLength <= targetBytes;
  } else {
    result = await encodeBuffer({
      input: inputBuf,
      format: targetFormat,
      quality: finalQuality,
      maxDimension: params.maxDimension,
      stripExif,
    });
  }

  await fs.writeFile(outPath, result.data);

  const outputBytes = result.data.byteLength;
  const savedBytes = originalBytes - outputBytes;
  const savedPercent =
    originalBytes > 0 ? Number(((savedBytes / originalBytes) * 100).toFixed(1)) : 0;

  return {
    inputPath: absInput,
    outputPath: outPath,
    format: targetFormat,
    originalBytes,
    outputBytes,
    savedBytes,
    savedPercent,
    width: result.info.width,
    height: result.info.height,
    finalQuality,
    targetKbMet,
  };
}

export async function compressDirectoryImages(params: {
  inputDir: string;
  outputDir?: string;
  recursive?: boolean;
  format?: CompressFormatOption;
  quality?: number;
  maxDimension?: number;
  targetKb?: number;
  stripExif?: boolean;
  overwrite?: boolean;
}): Promise<CompressSingleResult[]> {
  const absDir = path.resolve(params.inputDir);
  const files: string[] = [];

  async function walk(dir: string) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (params.recursive) {
          await walk(fullPath);
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (SUPPORTED_INPUT_EXTS.has(ext) && !entry.name.includes(".min.")) {
          files.push(fullPath);
        }
      }
    }
  }

  await walk(absDir);

  const results: CompressSingleResult[] = [];
  for (const file of files) {
    const relativeDir = path.relative(absDir, path.dirname(file));
    const targetOutDir = params.outputDir
      ? path.join(path.resolve(params.outputDir), relativeDir)
      : undefined;

    const res = await compressSingleImage({
      inputPath: file,
      outputDir: targetOutDir,
      format: params.format,
      quality: params.quality,
      maxDimension: params.maxDimension,
      targetKb: params.targetKb,
      stripExif: params.stripExif,
      overwrite: params.overwrite,
    });
    results.push(res);
  }

  return results;
}

export async function convertImageFile(params: {
  inputPath: string;
  outputFormat: OutputImageFormat;
  outputPath?: string;
  quality?: number;
  lossless?: boolean;
  width?: number;
  height?: number;
  fit?: keyof FitEnum;
  stripExif?: boolean;
}): Promise<{
  inputPath: string;
  outputPath: string;
  format: OutputImageFormat;
  originalBytes: number;
  outputBytes: number;
  width: number;
  height: number;
}> {
  const absInput = path.resolve(params.inputPath);
  const inputBuf = await fs.readFile(absInput);
  const outPath = params.outputPath
    ? path.resolve(params.outputPath)
    : buildDefaultOutputPath(absInput, params.outputFormat, "", false);

  await fs.mkdir(path.dirname(outPath), { recursive: true });

  const { data, info } = await encodeBuffer({
    input: inputBuf,
    format: params.outputFormat,
    quality: params.quality ?? 82,
    lossless: params.lossless,
    width: params.width,
    height: params.height,
    fit: params.fit,
    stripExif: params.stripExif ?? true,
  });

  await fs.writeFile(outPath, data);

  return {
    inputPath: absInput,
    outputPath: outPath,
    format: params.outputFormat,
    originalBytes: inputBuf.byteLength,
    outputBytes: data.byteLength,
    width: info.width,
    height: info.height,
  };
}

function parseHexColor(hex: string): { r: number; g: number; b: number; alpha: number } {
  const clean = hex.trim().toLowerCase();
  if (clean === "transparent") {
    return { r: 0, g: 0, b: 0, alpha: 0 };
  }
  const normalized = clean.startsWith("#") ? clean.slice(1) : clean;
  if (/^[0-9a-f]{6}$/.test(normalized)) {
    return {
      r: parseInt(normalized.slice(0, 2), 16),
      g: parseInt(normalized.slice(2, 4), 16),
      b: parseInt(normalized.slice(4, 6), 16),
      alpha: 1,
    };
  }
  return { r: 255, g: 255, b: 255, alpha: 1 };
}

export async function mergeImageFiles(params: {
  inputPaths: string[];
  outputPath: string;
  layout?: "horizontal" | "vertical" | "grid";
  columns?: number;
  gap?: number;
  background?: string;
  format?: OutputImageFormat;
  quality?: number;
}): Promise<{
  outputPath: string;
  format: OutputImageFormat;
  width: number;
  height: number;
  outputBytes: number;
  count: number;
}> {
  if (params.inputPaths.length < 2) {
    throw new Error("merge_images requires at least 2 input image paths.");
  }

  const layout = params.layout ?? "horizontal";
  const gap = Math.max(0, params.gap ?? 0);
  const bg = parseHexColor(params.background ?? "#ffffff");

  const loaded = await Promise.all(
    params.inputPaths.map(async (p) => {
      const abs = path.resolve(p);
      const { data, info } = await sharp(abs).rotate().toBuffer({ resolveWithObject: true });
      return { buffer: data, width: info.width, height: info.height };
    }),
  );

  const composites: sharp.OverlayOptions[] = [];
  let canvasWidth = 0;
  let canvasHeight = 0;

  if (layout === "horizontal") {
    let x = 0;
    for (const img of loaded) {
      composites.push({ input: img.buffer, left: x, top: 0 });
      x += img.width + gap;
      canvasHeight = Math.max(canvasHeight, img.height);
    }
    canvasWidth = Math.max(1, x - gap);
  } else if (layout === "vertical") {
    let y = 0;
    for (const img of loaded) {
      composites.push({ input: img.buffer, left: 0, top: y });
      y += img.height + gap;
      canvasWidth = Math.max(canvasWidth, img.width);
    }
    canvasHeight = Math.max(1, y - gap);
  } else {
    const cols = Math.max(1, params.columns ?? Math.ceil(Math.sqrt(loaded.length)));
    const rows = Math.ceil(loaded.length / cols);
    const colWidths = new Array<number>(cols).fill(0);
    const rowHeights = new Array<number>(rows).fill(0);

    loaded.forEach((img, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      colWidths[c] = Math.max(colWidths[c], img.width);
      rowHeights[r] = Math.max(rowHeights[r], img.height);
    });

    canvasWidth = colWidths.reduce((a, b) => a + b, 0) + gap * (cols - 1);
    canvasHeight = rowHeights.reduce((a, b) => a + b, 0) + gap * (rows - 1);

    loaded.forEach((img, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const left = colWidths.slice(0, c).reduce((a, b) => a + b, 0) + gap * c;
      const top = rowHeights.slice(0, r).reduce((a, b) => a + b, 0) + gap * r;
      composites.push({ input: img.buffer, left, top });
    });
  }

  const outPath = path.resolve(params.outputPath);
  const ext = path.extname(outPath).toLowerCase();
  const format: OutputImageFormat =
    params.format ??
    (ext === ".png"
      ? "png"
      : ext === ".webp"
        ? "webp"
        : ext === ".avif"
          ? "avif"
          : "jpeg");

  await fs.mkdir(path.dirname(outPath), { recursive: true });

  const base = sharp({
    create: {
      width: canvasWidth,
      height: canvasHeight,
      channels: 4,
      background: bg,
    },
  }).composite(composites);

  const rawMerged = await base.png().toBuffer();
  const { data, info } = await encodeBuffer({
    input: rawMerged,
    format,
    quality: params.quality ?? 85,
    stripExif: true,
  });

  await fs.writeFile(outPath, data);

  return {
    outputPath: outPath,
    format,
    width: info.width,
    height: info.height,
    outputBytes: data.byteLength,
    count: loaded.length,
  };
}

export async function inspectImageFile(inputPath: string) {
  const absInput = path.resolve(inputPath);
  const stat = await fs.stat(absInput);
  const meta = await sharp(absInput).metadata();

  const recommendations: string[] = [];
  if (meta.exif) {
    recommendations.push("Contains EXIF metadata (may include GPS/device info) — strip with compress_image.");
  }
  if (meta.format === "png" && !meta.hasAlpha && stat.size > 100 * 1024) {
    recommendations.push("Opaque PNG > 100KB — converting to WebP, AVIF, or MozJPEG can typically save 60–85%.");
  }
  if ((meta.width ?? 0) > 2560 || (meta.height ?? 0) > 2560) {
    recommendations.push("High-resolution image (>2560px) — consider max_dimension=1920 or 1600 for web delivery.");
  }
  if (stat.size > 300 * 1024 && meta.format !== "avif" && meta.format !== "webp") {
    recommendations.push("Convert to WebP or AVIF for faster Core Web Vitals (LCP).");
  }

  return {
    type: "image" as const,
    path: absInput,
    fileSizeBytes: stat.size,
    fileSizeHuman: formatBytes(stat.size),
    format: meta.format ?? "unknown",
    width: meta.width ?? null,
    height: meta.height ?? null,
    channels: meta.channels ?? null,
    space: meta.space ?? null,
    hasAlpha: Boolean(meta.hasAlpha),
    hasExif: Boolean(meta.exif),
    hasIccProfile: Boolean(meta.icc),
    hasXmp: Boolean(meta.xmp),
    recommendations,
    webTools: {
      compressImage: "https://tinyall.com/compress-image",
      removeBackgroundAi: "https://tinyall.com/remove-background",
      mergeImages: "https://tinyall.com/merge-images",
    },
  };
}
