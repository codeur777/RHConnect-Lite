/** Rendu local du badge QR : aucune donnée ne quitte le poste. */

import QRCode from "qrcode";

export function genererQr(payload: string): Promise<string> {
  return QRCode.toDataURL(payload, {
    width: 280,
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#111827", light: "#ffffff" },
  });
}
