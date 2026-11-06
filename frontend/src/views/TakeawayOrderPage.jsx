import React from "react";
import QRMenuPage from "./QRMenuPage";

/**
 * Phase 2: public takeaway ordering without table/kiosk.
 * Mounted at /takeaway/:qrcode. Forces takeaway mode on top of the
 * shared QR menu so browse/search/add, QR-scoped cart and the cart
 * checkout flow are reused — the cart itself collects name/phone/pickup.
 */
export default function TakeawayOrderPage() {
  return <QRMenuPage channel="takeaway" mode="takeaway" />;
}
