import { Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout.jsx';
import { PublicOnly, RequireAuth, RequireRole } from './auth/guards.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Verify from './pages/Verify.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Feed from './pages/Feed.jsx';
import PostDetail from './pages/PostDetail.jsx';
import PostNew from './pages/PostNew.jsx';
import AdminPeople from './pages/AdminPeople.jsx';
import AdminRemoved from './pages/AdminRemoved.jsx';
import AdminReports from './pages/AdminReports.jsx';
import Companies from './pages/Companies.jsx';
import CompanyHub from './pages/CompanyHub.jsx';
import Notifications from './pages/Notifications.jsx';
import Questions from './pages/Questions.jsx';
import Library from './pages/Library.jsx';
import PostEdit from './pages/PostEdit.jsx';
import NotFound from './pages/NotFound.jsx';

// No router here on purpose: main.jsx supplies BrowserRouter, tests supply MemoryRouter.
export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route element={<PublicOnly />}>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
        </Route>
        <Route element={<RequireAuth />}>
          <Route path="/" element={<Feed />} />
          <Route path="/my-posts" element={<Feed mine />} />
          <Route element={<RequireRole roles={['moderator', 'admin']} />}>
            <Route path="/admin" element={<AdminReports />} />
            <Route path="/admin/removed" element={<AdminRemoved />} />
          </Route>
          <Route element={<RequireRole roles={['admin']} />}>
            <Route path="/admin/people" element={<AdminPeople />} />
          </Route>
          <Route path="/companies" element={<Companies />} />
          <Route path="/companies/:slug" element={<CompanyHub />} />
          <Route path="/questions" element={<Questions />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/library" element={<Library />} />
          <Route path="/posts/new" element={<PostNew />} />
          <Route path="/posts/:id" element={<PostDetail />} />
          <Route path="/posts/:id/edit" element={<PostEdit />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
