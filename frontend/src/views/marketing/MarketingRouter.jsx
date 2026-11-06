import React from "react";
import { Route, Routes } from "react-router-dom";
import MarketingLayout, { MARKETING_ROUTES } from "../../components/marketing/MarketingLayout";
import MarketingHomePage from "./MarketingHomePage";
import MarketingFeaturesPage from "./MarketingFeaturesPage";
import MarketingPricingPage from "./MarketingPricingPage";
import MarketingAboutPage from "./MarketingAboutPage";
import MarketingContactPage from "./MarketingContactPage";
import MarketingLegalPage from "./MarketingLegalPage";

/**
 * The public marketing site.
 *
 * It has its own router so it can be mounted in one line by the application
 * router (`src/App.jsx`): every page below is public and never asks for an
 * authentication.
 */
export default function MarketingRouter() {
  return (
    <MarketingLayout>
      <Routes>
        <Route path={MARKETING_ROUTES.home} element={<MarketingHomePage />} />
        <Route path={MARKETING_ROUTES.features} element={<MarketingFeaturesPage />} />
        <Route path={MARKETING_ROUTES.pricing} element={<MarketingPricingPage />} />
        <Route path={MARKETING_ROUTES.about} element={<MarketingAboutPage />} />
        <Route path={MARKETING_ROUTES.contact} element={<MarketingContactPage />} />
        <Route path={MARKETING_ROUTES.legal} element={<MarketingLegalPage />} />
        <Route path="*" element={<MarketingHomePage />} />
      </Routes>
    </MarketingLayout>
  );
}

export { MARKETING_ROUTES };
