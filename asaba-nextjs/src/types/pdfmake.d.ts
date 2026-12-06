// pdfmake 0.2 tidak membawa tipe sendiri. Hanya bagian yang dipakai
// lib/pdf-laporan-pemantauan.ts yang dideklarasikan di sini.
declare module "pdfmake/build/pdfmake" {
  interface DokumenPdfMake {
    getBlob(cb: (blob: Blob) => void): void;
    getBuffer(cb: (buffer: Uint8Array) => void): void;
  }
  const pdfMake: {
    addVirtualFileSystem(vfs: Record<string, string>): void;
    createPdf(dokumen: object): DokumenPdfMake;
  };
  export default pdfMake;
}

declare module "pdfmake/build/vfs_fonts" {
  const vfs: Record<string, string>;
  export default vfs;
}
