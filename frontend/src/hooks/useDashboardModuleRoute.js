import { useCallback } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';

/**
 * GBS Dedicated Module Page Navigation Hook (CP-070):
 * Converts every dashboard tab/module across all 6 institutional user dashboards
 * into a true dedicated internal page route (e.g. /dashboard/admin/diagnostics)
 * with proper PUSH browser history (never replacing history entries), direct URL
 * refresh support, and automatic exact scroll restoration on Browser Back/Forward.
 */
export function useDashboardModuleRoute({ basePath, homeTab, navItems = [] }) {
  const { moduleId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const validIds = navItems.map((item) => item.id);
  const legacyQueryTab = searchParams.get('tab');
  const candidate = moduleId || legacyQueryTab || homeTab;
  const activeTab = validIds.includes(candidate) ? candidate : homeTab;
  const isHomePage = activeTab === homeTab;
  const activeNavItem = navItems.find((item) => item.id === activeTab) || navItems[0] || null;

  const currentUrl = `${location.pathname}${location.search}`;

  const navigateToModule = useCallback(
    (nextTab) => {
      const targetTab = validIds.includes(nextTab) ? nextTab : homeTab;
      const targetPath = targetTab === homeTab ? basePath : `${basePath}/${targetTab}`;
      if (location.pathname === targetPath && !location.search) {
        return;
      }
      navigate(targetPath, { state: { from: `${location.pathname}${location.search}` } });
    },
    [basePath, homeTab, location.pathname, location.search, navigate, validIds]
  );

  return {
    tab: activeTab,
    setTab: navigateToModule,
    isHomePage,
    activeNavItem,
    homePath: basePath,
    homeTab,
    currentUrl
  };
}
