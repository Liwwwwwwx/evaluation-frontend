// PDF templates contain printable ASCII with form feeds preserving the source page breaks.
export async function scenarioAttachmentBlob(filename: string, content: string): Promise<Blob> {
  if (filename.endsWith(".pdf")) {
    const { PDFDocument, StandardFonts } = await import("pdf-lib");
    const document = await PDFDocument.create();
    const font = await document.embedFont(StandardFonts.Helvetica);
    const pages = content.split("\f");
    pages.forEach((text, index) => {
      const page = document.addPage([595, 842]);
      page.drawText(text, { x: 48, y: 764, font, size: 13, lineHeight: 26 });
      page.drawText(`${index + 1} / ${pages.length}`, { x: 48, y: 40, font, size: 10 });
    });
    return new Blob([new Uint8Array(await document.save())], { type: "application/pdf" });
  }
  return new Blob([content], { type: filename.toLowerCase().endsWith(".csv") ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8" });
}

export async function downloadScenarioAttachment(filename: string, content: string) {
  const url = URL.createObjectURL(await scenarioAttachmentBlob(filename, content));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
