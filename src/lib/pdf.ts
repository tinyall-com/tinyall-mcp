import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { formatBytes } from "./image.js";

export interface OptimizePdfResult {
  inputPath: string;
  outputPath: string;
  pageCount: number;
  originalBytes: number;
  outputBytes: number;
  savedBytes: number;
  savedPercent: number;
  metadataStripped: boolean;
}

export async function optimizePdfFile(params: {
  inputPath: string;
  outputPath?: string;
  stripMetadata?: boolean;
  overwrite?: boolean;
}): Promise<OptimizePdfResult> {
  const absInput = path.resolve(params.inputPath);
  const inputBytes = await fs.readFile(absInput);
  const originalBytes = inputBytes.byteLength;

  const pdfDoc = await PDFDocument.load(inputBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const stripMetadata = params.stripMetadata ?? true;
  if (stripMetadata) {
    pdfDoc.setTitle("");
    pdfDoc.setAuthor("");
    pdfDoc.setSubject("");
    pdfDoc.setKeywords([]);
    pdfDoc.setProducer("");
    pdfDoc.setCreator("");
  }

  const saved = await pdfDoc.save({
    useObjectStreams: true,
    addDefaultPage: false,
  });

  const parsed = path.parse(absInput);
  const outPath = params.outputPath
    ? path.resolve(params.outputPath)
    : params.overwrite
      ? absInput
      : path.join(parsed.dir, `${parsed.name}.min.pdf`);

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, saved);

  const outputBytes = saved.byteLength;
  const savedBytes = originalBytes - outputBytes;
  const savedPercent =
    originalBytes > 0 ? Number(((savedBytes / originalBytes) * 100).toFixed(1)) : 0;

  return {
    inputPath: absInput,
    outputPath: outPath,
    pageCount: pdfDoc.getPageCount(),
    originalBytes,
    outputBytes,
    savedBytes,
    savedPercent,
    metadataStripped: stripMetadata,
  };
}

export async function inspectPdfFile(inputPath: string) {
  const absInput = path.resolve(inputPath);
  const stat = await fs.stat(absInput);
  const bytes = await fs.readFile(absInput);
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });

  const pageCount = pdfDoc.getPageCount();
  const firstPage = pageCount > 0 ? pdfDoc.getPage(0).getSize() : null;
  const avgBytesPerPage = pageCount > 0 ? Math.round(stat.size / pageCount) : stat.size;

  const recommendations: string[] = [];
  if (pdfDoc.getAuthor() || pdfDoc.getCreator() || pdfDoc.getProducer()) {
    recommendations.push("Contains PDF author/creator metadata — strip with optimize_pdf.");
  }
  if (avgBytesPerPage > 350 * 1024) {
    recommendations.push(
      "Large average size per page (>350KB) — likely contains high-DPI scanned images. Use https://tinyall.com/compress-pdf for browser-local adaptive DPI resampling.",
    );
  }

  return {
    type: "pdf" as const,
    path: absInput,
    fileSizeBytes: stat.size,
    fileSizeHuman: formatBytes(stat.size),
    pageCount,
    firstPagePoints: firstPage
      ? { width: Math.round(firstPage.width), height: Math.round(firstPage.height) }
      : null,
    metadata: {
      title: pdfDoc.getTitle() || null,
      author: pdfDoc.getAuthor() || null,
      creator: pdfDoc.getCreator() || null,
      producer: pdfDoc.getProducer() || null,
    },
    recommendations,
    webTools: {
      compressPdf: "https://tinyall.com/compress-pdf",
    },
  };
}
