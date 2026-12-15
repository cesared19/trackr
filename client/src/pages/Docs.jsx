// Docs: Trackr's Confluence. Spaces of pages, edited together, linked both ways with issues.
import { Route, Routes } from 'react-router-dom';
import { AllSpaces, DocsHome, DocsSearch, PageHistory, PageRedirect, SpaceSettings, SpaceTrash } from '../docs/DocsPages.jsx';
import { SpaceShell } from '../docs/Space.jsx';
import PageView from '../docs/PageView.jsx';
import PageEdit from '../docs/PageEdit.jsx';
import { Blog, SpaceAnalytics } from '../docs/Analytics.jsx';

export default function Docs() {
  return (
    <Routes>
      <Route index element={<DocsHome />} />
      <Route path="search" element={<DocsSearch />} />
      <Route path="spaces" element={<AllSpaces />} />
      <Route path="pages/:pageId" element={<PageRedirect />} />
      <Route path="pages/:pageId/*" element={<PageRedirect />} />
      <Route path="spaces/:spaceKey/*" element={<SpaceShell><SpaceRoutes /></SpaceShell>} />
    </Routes>
  );
}

function SpaceRoutes() {
  return (
    <Routes>
      <Route index element={<PageView home />} />
      <Route path="overview" element={<PageView home />} />
      <Route path="pages/edit-v2/:pageId" element={<PageEdit />} />
      <Route path="pages/:pageId" element={<PageView />} />
      <Route path="pages/:pageId/*" element={<PageView />} />
      <Route path="blog" element={<Blog />} />
      <Route path="blog/:pageId" element={<PageView />} />
      <Route path="analytics" element={<SpaceAnalytics />} />
      <Route path="history/:pageId" element={<PageHistory />} />
      <Route path="trash" element={<SpaceTrash />} />
      <Route path="settings" element={<SpaceSettings />} />
    </Routes>
  );
}
