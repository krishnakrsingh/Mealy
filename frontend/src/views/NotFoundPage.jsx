import React from 'react';
import { useTranslation } from 'react-i18next';
import Page from "../components/Page";
import { IconHome } from '@tabler/icons-react';
import { iconStroke } from '../config/config';
import { useNavigate } from 'react-router-dom';
import { getUserDetailsInLocalStorage } from '../helpers/UserDetails';
import { getDefaultDashboardRoute } from '../helpers/routeHelper';

/**
 * Catch-all for unknown dashboard routes. Previously unknown URLs rendered a
 * silently blank page; now we tell the user the page does not exist.
 */
export default function NotFoundPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const myWorkspace = getDefaultDashboardRoute(getUserDetailsInLocalStorage());

  return (
    <Page className='px-4 py-3 flex flex-col items-center justify-center w-full min-h-[60vh] text-center'>
      <h3 className="text-2xl font-bold mb-2">{t('not_found.title', 'Page not found')}</h3>
      <p className="text-sm text-gray-500 max-w-md mb-6">
        {t('not_found.subtitle', 'The page you are looking for does not exist or has moved.')}
      </p>
      <button
        onClick={() => navigate(myWorkspace, { replace: true })}
        className='btn btn-sm btn-primary px-4 py-2 rounded-xl text-white flex items-center gap-2 shadow'
      >
        <IconHome stroke={iconStroke} size={18} /> {t('not_found.go_home', 'Go to my workspace')}
      </button>
    </Page>
  );
}
