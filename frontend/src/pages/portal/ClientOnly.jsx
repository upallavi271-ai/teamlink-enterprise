import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { isPostsOnlyClient } from '../../nav';

// THE "SOCIAL POSTS" CLIENT SCREENS ARE FOR THAT CLIENT LOGIN ONLY (2026-12-08). A staff login that lands on one (a tab left open from a client sign-in,
// a typed address) goes to its own home instead of the server's red "This is for client logins" box. A Super Admin sees a client's screens with View as
// (the login is then the client, so this lets it through). Used by App.jsx around /client-home, -posts, -accounts, -leads, -plan, -reports.
export default function ClientOnly({ children }) {
  const { user } = useAuth();
  if (user && !isPostsOnlyClient(user)) return <Navigate to="/" replace />;
  return children;
}
