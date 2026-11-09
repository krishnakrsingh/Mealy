import React from 'react';
import { useTranslation } from 'react-i18next';
import Page from "../components/Page";
import Logo from "../assets/logo.svg";
import LogoDark from "../assets/LogoDark.svg";
import { IconChevronLeft, IconHome, IconLogout } from '@tabler/icons-react';
import { iconStroke } from '../config/config';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../contexts/ThemeContext';
import { getUserDetailsInLocalStorage, clearUserDetailsInLocalStorage } from '../helpers/UserDetails';
import { getDefaultDashboardRoute } from '../helpers/routeHelper';
import Cookie from 'js-cookie';

export default function NoAccessPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { theme } = useTheme();

  const user = getUserDetailsInLocalStorage();
  const myWorkspace = getDefaultDashboardRoute(user);

  const handleLogout = () => {
    clearUserDetailsInLocalStorage();
    Cookie.remove("restroprosaas__authenticated");
    navigate('/login', { replace: true });
  };

  return (
    <Page className='px-4 py-3 flex flex-col items-center justify-center w-full min-h-screen text-center'>
      <img src={theme === "dark" ? LogoDark : Logo} alt="logo" className="h-14 block mb-6" />
      <h3 className="text-2xl font-bold mb-2">{t('no_access.title')}</h3>
      <p className="text-sm text-gray-500 max-w-md mb-6">
        Your current role ({user?.role ? `${user.role} - ${user?.designation || user?.username}` : "Not Authenticated"}) does not have permission to view this specific page.
      </p>

      <div className="flex items-center justify-center gap-3 flex-wrap">
        <button
          onClick={() => navigate(myWorkspace, { replace: true })}
          className='btn btn-sm btn-primary px-4 py-2 rounded-xl text-white flex items-center gap-2 shadow'
        >
          <IconHome stroke={iconStroke} size={18} /> Go to My Workspace
        </button>

        <button
          onClick={() => navigate(-1)}
          className='btn btn-sm px-4 py-2 rounded-xl border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 flex items-center gap-1.5'
        >
          <IconChevronLeft stroke={iconStroke} size={18} /> {t('no_access.go_back')}
        </button>

        <button
          onClick={handleLogout}
          className='btn btn-sm px-4 py-2 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-1.5'
        >
          <IconLogout stroke={iconStroke} size={18} /> Switch Role / Sign Out
        </button>
      </div>
    </Page>
  );
}
