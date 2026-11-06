import React from "react";
import Page from "../../../components/Page";
import { PrintersManager } from "../kitchen";

/**
 * The printers of the restaurant.
 *
 * `PrintersManager` is a panel: it is used inside the print settings as well.
 * This wrapper gives it a page of its own, so that it is reachable from the
 * navigation.
 */
export default function PrintersManagerPage() {
  return (
    <Page className="px-4 py-6 md:px-8">
      <div className="mx-auto w-full max-w-5xl rounded-2xl border border-restro-border-green bg-background p-5">
        <h1 className="mb-4 text-xl font-bold text-foreground">Printers</h1>
        <PrintersManager />
      </div>
    </Page>
  );
}
