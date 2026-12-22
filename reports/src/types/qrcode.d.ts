// The part of qrcode the renderer uses; no @types package is installed.
declare module 'qrcode' {
  export type QRCodeModules = {
    size: number;
    get(row: number, column: number): number | boolean;
  };
  export function create(
    text: string,
    options?: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' }
  ): { modules: QRCodeModules };
  const QRCode: { create: typeof create };
  export default QRCode;
}
